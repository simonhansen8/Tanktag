"""
Tanktag live – valgfri beregning efter indlæsning og nøgletal til panelet.

Bruges kun, når »Beregn efter indlæsning« er slået til i panelet (eller ved varianter).
Kan fjernes ved at slette denne fil; fd_live.py kører så videre uden beregning.

Gang:
  1. Lineær beregning af lasttilfælde og -kombinationer. Med stabilitet (standard)
     også stabilitetsanalyse af brudkombinationerne (ultimate_*), `stab_former` egenformer.
  2. Med stålkontrol (standard) FEM-Designs stålkontrol af stængerne for kombinationerne.
  3. Nøgletallene læses fra lister, som FEM-Design skriver ud fra .bsc-filer, du selv har
     gemt i FEM-Design (se README). Hver liste giver ét tal: største, mindste eller
     numerisk største værdi i en kolonne.
"""

import csv
import io
import os
import re
import time

# Standardopsætning af nøgletal; kan ændres i fd_live.json under "beregning".
STANDARD = {
    "stabilitet": True,
    "stab_former": 1,
    "staalkontrol": True,
    "noegletal": [
        {"navn": "α_cr", "bsc": "lister/alfa_cr.bsc", "kolonne": "critical", "maal": "min", "enhed": ""},
        {"navn": "Maks. flytning", "bsc": "lister/flytning.bsc", "kolonne": "e", "maal": "maxabs", "enhed": "mm"},
        {"navn": "Maks. udnyttelse", "bsc": "lister/udnyttelse.bsc", "kolonne": "max", "maal": "max", "enhed": "%"},
    ],
}


def opsaetning(konfig):
    o = dict(STANDARD)
    o.update(konfig.get("beregning") or {})
    return o


def kombinationer(xml):
    """Typen af hver lastkombination i StruXML-filen, i filens rækkefølge."""
    return re.findall(r'<load_combination\b[^>]*?\btype="([^"]+)"', xml)


def _tal(s):
    s = (s or "").strip().replace("−", "-").replace(" ", "")
    if not s:
        return None
    if "," in s and "." not in s:
        s = s.replace(",", ".")
    try:
        return float(s)
    except ValueError:
        return None


def laes_liste(tekst, kolonne, maal):
    """Ét tal fra en FEM-Design-liste (tabulator- eller semikolonsepareret tekst).

    Kolonnen er det første felt, der er lig med `kolonne`, ellers det første felt i en linje
    med flere felter, der indeholder teksten (uden hensyn til store/små bogstaver). Under den tages
    alle tal i kolonnen. `maal` er 'max', 'min' eller 'maxabs'. Svar: (værdi, rækkens første
    felt, kolonnens overskrift) eller (None, None, None).
    """
    linjer = [l for l in tekst.splitlines() if l.strip()]
    sep = "\t" if any("\t" in l for l in linjer) else ";"
    rk = list(csv.reader(io.StringIO("\n".join(linjer)), delimiter=sep))
    k = kolonne.lower()
    hoved, idx = None, None
    felter = [[f.strip().lower() for f in r] for r in rk]
    for i, ff in enumerate(felter):          # først et felt, der er lig med teksten
        if k in ff:
            hoved, idx = i, ff.index(k)
            break
    if hoved is None:                        # ellers et felt, der indeholder den (ikke titellinjer)
        for i, ff in enumerate(felter):
            hit = [j for j, f in enumerate(ff) if k in f and _tal(f) is None]
            if hit and len(ff) > 1:
                hoved, idx = i, hit[0]
                break
    if hoved is None:
        return None, None, None
    navn = rk[hoved][idx].strip()
    bedst = None
    for r in rk[hoved + 1:]:
        if idx >= len(r):
            continue
        v = _tal(r[idx])
        if v is None:
            continue
        noegle = {"max": v, "min": -v, "maxabs": abs(v)}[maal]
        if bedst is None or noegle > bedst[0]:
            bedst = (noegle, v, r[0].strip())
    if bedst is None:
        return None, None, navn
    return bedst[1], bedst[2], navn


def beregn(fdc, xml, her, arbejdsmappe, opsaet):
    """Kører beregningen i den åbne model og returnerer nøgletallene som liste af dict."""
    from femdesign.calculate.analysis import Analysis, CombItem, CombSettings, Design
    from femdesign.calculate.command import DesignModule

    start = time.time()
    typer = kombinationer(xml)
    stab = int(opsaet.get("stab_former") or 0) if opsaet.get("stabilitet") else 0
    items = [CombItem(Calc=True, StabRqd=(stab if t.startswith("ultimate") else 0)) for t in typer]
    med_stab = stab > 0 and any(i.StabRqd for i in items)
    analyse = Analysis(calcCase=True, calcComb=bool(typer), calcStab=med_stab,
                       combSettings=CombSettings(combitems=items) if typer else None)
    fdc.RunAnalysis(analyse)
    if opsaet.get("staalkontrol") and typer:
        fdc.RunDesign(DesignModule.STEELDESIGN, Design(autodesign=False, check=True))

    ud = []
    for n in opsaet.get("noegletal") or []:
        bsc = n["bsc"] if os.path.isabs(n["bsc"]) else os.path.join(her, n["bsc"])
        rk = {"navn": n["navn"], "enhed": n.get("enhed", ""), "vaerdi": None, "hvor": "", "note": ""}
        if not os.path.isfile(bsc):
            rk["note"] = "mangler %s (se README)" % (n["bsc"] if not os.path.isabs(n["bsc"]) else os.path.basename(bsc))
            ud.append(rk)
            continue
        out = os.path.join(arbejdsmappe, "lister", os.path.splitext(os.path.basename(bsc))[0] + ".csv")
        os.makedirs(os.path.dirname(out), exist_ok=True)
        try:
            if os.path.exists(out):
                os.remove(out)
            fdc.GenerateListTables(bsc, out)
            with open(out, encoding="utf-8-sig", errors="replace") as f:
                tekst = f.read()
        except Exception as e:
            rk["note"] = "listen kunne ikke dannes: %s" % e
            ud.append(rk)
            continue
        v, hvor, kol = laes_liste(tekst, n.get("kolonne", ""), n.get("maal", "max"))
        if v is None:
            rk["note"] = "kolonnen »%s« blev ikke fundet i %s" % (n.get("kolonne"), os.path.basename(out)) if kol is None \
                else "ingen tal i kolonnen »%s«" % kol
        else:
            rk.update(vaerdi=v, hvor=hvor or "", note=kol)
        ud.append(rk)
    return {"noegletal": ud, "sek": round(time.time() - start, 1),
            "kombinationer": len(typer), "stabilitet": med_stab}
