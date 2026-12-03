"""Test af mappeovervågningen i fd_live.py (kræver ikke FEM-Design).  Kør: python -m unittest test_fd_live"""
import os
import tempfile
import json
import unittest
import urllib.request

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
        nr, x = self.pk.hent()
        self.assertEqual(nr, 2)
        self.assertIn("02.00", x)
        self.assertEqual(self.pk.hent(), (None, None))
        self.pk.aabnet_ok(2)
        st = json.loads(self._get("/status")[0])
        self.assertEqual((st["modtaget"], st["aabnet"]), (2, 2))

    def test_afviser_andet_end_struxml(self):
        self.assertEqual(self._post("hej")[0], 400)
        self.assertEqual(self.pk.hent(), (None, None))

    def test_tanktag_med_panel(self):
        d = tempfile.mkdtemp()
        html = os.path.join(d, "index.html")
        with open(html, "w", encoding="utf-8") as f:
            f.write("<html><body><p>Tanktag</p>\n</body></html>\n")
        self.srv.shutdown()
        self.srv.server_close()
        self.srv, _ = fd_live.start_server(self.pk, port=0, tanktag_sti=html)
        self.url = "http://127.0.0.1:%d" % self.srv.server_address[1]
        side, _ = self._get("/tanktag")
        self.assertIn('<p>Tanktag</p>', side)
        self.assertLess(side.index('<script src="/live.js"></script>'), side.index("</body>"))
        with open(html, encoding="utf-8") as f:
            self.assertNotIn("live.js", f.read())   # filen på disken er uændret

    def test_tanktag_mangler(self):
        with self.assertRaises(urllib.error.HTTPError) as e:
            self._get("/tanktag")
        self.assertEqual(e.exception.code, 404)

    def test_gem_modtaget(self):
        d = tempfile.mkdtemp()
        sti = fd_live.gem_modtaget("<database/>", d, 3)
        self.assertTrue(sti.endswith("003_tanktag_live.struxml"))
        self.assertEqual(os.listdir(d), ["003_tanktag_live.struxml"])


if __name__ == "__main__":
    unittest.main()
