"""
Tanktag live – genindlæser modellen i FEM-Design, når der kommer en ny StruXML-fil.

Programmet er et tillæg ved siden af Tanktag (index.html) og ændrer ikke noget i det.
Det starter FEM-Design med en pipe-forbindelse (StruSofts FEM-Design API) og åbner
modellen i det FEM-Design-vindue, det har startet, på to måder:

  * direkte fra Tanktag: et bogmærke lægger et lille panel ind i den åbne Tanktag-side,
    som sender modellen hertil (http://127.0.0.1:8765) ved hver ændring eller med »Send nu«
  * fra en mappe, du selv vælger: hver ny eller ændret .struxml-fil i mappen åbnes

Hele modellen genindlæses hver gang.

Brug (Windows):
    py fd_live.py                    bogmærke-siden åbnes i browseren
    py fd_live.py --vaelg-mappe      overvåg også en mappe (vælges i en dialog, huskes)
    py fd_live.py --mappe "D:\\Tanktag\\modeller"
    py fd_live.py --ingen-mappe      holder op med at overvåge mappen
    py fd_live.py --fd "C:\\Program Files\\StruSoft\\FEM-Design 24\\fd3dstruct.exe"

Kræver:  py -m pip install FEM-Design pywin32
"""

import argparse
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import glob
import json
import os
import re
import shutil
import sys
import time

HER = os.path.dirname(os.path.abspath(__file__))
KONFIG = os.path.join(HER, "fd_live.json")
FD_SOEG = r"C:\Program Files\StruSoft\FEM-Design *\fd3dstruct.exe"
ENDELSE = ".struxml"
GEM_ANTAL = 5  # antal kopier i arbejdsmappen, de ældste slettes
PORT = 8765
MAKS_BYTES = 200 * 1024 * 1024


# ---------- indstillinger ----------

