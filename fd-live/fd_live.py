"""
Tanktag live – genindlæser modellen i FEM-Design, når der kommer en ny StruXML-fil.

Programmet er et tillæg ved siden af Tanktag (index.html) og ændrer ikke noget i det.
Det starter FEM-Design med en pipe-forbindelse (StruSofts FEM-Design API), holder øje
med en mappe, du selv vælger, og åbner hver ny eller ændret .struxml-fil i det
FEM-Design-vindue, det har startet. Hele modellen genindlæses hver gang.

Brug (Windows):
    py fd_live.py                    første gang spørges der efter mappen
    py fd_live.py --mappe "D:\\Tanktag\\modeller"
    py fd_live.py --vaelg-mappe      vælg en ny mappe
    py fd_live.py --fd "C:\\Program Files\\StruSoft\\FEM-Design 24\\fd3dstruct.exe"

Kræver:  py -m pip install FEM-Design pywin32
"""

import argparse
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


def kopi_til_arbejdsmappe(kilde, arbejdsmappe, nr):
    """Kopierer filen, så FEM-Design ikke låser filen i den overvågede mappe."""
    os.makedirs(arbejdsmappe, exist_ok=True)
    navn = os.path.splitext(os.path.basename(kilde))[0]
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


# ---------- program ----------

def main(argv=None):
    p = argparse.ArgumentParser(description="Genindlæs Tanktag-modellen i FEM-Design, når der kommer en ny StruXML-fil.")
    p.add_argument("--mappe", help="mappen, der overvåges (gemmes til næste gang)")
    p.add_argument("--vaelg-mappe", action="store_true", help="vælg en ny mappe i en dialog")
    p.add_argument("--fd", help="sti til fd3dstruct.exe (gemmes til næste gang)")
    p.add_argument("--interval", type=float, default=1.0, help="sekunder mellem hvert kig i mappen")
    a = p.parse_args(argv)

    k = laes_konfig()
    if a.mappe:
        k["mappe"] = os.path.abspath(a.mappe)
    elif a.vaelg_mappe or not k.get("mappe"):
        m = vaelg_mappe(k.get("mappe"))
        if not m:
            print("Ingen mappe valgt. Programmet stopper.")
            return 1
        k["mappe"] = m
    if a.fd:
        k["fd"] = a.fd
    fd = k.get("fd") or find_fd()
    if not fd or not os.path.isfile(fd):
        print("FEM-Design blev ikke fundet. Angiv stien med --fd \"...\\fd3dstruct.exe\".")
        return 1
    if not os.path.isdir(k["mappe"]):
        print("Mappen findes ikke: %s" % k["mappe"])
        return 1
    gem_konfig(k)

    try:
        from femdesign.comunication import FemDesignConnection, Verbosity
    except ImportError as e:
        print("FEM-Designs Python-API mangler (%s).\nInstallér det med:  py -m pip install FEM-Design pywin32" % e)
        return 1

    arbejde = os.path.join(os.environ.get("LOCALAPPDATA", HER), "TanktagLive")
    print("Overvåger:   %s" % k["mappe"])
    print("FEM-Design:  %s" % fd)
    print("Starter FEM-Design …")
    fdc = FemDesignConnection(fd_path=fd, minimized=False, output_dir=os.path.join(arbejde, "api"))
    fdc.SetVerbosity(Verbosity.SCRIPT_LOG_LINES)
    print("Klar. Hent modellen til FEM-Design i Tanktag og gem den i mappen. Stop med Ctrl+C (FEM-Design bliver åben).")

    vagt = Vagt(k["mappe"], ro=max(1.0, a.interval))
    nr = 0
    try:
        while True:
            time.sleep(a.interval)
            sti = vagt.tjek()
            if not sti:
                continue
            nr += 1
            print("[%s] Åbner %s" % (time.strftime("%H:%M:%S"), os.path.basename(sti)))
            try:
                fdc.Open(kopi_til_arbejdsmappe(sti, arbejde, nr))
                fdc.ReadAll()
            except AssertionError:
                print("Forbindelsen til FEM-Design er tabt (vinduet blev lukket?). Start programmet igen.")
                return 1
            except Exception as e:
                print("  Kunne ikke åbne filen: %s" % e)
    except KeyboardInterrupt:
        print("Stopper overvågningen. FEM-Design bliver åben.")
        try:
            fdc.Detach()
        except Exception:
            pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
