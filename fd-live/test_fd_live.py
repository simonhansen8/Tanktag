"""Test af mappeovervågningen i fd_live.py (kræver ikke FEM-Design).  Kør: python -m unittest test_fd_live"""
import os
import tempfile
import json
import unittest
import urllib.request

import beregning
import fd_live


class Ur:
    def __init__(self):
        self.t = 0.0

    def __call__(self):
        return self.t


def skriv(sti, tekst, mtime):
    with open(sti, "w") as f:
        f.write(tekst)
    os.utime(sti, (mtime, mtime))


class TestVagt(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp()
        self.ur = Ur()

    def test_eksisterende_filer_ignoreres(self):
        skriv(os.path.join(self.d, "gammel.struxml"), "x", 100)
        v = fd_live.Vagt(self.d, ro=1, ur=self.ur)
        self.ur.t = 5
        self.assertIsNone(v.tjek())

    def test_ny_fil_meldes_naar_den_er_faerdig(self):
        v = fd_live.Vagt(self.d, ro=1, ur=self.ur)
        sti = os.path.join(self.d, "ny.struxml")
        skriv(sti, "abc", 200)
        self.assertIsNone(v.tjek())          # set første gang
        self.ur.t = 0.5
        skriv(sti, "abcdef", 201)            # skrives stadig
        self.assertIsNone(v.tjek())
        self.ur.t = 1.0
        self.assertIsNone(v.tjek())          # kun 0,5 s i ro
        self.ur.t = 1.6
        self.assertEqual(v.tjek(), sti)
        self.ur.t = 3
        self.assertIsNone(v.tjek())          # meldes kun én gang

    def test_aendret_fil_meldes_igen(self):
        sti = os.path.join(self.d, "tanktag.struxml")
        skriv(sti, "a", 100)
        v = fd_live.Vagt(self.d, ro=1, ur=self.ur)
        skriv(sti, "bb", 300)
        v.tjek()
        self.ur.t = 2
        self.assertEqual(v.tjek(), sti)

    def test_kun_nyeste_af_flere(self):
        v = fd_live.Vagt(self.d, ro=1, ur=self.ur)
        a = os.path.join(self.d, "a.struxml")
        b = os.path.join(self.d, "b.struxml")
        skriv(a, "a", 400)
        skriv(b, "b", 500)
        v.tjek()
        self.ur.t = 2
        self.assertEqual(v.tjek(), b)
        self.ur.t = 4
        self.assertIsNone(v.tjek())

    def test_andre_filer_og_tomme_filer_ignoreres(self):
        v = fd_live.Vagt(self.d, ro=1, ur=self.ur)
        skriv(os.path.join(self.d, "x.struxml.crdownload"), "a", 100)
        skriv(os.path.join(self.d, "tom.struxml"), "", 100)
        skriv(os.path.join(self.d, "noter.txt"), "a", 100)
        v.tjek()
        self.ur.t = 2
        self.assertIsNone(v.tjek())

    def test_kopi_og_oprydning(self):
        kilde = os.path.join(self.d, "Tanktag Ø34 (1).struxml")
        skriv(kilde, "<x/>", 100)
        arb = os.path.join(self.d, "arb")
        for nr in range(1, 9):
            maal = fd_live.kopi_til_arbejdsmappe(kilde, arb, nr)
            os.utime(maal, (1000 + nr, 1000 + nr))
        filer = sorted(os.listdir(arb))
        self.assertEqual(len(filer), fd_live.GEM_ANTAL)
        self.assertTrue(filer[-1].startswith("008_"))
        with open(maal) as f:
            self.assertEqual(f.read(), "<x/>")

    def test_find_fd_tager_nyeste(self):
        for v in ("23", "24", "25"):
            os.makedirs(os.path.join(self.d, "FEM-Design " + v))
            open(os.path.join(self.d, "FEM-Design " + v, "fd3dstruct.exe"), "w").close()
        res = fd_live.find_fd(os.path.join(self.d, "FEM-Design *", "fd3dstruct.exe"))
        self.assertIn("FEM-Design 25", res)

    def test_konfig_gemmes(self):
        sti = os.path.join(self.d, "k.json")
        fd_live.gem_konfig({"mappe": "D:\\Tanktag"}, sti)
        self.assertEqual(fd_live.laes_konfig(sti), {"mappe": "D:\\Tanktag"})
        self.assertEqual(fd_live.laes_konfig(os.path.join(self.d, "findes-ikke.json")), {})



class TestServer(unittest.TestCase):
    def setUp(self):
        self.pk = fd_live.Postkasse()
        self.srv, self.url = self._start()

    def _start(self):
        srv, _ = fd_live.start_server(self.pk, port=0)
        return srv, "http://127.0.0.1:%d" % srv.server_address[1]

    def tearDown(self):
        self.srv.shutdown()
        self.srv.server_close()

    def _get(self, sti):
        with urllib.request.urlopen(self.url + sti) as r:
            return r.read().decode("utf-8"), r.headers

    def _post(self, data):
        req = urllib.request.Request(self.url + "/model", data=data.encode("utf-8"), method="POST",
                                     headers={"Content-Type": "text/plain;charset=utf-8"})
        try:
            with urllib.request.urlopen(req) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def test_hjaelpeside_og_livejs(self):
        side, _ = self._get("/")
        self.assertIn("javascript:", side)
        js, h = self._get("/live.js?123")
        self.assertIn("127.0.0.1", js)
        self.assertNotIn("__TANKTAG_LIVE_URL__", js)
        self.assertEqual(h["Access-Control-Allow-Origin"], "*")

    def test_kun_nyeste_model_hentes(self):
        xml = '<?xml version="1.0"?>\n<database struxml_version="01.00.000"></database>'
        self.assertEqual(self._post(xml), (200, {"id": 1}))
        self.assertEqual(self._post(xml.replace("01.00", "02.00")), (200, {"id": 2}))
        nr, x, beregn, gem = self.pk.hent()
        self.assertEqual((nr, beregn, gem), (2, False, False))
        self.assertIn("02.00", x)
        self.assertEqual(self.pk.hent(), (None, None, False, False))
        self.pk.aabnet_ok(2)
        st = json.loads(self._get("/status")[0])
        self.assertEqual((st["modtaget"], st["aabnet"]), (2, 2))

    def test_afviser_andet_end_struxml(self):
        self.assertEqual(self._post("hej")[0], 400)
        self.assertEqual(self.pk.hent(), (None, None, False, False))

    def test_gem_foerst_folger_med_til_naeste_model(self):
        xml = '<database struxml_version="01.00.000"></database>'
        for q in ("?gem=1", ""):
            req = urllib.request.Request(self.url + "/model" + q, data=xml.encode(), method="POST")
            urllib.request.urlopen(req).read()
        self.assertEqual(self.pk.hent()[3], True)    # den sprungne models »gem først« gælder stadig
        self.pk.aflever(xml)
        self.assertEqual(self.pk.hent()[3], False)

    def test_gem_nu_bestilles(self):
        req = urllib.request.Request(self.url + "/gem", data=b"", method="POST")
        with urllib.request.urlopen(req) as r:
            gid = json.loads(r.read())["id"]
        self.assertEqual(self.pk.hent_gem(), gid)
        self.assertEqual(self.pk.hent_gem(), 0)
        self.pk.gem_slut(gid, {"gemt": "x.str"})
        self.assertEqual(json.loads(self._get("/status")[0])["gem_svar"][str(gid)], {"gemt": "x.str"})

    def test_beregn_og_resultat_i_status(self):
        xml = '<database struxml_version="01.00.000"></database>'
        req = urllib.request.Request(self.url + "/model?beregn=1&navn=A", data=xml.encode(), method="POST")
        with urllib.request.urlopen(req) as r:
            nr = json.loads(r.read())["id"]
        self.assertTrue(self.pk.hent()[2])  # beregn
        self.pk.beregning_slut(nr, {"noegletal": [{"navn": "α_cr", "vaerdi": 4.2}]})
        st = json.loads(self._get("/status")[0])
        self.assertEqual(st["resultater"][str(nr)]["noegletal"][0]["vaerdi"], 4.2)

    def test_gem_modtaget(self):
        d = tempfile.mkdtemp()
        sti = fd_live.gem_modtaget("<database/>", d, 3)
        self.assertTrue(sti.endswith("003_tanktag_live.struxml"))
        self.assertEqual(os.listdir(d), ["003_tanktag_live.struxml"])



class FalskFD:
    def __init__(self, virker=True):
        self.virker = virker
        self.gemt = []

    def Save(self, sti):
        if not self.virker:
            raise RuntimeError("kan ikke")
        with open(sti, "w") as f:
            f.write("str")
        self.gemt.append(sti)

    def ReadAll(self):
        return ""


class TestGemmer(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp()

    def test_gemmer_kun_naar_der_bedes_om_det(self):
        fd = FalskFD()
        g = fd_live.Gemmer(fd, self.d)
        self.assertIsNone(g.foer_aabning(False))
        self.assertEqual(fd.gemt, [])
        sti = g.foer_aabning(True)
        self.assertTrue(os.path.basename(sti).startswith("foer-genindlaesning_"))
        self.assertTrue(os.path.isfile(sti))

    def test_gem_nu_og_unikke_navne(self):
        g = fd_live.Gemmer(FalskFD(), self.d)
        a, b = g.gem(), g.gem()
        self.assertNotEqual(a, b)
        self.assertTrue(os.path.basename(a).startswith("gemt_"))

    def test_fejl_stopper_aabning_naar_der_er_noget_at_miste(self):
        g = fd_live.Gemmer(FalskFD(virker=False), self.d)
        self.assertIsNone(g.foer_aabning(True))      # lige efter start: intet at miste
        g.efter_aabning()
        with self.assertRaises(fd_live.GemFejl):
            g.foer_aabning(True)
        with self.assertRaises(fd_live.GemFejl):
            g.gem()

    def test_ryd_op(self):
        g = fd_live.Gemmer(FalskFD(), self.d, antal=2)
        for i in range(4):
            os.utime(g.gem(), (1000 + i, 1000 + i))
        self.assertEqual(len(os.listdir(self.d)), 2)


class TestBeregning(unittest.TestCase):
    def test_kombinationer(self):
        xml = ('<load_combination guid="a" name="ULS 1" type="ultimate_ordinary">'
               '<load_combination guid="b" name="SLS" type="serviceability_characteristic">')
        self.assertEqual(beregning.kombinationer(xml), ["ultimate_ordinary", "serviceability_characteristic"])

    def test_laes_liste_tabulator(self):
        t = ("Nodal displacements, Load combinations\n"
             "ID\tComb.\tex\tey\tez\te\n"
             "[-]\t[-]\t[mm]\t[mm]\t[mm]\t[mm]\n"
             "KS.1\tULS 1\t0,1\t0,2\t-12,5\t12,6\n"
             "KS.2\tULS 1\t0,1\t0,2\t-30,0\t30,1\n")
        self.assertEqual(beregning.laes_liste(t, "e", "maxabs"), (30.1, "KS.2", "e"))
        self.assertEqual(beregning.laes_liste(t, "ez", "maxabs"), (-30.0, "KS.2", "ez"))
        self.assertEqual(beregning.laes_liste(t, "ez", "max"), (-12.5, "KS.1", "ez"))

    def test_laes_liste_delnavn_og_min(self):
        t = "Shape;Critical parameter [-]\n1;5,31\n2;7,9\n"
        self.assertEqual(beregning.laes_liste(t, "critical", "min"), (5.31, "1", "Critical parameter [-]"))

    def test_laes_liste_uden_kolonne(self):
        self.assertEqual(beregning.laes_liste("a\tb\n1\t2\n", "zz", "max"), (None, None, None))

    def test_opsaetning(self):
        o = beregning.opsaetning({"beregning": {"stab_former": 3}})
        self.assertEqual(o["stab_former"], 3)
        self.assertTrue(o["staalkontrol"])
        self.assertEqual(len(o["noegletal"]), 3)


if __name__ == "__main__":
    unittest.main()