def laes_konfig(sti=KONFIG):
    try:
        with open(sti, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def gem_konfig(k, sti=KONFIG):
    with open(sti, "w", encoding="utf-8") as f:
        json.dump(k, f, ensure_ascii=False, indent=2)


def vaelg_mappe(start=None):
    """Mappevælger (Tkinter); uden Tkinter spørges der i konsollen."""
    try:
        import tkinter
        from tkinter import filedialog
        rod = tkinter.Tk()
        rod.withdraw()
        rod.attributes("-topmost", True)
        mappe = filedialog.askdirectory(
            title="Vælg mappen, som Tanktag gemmer StruXML-filerne i",
            initialdir=start or os.path.expanduser("~"))
        rod.destroy()
    except Exception:
        mappe = input("Mappe, som Tanktag gemmer StruXML-filerne i: ").strip().strip('"')
    return os.path.abspath(mappe) if mappe else None


def find_fd(soeg=FD_SOEG):
    """Nyeste installerede FEM-Design (højeste versionsnummer i mappenavnet)."""
    def version(sti):
        m = re.search(r"FEM-Design (\d+)", sti)
        return int(m.group(1)) if m else -1
    fundne = sorted(glob.glob(soeg), key=version)
    return fundne[-1] if fundne else None


# ---------- mappeovervågning ----------

class Vagt:
    """Holder øje med .struxml-filer i en mappe.

    Filer, der findes ved start, ignoreres. En ny eller ændret fil meldes først,
    når størrelse og tidsstempel har været uændrede i `ro` sekunder, så en
    download, der stadig skrives, ikke åbnes halvt. Kommer der flere på én gang,
    meldes kun den nyeste.
    """

    def __init__(self, mappe, ro=1.0, ur=time.monotonic):
        self.mappe = mappe
        self.ro = ro
        self.ur = ur
        self.kendt = self._scan()   # sti -> (mtime, størrelse) for det, der er meldt/set
        self.venter = {}            # sti -> ((mtime, størrelse), set siden)

    def _scan(self):
        res = {}
        try:
            navne = os.listdir(self.mappe)
        except OSError:
            return res
        for n in navne:
            if not n.lower().endswith(ENDELSE):
                continue
            sti = os.path.join(self.mappe, n)
            try:
                st = os.stat(sti)
            except OSError:
                continue
            if st.st_size > 0:
                res[sti] = (st.st_mtime, st.st_size)
        return res

    def tjek(self):
        """Stien til den nyeste færdige, nye eller ændrede fil, ellers None."""
        nu = self.ur()
        klar = []
        for sti, sig in self._scan().items():
            if self.kendt.get(sti) == sig:
                self.venter.pop(sti, None)
                continue
            tidl = self.venter.get(sti)
            if tidl is None or tidl[0] != sig:
                self.venter[sti] = (sig, nu)
            elif nu - tidl[1] >= self.ro:
                klar.append((sig[0], sti, sig))
        if not klar:
            return None
        for _, sti, sig in klar:
            self.kendt[sti] = sig
            self.venter.pop(sti, None)
        return max(klar)[1]


def kopi_til_arbejdsmappe(kilde, arbejdsmappe, nr, navn=None):
    """Kopierer filen, så FEM-Design ikke låser filen i den overvågede mappe."""
    os.makedirs(arbejdsmappe, exist_ok=True)
    navn = navn or os.path.splitext(os.path.basename(kilde))[0]
    navn = re.sub(r"[^\w\-.,]+", "_", navn)[:80]
    maal = os.path.join(arbejdsmappe, "%03d_%s%s" % (nr % 1000, navn, ENDELSE))
    shutil.copyfile(kilde, maal)
    gamle = sorted(glob.glob(os.path.join(arbejdsmappe, "*" + ENDELSE)), key=os.path.getmtime)
    for g in gamle[:-GEM_ANTAL]:
        try:
            os.remove(g)
        except OSError:
            pass
    return maal


# ---------- modtagelse direkte fra Tanktag ----------

class Postkasse:
    """Den seneste model fra browseren. Kun den nyeste åbnes, ældre springes over."""

    def __init__(self):
        self.laas = threading.Lock()
        self.id = 0
        self.xml = None
        self.aabnet = 0
        self.fejl_id = 0
        self.fejl = ""
        self.tid = ""
        self.beregn = False
        self.beregner = 0          # id på den model, der regnes på lige nu
        self.resultater = {}       # id -> resultat af beregningen (de sidste 50)
        self.beregning_mulig = False

    def aflever(self, xml, beregn=False):
        with self.laas:
            self.id += 1
            self.xml = xml
            self.beregn = beregn
            return self.id

    def hent(self):
        with self.laas:
            xml, self.xml = self.xml, None
            return (self.id, xml, self.beregn) if xml is not None else (None, None, False)

    def beregning_start(self, nr):
        with self.laas:
            self.beregner = nr

    def beregning_slut(self, nr, res):
        with self.laas:
            self.beregner = 0
            self.resultater[nr] = res
            for gl in sorted(self.resultater)[:-50]:
                del self.resultater[gl]

    def aabnet_ok(self, nr):
        with self.laas:
            self.aabnet = max(self.aabnet, nr)
            self.tid = time.strftime("%H:%M:%S")

    def aabnet_fejl(self, nr, tekst):
        with self.laas:
            self.fejl_id = max(self.fejl_id, nr)
            self.fejl = tekst

    def status(self):
        with self.laas:
            return {"modtaget": self.id, "aabnet": self.aabnet, "tid": self.tid,
                    "fejl_id": self.fejl_id, "fejl": self.fejl,
                    "beregning_mulig": self.beregning_mulig, "beregner": self.beregner,
                    "resultater": self.resultater}


def bogmaerke(url):
    return ("javascript:(function(){var s=document.createElement('script');"
            "s.src='%s/live.js?'+Date.now();document.body.appendChild(s);})();" % url)


def hjaelpeside(url):
    bm = bogmaerke(url).replace("&", "&amp;").replace('"', "&quot;")
    return ("""<!doctype html><meta charset="utf-8"><title>Tanktag live</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:640px;margin:40px auto;padding:0 16px;color:#1a1a1a;background:#fff}
a.bm{display:inline-block;padding:8px 14px;border-radius:6px;background:#1d5fbf;color:#fff;text-decoration:none;font-weight:600}
@media (prefers-color-scheme: dark){body{background:#1b1d21;color:#eee}}</style>
<h1>Tanktag live kører</h1>
<p>Træk knappen herunder op i bogmærkelinjen (én gang):</p>
<p><a class="bm" href="%s">Live til FEM-Design</a></p>
<p>Åbn Tanktag, og klik på bogmærket. Der kommer et lille panel nederst til højre. Med <b>Send automatisk ved ændringer</b>
sendes modellen til FEM-Design halvandet sekund efter hver ændring; ellers med <b>Send nu</b>.</p>
<p>Spørger browseren, om siden må tilgå enheder på dit lokale netværk, så svar ja: det er dette program på din egen pc.</p>
""" % bm)


def lav_handler(postkasse, url, livejs):
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _cors(self):
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Allow-Private-Network", "true")

        def _svar(self, kode, data, ctype):
            if isinstance(data, str):
                data = data.encode("utf-8")
            self.send_response(kode)
            self._cors()
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)

        def do_OPTIONS(self):
            self.send_response(204)
            self._cors()
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_GET(self):
            sti = self.path.split("?")[0]
            if sti == "/":
                self._svar(200, hjaelpeside(url), "text/html; charset=utf-8")
            elif sti == "/live.js":
                self._svar(200, livejs, "text/javascript; charset=utf-8")
            elif sti == "/status":
                self._svar(200, json.dumps(postkasse.status()), "application/json")
            else:
                self._svar(404, "findes ikke", "text/plain; charset=utf-8")

        def do_POST(self):
            if self.path.split("?")[0] != "/model":
                return self._svar(404, "findes ikke", "text/plain; charset=utf-8")
            n = int(self.headers.get("Content-Length") or 0)
            if n <= 0 or n > MAKS_BYTES:
                return self._svar(400, json.dumps({"fejl": "tom eller for stor"}), "application/json")
            xml = self.rfile.read(n).decode("utf-8", "replace")
            if "<database" not in xml[:1000000]:
                return self._svar(400, json.dumps({"fejl": "ikke StruXML"}), "application/json")
            beregn = "beregn=1" in (self.path.split("?") + [""])[1].split("&")
            nr = postkasse.aflever(xml, beregn)
            self._svar(200, json.dumps({"id": nr}), "application/json")
    return H


def start_server(postkasse, port=PORT):
    url = "http://127.0.0.1:%d" % port
    with open(os.path.join(HER, "live.js"), encoding="utf-8") as f:
        livejs = f.read().replace("__TANKTAG_LIVE_URL__", url)
    srv = ThreadingHTTPServer(("127.0.0.1", port), lav_handler(postkasse, url, livejs))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, url


def gem_modtaget(xml, arbejdsmappe, nr):
    os.makedirs(arbejdsmappe, exist_ok=True)
    tmp = os.path.join(arbejdsmappe, "_modtaget.tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(xml)
    try:
        return kopi_til_arbejdsmappe(tmp, arbejdsmappe, nr, navn="tanktag_live")
    finally:
        os.remove(tmp)


# ---------- program ----------

def main(argv=None):
    p = argparse.ArgumentParser(description="Genindlæs Tanktag-modellen i FEM-Design direkte fra Tanktag eller fra en mappe.")
    p.add_argument("--mappe", help="overvåg denne mappe (huskes til næste gang)")
    p.add_argument("--vaelg-mappe", action="store_true", help="vælg mappen, der overvåges, i en dialog")
    p.add_argument("--ingen-mappe", action="store_true", help="overvåg ikke nogen mappe (huskes)")
    p.add_argument("--fd", help="sti til fd3dstruct.exe (huskes til næste gang)")
    p.add_argument("--port", type=int, default=PORT, help="port for forbindelsen fra Tanktag (standard %d)" % PORT)
    p.add_argument("--ingen-browser", action="store_true", help="åbn ikke bogmærke-siden ved start")
    p.add_argument("--interval", type=float, default=1.0, help="sekunder mellem hvert kig i mappen")
    a = p.parse_args(argv)

    k = laes_konfig()
    if a.mappe:
        k["mappe"] = os.path.abspath(a.mappe)
    elif a.vaelg_mappe:
        m = vaelg_mappe(k.get("mappe"))
        if not m:
            print("Ingen mappe valgt.")
        else:
            k["mappe"] = m
    if a.ingen_mappe:
        k.pop("mappe", None)
    if a.fd:
        k["fd"] = a.fd
    fd = k.get("fd") or find_fd()
    if not fd or not os.path.isfile(fd):
        print("FEM-Design blev ikke fundet. Angiv stien med --fd \"...\\fd3dstruct.exe\".")
        return 1
    mappe = k.get("mappe")
    if mappe and not os.path.isdir(mappe):
        print("Mappen findes ikke: %s (brug --vaelg-mappe eller --ingen-mappe)" % mappe)
        return 1
    gem_konfig(k)

    try:
        from femdesign.comunication import FemDesignConnection, Verbosity
    except ImportError as e:
        print("FEM-Designs Python-API mangler (%s).\nInstallér det med:  py -m pip install FEM-Design pywin32" % e)
        return 1

    try:
        import beregning      # valgfri: beregning og nøgletal (slet beregning.py for at fjerne)
    except ImportError:
        beregning = None
    postkasse = Postkasse()
    postkasse.beregning_mulig = beregning is not None
    try:
        srv, url = start_server(postkasse, a.port)
    except OSError as e:
        print("Kunne ikke lytte på port %d (%s). Kører programmet allerede? Ellers brug --port." % (a.port, e))
        return 1

    arbejde = os.path.join(os.environ.get("LOCALAPPDATA", HER), "TanktagLive")
    print("Fra Tanktag: %s  (bogmærket ligger på siden)" % url)
    print("Mappe:       %s" % (mappe or "ingen (vælg en med --vaelg-mappe)"))
    print("FEM-Design:  %s" % fd)
    print("Starter FEM-Design …")
    fdc = FemDesignConnection(fd_path=fd, minimized=False, output_dir=os.path.join(arbejde, "api"))
    fdc.SetVerbosity(Verbosity.SCRIPT_LOG_LINES)
    print("Klar. Stop med Ctrl+C (FEM-Design bliver åben).")
    if not a.ingen_browser:
        webbrowser.open(url)

    def aabn(sti, hvad):
        print("[%s] Åbner %s" % (time.strftime("%H:%M:%S"), hvad))
        fdc.Open(sti)
        fdc.ReadAll()

    vagt = Vagt(mappe, ro=max(1.0, a.interval)) if mappe else None
    nr = 0
    sidste_kig = 0.0
    try:
        while True:
            time.sleep(0.2)
            bid, xml, skal_beregnes = postkasse.hent()
            if xml is not None:
                nr += 1
                try:
                    aabn(gem_modtaget(xml, arbejde, nr), "model fra Tanktag (nr. %d)" % bid)
                    postkasse.aabnet_ok(bid)
                except AssertionError:
                    raise
                except Exception as e:
                    print("  Kunne ikke åbne modellen: %s" % e)
                    postkasse.aabnet_fejl(bid, str(e))
                    continue
                if skal_beregnes and beregning:
                    print("  Beregner …")
                    postkasse.beregning_start(bid)
                    try:
                        res = beregning.beregn(fdc, xml, HER, arbejde, beregning.opsaetning(laes_konfig()))
                        print("  Færdig på %.0f s: %s" % (res["sek"], "; ".join(
                            "%s %s" % (n["navn"], "–" if n["vaerdi"] is None else "%g" % n["vaerdi"]) for n in res["noegletal"])))
                    except AssertionError:
                        raise
                    except Exception as e:
                        print("  Beregningen fejlede: %s" % e)
                        res = {"fejl": str(e)}
                    postkasse.beregning_slut(bid, res)
                continue
            if vagt and time.monotonic() - sidste_kig >= a.interval:
                sidste_kig = time.monotonic()
                sti = vagt.tjek()
                if sti:
                    nr += 1
                    try:
                        aabn(kopi_til_arbejdsmappe(sti, arbejde, nr), os.path.basename(sti))
                    except AssertionError:
                        raise
                    except Exception as e:
                        print("  Kunne ikke åbne filen: %s" % e)
    except AssertionError:
        print("Forbindelsen til FEM-Design er tabt (vinduet blev lukket?). Start programmet igen.")
        return 1
    except KeyboardInterrupt:
        print("Stopper. FEM-Design bliver åben.")
        try:
            fdc.Detach()
        except Exception:
            pass
    finally:
        srv.shutdown()
    return 0


if __name__ == "__main__":
    sys.exit(main())
