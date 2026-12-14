'use strict';
// Regressionstest: hvert referencetag i tests/cases beregnes med koden i index.html og
// sammenlignes med facit i tests/snapshots. Facit opdateres bevidst med `npm run test:update`.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { load } = require('./load');

const CASES_DIR = path.join(__dirname, 'cases');
const SNAP_DIR = path.join(__dirname, 'snapshots');
const UPDATE = process.env.UPDATE_SNAPSHOTS === '1';
const TIMESTAMP = '2000-01-01T00:00:00.000';

const { TR, WD, LIB } = load();

// tal afrundes til 6 decimaler, så facit ikke afhænger af afrundingsstøj i sidste ciffer
function round(v) {
  if (typeof v === 'number') {
    if (!isFinite(v)) return String(v);
    const r = Math.round(v * 1e6) / 1e6;
    return r === 0 ? 0 : r;
  }
  if (Array.isArray(v)) return v.map(round);
  if (v && typeof v === 'object') {
    const o = {};
    Object.keys(v).forEach((k) => { if (v[k] !== undefined && typeof v[k] !== 'function') o[k] = round(v[k]); });
    return o;
  }
  return v;
}

function countBy(list, key) {
  const o = {};
  list.forEach((x) => { o[x[key]] = (o[x[key]] || 0) + 1; });
  return o;
}

function memberLength(m) {
  return Math.hypot(m.end[0] - m.start[0], m.end[1] - m.start[1], m.end[2] - m.start[2]);
}

function elementCounts(xml) {
  const o = {};
  const re = /<([a-z_]+)[\s/>]/g;
  let m;
  while ((m = re.exec(xml))) o[m[1]] = (o[m[1]] || 0) + 1;
  return Object.keys(o).sort().reduce((a, k) => { a[k] = o[k]; return a; }, {});
}

function compute(spec) {
  const params = Object.assign({}, TR.DEFAULTS, spec.params);
  params.combos = TR.normCombos(params.combos);
  const geom = TR.computeGeometry(params);
  assert.deepEqual(geom.errors, [], 'Geometrien giver fejl');
  const loads0 = TR.computeLoads(geom, LIB);
  assert.deepEqual(loads0.errors, [], 'Lasterne giver fejl');

  // som knappen "Brug forslagene" på siden: de foreslåede kombinationer lægges i parametrene
  let proposed = null;
  if (spec.proposeCombos) {
    proposed = TR.proposeCombos(loads0, spec.proposeCombos);
    params.combos = TR.normCombos(proposed);
  }
  const g = spec.proposeCombos ? TR.computeGeometry(params) : geom;
  const loads = spec.proposeCombos ? TR.computeLoads(g, LIB) : loads0;
  assert.deepEqual(loads.comboErrors || [], [], 'Lastkombinationerne giver fejl');

  let guid = 0;
  const xml = TR.buildStruxml(params, LIB, {
    geometry: g, loads,
    guid: () => '00000000-0000-4000-8000-' + String(++guid).padStart(12, '0'),
    timestamp: TIMESTAMP
  });

  const groups = {};
  g.members.forEach((m) => {
    const s = groups[m.group] || (groups[m.group] = { count: 0, length: 0 });
    s.count++;
    s.length += memberLength(m);
  });
  const wd = WD.compute(g, loads, TR);

  const summary = round({
    version: TR.VERSION,
    geometry: {
      info: g.info,
      warnings: g.warnings,
      braceErrors: g.braceErrors,
      members: groups,
      supports: g.supports.length,
      covers: g.covers.length
    },
    quantities: TR.quantities(g, LIB),
    loads: {
      warnings: loads.warnings,
      panels: loads.panels.length,
      totalPanelArea: loads.panels.reduce((a, p) => a + p.area, 0),
      cases: loads.cases.map((c) => ({
        key: c.key, name: c.name, type: c.type, duration: c.duration,
        loads: countBy(c.loads, 'kind'), F: c.F
      })),
      dead: loads.dead, snow: loads.snow, wind: loads.wind, press: loads.press, temp: loads.temp, walk: loads.walk,
      rot: loads.rot && {
        F: loads.rot.F, dir: loads.rot.dir, Mz: loads.rot.Mz,
        nodes: loads.rot.nodes.map((x) => ({ name: x.name, pos: x.pos, dir: x.dir, members: x.members, mz: x.mz }))
      },
      combos: (loads.combos || []).map((c) => ({
        name: c.name, type: c.type, ok: c.ok, export: c.export,
        factors: c.items.reduce((a, it) => { a[it.key] = it.gamma; return a; }, {}), F: c.F
      }))
    },
    proposedCombos: proposed,
    windDoc: wd && {
      model: wd.model, qp: wd.qp, e: wd.e, c: wd.c, cpi: wd.cpi,
      cpeA: wd.cpeA, cpeB: wd.cpeB, cpeC: wd.cpeC, cpeConst: wd.cpeConst,
      nPanels: wd.nPanels, ApTotal: wd.ApTotal,
      zones: wd.zones.map((z) => ({ key: z.key, label: z.label, cpe0: z.cpe0, cpe1: z.cpe1, w0: z.w0, w1: z.w1 })),
      dirs: wd.dirs.map((d) => ({ deg: d.deg, name: d.name, panels: d.rows.length, F: d.Fm, caseF: d.caseF }))
    },
    struxml: {
      sha256: crypto.createHash('sha256').update(xml).digest('hex'),
      lines: xml.split('\n').length,
      elements: elementCounts(xml)
    }
  });
  const ld = WD.loads.compute(g, loads, TR);
  return { summary, xml, windText: wd ? WD.text(wd) : null, loadText: ld ? WD.loads.text(ld) : null };
}

// første forskel mellem to StruXML-filer, så en fejl siger, hvor filen har ændret sig
function xmlDiff(oldXml, newXml) {
  const a = oldXml.split('\n'), b = newXml.split('\n');
  let first = -1, changed = 0;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) { changed++; if (first < 0) first = i; }
  }
  if (first < 0) return null;
  const cut = (s) => (s === undefined ? '(ingen linje)' : s.trim().slice(0, 300));
  return 'StruXML er ændret: ' + changed + ' linjer er forskellige (facit ' + a.length + ' linjer, nu ' + b.length + ').\n' +
    'Første forskel i linje ' + (first + 1) + ':\n  facit: ' + cut(a[first]) + '\n  nu:    ' + cut(b[first]);
}

const caseFiles = fs.readdirSync(CASES_DIR).filter((f) => f.endsWith('.json')).sort();
if (UPDATE) fs.mkdirSync(SNAP_DIR, { recursive: true });

for (const file of caseFiles) {
  const name = file.replace(/\.json$/, '');
  const spec = JSON.parse(fs.readFileSync(path.join(CASES_DIR, file), 'utf8'));
  const summaryPath = path.join(SNAP_DIR, name + '.json');
  const xmlPath = path.join(SNAP_DIR, name + '.struxml.gz');
  const windPath = path.join(SNAP_DIR, name + '.vind.txt');
  const loadPath = path.join(SNAP_DIR, name + '.laster.txt');

  test(name + ': ' + spec.description, () => {
    const { summary, xml, windText, loadText } = compute(spec);

    if (UPDATE) {
      fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + '\n');
      if (windText !== null) fs.writeFileSync(windPath, windText);
      else if (fs.existsSync(windPath)) fs.unlinkSync(windPath);
      if (loadText !== null) fs.writeFileSync(loadPath, loadText);
      else if (fs.existsSync(loadPath)) fs.unlinkSync(loadPath);
      // gzip-filen skrives kun om, når indholdet er ændret, så den ikke skifter uden grund
      const old = fs.existsSync(xmlPath) ? zlib.gunzipSync(fs.readFileSync(xmlPath)).toString('utf8') : null;
      if (old !== xml) fs.writeFileSync(xmlPath, zlib.gzipSync(xml, { level: 9 }));
      return;
    }

    assert.ok(fs.existsSync(summaryPath), 'Facit mangler for ' + name + '. Kør `npm run test:update`.');
    const expected = JSON.parse(fs.readFileSync(summaryPath, 'utf8'));
    const { struxml: expXml, ...expRest } = expected;
    const { struxml: gotXml, ...gotRest } = summary;
    assert.deepStrictEqual(gotRest, expRest, 'Geometri, mængder eller laster afviger fra facit');

    if (windText !== null || fs.existsSync(windPath)) {
      assert.ok(fs.existsSync(windPath), 'Facit for vinddokumentationen mangler. Kør `npm run test:update`.');
      assert.equal(windText, fs.readFileSync(windPath, 'utf8'), 'Vinddokumentationen afviger fra facit');
    }
    if (loadText !== null || fs.existsSync(loadPath)) {
      assert.ok(fs.existsSync(loadPath), 'Facit for lastdokumentationen mangler. Kør `npm run test:update`.');
      assert.equal(loadText, fs.readFileSync(loadPath, 'utf8'), 'Lastdokumentationen afviger fra facit');
    }

    const oldXml = zlib.gunzipSync(fs.readFileSync(xmlPath)).toString('utf8');
    const diff = xmlDiff(oldXml, xml);
    if (diff) assert.fail(diff);
    assert.deepStrictEqual(gotXml, expXml, 'StruXML-oversigten afviger fra facit');
  });
}

// liggende fladstål skrives som stående med stangen drejet 90°: samme stang i rummet,
// men med den stærke akse om lokal y, så FEM-Designs ståldimensionering kan regne den
test('liggende fladstål eksporteres som stående tværsnit med drejet lokal y', () => {
  const params = Object.assign({}, TR.DEFAULTS, { profEdge: 'FL|200*25', profBrace: 'FL|100*10' });
  params.combos = TR.normCombos(params.combos);
  const g = TR.computeGeometry(params);
  const xml = TR.buildStruxml(params, LIB, { geometry: g });
  assert.ok(!/name="Fladstål, liggende/.test(xml), 'Liggende fladstål må ikke stå i filen');
  assert.match(xml, /name="Fladstål, stående, 200x25"/);
  assert.match(xml, /name="Fladstål, stående, 100x10"/);
  g.members.filter((m) => m.group === 'edge').forEach((m) => {
    const bar = new RegExp('<bar name="' + m.name.replace(/\./g, '\\.') + '"[\\s\\S]*?<local-y x="([^"]+)" y="([^"]+)" z="([^"]+)"').exec(xml);
    assert.ok(bar, 'Fandt ikke ' + m.name);
    const ly = bar.slice(1).map(Number);
    const x = [0, 1, 2].map((i) => m.end[i] - m.start[i]);
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    assert.ok(Math.abs(dot(ly, m.localY)) < 1e-9, 'Lokal y skal stå vinkelret på modellens lokale y');
    assert.ok(Math.abs(dot(ly, x)) < 1e-6, 'Lokal y skal stå vinkelret på stangen');
  });
});

// udvekslingsringe, som sektionsspærene går igennem, deles ved sektionsspæret; halvdelene har charnier mod det
// gennemgående sektionsspær og samme lokale y som den udelte korde. Den inderste ring, hvor sektionsspærene ender, er udelt.
test('udvekslinger deles ved sektionsspærene med charnier', () => {
  const params = Object.assign({}, TR.DEFAULTS, { secRing: 3, covers: 'all' });
  params.combos = TR.normCombos(params.combos);
  const g = TR.computeGeometry(params);
  assert.deepEqual(g.errors, []);
  const n = params.numRadial, udv = (k) => g.members.filter((m) => m.group === 'udv' && m.ringNo === k);
  assert.equal(udv(1).length, n, 'Ring 1 ligger inden for sektionsspærene og deles ikke');
  assert.equal(udv(2).length, n, 'Ring 2 er sektionsspærenes inderste ring og deles ikke');
  [3, 4].forEach((k) => {
    const ms = udv(k);
    assert.equal(ms.length, 2 * n, 'Ring ' + k + ' deles ved sektionsspærene');
    ms.forEach((m) => {
      const atSec = m.half === 0 ? m.end : m.start;
      const sec = g.members.filter((s) => s.group === 'sec' && Math.hypot(...[0, 1, 2].map((i) => s.end[i] - atSec[i])) < 1e-9);
      assert.equal(sec.length, 1, m.name + ' skal ende, hvor et sektionsspær går igennem');
      assert.equal(m.half === 0 ? m.connEnd : m.connStart, 'hinged', m.name + ' skal have charnier mod sektionsspæret');
      assert.equal(m.half === 0 ? m.connStart : m.connEnd, params.connUdv);
    });
  });
  g.members.filter((s) => s.group === 'sec').forEach((s) => {
    if (s.seg > 0) assert.equal(s.connStart, 'rigid', 'Sektionsspæret er gennemgående');
  });
  // fladerne i et sektionsspærfelt bæres kun af den halve udveksling langs deres kant
  g.covers.filter((c) => c.half !== undefined).forEach((c) => {
    c.supports.filter((m) => m.group === 'udv' && m.half !== undefined).forEach((m) => assert.equal(m.half, c.half, c.name));
  });
  const xml = TR.buildStruxml(params, LIB, { geometry: g });
  const bar = /<bar name="UDV3\.1"[\s\S]*?<\/bar>/.exec(xml)[0];
  const conn = bar.match(/<connectivity [^>]*>/g);
  assert.equal(conn[1], '<connectivity m_x="true" m_y="true" m_z="true" r_x="true" r_y="false" r_z="false"/>');
});

// svejst T af fladstål (flange 300x25, krop 400x6 nedad) på kantringen: brugertværsnit med origo i tyngdepunktet,
// flangen mod lokal z (opad) som bibliotekets T-profiler, fremstillet som svejst og uden ekscentricitet
test('svejst T-profil på kantringen eksporteres som brugertværsnit med flangen opad', () => {
  const s = TR.findSection(LIB, 'TS|300*25+400*6');
  assert.ok(s, 'Fandt ikke det svejste T-profil');
  assert.ok(Math.abs(s.area - (0.3 * 0.025 + 0.4 * 0.006)) < 1e-12);
  const pts = TR.sectionOutline(s.xml)[0];
  const ys = pts.map((q) => q[1]);
  assert.ok(Math.abs(Math.max(...ys) - Math.min(...ys) - 0.425) < 1e-9, 'Højden skal være 425 mm');
  // tyngdepunktet i origo: flangens overside 64,0 mm over og kroppens underkant 361,0 mm under
  assert.ok(Math.abs(Math.max(...ys) - 0.064015152) < 1e-8);
  // flangen (300 bred) ligger øverst
  const wide = pts.filter((q) => Math.abs(Math.abs(q[0]) - 0.15) < 1e-9).map((q) => q[1]);
  assert.ok(Math.min(...wide) > 0, 'Flangen skal ligge over tyngdepunktet');

  const params = Object.assign({}, TR.DEFAULTS, { profEdge: 'TS|300*25+400*6' });
  params.combos = TR.normCombos(params.combos);
  const g = TR.computeGeometry(params);
  const xml = TR.buildStruxml(params, LIB, { geometry: g });
  assert.equal((xml.match(/name="Svejst T, 300x25\+400x6"/g) || []).length, 1, 'Tværsnittet skal stå én gang i filen');
  const edges = g.members.filter((m) => m.group === 'edge');
  assert.ok(edges.length > 0);
  edges.forEach((m) => {
    const bar = new RegExp('<bar name="' + m.name.replace(/\./g, '\\.') + '"[\\s\\S]*?made="([^"]+)"[\\s\\S]*?<local-y x="([^"]+)" y="([^"]+)" z="([^"]+)"[\\s\\S]*?</bar>').exec(xml);
    assert.ok(bar, 'Fandt ikke ' + m.name);
    assert.equal(bar[1], 'welded');
    const ly = bar.slice(2, 5).map(Number);
    ly.forEach((v, i) => assert.ok(Math.abs(v - m.localY[i]) < 1e-6, 'Lokal y skal være modellens'));
    // lokal z = x × y skal pege opad, så flangen ligger øverst
    const x = [0, 1, 2].map((i) => m.end[i] - m.start[i]);
    const z2 = x[0] * ly[1] - x[1] * ly[0];
    assert.ok(z2 > 0, 'Lokal z skal pege opad');
    assert.ok(!/<analytical x="(?!0")/.test(bar[0]), 'Ingen ekscentricitet');
  });
});

// svejst I af plader med forskellige flanger (overflange 300x20, krop 500x10, underflange 250x15) på radialbjælkerne:
// brugertværsnit med origo i tyngdepunktet, overflangen mod lokal z, egne mål ud over listen og fremstillet som svejst
test('svejst I-profil med egne pladestørrelser eksporteres som brugertværsnit med overflangen opad', () => {
  const key = 'IS|300*20+500*10+250*15';
  const s = TR.findSection(LIB, key);
  assert.ok(s, 'Fandt ikke det svejste I-profil');
  const A = 300 * 20 + 500 * 10 + 250 * 15;
  assert.ok(Math.abs(s.area * 1e6 - A) < 1e-6);
  assert.ok(Math.abs(s.h - 0.535) < 1e-12 && Math.abs(s.b - 0.3) < 1e-12);
  const P = TR.sectionOutline(s.xml)[0].map((q) => q.map((v) => v * 1000));
  let a = 0, Sy = 0, Sz = 0, Iy = 0;
  P.forEach((p, i) => {
    const q = P[(i + 1) % P.length], c = p[0] * q[1] - q[0] * p[1];
    a += c / 2; Sy += (p[0] + q[0]) * c / 6; Sz += (p[1] + q[1]) * c / 6;
    Iy += (p[1] * p[1] + p[1] * q[1] + q[1] * q[1]) * c / 12;
  });
  assert.ok(Math.abs(a - A) < 1e-3, 'A = ' + a);
  assert.ok(Math.abs(Sy / a) < 1e-3 && Math.abs(Sz / a) < 1e-3, 'Origo skal ligge i tyngdepunktet');
  // Iy om tyngdepunktet: håndregnet med tyngdepunktet 230,3 mm under overkanten
  const zc = (250 * 15 * 7.5 + 500 * 10 * 265 + 300 * 20 * 525) / A;
  const IyRef = 250 * 15 ** 3 / 12 + 250 * 15 * (7.5 - zc) ** 2 + 10 * 500 ** 3 / 12 + 500 * 10 * (265 - zc) ** 2 +
    300 * 20 ** 3 / 12 + 300 * 20 * (525 - zc) ** 2;
  assert.ok(Math.abs(Iy / IyRef - 1) < 1e-6, 'Iy = ' + Iy + ', forventet ' + IyRef);
  // overflangen (300 bred) ligger øverst, underflangen (250 bred) nederst
  assert.ok(Math.min(...P.filter((q) => Math.abs(Math.abs(q[0]) - 150) < 1e-6).map((q) => q[1])) > 0);
  assert.ok(Math.max(...P.filter((q) => Math.abs(Math.abs(q[0]) - 125) < 1e-6).map((q) => q[1])) < 0);
  // ugyldige mål
  assert.strictEqual(TR.findSection(LIB, 'IS|300*20+500*300+250*15'), null, 'Kroppen må ikke være bredere end flangerne');
  assert.strictEqual(TR.findSection(LIB, 'IS|300*20+500*10'), null);
  assert.strictEqual(TR.findSection(LIB, 'IS|300*0+500*10+250*15'), null);

  const params = Object.assign({}, TR.DEFAULTS, { profRadial: key });
  params.combos = TR.normCombos(params.combos);
  const g = TR.computeGeometry(params);
  const xml = TR.buildStruxml(params, LIB, { geometry: g });
  assert.equal((xml.match(/name="Svejst I, 300x20\+500x10\+250x15"/g) || []).length, 1, 'Tværsnittet skal stå én gang i filen');
  const radials = g.members.filter((m) => m.group === 'radial');
  assert.ok(radials.length > 0);
  radials.forEach((m) => {
    const bar = new RegExp('<bar name="' + m.name.replace(/\./g, '\\.') + '"[\\s\\S]*?made="([^"]+)"[\\s\\S]*?</bar>').exec(xml);
    assert.ok(bar, 'Fandt ikke ' + m.name);
    assert.equal(bar[1], 'welded');
    assert.ok(!/<analytical x="(?!0")/.test(bar[0]), 'Ingen ekscentricitet');
  });
});

// svejst C af fladstål (flanger 500x15, krop 330x10) på den midterste ringbjælke: tværsnitsværdierne skal svare til
// FEM-Designs (A = 18300 mm², Iy = 476572500 mm⁴, Iz = 474890205 mm⁴), orienteret som bibliotekets U-profiler
// med origo i tyngdepunktet, og ringen drejet 180° om stangaksen, så flangerne peger udad
test('svejst C-profil på ringbjælken har FEM-Designs tværsnitsværdier og flangerne udad', () => {
  const s = TR.findSection(LIB, 'CS|500*15+330*10');
  assert.ok(s, 'Fandt ikke det svejste C-profil');
  const P = TR.sectionOutline(s.xml)[0].map((q) => q.map((v) => v * 1000));
  let A = 0, Sy = 0, Sz = 0, Iy = 0, Iz = 0;
  P.forEach((a, i) => {
    const b = P[(i + 1) % P.length], c = a[0] * b[1] - b[0] * a[1];
    A += c / 2; Sy += (a[0] + b[0]) * c / 6; Sz += (a[1] + b[1]) * c / 6;
    Iy += (a[1] * a[1] + a[1] * b[1] + b[1] * b[1]) * c / 12;
    Iz += (a[0] * a[0] + a[0] * b[0] + b[0] * b[0]) * c / 12;
  });
  assert.ok(Math.abs(A - 18300) < 1e-6, 'A = ' + A);
  assert.ok(Math.abs(Sy / A) < 1e-6 && Math.abs(Sz / A) < 1e-6, 'Origo skal ligge i tyngdepunktet');
  assert.ok(Math.abs(Iy - 476572500) < 1, 'Iy = ' + Iy);
  assert.ok(Math.abs(Iz - 474890205) < 1, 'Iz = ' + Iz);
  // kroppen (bagsiden) ved negativ lokal y og flangerne mod +lokal y som bibliotekets U-profiler
  const xs = P.map((q) => q[0]);
  assert.ok(Math.abs(Math.min(...xs) + 205.82) < 0.01 && Math.abs(Math.max(...xs) - 294.18) < 0.01);

  const params = Object.assign({}, TR.DEFAULTS, { profRing: 'CS|500*15+330*10' });
  params.combos = TR.normCombos(params.combos);
  const g = TR.computeGeometry(params);
  const xml = TR.buildStruxml(params, LIB, { geometry: g });
  assert.equal((xml.match(/name="Svejst C, 500x15\+330x10"/g) || []).length, 1, 'Tværsnittet skal stå én gang i filen');
  const rings = g.members.filter((m) => m.group === 'ring');
  assert.ok(rings.length > 0);
  rings.forEach((m) => {
    const bar = new RegExp('<bar name="' + m.name.replace(/\./g, '\\.') + '"[\\s\\S]*?made="([^"]+)"[\\s\\S]*?<local-y x="([^"]+)" y="([^"]+)" z="([^"]+)"[\\s\\S]*?</bar>').exec(xml);
    assert.ok(bar, 'Fandt ikke ' + m.name);
    assert.equal(bar[1], 'welded');
    const ly = bar.slice(2, 5).map(Number);
    // lokal y (flangerne) peger væk fra centrum
    const mid = [0, 1].map((i) => (m.start[i] + m.end[i]) / 2);
    assert.ok(ly[0] * mid[0] + ly[1] * mid[1] > 0, 'Flangerne skal pege udad');
    assert.ok(!/<analytical x="(?!0")/.test(bar[0]), 'Ingen ekscentricitet');
  });
  // radialbjælkerne er uændrede
  const base = TR.computeGeometry(Object.assign({}, TR.DEFAULTS, { combos: TR.normCombos(TR.DEFAULTS.combos) }));
  assert.deepEqual(g.members.filter((m) => m.group !== 'ring').map((m) => m.localY),
    base.members.filter((m) => m.group !== 'ring').map((m) => m.localY));
});

test('vindgitteret skrives med knudenavnene fra FEM-Design, og den gamle form "22:S" læses stadig', () => {
  assert.equal(TR.modernBracing('23:S-22:3; 3+:2+ - 1:r; KS.4-K2.3'), 'KS.23-K3.22; K2ML.3 - KR.1; KS.4-K2.3');
  const ny = TR.computeGeometry(TR.normalizeParams(Object.assign({}, TR.DEFAULTS)));
  const gl = TR.computeGeometry(TR.normalizeParams(Object.assign({}, TR.DEFAULTS,
    { bracing: '23:S-22:3; 22:S-23:3; 22:3-23:2; 23:2-22:1; 23:1-22:2; 22:2-23:3' })));
  assert.equal(gl.params.bracing, TR.DEFAULTS.bracing);
  assert.deepEqual(gl.braceErrors, []);
  assert.deepEqual(gl.members.map((m) => m.name + m.start + m.end), ny.members.map((m) => m.name + m.start + m.end));
  assert.equal(ny.info.brace.members, 18);
  // knudenavnet står i fejlbeskeden, som i FEM-Design
  const fejl = TR.computeGeometry(TR.normalizeParams(Object.assign({}, TR.DEFAULTS, { bracing: 'ks.1-k2m.1; KSL.1-K1.2' })));
  assert.deepEqual(fejl.braceErrors, ['Vindgitter: "KSL.1" peger ud over svøbet.']);
});

test('vindgitteret kun i træk får den tilladte trykkraft som sprød grænse, og 0 er standard', () => {
  const xmlFor = (o) => {
    const params = TR.normalizeParams(Object.assign({}, TR.DEFAULTS, o));
    return TR.buildStruxml(params, LIB, { geometry: TR.computeGeometry(params) });
  };
  const limits = (xml) => (xml.match(/<limit_force value="[^"]*"\/>/g) || []);
  assert.equal(limits(xmlFor({})).length, 0);
  const nul = limits(xmlFor({ braceTensionOnly: true }));
  assert.equal(nul.length, 18 * 9);
  assert.ok(nul.every((x) => x === '<limit_force value="0"/>'));
  const fem = limits(xmlFor({ braceTensionOnly: true, braceCompLimit: '12.5' }));
  assert.equal(fem.length, 18 * 9);
  assert.ok(fem.every((x) => x === '<limit_force value="12.5"/>'));
  const neg = TR.computeGeometry(TR.normalizeParams(Object.assign({}, TR.DEFAULTS, { braceTensionOnly: true, braceCompLimit: -1 })));
  assert.deepEqual(neg.braceErrors, ['Vindgitter: den tilladte trykkraft skal være 0 eller større.']);
});

test('sne på kuppeltag følger 5.3.5: μ3 = 0,2 + 10 h/b og trekanterne i fig. 5.6 i hvert snit gennem toppen', () => {
  const p = TR.normalizeParams(Object.assign({}, TR.DEFAULTS, { asymDir: 30 }));
  const L = TR.computeLoads(TR.computeGeometry(p));
  assert.deepEqual(L.errors, []);
  const sd = L.snow.dome, R = p.tankDiameter / 2;
  const h = p.domeRadius - Math.sqrt(p.domeRadius ** 2 - R ** 2);
  assert.ok(Math.abs(sd.h - h) < 0.02, 'h er kuplens rejsning');
  assert.ok(Math.abs(sd.mu3 - (0.2 + 10 * sd.h / (2 * R))) < 1e-12);
  assert.equal(sd.ls, 2 * R);
  const Ap = L.panels.reduce((a, pp) => a + pp.areaProj, 0);
  const byKey = Object.fromEntries(L.cases.map((c) => [c.key, c]));
  const share = (k) => -byKey[k].F[2] / (L.snow.s0 * Ap);
  // over kuplens areal er middelværdien (½μ3 + μ3)/4 som i snittet, og ingen flade over toppunktet
  assert.ok(Math.abs(share('snowUniform') - 0.8) < 1e-9);
  assert.ok(Math.abs(share('snowAsym') / (0.375 * sd.mu3) - 1) < 0.02);
  assert.ok(Math.max(...byKey.snowAsym.mu) <= sd.mu3 + 1e-12);
  // fladerne langs skillelinjen har sne; profilet er kun 0 ved toppen og ved kanten
  const ad = p.asymDir * Math.PI / 180;
  const langs = L.panels.map((pp, i) => i).filter((i) => {
    const [x, y] = L.panels[i].centroid, r = Math.hypot(x, y);
    return Math.abs(x * Math.cos(ad) + y * Math.sin(ad)) < 1.5 && r > 2 && r < 0.8 * R;
  });
  assert.ok(langs.length >= 4);
  langs.forEach((i) => assert.ok(byKey.snowAsym.mu[i] > 0.2, L.panels[i].cover.name + ' har sne'));
  // læsiden (mod θ) bærer to tredjedele
  const lee = L.panels.reduce((a, pp, i) => a + ((pp.centroid[0] * Math.cos(ad) + pp.centroid[1] * Math.sin(ad) > 0) ? byKey.snowAsym.mu[i] * pp.areaProj : 0), 0);
  assert.ok(lee > 0.6 * -byKey.snowAsym.F[2] / L.snow.s0, 'mest på læsiden');
});

test('halvt tag på kuppel: μ1 = 0,8 på læsiden og μ på luvsiden (tomt felt = 0)', () => {
  const run = (o) => {
    const p = TR.normalizeParams(Object.assign({}, TR.DEFAULTS, { asymDir: 20 }, o));
    const L = TR.computeLoads(TR.computeGeometry(p));
    assert.deepEqual(L.errors, []);
    const c = L.cases.find((x) => x.key === 'snowHalf');
    const Ap = L.panels.reduce((a, pp) => a + pp.areaProj, 0);
    return { L, c, share: c ? -c.F[2] / (L.snow.s0 * Ap) : 0 };
  };
  const nul = run({});
  assert.equal(nul.c.name, 'Sne, halvt tag');
  assert.ok(Math.abs(nul.share - 0.4) < 0.01, 'halvdelen af taget med 0,8');
  assert.ok(Math.abs(nul.L.snow.dome.half.ApLee / (nul.L.snow.dome.half.ApLee + nul.L.snow.dome.half.ApWind) - 0.5) < 0.01);
  assert.ok(Math.abs(run({ snowAsymMu: '0,2' }).share - 0.5) < 0.01);
  // slås fra med feltet, og kegletaget har det ikke
  assert.ok(!run({ snowHalf: false }).L.cases.some((x) => x.key === 'snowHalf'));
  const kegle = TR.computeLoads(TR.computeGeometry(TR.normalizeParams(Object.assign({}, TR.DEFAULTS, { roofType: 'cone' }))));
  assert.ok(!kegle.cases.some((x) => x.key === 'snowHalf'));
});

test('kun lodret med valgte knuder: globale retninger og rotationer, fejl og advarsler', () => {
  // RB.1 ved 0°, 24 radialbjælker: KS.1 ved 0°, KS.7 ved 90°, KS.13 ved 180° og KS.19 ved 270°
  const geo = (o) => TR.computeGeometry(TR.normalizeParams(Object.assign({}, TR.DEFAULTS,
    { support: 'vertical', holdMode: 'nodes', rotationDeg: 0, secAxes: false }, o)));
  const g = geo({ holds: [{ nodes: 'KS.1', x: true }, { nodes: 'ks.7, KS.13', y: true }, { nodes: 'KSM.4', rx: true }] });
  assert.deepEqual(g.errors, []);
  assert.deepEqual(g.holdErrors, []);
  assert.deepEqual(g.warnings.filter((w) => /fastholdelser|fastholdt vandret/.test(w)), []);
  const by = Object.fromEntries(g.supports.map((s) => [s.node, s]));
  assert.ok(Math.abs(by['KS.7'].pos[0]) < 1e-9 && by['KS.7'].pos[1] > 0, 'KS.7 ved 90°');
  assert.ok(by['KS.1'].motions.x > 0 && by['KS.1'].motions.y === 0 && by['KS.1'].motions.z > 0);
  assert.ok(by['KS.13'].motions.x === 0 && by['KS.13'].motions.y > 0);
  assert.ok(by['KSM.4'].motions.x === 0 && by['KSM.4'].motions.y === 0 && by['KSM.4'].rotations.x > 0 && by['KSM.4'].rotations.z === 0);
  assert.ok(by['KS.2'].motions.x === 0 && by['KS.2'].motions.y === 0 && by['KS.2'].motions.z > 0);
  // globalt system ved de valgte knuder, radialt ved resten
  assert.deepEqual(by['KS.7'].localX, [1, 0, 0]);
  assert.deepEqual(by['KSM.4'].localY, [0, 1, 0]);
  assert.notDeepEqual(by['KS.2'].localX, [1, 0, 0]);
  assert.deepEqual(g.info.hold.map((h) => h.name + ' ' + h.dir), ['KS.1 X', 'KS.7 Y', 'KS.13 Y', 'KSM.4 rot X']);
  // samme tre fastholdelser som den automatiske: statisk bestemt, så svøbets udvidelse ikke lægges ind
  assert.equal(g.info.holdDeterminate, true);
  assert.equal(TR.computeLoads(g).temp.determinate, true);
  const xml = TR.buildStruxml(g.params, LIB, { geometry: g });
  assert.match(xml, /name="SS\.4">[\s\S]*?<rotations x_neg="10000000000"/);

  // en rotation om den lodrette akse låser også drejningen, men gør det statisk ubestemt
  const gz = geo({ holds: [{ nodes: 'KS.1', x: true, rz: true }, { nodes: 'KS.7 KS.13', y: true }] });
  assert.ok(!gz.warnings.some((w) => /fastholdelser/.test(w)));
  assert.equal(gz.info.holdDeterminate, false);
  // X og Y uden mere kan dreje; X ved 0° og 180° på samme linje kan forskydes og dreje
  assert.ok(geo({ holds: [{ nodes: 'KS.1', x: true }, { nodes: 'KS.7', y: true }] }).warnings.some((w) => /kan dreje om den lodrette akse/.test(w)));
  assert.ok(geo({ holds: [{ nodes: 'KS.1 KS.13', x: true }] }).warnings.some((w) => /kan forskydes eller dreje/.test(w)));
  assert.ok(geo({ holds: [] }).warnings.some((w) => /Ingen understøtninger er fastholdt vandret/.test(w)));
  // X og Y ved fire knuder: statisk ubestemt, så svøbets udvidelse lægges ind som flytning i X og Y
  const g4 = geo({ holds: [{ nodes: 'KS.1; KS.7; KS.13; KS.19', x: true, y: true }, { nodes: 'KS.4', x: true, y: true }] });
  assert.equal(g4.info.holdDeterminate, false);
  const L4 = TR.computeLoads(g4), tc = L4.cases.find((c) => c.key === 'temp');
  assert.equal(L4.temp.motions, 5);
  const mv = tc.loads.filter((l) => l.kind === 'motion');
  assert.equal(mv.length, 6);   // én ved hver af de fire ved akserne, to ved KS.4 (45°)
  const at4 = mv.filter((l) => Math.abs(l.pos[0] - by['KS.4'].pos[0]) < 1e-9 && Math.abs(l.pos[1] - by['KS.4'].pos[1]) < 1e-9);
  assert.equal(at4.length, 2);
  assert.ok(Math.abs(Math.hypot(at4[0].val, at4[1].val) - L4.temp.u) < 1e-12, 'samlet flytning = svøbets radiale udvidelse');

  // ukendte knuder og rækker uden retning er fejl, som stopper eksporten
  const bad = geo({ holds: [{ nodes: 'KS.99', x: true }, { nodes: 'KS.2' }, { nodes: '', y: true }] });
  assert.equal(bad.holdErrors.length, 3);
  assert.throws(() => TR.buildStruxml(bad.params, LIB, { geometry: bad }), /KS\.99/);
  assert.equal(geo({ secOn: false, holds: [{ nodes: 'KSM.1', x: true }] }).holdErrors.length, 1);

  // automatisk er uændret, og listen bruges kun ved holdMode 'nodes'
  const auto = geo({ holdMode: 'auto', holds: [{ nodes: 'KS.99', x: true }] });
  assert.deepEqual(auto.holdErrors, []);
  assert.equal(auto.info.hold.length, 3);
  assert.equal(auto.info.holdDeterminate, true);
});

// rotationsstivhed: vandrette punktlaster langs udvekslingerne, med i filen men aldrig i lastkombinationerne
test('rotationsstivhed ligger langs udvekslingen og er kun med i sin egen lastkombination', () => {
  const run = (o) => {
    const params = Object.assign({}, TR.DEFAULTS, { rotTestOn: true }, o);
    params.combos = TR.normCombos(params.combos);
    const g = TR.computeGeometry(params);
    return { params, g, L: TR.computeLoads(g) };
  };
  const tan = (pos) => { const r = Math.hypot(pos[0], pos[1]); return [-pos[1] / r, pos[0] / r, 0]; };
  const close = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-9);

  // tangentielt: vinkelret på radius, midt mellem de to udvekslinger ved radialbjælken
  const { L: Lm } = run({ rotTestNodes: 'K2.1, K2.13', rotTestF: 10 });
  assert.deepEqual(Lm.errors, []);
  const cm = Lm.cases.find((c) => c.key === 'rotTest');
  assert.equal(cm.name, 'Rotationsstivhed');
  assert.equal(cm.loads.length, 2);
  cm.loads.forEach((l) => { assert.equal(l.kind, 'point'); assert.ok(close(l.dir, tan(l.pos))); assert.equal(l.val, 10); });
  assert.ok(cm.Fh < 1e-9, 'modstående knuder giver et rent moment');
  assert.ok(Math.abs(Lm.rot.Mz - 2 * 10 * Math.hypot(cm.loads[0].pos[0], cm.loads[0].pos[1])) < 1e-9);

  // langs bjælken mod og med uret: præcis langs den ene udveksling; negativ kraft vender retningen
  const one = (dir, F) => run({ rotTestNodes: 'K2.1', rotTestDir: dir, rotTestF: F }).L.rot.nodes[0];
  const ccw = one('ccw', 10), cw = one('cw', 10), neg = one('ccw', -10);
  assert.deepEqual(ccw.members, ['UDV2.1']);
  assert.deepEqual(cw.members, ['UDV2.24']);
  assert.ok(!close(ccw.dir, cw.dir));
  assert.ok(close(neg.dir, ccw.dir.map((v) => -v)));
  assert.ok(neg.mz < 0 && ccw.mz > 0);
  // midt på en udveksling er der kun én bjælke
  const mid = run({ rotTestNodes: 'K2M.1', rotTestDir: 'mean' }).L.rot.nodes[0];
  assert.deepEqual(mid.members, ['UDV2.1']);

  // forslag og egne kombinationer tager den ikke med; en faktor for den giver en advarsel
  const { params, g, L } = run({ rotTestNodes: 'K2.1', combos: [{ name: 'K1', type: 'ultimate_ordinary', f: { dead: '1', rotTest: '1,5' } }] });
  assert.ok(!TR.proposeCombos(L, {}).some((c) => 'rotTest' in c.f));
  assert.deepEqual(L.combos[0].items.map((it) => it.key), ['dead']);
  assert.ok(L.warnings.some((w) => /"Rotationsstivhed", som ikke kommer med i de almindelige/.test(w)));
  const xml = TR.buildStruxml(params, LIB, { geometry: g, loads: L });
  const lc = /<load_case type="static" duration_class="[^"]+" guid="([^"]+)"[^>]*name="Rotationsstivhed"/.exec(xml);
  assert.ok(lc, 'lasttilfældet står i filen');
  assert.equal((xml.match(new RegExp('<point_load load_case="' + lc[1] + '"', 'g')) || []).length, 1);
  // kun i sin egen kombination: faktor 1, anvendelse, karakteristisk
  const combosXml = xml.match(/<load_combination [\s\S]*?<\/load_combination>/g);
  const own = combosXml.filter((c) => c.includes(lc[1]));
  assert.equal(own.length, 1);
  assert.match(own[0], /name="Rotationsstivhed" type="serviceability_characteristic"/);
  assert.equal((own[0].match(/<load_case /g) || []).length, 1);
  assert.match(own[0], /gamma="1"/);
  // uden fluebenet er den ikke i nogen kombination
  const off = run({ rotTestNodes: 'K2.1', rotTestCombo: false });
  const xmlOff = TR.buildStruxml(off.params, LIB, { geometry: off.g, loads: off.L });
  const lcOff = /<load_case [^>]*guid="([^"]+)"[^>]*name="Rotationsstivhed"/.exec(xmlOff)[1];
  assert.ok(!(xmlOff.match(/<load_combination [\s\S]*?<\/load_combination>/g) || []).some((c) => c.includes(lcOff)));
  // en egen kombination med samme navn vinder, og der kommer en advarsel
  const clash = run({ rotTestNodes: 'K2.1', combos: [{ name: 'rotationsstivhed', type: 'ultimate_ordinary', f: { dead: '1' } }] }).L;
  assert.equal(clash.combos.filter((c) => c.auto).length, 0);
  assert.ok(clash.warnings.some((w) => /får ikke sin egen/.test(w)));

  // knuder uden udveksling og ukendte navne er fejl
  assert.equal(run({ rotTestNodes: 'K1L.1, KX.1' }).L.errors.length, 2);
  // ingen knuder: tomt lasttilfælde, så knuderne kan vælges i planen
  const empty = run({ rotTestNodes: '' }).L;
  assert.deepEqual(empty.errors, []);
  assert.equal(empty.cases.find((c) => c.key === 'rotTest').loads.length, 0);
});

// søjle- og kipningslængder: β for hvert stykke, eller med »hele« omregnet fra hele bjælkens længde til stykket
test('søjle- og kipningslængder skrives som buckling_data på radialbjælker og sektionsspær', () => {
  const params = Object.assign({}, TR.DEFAULTS, {
    bkRadialStiffFull: true, bkRadialWeak: '0,5', bkSecTop: 0.7, bkSecTopFull: true
  });
  params.combos = TR.normCombos(params.combos);
  const g = TR.computeGeometry(params);
  assert.deepEqual(g.errors, []);
  const len = (m) => Math.hypot(m.end[0] - m.start[0], m.end[1] - m.start[1], m.end[2] - m.start[2]);
  const rb = g.members.filter((m) => m.group === 'radial' && m.index === 0);
  const sek = g.members.filter((m) => m.group === 'sec' && m.index === 0);
  assert.ok(rb.length > 1 && sek.length > 1, 'standardtaget har delte radialbjælker og sektionsspær');
  const rbFull = rb.reduce((a, m) => a + len(m), 0), sekFull = sek.reduce((a, m) => a + len(m), 0);
  rb.forEach((m) => {
    const b = TR.bucklingBetas(g.params, m);
    assert.ok(Math.abs(b[0] * len(m) - rbFull) < 1e-9, m.name + ': søjlelængden om stærk akse er hele bjælken');
    assert.deepEqual(b.slice(1), [0.5, 1, 1]);
  });
  sek.forEach((m) => {
    const b = TR.bucklingBetas(g.params, m);
    assert.ok(Math.abs(b[2] * len(m) - 0.7 * sekFull) < 1e-9, m.name + ': kipningslængden er 0,7 gange hele sektionsspæret');
    assert.deepEqual([b[0], b[1], b[3]], [1, 1, 1]);
  });
  // kun radialbjælker og sektionsspær får knæklængder
  g.members.filter((m) => m.group !== 'radial' && m.group !== 'sec').forEach((m) => assert.equal(TR.bucklingBetas(g.params, m), null));

  const xml = TR.buildStruxml(params, LIB, { geometry: g });
  const bars = xml.split('<bar ').slice(1);
  const rb11 = bars.find((b) => b.startsWith('name="RB1.1"'));
  assert.match(rb11, /<buckling_length type="flexural_stiff" beta="[\d.]+" sway="false">\s*<position start="0" end="1"\/>/);
  assert.match(rb11, /<buckling_length type="flexural_weak" beta="0.5" sway="false">/);
  assert.match(rb11, /<buckling_length type="pressured_flange" beta="1" load_position="top" continously_restrained="false">/);
  assert.match(rb11, /<buckling_length type="pressured_bottom_flange" beta="1" load_position="top" continously_restrained="false">/);
  // buckling_data ligger mellem eccentricity og end i bar_part
  assert.match(rb11, /<\/eccentricity>\s*<buckling_data>[\s\S]*<\/buckling_data>\s*<end\/>\s*<\/bar_part>/);
  assert.ok(!bars.find((b) => b.startsWith('name="RING.1"')).includes('buckling_data'));

  // β uden for FEM-Designs interval giver en fejl
  const bad = TR.computeGeometry(Object.assign({}, params, { bkRadialWeak: 0 }));
  assert.ok(bad.errors.some((e) => /Søjle, svag akse for radialbjælkerne/.test(e)));
});

// kipningen kan skrives som kipningslængde i meter: β = L_cr / stykkets længde, uafhængigt af »Hele«
test('kipningslængde i meter for over- og underflange', () => {
  const params = Object.assign({}, TR.DEFAULTS, {
    bkRadialTop: '2,79', bkRadialTopUnit: 'm', bkRadialTopFull: true, bkRadialBottom: 8.9, bkRadialBottomUnit: 'm',
    bkSecBottom: 3, bkSecBottomUnit: 'm'
  });
  params.combos = TR.normCombos(params.combos);
  const g = TR.computeGeometry(params);
  assert.deepEqual(g.errors, []);
  const len = (m) => Math.hypot(m.end[0] - m.start[0], m.end[1] - m.start[1], m.end[2] - m.start[2]);
  g.members.filter((m) => m.group === 'radial' && m.index === 0).forEach((m) => {
    const b = TR.bucklingBetas(g.params, m);
    assert.ok(Math.abs(b[2] * len(m) - 2.79) < 1e-9, m.name + ': overflange');
    assert.ok(Math.abs(b[3] * len(m) - 8.9) < 1e-9, m.name + ': underflange');
    assert.deepEqual(b.slice(0, 2), [1, 1]);
  });
  g.members.filter((m) => m.group === 'sec' && m.index === 0).forEach((m) => {
    const b = TR.bucklingBetas(g.params, m);
    assert.equal(b[2], 1);
    assert.ok(Math.abs(b[3] * len(m) - 3) < 1e-9);
  });
  const xml = TR.buildStruxml(params, LIB, { geometry: g });
  const rb11 = xml.split('<bar ').find((b) => b.startsWith('name="RB1.1"'));
  const m11 = g.members.find((m) => m.name === 'RB1.1');
  assert.match(rb11, new RegExp('type="pressured_flange" beta="' + (Math.round(2.79 / len(m11) * 1e6) / 1e6).toString().slice(0, 6)));
  // ukendt enhed læses som β, og en længde på 0 er en fejl
  assert.equal(TR.normalizeParams({ bkRadialTopUnit: 'x' }).bkRadialTopUnit, 'beta');
  const bad = TR.computeGeometry(Object.assign({}, params, { bkRadialTop: 0 }));
  assert.ok(bad.errors.some((e) => /kipningslængden skal være større end 0 m/.test(e)));
  // en lang kipningslængde er tilladt, selv om den er over 100 som β
  assert.deepEqual(TR.computeGeometry(Object.assign({}, params, { bkRadialTop: 150 })).errors, []);
});

// FEM-Design kræver plane lastfordelingsflader, og en bærende bjælke, der ikke ligger i fladens plan, tæller ikke med
// ("The cover is imported, but it lacks supporting structures"). Det gælder også det inderste sektionsspærfelt, hvor
// radialbjælken og sektionsspæret ikke ligger i samme plan.
test('lastfordelingsfladerne er plane, og deres bærende bjælker ligger i fladens plan', () => {
  const sub = (a, b) => a.map((v, i) => v - b[i]);
  const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  [{}, { roofType: 'cone', slopeMode: 'ratio', slopeValue: 5 }, { roofType: 'flat' }, { secRing: 3, covers: 'all' }, { secRing: 1 }].forEach((extra) => {
    const params = Object.assign({}, TR.DEFAULTS, extra);
    params.combos = TR.normCombos(params.combos);
    const g = TR.computeGeometry(params);
    assert.deepEqual(g.errors, []);
    g.covers.forEach((c) => {
      const Q = c.points, n0 = cross(sub(Q[1], Q[0]), sub(Q[2], Q[0])), n = n0.map((v) => v / Math.sqrt(dot(n0, n0)));
      const off = (q) => Math.abs(dot(sub(q, Q[0]), n));
      Q.forEach((q) => assert.ok(off(q) < 1e-6, c.name + ' skal være plan (' + JSON.stringify(extra) + ')'));
      assert.ok(c.supports.length > 0, c.name + ' skal have en bærende bjælke');
      c.supports.forEach((m) => assert.ok(off(m.start) < 1e-6 && off(m.end) < 1e-6,
        m.name + ' skal ligge i planet for ' + c.name + ' (' + JSON.stringify(extra) + ')'));
    });
  });
});

// i det inderste sektionsspærfelt ligger delelinjens inderste hjørner set oppefra præcis midt på udvekslingskorden,
// så der hverken er revne eller overlap mellem fladerne i plan (kun et par cm lodret forskel)
test('delte flader i sektionsspærfeltet slutter tæt set oppefra', () => {
  const params = Object.assign({}, TR.DEFAULTS);
  params.combos = TR.normCombos(params.combos);
  const g = TR.computeGeometry(params);
  const jSec = g.covers.filter((c) => c.part !== undefined).reduce((m, c) => Math.min(m, c.interval), Infinity);
  for (let i = 0; i < params.numRadial; i++) {
    const cs = g.covers.filter((c) => c.bay === i && c.interval === jSec);
    assert.equal(cs.length, 4);
    const A = cs[0].points[0], B0 = cs[1].points[3], E = cs[3].points[3];
    [[cs[0].points[3], cs[1].points[0], A, B0], [cs[2].points[3], cs[3].points[0], B0, E]].forEach(([p, q, a, b]) => {
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      assert.ok(Math.hypot(p[0] - m[0], p[1] - m[1]) < 1e-9 && Math.hypot(q[0] - m[0], q[1] - m[1]) < 1e-9, 'Fag ' + (i + 1));
      assert.ok(Math.abs(p[2] - q[2]) < 0.05, 'Lodret forskel under 5 cm');
    });
  }
});

// fladerne mellem radialbjælkerne bærer i én retning parallelt med udvekslingerne (load_bearing_direction), som
// ligger i fladens plan; centerpladen og fladestørrelse "alle" bærer i begge retninger
test('envejs bæreretning på fladerne mellem radialbjælkerne', () => {
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const sub = (a, b) => a.map((v, i) => v - b[i]);
  const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const params = Object.assign({}, TR.DEFAULTS);
  params.combos = TR.normCombos(params.combos);
  const g = TR.computeGeometry(params);
  g.covers.forEach((c) => {
    if (c.center) { assert.equal(c.loadDir, undefined); return; }
    assert.ok(c.loadDir, c.name);
    const n = cross(sub(c.points[1], c.points[0]), sub(c.points[2], c.points[0]));
    assert.ok(Math.abs(dot(c.loadDir, n)) < 1e-9 * Math.sqrt(dot(n, n)), c.name + ' retningen ligger i fladens plan');
    assert.ok(Math.abs(Math.sqrt(dot(c.loadDir, c.loadDir)) - 1) < 1e-12);
    // næsten vinkelret på den bærende radialbjælke eller sektionsspæret (højst en halv fagvinkel skæv)
    const m = c.supports[0], e = sub(m.end, m.start);
    assert.ok(Math.abs(dot(c.loadDir, e)) / Math.sqrt(dot(e, e)) < Math.sin(Math.PI / params.numRadial) + 1e-9, c.name);
  });
  const xml = TR.buildStruxml(params, LIB, { geometry: g });
  assert.equal((xml.match(/<load_bearing_direction /g) || []).length, g.covers.length - 1);
  // FEM-Design afviser filen, medmindre retningen står først i cover (før region), som i StruSofts femdesign-api
  assert.equal((xml.match(/<cover [^>]*>\s*<load_bearing_direction [^>]*\/>\s*<region>/g) || []).length, g.covers.length - 1);
  [{ covers: 'all' }, { coverOneWay: false }].forEach((extra) => {
    const p2 = Object.assign({}, params, extra);
    const g2 = TR.computeGeometry(p2);
    assert.ok(g2.covers.every((c) => !c.loadDir), JSON.stringify(extra));
    assert.ok(!/<load_bearing_direction /.test(TR.buildStruxml(p2, LIB, { geometry: g2 })));
  });
});

test('buede radialbjælker på kuppeltag skrives som én buet stang pr. bjælke', () => {
  const params = Object.assign({}, TR.DEFAULTS, {
    radialArc: true, walkOn: true, kipOn: true, kipQ: 1, tempOn: true, resultPoints: true,
    bkRadialStiffFull: true, bkRadialTopUnit: 'm', bkRadialTop: 4
  });
  params.combos = TR.normCombos(params.combos);
  const g = TR.computeGeometry(params);
  assert.deepEqual(g.errors, []);
  assert.equal(g.info.radialArc, true);
  const rb = g.members.filter((m) => m.group === 'radial' && m.index === 0);
  assert.ok(rb.length > 1 && rb.every((m) => m.arcBar === 'RB.1' && m.arc), 'stykkerne hører til den buede RB.1');
  // stykkernes ender ligger på buen
  const a = rb[0].arc;
  rb.forEach((m) => [m.start, m.end].forEach((q) => {
    assert.ok(Math.abs(Math.hypot(q[0] - a.c[0], q[1] - a.c[1], q[2] - a.c[2]) - a.r) < 1e-9);
  }));
  const chord = (m) => Math.hypot(m.end[0] - m.start[0], m.end[1] - m.start[1], m.end[2] - m.start[2]);
  const arcLen = rb.reduce((s, m) => s + 2 * a.r * Math.asin(chord(m) / (2 * a.r)), 0);
  assert.ok(Math.abs(rb[0].fullLength - arcLen) < 1e-9, 'hele længden er buelængden');

  const xml = TR.buildStruxml(params, LIB, { geometry: g });
  const bars = xml.split('<bar ').slice(1);
  const rbBars = bars.filter((b) => /^name="RB/.test(b));
  assert.equal(rbBars.length, params.numRadial, 'én stang pr. radialbjælke');
  const rb1 = rbBars.find((b) => b.startsWith('name="RB.1"'));
  const cm = /<curve type="arc" radius="([^"]+)" start_angle="([^"]+)" end_angle="([^"]+)"><point x="([^"]+)" y="([^"]+)" z="([^"]+)"\/><normal [^>]+\/><x_axis x="([^"]+)" y="([^"]+)" z="([^"]+)"\/><\/curve>/.exec(rb1);
  assert.ok(cm, 'RB.1 er en bue');
  const [r, t0, t1, cx, cy, cz, xx, xy] = cm.slice(1).map(Number);
  // vinklen måles fra x-aksen mod −z: start ved ringbjælken og slut ved svøbet
  const at = (t) => [cx + r * Math.cos(t) * xx, cy + r * Math.cos(t) * xy, cz - r * Math.sin(t)];
  const close = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 1e-6;
  assert.ok(t1 > t0);
  assert.ok(close(at(t0), rb[0].start) && close(at(t1), rb[rb.length - 1].end));
  // stærk akse over hele buen, kipning 4 m, svag akse β = 1 pr. stykke omregnet efter det længste stykke
  const longest = Math.max(...rb.map((m) => 2 * a.r * Math.asin(chord(m) / (2 * a.r))));
  const beta = (type) => Number(new RegExp('type="' + type + '" beta="([^"]+)"').exec(rb1)[1]);
  assert.equal(beta('flexural_stiff'), 1);
  assert.ok(Math.abs(beta('pressured_flange') - 4 / arcLen) < 1e-8);
  assert.ok(Math.abs(beta('flexural_weak') - longest / arcLen) < 1e-8);
  // fladerne, resultatpunkterne og filteret peger på den buede stang
  const partGuid = /<bar_part guid="([^"]+)"/.exec(rb1)[1];
  assert.ok(rb.every((m) => m.partGuid === partGuid));
  assert.ok(!bars.some((b) => b.startsWith('name="RB1.')));
  // gangbro, kipningslast og temperatur på radialbjælkerne er buede linjelaster
  assert.ok(/<line_load [^>]+>\s*<edge type="arc"/.test(xml));
  assert.ok(/<line_temperature_variation_load [^>]+>\s*<edge type="arc"/.test(xml));
  // kipningslasten på RB.1 er buet; lige linjelaster findes kun på de lige sektionsspær (fladelasterne)
  const kipCase = /<load_case type="[^"]*" duration_class="[^"]*" guid="([^"]+)"[^>]*name="Kipning"/.exec(xml)[1];
  const kipLoads = xml.split('<line_load ').slice(1).filter((b) => b.startsWith('load_case="' + kipCase + '"'));
  assert.ok(kipLoads.length > 0 && kipLoads.every((b) => /<edge type="arc"/.test(b)));

  // standard: lige stykker som før, og buen virker kun på kuppeltag
  const g0 = TR.computeGeometry(Object.assign({}, TR.DEFAULTS));
  assert.ok(g0.members.every((m) => !m.arc));
  const cone = TR.computeGeometry(Object.assign({}, TR.DEFAULTS, { radialArc: true, roofType: 'cone', secOn: false }));
  assert.deepEqual(cone.errors, []);
  assert.ok(cone.members.every((m) => !m.arc));
});

test('buede radialbjælker: fladelasterne ved bjælkerne skrives som linjelaster med samme kraft', () => {
  const params = Object.assign({}, TR.DEFAULTS, { radialArc: true, walkOn: false });
  params.combos = TR.normCombos(params.combos);
  const g = TR.computeGeometry(params);
  const L = TR.computeLoads(g);
  const lines = TR.arcCoverLineLoads(g, L);
  const arcCover = (c) => c.supports.some((m) => m.arc);
  const nArc = g.covers.filter(arcCover).length;
  assert.ok(nArc > 0 && nArc < g.covers.length);
  L.cases.forEach((cs, ci) => {
    const exp = [0, 0, 0], got = [0, 0, 0];
    cs.loads.forEach((Ld) => {
      if (Ld.kind !== 'surface' || !arcCover(Ld.panel.cover)) return;
      const pp = Ld.panel, nd = Math.abs(pp.normal[0] * Ld.dir[0] + pp.normal[1] * Ld.dir[1] + pp.normal[2] * Ld.dir[2]);
      const amt = Ld.val * pp.area * (Ld.projected ? nd : 1);
      for (let k = 0; k < 3; k++) exp[k] += Ld.dir[k] * amt;
    });
    lines[ci].forEach((l) => {
      const len = TR.memberLength({ arc: l.member.arc, start: l.a, end: l.b });
      for (let k = 0; k < 3; k++) got[k] += l.dir[k] * (l.vals[0] + l.vals[1]) / 2 * len;
    });
    const mag = Math.hypot(...exp);
    assert.ok(Math.hypot(got[0] - exp[0], got[1] - exp[1], got[2] - exp[2]) <= 1e-6 * Math.max(1, mag), cs.name + ': samme kraft');
  });
  // filen har kun de flader, der ikke bæres af en buet bjælke, og ingen fladelast på de øvrige
  const xml = TR.buildStruxml(params, LIB, { geometry: g, loads: L });
  assert.equal((xml.match(/<cover /g) || []).length, g.covers.length - nArc);
  assert.ok(/<line_load [^>]+>\s*<edge type="arc"/.test(xml));
  // en flade mellem to radialbjælker deler jævn egenlast ligeligt mellem dem
  const dead = L.cases.findIndex((c) => c.key === 'dead');
  const c0 = g.covers.find((c) => c.interval === 0);
  const rb = c0.supports[0];
  const onRb = lines[dead].filter((l) => l.member === rb).reduce((s, l) => s - l.dir[2] * (l.vals[0] + l.vals[1]) / 2 * TR.memberLength({ arc: rb.arc, start: l.a, end: l.b }), 0);
  const both = L.cases[dead].loads.filter((Ld) => Ld.kind === 'surface' && Ld.panel.cover.supports.includes(rb)).reduce((s, Ld) => s + Ld.val * Ld.panel.area / 2, 0);
  assert.ok(Math.abs(onRb - both) < 1e-6 * both);
});

test('løft: flere løftepunkter, valgte knuder og understøtninger langs kantbjælken', () => {
  // 24 radialbjælker med sektionsspær, RB.1 ved 0°
  const geo = (o) => TR.computeGeometry(TR.normalizeParams(Object.assign({}, TR.DEFAULTS,
    { liftOn: true, liftShellH: 0, rotationDeg: 0, secAxes: false }, o)));
  const lifts = (g) => g.supports.filter((s) => s.lift).map((s) => s.node);

  // jævnt fordelt: standard er fire fra KS.1, og antallet kan ændres, når det går op i antallet af radialbjælker
  assert.deepEqual(lifts(geo({})), ['KS.1', 'KS.7', 'KS.13', 'KS.19']);
  assert.deepEqual(lifts(geo({ liftCount: 6, liftNode: 'KSM.2' })), ['KSM.2', 'KSM.6', 'KSM.10', 'KSM.14', 'KSM.18', 'KSM.22']);
  assert.ok(geo({ liftCount: 5 }).errors.some((e) => /deleligt med antallet af løftepunkter/.test(e)));
  assert.ok(geo({ liftCount: 1 }).errors.some((e) => /mellem 2 og 24/.test(e)));

  // valgte knuder
  const gn = geo({ liftPoints: 'nodes', liftNodes: 'ks.2; KSM.9 KS.17' });
  assert.deepEqual(gn.errors, []);
  assert.deepEqual(lifts(gn), ['KS.2', 'KSM.9', 'KS.17']);
  assert.deepEqual(gn.info.lift.nodes, ['KS.2', 'KSM.9', 'KS.17']);
  assert.ok(geo({ liftPoints: 'nodes', liftNodes: 'KS.1' }).errors.some((e) => /mindst to løftepunkter/.test(e)));
  assert.ok(geo({ liftPoints: 'nodes', liftNodes: 'KS.1, KS.1, KS.9' }).errors.some((e) => /flere gange/.test(e)));
  assert.ok(geo({ liftPoints: 'nodes', liftNodes: 'KS.1, RB.3' }).errors.some((e) => /"RB\.3" er ikke en knude/.test(e)));

  // kun lodret i løftepunkterne, og radialt i alle knuder langs kantbjælken, også løftepunkterne
  const g = geo({ liftSupport: 'zOnly', liftHolds: [{ nodes: 'alle', r: true }, { nodes: 'KS.4, KS.16', t: true, k: '2500' }, { nodes: 'KS.7', t: true, rz: true }] });
  assert.deepEqual(g.errors, []);
  const by = Object.fromEntries(g.supports.map((s) => [s.node, s]));
  assert.equal(g.supports.length, 48, 'fire løftepunkter og 44 understøtninger langs kantbjælken');
  assert.ok(by['KS.1'].lift && by['KS.1'].motions.z > 0 && by['KS.1'].motions.x === 1e10 && by['KS.1'].motions.y === 0, '»alle« giver også løftepunkterne radial fastholdelse');
  assert.ok(by['KS.1'].local && Math.abs(by['KS.1'].localX[0] - 1) < 1e-9, 'radialt lokalsystem i løftepunktet');
  assert.ok(by['KS.7'].lift && by['KS.7'].motions.y === 1e10 && by['KS.7'].rotations.z === 1e10 && by['KS.7'].motions.x === 1e10, 'rækkerne lægges i løftepunktet');
  assert.ok(by['KS.2'].liftExtra && by['KS.2'].motions.x === 1e10 && by['KS.2'].motions.y === 0 && by['KS.2'].motions.z === 0, 'kun radialt, lodret fri');
  assert.ok(by['KS.4'].motions.x === 1e10 && by['KS.4'].motions.y === 2500, 'radialt stiv og tangentiel fjeder');
  assert.ok(by['KSM.3'].liftExtra && Math.abs(by['KSM.3'].localX[0] - Math.cos(Math.PI * 2.5 * 2 / 24)) < 1e-9, 'radialt lokalsystem');
  assert.ok(!g.warnings.some((w) => /^Løft:/.test(w)));
  const xml = TR.buildStruxml(g.params, LIB, { geometry: g });
  assert.match(xml, /name="LU\.1">[\s\S]*?<motions x_neg="10000000000" x_pos="10000000000" y_neg="0" y_pos="0" z_neg="0" z_pos="0"\/>/);
  assert.equal((xml.match(/<point_support /g) || []).length, 48);

  // kun radialt holder ikke taget mod drejning; kun lodret uden mere holder det slet ikke vandret
  assert.ok(geo({ liftSupport: 'zOnly', liftHolds: [{ nodes: 'alle', r: true }] }).warnings.some((w) => /kan stadig forskydes eller dreje/.test(w)));
  assert.ok(geo({ liftSupport: 'zOnly' }).warnings.some((w) => /ingen understøtninger holder taget vandret/.test(w)));
  // to løftepunkter uden andre lodrette understøtninger kan vælte
  assert.ok(geo({ liftPoints: 'nodes', liftNodes: 'KS.1, KS.13' }).warnings.some((w) => /kan vælte/.test(w)));
  assert.ok(!geo({ liftPoints: 'nodes', liftNodes: 'KS.1, KS.13', liftHolds: [{ nodes: 'KS.7, KS.19', z: true }] }).warnings.some((w) => /kan vælte/.test(w)));

  // fejl i rækkerne
  const bad = geo({ liftHolds: [{ nodes: 'KS.99', r: true }, { nodes: 'KS.2' }, { nodes: '', t: true }, { nodes: 'KS.3', r: true, k: '-1' }] });
  assert.equal(bad.liftHoldErrors.length, 4);
  assert.ok(bad.errors.length >= 4);
  // jævnt fordelt: 48 knuder langs kantbjælken med sektionsspær, 8 understøtninger hver 6. knude fra KSM.1, løftepunkterne springes over
  const ge = geo({ liftSupport: 'zOnly', liftHolds: [{ even: true, count: 8, start: 'KSM.1', r: true }, { even: true, count: '12', start: 'KS.1', t: true }] });
  assert.deepEqual(ge.errors, []);
  assert.deepEqual(ge.info.lift.extra, ['KSM.1', 'KSM.4', 'KSM.7', 'KSM.10', 'KSM.13', 'KSM.16', 'KSM.19', 'KSM.22', 'KS.3', 'KS.5', 'KS.9', 'KS.11', 'KS.15', 'KS.17', 'KS.21', 'KS.23']);
  const be = Object.fromEntries(ge.supports.map((s) => [s.node, s]));
  assert.ok(be['KSM.4'].motions.x === 1e10 && be['KSM.4'].motions.y === 0);
  assert.ok(be['KS.7'].lift && be['KS.7'].motions.y === 1e10, 'tangentielt i løftepunktet KS.7');
  assert.ok(geo({ liftHolds: [{ even: true, count: 5, r: true }] }).liftHoldErrors[0].includes('gå op i'));
  assert.ok(geo({ secOn: false, liftHolds: [{ even: true, count: 6, start: 'KSM.1', r: true }] }).liftHoldErrors[0].includes('første knude'));
  assert.deepEqual(geo({ secOn: false, liftHolds: [{ even: true, count: 6, r: true }] }).info.lift.extra, ['KS.5', 'KS.9', 'KS.17', 'KS.21']);

  // listen bruges kun i løftet
  const off = TR.computeGeometry(TR.normalizeParams(Object.assign({}, TR.DEFAULTS, { liftHolds: [{ nodes: 'alle', r: true }] })));
  assert.ok(!off.supports.some((s) => s.liftExtra));
});

test('løft: svøbpladens højde er selve pladen under flangen, også i profilmodellen', () => {
  const p = TR.normalizeParams(Object.assign({}, TR.DEFAULTS, { liftOn: true, liftShellH: 1200, liftShellT: 10 }));
  const g = TR.computeGeometry(p);
  assert.deepEqual(g.errors, []);
  const kb = TR.findSection(LIB, g.info.lift.edgeProfile), base = TR.findSection(LIB, p.profEdge);
  const sp = TR.normalizeParams(Object.assign({}, p, { liftEdgeModel: 'shell' }));
  const D = TR.edgeShellPlates(LIB, TR.computeGeometry(sp)).dims;
  // flangen og pladen: højden tf + H, arealet omtrent flangen plus pladen (kroppen er væk)
  assert.ok(Math.abs(kb.h - (D.tf + 1.2)) < 1e-9);
  assert.ok(Math.abs(kb.area - (base.area - D.tw * (base.h - D.tf) + 1.2 * 0.01)) < 0.02 * kb.area);
  // skalmodellen: underkanten ligger H under flangens underside
  assert.ok(Math.abs(D.zBot + D.tf / 2 + 1.2) < 1e-12 && Math.abs(D.hs - (1.2 + D.tf / 2)) < 1e-12);
});

test('løft: kantbjælken som stålskaller', () => {
  const geo = (o) => TR.computeGeometry(TR.normalizeParams(Object.assign({}, TR.DEFAULTS,
    { liftOn: true, liftEdgeModel: 'shell', liftShellH: 1000, liftShellT: 8, rotationDeg: 0, covers: 'all' }, o)));
  const g = geo({});
  assert.deepEqual(g.errors, []);
  assert.equal(g.info.lift.edgeShells, true);
  assert.equal(g.info.lift.edgeProfile, null, 'intet KB-tværsnit');
  const S = TR.edgeShellPlates(LIB, g), D = S.dims, nEdge = g.members.filter((m) => m.group === 'edge').length;
  // flange og svøb pr. stykke; flangen i knudens kote, og svøbpladen erstatter kroppen som én plade under den.
  // Svøbpladens højde er selve pladen under flangen: i filen går pladen fra flangens midterflade, H + tf/2
  assert.equal(S.plates.length, 2 * nEdge);
  assert.ok(D.zFl === 0 && D.zTip < 0 && Math.abs(D.zBot + (D.tf / 2 + 1)) < 1e-9 && D.ts === 0.008 && D.H === 1);
  const svob = S.plates.filter((p) => /^KBS1\./.test(p.name));
  assert.equal(svob.length, nEdge);
  svob.forEach((p) => assert.ok(Math.abs(p.pts[2][2] - p.pts[1][2] + D.zBot) < 1e-9 && p.t === 0.008, 'én plade over hele højden'));
  assert.ok(!S.plates.some((p) => /^KBK/.test(p.name)), 'ingen krop under svøbpladen');
  const sec = TR.findSection(LIB, g.params.profEdge), hw = -D.zTip - D.tf / 2;
  assert.ok(Math.abs(D.b * D.tf + D.tw * hw - sec.area) < 1e-9, 'samme areal som profilet');
  assert.ok(Math.abs(-D.zTip + D.tf / 2 - sec.h) < 1e-6, 'profilets højde');
  // radialbjælkernes ender ligger på flangens og kroppens fælles kant
  const fl0 = S.plates.find((p) => p.flange), web0 = S.plates.find((p) => /^KBS/.test(p.name)), m0 = fl0.member;
  assert.ok(Math.abs(fl0.pts[0][2] - m0.start[2]) < 1e-12 && Math.abs(web0.pts[2][2] - m0.start[2]) < 1e-12);
  assert.ok(Math.hypot(web0.pts[3][0] - m0.start[0], web0.pts[3][1] - m0.start[1], web0.pts[3][2] - m0.start[2]) < 1e-12);
  // nabostykkernes flangeplader mødes i knuderne
  const fl = S.plates.filter((p) => p.flange);
  const d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  assert.ok(d3(fl[0].pts[1], fl[1].pts[0]) < 1e-9 && d3(fl[0].pts[2], fl[1].pts[3]) < 1e-9);
  // StruXML: plader i stedet for kantbjælkens stænger, og fladerne bæres af flangepladerne
  const xml = TR.buildStruxml(g.params, LIB, { geometry: g });
  assert.equal((xml.match(/<slab name=/g) || []).length, 2 * nEdge);
  assert.ok(!/<bar name="KANT/.test(xml));
  const flangeParts = [...xml.matchAll(/<slab name="KBF\.\d+"[^>]*>\s*<slab_part guid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(flangeParts.length, nEdge);
  assert.ok(flangeParts.some((gd) => xml.includes('<ref guid="' + gd + '"/>')), 'flader bæres af flangen');
  // uden svøb: kun flange og krop; kræver T- eller I-profil
  assert.equal(TR.edgeShellPlates(LIB, geo({ liftShellH: 0 })).plates.length, 2 * nEdge);
  assert.ok(geo({ profEdge: 'L|L100x100x10' }).errors.some((e) => /stålskaller af et T- eller I-profil/.test(e)));
});

test('løft: løftepunkterne i bunden af svøbpladen ved kantbjælken som stålskaller', () => {
  const geo = (o) => TR.computeGeometry(TR.normalizeParams(Object.assign({}, TR.DEFAULTS,
    { liftOn: true, liftEdgeModel: 'shell', liftShellH: 1000, liftShellT: 8, rotationDeg: 0, covers: 'all', secOn: false,
      liftSupport: 'vertical', liftHolds: [{ nodes: 'alle', r: true }], liftPtBottom: true, liftSupBottom: true }, o)));
  const g = geo({});
  assert.deepEqual(g.errors, []);
  const D = TR.edgeShellPlates(LIB, g).dims;
  TR.placeEdgeShellSupports(LIB, g);
  const lift = g.supports.filter((s) => s.lift);
  assert.equal(lift.length, 4);
  // hele løftepunktet i bunden, også R fra rækken og de automatiske vandrette; ingen LR ved løftepunkterne
  lift.forEach((s) => {
    assert.ok(s.svobBottom && s.motions.z > 0 && !s.rowsAt);
    assert.ok(Math.abs(s.pos[2] - (s.nodePos[2] + D.zBot)) < 1e-12);
    assert.equal(g.supports.filter((x) => x.node === s.node).length, 1);
  });
  assert.ok(lift.some((s) => s.motions.x > 0 || s.motions.y > 0), 'vandrette fastholdelser i løftepunkterne');
  const xml = TR.buildStruxml(g.params, LIB, { geometry: geo({}) });
  const m = /<point_support [^>]*name="L\.1">[\s\S]*?<position x="([^"]+)" y="([^"]+)" z="([^"]+)"/.exec(xml);
  assert.ok(m && Math.abs(Number(m[3]) - lift[0].pos[2]) < 1e-3);
  // uden valget, med profil eller med løft i ringbjælken bliver løftepunkterne i knuderne
  [geo({ liftPtBottom: false }), geo({ liftEdgeModel: 'bar' }), geo({ liftAt: 'ring', liftNode: 'KR.1' })].forEach((g2) => {
    assert.deepEqual(g2.errors, []);
    assert.ok(!g2.supports.some((s) => s.lift && s.svobBottom));
  });
});

test('løft: løftepunkterne som linjeunderstøtninger over svøbpladen', () => {
  const geo = (o) => TR.computeGeometry(TR.normalizeParams(Object.assign({}, TR.DEFAULTS,
    { liftOn: true, liftEdgeModel: 'shell', liftShellH: 1000, liftShellT: 8, rotationDeg: 0, covers: 'all', secOn: false,
      liftSupport: 'vertical', liftHolds: [{ nodes: 'alle', r: true }], liftPtLine: true, liftPtBottom: true, liftSupBottom: true }, o)));
  const g = geo({});
  assert.deepEqual(g.errors, []);
  const D = TR.edgeShellPlates(LIB, g).dims;
  TR.placeEdgeShellSupports(LIB, g);
  TR.placeEdgeShellSupports(LIB, g);   // kan kaldes igen
  const lift = g.supports.filter((s) => s.lift);
  assert.equal(lift.length, 4);
  lift.forEach((s) => {
    assert.ok(s.line && !s.svobBottom && !s.rowsAt);
    assert.ok(Math.abs(s.line[0][2] - (s.nodePos[2] + D.zBot)) < 1e-12 && Math.abs(s.line[1][2] - s.nodePos[2]) < 1e-12);
    assert.ok(Math.abs(s.line[0][0] - s.nodePos[0]) < 1e-12 && Math.abs(s.line[1][1] - s.nodePos[1]) < 1e-12);
    assert.equal(g.supports.filter((x) => x.node === s.node).length, 1);
  });
  const xml = TR.buildStruxml(g.params, LIB, { geometry: geo({}) });
  assert.equal((xml.match(/<line_support /g) || []).length, 4);
  assert.ok(!/<point_support [^>]*name="L\.1"/.test(xml));
  const ls = /<line_support [^>]*name="L\.1"[\s\S]*?<\/line_support>/.exec(xml);
  assert.ok(ls);
  assert.match(ls[0], /<local_x x="0" y="0" z="1"\/>/);
  assert.match(ls[0], /<motions x_neg="10000000" x_pos="10000000"/);   // lodret stiv
  const zs = [...ls[0].matchAll(/<point x="[^"]+" y="[^"]+" z="([^"]+)"/g)].map((m) => Number(m[1]));
  assert.ok(Math.abs(zs[0] - lift[0].line[0][2]) < 1e-3 && Math.abs(zs[1] - lift[0].line[1][2]) < 1e-3);
  // uden svøbplade: over kroppen fra knuden
  const g0 = geo({ liftShellH: 0 });
  TR.placeEdgeShellSupports(LIB, g0);
  const s0 = g0.supports.find((s) => s.lift);
  assert.ok(Math.abs(s0.line[1][2] - s0.nodePos[2]) < 1e-12 && s0.line[0][2] < s0.line[1][2]);
  // uden valget, med profil eller med løft i ringbjælken: punktunderstøtninger
  [geo({ liftPtLine: false }), geo({ liftEdgeModel: 'bar' }), geo({ liftAt: 'ring', liftNode: 'KR.1' })].forEach((g2) => {
    assert.deepEqual(g2.errors, []);
    assert.ok(!g2.supports.some((s) => s.liftLine));
  });
});

test('løft: linjeunderstøtning med de vandrette fastholdelser som punkter', () => {
  const geo = (o) => TR.computeGeometry(TR.normalizeParams(Object.assign({}, TR.DEFAULTS,
    { liftOn: true, liftEdgeModel: 'shell', liftShellH: 1000, liftShellT: 8, rotationDeg: 0, covers: 'all',
      liftSupport: 'vertical', liftPtLine: true }, o)));
  const base = geo({});
  assert.equal(base.params.liftPtLineH, 'line');
  const hBase = base.supports.filter((s) => s.liftLine && (s.motions.x > 0 || s.motions.y > 0)).length;
  assert.ok(hBase > 0);
  assert.equal(TR.normalizeParams(Object.assign({}, TR.DEFAULTS, { liftPtLineH: 'x' })).liftPtLineH, 'line');
  ['node', 'bottom'].forEach((at) => {
    const g = geo({ liftPtLineH: at });
    assert.deepEqual(g.errors, []);
    const D = TR.edgeShellPlates(LIB, g).dims;
    TR.placeEdgeShellSupports(LIB, g);
    TR.placeEdgeShellSupports(LIB, g);
    const lines = g.supports.filter((s) => s.liftLine), lh = g.supports.filter((s) => /^LH\./.test(s.name));
    assert.equal(lh.length, hBase);
    lines.forEach((s) => assert.ok(!(s.motions.x > 0) && !(s.motions.y > 0) && s.motions.z > 0, s.name));
    lh.forEach((h) => {
      const s = lines.find((x) => x.node === h.node);
      assert.ok(s && s.hAt === h.name);
      assert.ok(h.motions.x > 0 || h.motions.y > 0);
      assert.equal(h.motions.z, 0);
      const z = at === 'node' ? s.nodePos[2] : s.nodePos[2] + D.zBot;
      assert.ok(Math.abs(h.pos[2] - z) < 1e-12 && Math.abs(h.pos[0] - s.nodePos[0]) < 1e-12, h.name);
    });
    const xml = TR.buildStruxml(g.params, LIB, { geometry: geo({ liftPtLineH: at }) });
    assert.equal((xml.match(/<line_support /g) || []).length, lines.length);
    assert.equal((xml.match(/<point_support [^>]*name="LH\./g) || []).length, hBase);
    // linjen er kun lodret: lokal y og z (vandret) er frie
    const ls = /<line_support [^>]*name="L\.1"[\s\S]*?<\/line_support>/.exec(xml)[0];
    assert.match(ls, /<motions x_neg="10000000" x_pos="10000000" y_neg="0" y_pos="0" z_neg="0" z_pos="0"\/>/);
  });
});

test('løft: gitter i svøbet ved løftepunkterne', () => {
  const geo = (o) => TR.computeGeometry(TR.normalizeParams(Object.assign({}, TR.DEFAULTS,
    { liftOn: true, liftEdgeModel: 'shell', liftShellH: 1000, liftShellT: 8, rotationDeg: 0, covers: 'all', secOn: true,
      liftGridOn: true, liftGridProf: 'LE|60*6', liftGridConn: 'truss' }, o)));
  const g = geo({});
  assert.deepEqual(g.errors, []);
  const D = TR.edgeShellPlates(LIB, g).dims;
  TR.placeEdgeShellSupports(LIB, g);
  const lift = g.supports.filter((s) => s.lift), grid = g.members.filter((m) => m.group === 'lgrid');
  assert.equal(grid.length, 2 * lift.length);
  const n = g.params.n || g.members.filter((m) => m.group === 'radial' && m.index !== undefined).reduce((a, m) => Math.max(a, m.index + 1), 0);
  grid.forEach((m) => {
    // fra løftepunktet i knudens kote ned til svøbpladens underkant ved den nærmeste radialbjælke (KS, også med sektionsspær)
    const s = lift.find((x) => x.node === m.node);
    assert.ok(s, m.name);
    assert.match(m.to, /^KS\./);
    const i = +/^KS\.(\d+)$/.exec(m.node)[1], j = +/^KS\.(\d+)$/.exec(m.to)[1];
    assert.equal(Math.min((i - j + n) % n, (j - i + n) % n), 1, m.name);
    assert.ok(Math.abs(m.start[2] - s.pos[2]) < 1e-12 && Math.abs(m.end[2] - (m.nodeEnd[2] + D.zBot)) < 1e-12);
    assert.ok(m.truss);
    // lokal y vinkelret på stangen og vandret udad (pladens normal)
    const x = [m.end[0] - m.start[0], m.end[1] - m.start[1], m.end[2] - m.start[2]];
    assert.ok(Math.abs(x[0] * m.localY[0] + x[1] * m.localY[1] + x[2] * m.localY[2]) < 1e-9);
    assert.ok(Math.abs(m.localY[2]) < 1e-9 && m.localY[0] * m.start[0] + m.localY[1] * m.start[1] > 0);
  });
  const xml = TR.buildStruxml(g.params, LIB, { geometry: geo({}) });
  assert.equal((xml.match(/<bar name="LG\.\d+"/g) || []).length, grid.length);
  assert.ok(TR.quantities(g, LIB).lgrid.length > 0);
  // løftepunkt i KSM-knuden: radialbjælkerne på hver side
  const gm = geo({ liftPoints: 'nodes', liftNodes: 'KSM.1, KSM.13' });
  assert.deepEqual(gm.errors, []);
  assert.deepEqual(gm.members.filter((m) => m.group === 'lgrid').map((m) => m.node + '>' + m.to).sort(),
    ['KSM.1>KS.1', 'KSM.1>KS.2', 'KSM.13>KS.13', 'KSM.13>KS.14'].sort());
  // uden sektionsspær: naboknuderne er KS
  assert.ok(geo({ secOn: false }).members.filter((m) => m.group === 'lgrid').every((m) => /^KS\./.test(m.to)));
  // uden valget, med profil eller løft i ringbjælken: intet gitter
  [geo({ liftGridOn: false }), geo({ liftEdgeModel: 'bar' }), geo({ liftAt: 'ring', liftNode: 'KR.1' })].forEach((g2) => {
    assert.deepEqual(g2.errors, []);
    assert.ok(!g2.members.some((m) => m.group === 'lgrid'));
  });
  assert.ok(geo({ liftGridRot: 45 }).errors.some((e) => /gitterstængernes rotation/.test(e)));
});

test('løft: vandret ribbe på svøbpladen', () => {
  const geo = (o) => TR.computeGeometry(TR.normalizeParams(Object.assign({}, TR.DEFAULTS,
    { liftOn: true, liftEdgeModel: 'shell', liftShellH: 2000, liftShellT: 6, rotationDeg: 0, covers: 'all', secOn: true,
      liftRibOn: true, liftRibProf: 'LE|80*6' }, o)));
  const g = geo({});
  assert.deepEqual(g.errors, []);
  const sp = TR.edgeShellPlates(LIB, g), D = sp.dims;
  TR.placeEdgeShellSupports(LIB, g);
  const rib = g.members.filter((m) => m.group === 'rib'), edge = g.members.filter((m) => m.group === 'edge');
  assert.equal(rib.length, edge.length);
  assert.ok(rib.every((m) => /^HS\.\d+$/.test(m.name)));
  // midt på svøbpladen som standard
  assert.ok(Math.abs(D.zRib - (D.zBot + 1.0)) < 1e-12);
  rib.forEach((m) => {
    assert.ok(Math.abs(m.start[2] - (m.nodeStart[2] + D.zRib)) < 1e-12 && Math.abs(m.end[2] - (m.nodeEnd[2] + D.zRib)) < 1e-12);
    assert.ok(Math.abs(m.localY[2]) < 1e-9 && m.localY[0] * m.start[0] + m.localY[1] * m.start[1] < 0);
  });
  // svøbet deles i ribbens højde: KBS1 over, KBS2 under, og ribben ligger på den fælles kant
  const up = sp.plates.filter((q) => /^KBS1\./.test(q.name)), lo = sp.plates.filter((q) => /^KBS2\./.test(q.name));
  assert.equal(up.length, edge.length);
  assert.equal(lo.length, edge.length);
  up.forEach((q) => assert.ok(Math.min(...q.pts.map((pt) => pt[2])) > Math.min(...lo[0].pts.map((pt) => pt[2]))));
  const zr = edge[0].start[2] + D.zRib;
  assert.ok(up[0].pts.some((pt) => Math.abs(pt[2] - zr) < 1e-12) && lo[0].pts.some((pt) => Math.abs(pt[2] - zr) < 1e-12));
  // valgt højde over underkanten
  assert.ok(Math.abs(TR.edgeShellPlates(LIB, geo({ liftRibH: 500 })).dims.zRib - (D.zBot + 0.5)) < 1e-12);
  const xml = TR.buildStruxml(g.params, LIB, { geometry: geo({}) });
  assert.equal((xml.match(/<bar name="HS\.\d+"/g) || []).length, rib.length);
  assert.ok(TR.quantities(g, LIB).rib.length > 0);
  // uden valget: ét svøb pr. stykke og ingen ribbe
  const g0 = geo({ liftRibOn: false });
  assert.ok(!g0.members.some((m) => m.group === 'rib'));
  assert.ok(!TR.edgeShellPlates(LIB, g0).plates.some((q) => /^KBS2\./.test(q.name)));
  // fejl: højden uden for svøbpladen, og uden svøbplade
  assert.ok(geo({ liftRibH: 2000 }).errors.some((e) => /ribbens højde/.test(e)));
  assert.ok(geo({ liftShellH: 0 }).errors.some((e) => /vandrette ribbe kræver/.test(e)));
  assert.ok(geo({ liftRibRot: 45 }).errors.some((e) => /ribbens rotation/.test(e)));
});

test('løft: bundprofilets højde over svøbpladens underkant', () => {
  const geo = (o) => TR.computeGeometry(TR.normalizeParams(Object.assign({}, TR.DEFAULTS,
    { liftOn: true, liftEdgeModel: 'shell', liftShellH: 2000, liftShellT: 6, rotationDeg: 0, covers: 'all', secOn: true,
      liftBotOn: true, liftBotProf: 'LE|100*10' }, o)));
  const nEdge = (g) => g.members.filter((m) => m.group === 'edge').length;
  const kbbZ = (g) => { const D = TR.edgeShellPlates(LIB, g).dims; TR.placeEdgeShellSupports(LIB, g);
    return g.members.filter((m) => m.group === 'bot').map((m) => [m.start[2] - m.nodeStart[2], m.end[2] - m.nodeEnd[2], D]); };
  // 0: i underkanten som før, og svøbet er én plade pr. stykke
  const g0 = geo({});
  assert.deepEqual(g0.errors, []);
  kbbZ(g0).forEach(([zs, ze, D]) => assert.ok(Math.abs(zs - D.zBot) < 1e-12 && Math.abs(ze - D.zBot) < 1e-12));
  assert.equal(TR.edgeShellPlates(LIB, g0).plates.filter((q) => /^KBS/.test(q.name)).length, nEdge(g0));
  // 300 mm over underkanten: profilet løftes, men svøbet deles ikke (én plade pr. stykke fra knuden til underkanten)
  const g = geo({ liftBotH: 300 });
  assert.deepEqual(g.errors, []);
  kbbZ(g).forEach(([zs, ze, D]) => assert.ok(Math.abs(zs - (D.zBot + 0.3)) < 1e-12 && Math.abs(ze - (D.zBot + 0.3)) < 1e-12));
  const pl = TR.edgeShellPlates(LIB, g), D = pl.dims;
  assert.ok(!pl.plates.some((q) => /^KBS2\./.test(q.name)));
  const sv = pl.plates.filter((q) => /^KBS1\./.test(q.name));
  assert.equal(sv.length, nEdge(g));
  sv.forEach((q) => { const zs = q.pts.map((pt) => pt[2] - g.members.find((m) => m.group === 'edge').start[2]);
    assert.ok(Math.abs(Math.max(...zs)) < 1e-12 && Math.abs(Math.min(...zs) - D.zBot) < 1e-12); });
  // alt i bunden følger bundprofilet: LF, LP, LS, LG, understøtningerne og trækstængerne i bunden
  const ga = geo({ liftBotH: 300, liftStiffOn: true, liftStiffBraceOn: true, liftPostOn: true, liftGridOn: true,
    liftSupBottom: true, liftHolds: [{ nodes: '', r: true, near: true, count: 3, step: 2 }], liftTies: 'across' });
  assert.deepEqual(ga.errors, []);
  const Da = TR.edgeShellPlates(LIB, ga).dims;
  TR.placeEdgeShellSupports(LIB, ga);
  ['stiff', 'post', 'sbrace', 'lgrid', 'tie'].forEach((grp) => {
    const ms = ga.members.filter((m) => m.group === grp);
    assert.ok(ms.length > 0, grp);
    ms.forEach((m) => {
      const zs = m.start[2] - m.nodeStart[2], ze = m.end[2] - m.nodeEnd[2];
      assert.ok(Math.abs(Math.min(zs, ze) - (Da.zBot + 0.3)) < 1e-12, grp + ' ' + m.name);
    });
  });
  const gb = geo({ liftBotH: 300, liftSupBottom: true, liftPtBottom: true, liftHolds: [{ nodes: 'alle', r: true }] });
  assert.deepEqual(gb.errors, []);
  TR.edgeShellPlates(LIB, gb);
  TR.placeEdgeShellSupports(LIB, gb);
  const sb = gb.supports.filter((sp) => sp.svobBottom);
  assert.ok(sb.length > 0);
  sb.forEach((sp) => assert.ok(Math.abs(sp.zBot - (Da.zBot + 0.3)) < 1e-12 && Math.abs(sp.pos[2] - sp.nodePos[2] - (Da.zBot + 0.3)) < 1e-12, sp.name));
  // løftepunkterne som linjeunderstøtning: linjen går fra knuden ned til bundprofilet
  const gl = geo({ liftBotH: 300, liftPtLine: true });
  const Dl = TR.edgeShellPlates(LIB, gl).dims;
  TR.placeEdgeShellSupports(LIB, gl);
  const ll = gl.supports.filter((sp) => sp.liftLine);
  assert.ok(ll.length > 0);
  ll.forEach((sp) => assert.ok(Math.abs(Math.min(sp.line[0][2], sp.line[1][2]) - sp.nodePos[2] - (Dl.zBot + 0.3)) < 1e-12));
  // uden bundprofil går de stadig til underkanten
  const gu = geo({ liftBotOn: false, liftBotH: 300, liftStiffOn: true });
  const Du = TR.edgeShellPlates(LIB, gu).dims;
  TR.placeEdgeShellSupports(LIB, gu);
  gu.members.filter((m) => m.group === 'stiff').forEach((m) => assert.ok(Math.abs(m.end[2] - m.nodeEnd[2] - Du.zBot) < 1e-12));
  // sammen med den vandrette ribbe: kun ribben deler svøbet (to bånd), bundprofilet ikke
  const gr = geo({ liftBotH: 300, liftRibOn: true });
  assert.deepEqual(gr.errors, []);
  const pr = TR.edgeShellPlates(LIB, gr).plates;
  assert.equal(pr.filter((q) => /^KBS2\./.test(q.name)).length, nEdge(gr));
  assert.ok(!pr.some((q) => /^KBS3\./.test(q.name)));
  // fejl: over svøbpladen, negativ, og uden svøbplade
  assert.ok(geo({ liftBotH: 2000 }).errors.some((e) => /bundprofilets højde/.test(e)));
  assert.ok(geo({ liftBotH: -5 }).errors.some((e) => /bundprofilets højde/.test(e)));
  assert.ok(geo({ liftBotH: 300, liftShellH: 0 }).errors.some((e) => /Sæt højden til 0/.test(e)));
});

test('løft: lodposter på svøbpladen ved løftepunkterne', () => {
  const geo = (o) => TR.computeGeometry(TR.normalizeParams(Object.assign({}, TR.DEFAULTS,
    { liftOn: true, liftEdgeModel: 'shell', liftShellH: 2000, liftShellT: 6, rotationDeg: 0, covers: 'all', secOn: true,
      liftPostOn: true, liftPostCount: 2, liftPostD0: 0.75, liftPostDs: 0.75, liftPostProf: 'FLS|100*10' }, o)));
  const g = geo({});
  assert.deepEqual(g.errors, []);
  const sp = TR.edgeShellPlates(LIB, g), D = sp.dims;
  TR.placeEdgeShellSupports(LIB, g);
  const lift = g.supports.filter((s) => s.lift), posts = g.members.filter((m) => m.group === 'post');
  // 2 pr. side af hvert af de 4 løftepunkter
  assert.equal(posts.length, 2 * 2 * lift.length);
  assert.ok(posts.every((m) => /^LP\.\d+$/.test(m.name)));
  const hd = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  posts.forEach((m) => {
    // lodret fra knudernes kote ned til svøbpladens underkant
    assert.ok(Math.abs(m.start[0] - m.end[0]) < 1e-12 && Math.abs(m.start[1] - m.end[1]) < 1e-12);
    assert.ok(Math.abs(m.end[2] - (m.nodeEnd[2] + D.zBot)) < 1e-12 && Math.abs(m.start[2] - m.nodeStart[2]) < 1e-12);
    // afstand langs kantbjælken fra løftepunktet: 0,75 eller 1,5 m (stykkerne er 2,23 m, så posterne ligger på første stykke)
    const s = lift.find((x) => x.node === m.node);
    assert.ok(s, m.name);
    const d = hd(m.start, s.nodePos || s.pos);
    assert.ok(Math.abs(d - 0.75) < 1e-9 || Math.abs(d - 1.5) < 1e-9, m.name + ' ' + d);
    // lokal y vandret langs kantbjælken (vinkelret på den radiale retning)
    assert.ok(Math.abs(m.localY[2]) < 1e-9);
  });
  // svøbpladen deles ved posterne: stykkerne ved løftepunkterne har tre plader, og alle posterne står på en pladekant
  const walls = sp.plates.filter((q) => /^KBS1\./.test(q.name));
  assert.equal(walls.length, g.members.filter((m) => m.group === 'edge').length + posts.length);
  posts.forEach((m) => assert.ok(walls.some((q) => q.pts.some((pt) => hd(pt, m.start) < 1e-9)), m.name));
  const xml = TR.buildStruxml(g.params, LIB, { geometry: geo({}) });
  assert.equal((xml.match(/<bar name="LP\.\d+"/g) || []).length, posts.length);
  assert.ok(TR.quantities(g, LIB).post.length > 0);
  // med vandret ribbe deles både den øvre og den nedre plade
  const gr = geo({ liftRibOn: true });
  assert.deepEqual(gr.errors, []);
  assert.equal(TR.edgeShellPlates(LIB, gr).plates.filter((q) => /^KBS2\./.test(q.name)).length, walls.length);
  // en post i en knude deler ikke pladen; står der en lodret forstærkning, udelades den
  const L = hd(g.members.find((m) => m.group === 'edge').start, g.members.find((m) => m.group === 'edge').end);
  const gn = geo({ liftPostCount: 1, liftPostD0: L });
  assert.deepEqual(gn.errors, []);
  assert.equal(gn.members.filter((m) => m.group === 'post').length, 2 * lift.length);
  assert.ok(gn.members.filter((m) => m.group === 'post').every((m) => /^KSM\./.test(m.at)));
  assert.equal(TR.edgeShellPlates(LIB, gn).plates.filter((q) => /^KBS1\./.test(q.name)).length, g.members.filter((m) => m.group === 'edge').length);
  const gs = geo({ liftPostCount: 1, liftPostD0: L, liftStiffOn: true, liftStiffPoints: 'nodes', liftStiffNodes: 'alle' });
  assert.equal(gs.members.filter((m) => m.group === 'post').length, 0);
  assert.ok(gs.warnings.some((w) => /lodposten i KSM\.\d+ er udeladt/.test(w)));
  // fejl: for langt ud, forkert antal, afstand 0
  assert.ok(geo({ liftPostCount: 20 }).errors.some((e) => /halvvejen/.test(e)));
  assert.ok(geo({ liftPostCount: 0 }).errors.some((e) => /antallet af lodposter/.test(e)));
  assert.ok(geo({ liftPostD0: 0 }).errors.some((e) => /afstand fra løftepunktet/.test(e)));
  // uden valget, med profil eller løft i ringbjælken: ingen poster
  [geo({ liftPostOn: false }), geo({ liftEdgeModel: 'bar' }), geo({ liftAt: 'ring', liftNode: 'KR.1' })].forEach((g2) => {
    assert.deepEqual(g2.errors, []);
    assert.ok(!g2.members.some((m) => m.group === 'post'));
  });
});

test('løft: stålprofil i bunden af svøbpladen ved kantbjælken som stålskaller', () => {
  const geo = (o) => TR.computeGeometry(TR.normalizeParams(Object.assign({}, TR.DEFAULTS,
    { liftOn: true, liftEdgeModel: 'shell', liftShellH: 1000, liftShellT: 8, rotationDeg: 0, covers: 'all',
      liftBotOn: true, liftBotProf: 'LE|100*10', liftBotRot: 90 }, o)));
  const g = geo({});
  assert.deepEqual(g.errors, []);
  const S = TR.edgeShellPlates(LIB, g), D = S.dims;
  const edge = g.members.filter((m) => m.group === 'edge'), bot = g.members.filter((m) => m.group === 'bot');
  assert.equal(bot.length, edge.length);
  TR.placeEdgeShellSupports(LIB, g);
  TR.placeEdgeShellSupports(LIB, g);   // kan kaldes igen
  const d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  // stængerne følger svøbpladernes underkant
  const svob = S.plates.filter((p) => /^KBS/.test(p.name));
  bot.forEach((m, k) => {
    assert.equal(m.name, 'KBB.' + (k + 1));
    assert.ok(Math.abs(m.start[2] - (edge[k].start[2] + D.zBot)) < 1e-12 && Math.abs(m.end[2] - (edge[k].end[2] + D.zBot)) < 1e-12);
    const pl = svob.find((p) => p.member === edge[k]);
    assert.ok(d3(pl.pts[0], m.start) < 1e-9 && d3(pl.pts[1], m.end) < 1e-9);
    // 90°: lokal y peger op (lokal z før rotationen)
    assert.ok(Math.abs(m.localY[2] - 1) < 1e-12);
  });
  // 0°: lokal y vandret ind mod centrum
  const m0 = geo({ liftBotRot: 0 }).members.find((m) => m.group === 'bot'), mid = [(m0.start[0] + m0.end[0]) / 2, (m0.start[1] + m0.end[1]) / 2];
  assert.ok(Math.abs(m0.localY[2]) < 1e-12 && m0.localY[0] * mid[0] + m0.localY[1] * mid[1] < 0);
  // StruXML: KBB-stængerne med L-profilet i bunden
  const xml = TR.buildStruxml(g.params, LIB, { geometry: geo({}) });
  assert.equal((xml.match(/<bar name="KBB\.\d+"/g) || []).length, edge.length);
  const m = /<bar name="KBB\.1"[\s\S]*?<point x="([^"]+)" y="([^"]+)" z="([^"]+)"/.exec(xml);
  assert.ok(m && Math.abs(Number(m[3]) - bot[0].start[2]) < 1e-3);
  assert.ok(TR.quantities(g, LIB).bot.length > 0);
  // uden valget, med kantbjælken som profil eller uden profil: ingen stænger, fejl uden profil
  [geo({ liftBotOn: false }), geo({ liftEdgeModel: 'bar' })].forEach((g2) => assert.ok(!g2.members.some((x) => x.group === 'bot')));
  assert.ok(geo({ liftBotRot: 45 }).errors.some((e) => /bundprofilets rotation/.test(e)));
});

test('løft: trækstænger i bunden af svøbpladen ved kantbjælken som stålskaller', () => {
  const geo = (o) => TR.computeGeometry(TR.normalizeParams(Object.assign({}, TR.DEFAULTS,
    { liftOn: true, liftEdgeModel: 'shell', liftShellH: 1000, liftShellT: 8, rotationDeg: 0, covers: 'all', secOn: false,
      liftSupport: 'vertical', liftHolds: [{ nodes: 'alle', r: true }], liftTies: 'across', liftSupBottom: true }, o)));
  const g = geo({});
  assert.deepEqual(g.errors, []);
  const D = TR.edgeShellPlates(LIB, g).dims;
  TR.placeEdgeShellSupports(LIB, g);
  const ties = g.members.filter((m) => m.group === 'tie');
  assert.equal(ties.length, 12);
  ties.forEach((m) => {
    assert.ok(Math.abs(m.start[2] - (m.nodeStart[2] + D.zBot)) < 1e-12 && Math.abs(m.end[2] - (m.nodeEnd[2] + D.zBot)) < 1e-12);
  });
  const xml = TR.buildStruxml(g.params, LIB, { geometry: geo({}) });
  const mx = /<bar name="TS\.1"[\s\S]*?<point x="[^"]+" y="[^"]+" z="([^"]+)"/.exec(xml);
  assert.ok(mx && Math.abs(Number(mx[1]) - ties[0].start[2]) < 1e-3);
  // kun løftepunkterne i bunden: kun enderne i løftepunkterne flyttes ned
  const g2 = geo({ liftSupBottom: false, liftPtBottom: true });
  TR.placeEdgeShellSupports(LIB, g2);
  const lp = new Set(g2.supports.filter((s) => s.lift).map((s) => s.node));
  g2.members.filter((m) => m.group === 'tie').forEach((m) => {
    [[m.tie[0], m.start, m.nodeStart || m.start], [m.tie[1], m.end, m.nodeEnd || m.end]].forEach(([nd, q, q0]) => {
      assert.ok(Math.abs(q[2] - (q0[2] + (lp.has(nd) ? D.zBot : 0))) < 1e-12, nd);
    });
  });
  // løftepunkterne som linjeunderstøtninger: »Løftepunkterne i bunden« bruges ikke, så trækstængerne bliver i knuderne
  const g3 = geo({ liftSupBottom: false, liftPtBottom: true, liftPtLine: true });
  TR.placeEdgeShellSupports(LIB, g3);
  assert.ok(!g3.members.some((m) => m.group === 'tie' && m.svobBottom));
  // uden valgene bliver trækstængerne i knuderne
  assert.ok(!geo({ liftSupBottom: false }).members.some((m) => m.group === 'tie' && m.svobBottom));
});

test('løft: lodrette forstærkninger på svøbpladen ved kantbjælken som stålskaller', () => {
  const geo = (o) => TR.computeGeometry(TR.normalizeParams(Object.assign({}, TR.DEFAULTS,
    { liftOn: true, liftEdgeModel: 'shell', liftShellH: 1000, liftShellT: 8, rotationDeg: 0, covers: 'all', secOn: true,
      liftStiffOn: true, liftStiffPoints: 'even', liftStiffCount: 8, liftStiffNode: 'KSM.1', liftStiffProf: 'FLS|100*10' }, o)));
  const g = geo({});
  assert.deepEqual(g.errors, []);
  const D = TR.edgeShellPlates(LIB, g).dims;
  TR.placeEdgeShellSupports(LIB, g);
  TR.placeEdgeShellSupports(LIB, g);
  const st = g.members.filter((m) => m.group === 'stiff');
  // 48 knuder langs kantbjælken (KS og KSM), hver 6. fra KSM.1
  assert.deepEqual(st.map((m) => m.node), ['KSM.1', 'KSM.4', 'KSM.7', 'KSM.10', 'KSM.13', 'KSM.16', 'KSM.19', 'KSM.22']);
  st.forEach((m, k) => {
    assert.equal(m.name, 'LF.' + (k + 1));
    assert.ok(Math.hypot(m.start[0] - m.end[0], m.start[1] - m.end[1]) < 1e-12, 'lodret');
    assert.ok(Math.abs(m.start[2] - m.nodeStart[2]) < 1e-12 && Math.abs(m.end[2] - (m.nodeEnd[2] + D.zBot)) < 1e-12);
    // lokal y vandret og vinkelret på radius (langs kantbjælken)
    assert.ok(Math.abs(m.localY[2]) < 1e-12 && Math.abs(m.localY[0] * m.start[0] + m.localY[1] * m.start[1]) < 1e-9);
  });
  // valgte knuder og "alle"
  assert.deepEqual(geo({ liftStiffPoints: 'nodes', liftStiffNodes: 'KS.2, KS.5' }).members.filter((m) => m.group === 'stiff').map((m) => m.node), ['KS.2', 'KS.5']);
  assert.equal(geo({ liftStiffPoints: 'nodes', liftStiffNodes: 'alle' }).members.filter((m) => m.group === 'stiff').length, 48);
  assert.ok(geo({ liftStiffCount: 7 }).errors.some((e) => /gå op i det/.test(e)));
  assert.ok(geo({ liftStiffPoints: 'nodes', liftStiffNodes: 'KR.1' }).errors.some((e) => /forstærkninger: "KR.1"/.test(e)));
  // StruXML: lodrette stænger med profilet fra knuden ned til underkanten
  const xml = TR.buildStruxml(g.params, LIB, { geometry: geo({}) });
  assert.equal((xml.match(/<bar name="LF\.\d+"/g) || []).length, 8);
  const m = /<bar name="LF\.1"[\s\S]*?<point x="[^"]+" y="[^"]+" z="([^"]+)"\/>\s*<point x="[^"]+" y="[^"]+" z="([^"]+)"/.exec(xml);
  assert.ok(m && Math.abs(Number(m[2]) - st[0].end[2]) < 1e-3 && Math.abs(Number(m[1]) - st[0].start[2]) < 1e-3);
  assert.ok(TR.quantities(g, LIB).stiff.length > 7);
  // kun med stålskaller
  assert.ok(!geo({ liftEdgeModel: 'bar' }).members.some((x) => x.group === 'stiff'));
});

test('løft: skråstag fra bunden af de lodrette forstærkninger ind til spærene', () => {
  const geo = (o) => TR.computeGeometry(TR.normalizeParams(Object.assign({}, TR.DEFAULTS,
    { liftOn: true, liftEdgeModel: 'shell', liftShellH: 1000, liftShellT: 8, rotationDeg: 0, covers: 'all', secOn: true,
      liftStiffOn: true, liftStiffPoints: 'nodes', liftStiffNodes: 'KS.1, KSM.1', liftStiffBraceOn: true, liftStiffBraceD: 1.5 }, o)));
  const g = geo({});
  assert.deepEqual(g.errors, []);
  const D = TR.edgeShellPlates(LIB, g).dims, R = g.info.R;
  TR.placeEdgeShellSupports(LIB, g);
  const br = g.members.filter((m) => m.group === 'sbrace');
  assert.deepEqual(br.map((m) => m.name + ' ' + m.node), ['LS.1 KS.1', 'LS.2 KSM.1']);
  const st = g.members.filter((m) => m.group === 'stiff');
  const d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  br.forEach((m, k) => {
    assert.ok(m.truss);
    // nederst i bunden af forstærkningen, øverst på spæret 1,5 m inde fra svøbet
    assert.ok(d3(m.start, st[k].end) < 1e-9);
    assert.ok(Math.abs(Math.hypot(m.end[0], m.end[1]) - (R - 1.5)) < 1e-9);
    const raf = g.members.find((x) => x.group === (k ? 'sec' : 'radial') && x.index === 0 &&
      (Math.hypot(x.start[0], x.start[1]) - (R - 1.5)) * (Math.hypot(x.end[0], x.end[1]) - (R - 1.5)) <= 0);
    const t = (Math.hypot(m.end[0], m.end[1]) - Math.hypot(raf.start[0], raf.start[1])) / (Math.hypot(raf.end[0], raf.end[1]) - Math.hypot(raf.start[0], raf.start[1]));
    assert.ok(Math.abs(m.end[2] - (raf.start[2] + t * (raf.end[2] - raf.start[2]))) < 1e-9, 'på spæret');
    // i spærets lodrette plan, lokal y vinkelret på det
    assert.ok(Math.abs(m.localY[2]) < 1e-12 && Math.abs(m.localY[0] * m.end[0] + m.localY[1] * m.end[1]) < 1e-9);
  });
  const xml = TR.buildStruxml(g.params, LIB, { geometry: geo({}) });
  assert.equal((xml.match(/<bar name="LS\.\d+" type="truss"/g) || []).length, 2);
  assert.ok(TR.quantities(g, LIB).sbrace.length > 3);
  // for langt ind til sektionsspæret: kun advarsel, og stagene udelades ved KSM
  const g2 = geo({ liftStiffBraceD: 10 });
  assert.deepEqual(g2.errors, []);
  assert.ok(g2.warnings.some((w) => /LS|KSM.1/.test(w)));
  assert.deepEqual(g2.members.filter((m) => m.group === 'sbrace').map((m) => m.node), ['KS.1']);
  assert.ok(geo({ liftStiffBraceD: 0 }).errors.some((e) => /skråstagenes afstand/.test(e)));
  assert.ok(!geo({ liftStiffBraceOn: false }).members.some((m) => m.group === 'sbrace'));
});

test('løft: skråstag uden lodrette forstærkninger', () => {
  const geo = (o) => TR.computeGeometry(TR.normalizeParams(Object.assign({}, TR.DEFAULTS,
    { liftOn: true, liftEdgeModel: 'shell', liftShellH: 1000, liftShellT: 8, rotationDeg: 0, covers: 'all', secOn: false,
      liftStiffOn: false, liftStiffPoints: 'even', liftStiffCount: 4, liftStiffNode: 'KS.2', liftStiffBraceOn: true, liftStiffBraceD: 1 }, o)));
  const g = geo({});
  assert.deepEqual(g.errors, []);
  const D = TR.edgeShellPlates(LIB, g).dims;
  TR.placeEdgeShellSupports(LIB, g);
  assert.ok(!g.members.some((m) => m.group === 'stiff'));
  const br = g.members.filter((m) => m.group === 'sbrace');
  assert.deepEqual(br.map((m) => m.node), ['KS.2', 'KS.8', 'KS.14', 'KS.20']);
  // nederste ende i svøbpladens underkant lodret under knuden
  br.forEach((m) => assert.ok(Math.abs(m.start[2] - (m.nodeStart[2] + D.zBot)) < 1e-12));
  const xml = TR.buildStruxml(g.params, LIB, { geometry: geo({}) });
  assert.equal((xml.match(/<bar name="LS\.\d+"/g) || []).length, 4);
  assert.ok(!/<bar name="LF\./.test(xml));
  // et ugyldigt forstærkningsprofil betyder intet, når forstærkningerne er slået fra
  assert.deepEqual(geo({ liftStiffProf: '' }).errors, []);
});

test('løft: forbindelser i lodrette forstærkninger og skråstag', () => {
  const geo = (o) => TR.computeGeometry(TR.normalizeParams(Object.assign({}, TR.DEFAULTS,
    { liftOn: true, liftEdgeModel: 'shell', liftShellH: 1000, liftShellT: 8, rotationDeg: 0, covers: 'all', secOn: false,
      liftStiffOn: true, liftStiffPoints: 'nodes', liftStiffNodes: 'KS.1', liftStiffBraceOn: true, liftStiffBraceD: 1 }, o)));
  const bar = (xml, name) => new RegExp('<bar name="' + name.replace('.', '\\.') + '"[^>]*>[\\s\\S]*?</bar>').exec(xml)[0];
  const HINGE = '<connectivity m_x="true" m_y="true" m_z="true" r_x="true" r_y="false" r_z="false"/>';
  const RIGID = '<connectivity m_x="true" m_y="true" m_z="true" r_x="true" r_y="true" r_z="true"/>';
  const count = (str, sub) => str.split(sub).length - 1;
  // standard: forstærkningen med charnier i begge ender, skråstaget som gitterstang
  let x = TR.buildStruxml(geo({}).params, LIB, { geometry: geo({}) });
  assert.equal(count(bar(x, 'LF.1'), HINGE), 2);
  assert.match(bar(x, 'LS.1'), /type="truss"/);
  // indspændt forstærkning, skråstag som bjælke med charnier eller indspændt
  const o = { liftStiffConn: 'rigid', liftStiffBraceConn: 'hinged' };
  x = TR.buildStruxml(geo(o).params, LIB, { geometry: geo(o) });
  assert.equal(count(bar(x, 'LF.1'), RIGID), 2);
  assert.match(bar(x, 'LS.1'), /type="beam"/);
  assert.equal(count(bar(x, 'LS.1'), HINGE), 2);
  const o2 = { liftStiffBraceConn: 'rigid' };
  x = TR.buildStruxml(geo(o2).params, LIB, { geometry: geo(o2) });
  assert.equal(count(bar(x, 'LS.1'), RIGID), 2);
});

test('løft: understøtningerne langs kantbjælken i bunden af svøbpladen ved kantbjælken som stålskaller', () => {
  const geo = (o) => TR.computeGeometry(TR.normalizeParams(Object.assign({}, TR.DEFAULTS,
    { liftOn: true, liftEdgeModel: 'shell', liftShellH: 1000, liftShellT: 8, rotationDeg: 0, covers: 'all', secOn: false,
      liftSupport: 'zOnly', liftHolds: [{ nodes: 'KS.2, KS.8, KS.7', r: true }, { nodes: 'KS.8', t: true, rz: true }], liftSupBottom: true }, o)));
  const g = geo({});
  assert.deepEqual(g.errors, []);
  const D = TR.edgeShellPlates(LIB, g).dims;
  TR.placeEdgeShellSupports(LIB, g);
  TR.placeEdgeShellSupports(LIB, g);   // kan kaldes igen
  const by = (n) => g.supports.filter((s) => s.node === n);
  const atBot = (s) => Math.abs(s.pos[2] - (s.nodePos[2] + D.zBot)) < 1e-12;
  // KS.2 (kun R) og KS.8 (R, T og rot Z): hele understøtningen med alle retninger i bunden af svøbet
  const s2 = by('KS.2'), s8 = by('KS.8');
  assert.equal(s2.length, 1);
  assert.equal(s8.length, 1);
  assert.ok(s2[0].svobBottom && s2[0].motions.x > 0 && atBot(s2[0]));
  assert.ok(s8[0].svobBottom && s8[0].motions.x > 0 && s8[0].motions.y > 0 && s8[0].rotations.z > 0 && atBot(s8[0]));
  assert.ok(Math.abs(D.zBot + (D.tf / 2 + 1)) < 1e-12);
  // løftepunktet KS.7 bliver i knuden med sit lodrette; R fra rækken skrives som LR.1 i bunden
  const s7 = by('KS.7'), l7 = s7.find((s) => s.lift), r7 = s7.find((s) => !s.lift);
  assert.equal(s7.length, 2);
  assert.equal(r7.name, 'LR.1');
  assert.ok(!l7.svobBottom && l7.motions.z > 0 && l7.motions.x === 0 && l7.rowsAt === 'LR.1');
  assert.ok(r7.svobBottom && r7.motions.x > 0 && r7.motions.z === 0 && Math.abs(r7.pos[2] - (l7.pos[2] + D.zBot)) < 1e-12);
  // StruXML: understøtningerne ligger i svøbpladens nederste hjørne
  const xml = TR.buildStruxml(g.params, LIB, { geometry: geo({}) });
  [['LR.1', r7], [s8[0].name, s8[0]]].forEach(([nm, sp]) => {
    const m = new RegExp('<point_support [^>]*name="' + nm.replace('.', '\\.') + '">[\\s\\S]*?<position x="([^"]+)" y="([^"]+)" z="([^"]+)"').exec(xml);
    assert.ok(m, nm + ' i filen');
    assert.ok(Math.abs(Number(m[3]) - sp.pos[2]) < 1e-3, nm);
  });
  // uden valget, eller med kantbjælken som profil, bliver alt i knuderne
  [geo({ liftSupBottom: false }), geo({ liftEdgeModel: 'bar' })].forEach((g2) => {
    assert.ok(!g2.supports.some((s) => s.svobBottom || /^LR\./.test(s.name)));
  });
});

// kantbjælke af svejst I (overflange 250x20, krop 300x6, underflange 250x20) og IPE 330 i løftet: ingen svøbplade
// under underflangen, hverken som stålskaller eller som profil
test('løft: kantbjælke af I-profil som stålskaller og som profil uden svøbplade', () => {
  const geo = (o) => TR.computeGeometry(TR.normalizeParams(Object.assign({}, TR.DEFAULTS,
    { liftOn: true, liftEdgeModel: 'shell', liftShellH: 1000, liftShellT: 8, rotationDeg: 0, covers: 'all', profEdge: 'IS|250*20+300*6+250*20' }, o)));
  const g = geo({});
  assert.deepEqual(g.errors, []);
  const S = TR.edgeShellPlates(LIB, g), D = S.dims, nEdge = g.members.filter((m) => m.group === 'edge').length;
  // overflange, krop og underflange pr. stykke med pladernes egne mål – ingen svøbplade
  assert.equal(S.plates.length, 3 * nEdge);
  assert.ok(!S.plates.some((p) => /^KBS/.test(p.name)), 'ingen svøbplade under et I-profil');
  assert.ok(D.I && D.b === 0.25 && D.tf === 0.02 && D.tw === 0.006 && D.bb === 0.25 && D.tb === 0.02 && D.hs === 0);
  assert.ok(Math.abs(D.zBF + 0.32) < 1e-12, 'underflangens midterflade 320 mm under overflangens');
  assert.equal(D.zBot, D.zBF, 'bunden er underflangen');
  const bot = S.plates.filter((p) => /^KBU/.test(p.name));
  assert.equal(bot.length, nEdge);
  bot.forEach((p) => p.pts.forEach((q) => assert.ok(Math.abs(q[2] - (p.member.start[2] + D.zBF)) < 1e-9 || Math.abs(q[2] - (p.member.end[2] + D.zBF)) < 1e-9)));
  const web = S.plates.filter((p) => /^KBK/.test(p.name));
  assert.equal(web.length, nEdge);
  assert.ok(web.every((p) => p.t === 0.006 && Math.min(...p.pts.map((q) => q[2] - p.member.start[2])) > D.zBF - 1e-6));
  const xml = TR.buildStruxml(g.params, LIB, { geometry: g });
  assert.equal((xml.match(/<slab name=/g) || []).length, 3 * nEdge);

  // IPE 330: flangerne fra arealet, så skallerne har profilets areal
  const gi = geo({ profEdge: 'IPE|330' }), Di = TR.edgeShellPlates(LIB, gi).dims, si = TR.findSection(LIB, 'IPE|330');
  assert.deepEqual(gi.errors, []);
  assert.ok(Math.abs(2 * Di.b * Di.tf + Di.tw * (si.h - 2 * Di.tf) - si.area) < 1e-9);
  assert.ok(Math.abs(Di.tw - 0.0075) < 1e-6);

  // som profil: kantbjælken er I-profilet selv, uden KB-tværsnit med svøbplade
  const gb = geo({ liftEdgeModel: 'bar' });
  assert.deepEqual(gb.errors, []);
  assert.equal(gb.info.lift.edgeProfile, null);
  const xb = TR.buildStruxml(gb.params, LIB, { geometry: gb });
  assert.ok(!/name="Kantbjælke, /.test(xb) && /name="Svejst I, 250x20\+300x6\+250x20"/.test(xb));
});

test('løft: lodret + manglende vandrette tilføjer kun de fastholdelser, der mangler', () => {
  const geo = (o) => TR.computeGeometry(TR.normalizeParams(Object.assign({}, TR.DEFAULTS,
    { liftOn: true, liftShellH: 0, rotationDeg: 0, secAxes: false, liftSupport: 'vertical' }, o)));
  const hz = (g) => g.supports.filter((s) => s.lift && (s.motions.x > 0 || s.motions.y > 0));
  // uden andre understøtninger: de tre sædvanlige, statisk bestemt
  const g0 = geo({});
  assert.deepEqual(g0.info.hold.map((h) => h.name + ' ' + h.dir), ['L.1 X', 'L.2 Y', 'L.3 Y']);
  assert.equal(g0.info.holdDeterminate, true);
  // radialt i alle knuder langs kantbjælken, også løftepunkterne: taget kan kun dreje, så der mangler én tangentiel fastholdelse
  const g1 = geo({ liftHolds: [{ nodes: 'alle', r: true }] });
  assert.deepEqual(g1.errors, []);
  assert.deepEqual(g1.info.hold.map((h) => h.dir), ['tangentielt']);
  assert.equal(hz(g1).length, 4, 'alle fire løftepunkter er radialt fastholdt');
  assert.ok(g1.supports.filter((s) => s.lift).every((s) => s.motions.x === 1e10));
  assert.ok(!g1.warnings.some((w) => /^Løft:/.test(w)));
  // radialt og tangentielt to steder: allerede stabilt, ingen fastholdelser i løftepunkterne
  const g2 = geo({ liftHolds: [{ nodes: 'alle', r: true }, { nodes: 'KS.4, KS.16', t: true }] });
  assert.equal(g2.info.hold.length, 0);
  assert.ok(g2.supports.filter((s) => s.lift).every((s) => s.motions.x === 1e10 && s.motions.y === 0), 'kun de radiale fra »alle« i løftepunkterne');
  // jævnt fordelt radialt, 8 stk. fra KS.1 (rammer de fire løftepunkter): alle otte radiale bliver, og der mangler kun én tangentiel
  const g3 = geo({ liftHolds: [{ even: true, count: 8, start: 'KS.1', r: true }] });
  assert.deepEqual(g3.errors, []);
  const radial = g3.supports.filter((s) => s.motions.x > 0 && s.local && Math.abs(s.localX[0] * s.pos[0] + s.localX[1] * s.pos[1] - g3.info.R) < 1e-6);
  assert.equal(radial.length, 8, 'alle otte radiale understøtninger er med');
  assert.deepEqual(g3.info.hold.map((h) => h.dir), ['tangentielt']);
  assert.ok(g3.supports.filter((s) => s.lift).every((s) => s.motions.z > 0 && s.motions.x > 0));
  // er taget allerede stabilt, ændres intet
  const g4 = geo({ liftHolds: [{ even: true, count: 8, start: 'KS.1', r: true }, { nodes: 'KS.4, KS.16', t: true }] });
  assert.equal(g4.info.hold.length, 0);
  assert.equal(g4.supports.filter((s) => s.motions.y > 0).length, 2);
  // en eksplicit række i et løftepunkt er ikke længere en fejl
  assert.deepEqual(geo({ liftHolds: [{ nodes: 'KS.1', t: true }] }).liftHoldErrors, []);
  // kun tangentielt i én knude: X og Y mangler stadig to retninger
  assert.equal(geo({ liftHolds: [{ nodes: 'KS.4', t: true }] }).info.hold.length, 2);
});

test('løft: trækstænger af fladstål i stedet for de vandrette understøtninger', () => {
  const geo = (o) => TR.computeGeometry(TR.normalizeParams(Object.assign({}, TR.DEFAULTS,
    { liftOn: true, liftShellH: 0, rotationDeg: 0, secAxes: false, liftHolds: [{ even: true, count: 8, start: 'KS.1', r: true }] }, o)));
  const ties = (g) => g.members.filter((m) => m.group === 'tie');
  // på tværs: 8 knuder giver 4 stænger gennem centrum mellem modstående knuder
  const g = geo({ liftTies: 'across' });
  assert.deepEqual(g.errors, []);
  assert.deepEqual(ties(g).map((m) => m.tie.join('-')), ['KS.1-KS.13', 'KS.4-KS.16', 'KS.7-KS.19', 'KS.10-KS.22']);
  ties(g).forEach((m) => {
    assert.ok(m.truss && m.tensionOnly && m.prof === 'FL|100*10');
    assert.ok(Math.abs(Math.hypot(m.start[0] + m.end[0], m.start[1] + m.end[1])) < 1e-9, 'gennem centrum');
  });
  assert.equal(g.info.lift.ties, 4);
  // de radiale fastholdelser er væk: kun løftepunkterne er tilbage, og de får de tre manglende vandrette
  assert.equal(g.supports.length, 4);
  assert.equal(g.info.hold.length, 3);
  // rundt: lukket polygon mellem naboknuderne
  const gr = geo({ liftTies: 'ring', liftSupport: 'pinned' });
  assert.equal(ties(gr).length, 8);
  assert.deepEqual(ties(gr)[0].tie, ['KS.1', 'KS.4']);
  assert.deepEqual(ties(gr)[7].tie, ['KS.22', 'KS.1']);
  // på tværs uden modstående knude giver en advarsel
  assert.ok(geo({ liftTies: 'across', liftHolds: [{ nodes: 'KS.2, KS.14, KS.5', r: true }] }).warnings.some((w) => /KS\.5 har ingen modstående/.test(w)));
  // StruXML: gitterstænger med fladstålet, kun træk
  const xml = TR.buildStruxml(g.params, LIB, { geometry: g });
  assert.equal((xml.match(/<bar name="TS\.\d+" type="truss"/g) || []).length, 4);
  assert.ok(TR.quantities(g, LIB).tie.mass > 0);
  // uden trækstænger er alt som før
  assert.equal(ties(geo({})).length, 0);
});

test('løft: understøtninger og trækstænger på tværs ved løftepunkterne', () => {
  const geo = (o) => TR.computeGeometry(TR.normalizeParams(Object.assign({}, TR.DEFAULTS,
    { liftOn: true, liftShellH: 0, rotationDeg: 0, secOn: false, secAxes: false, liftCount: 4, liftNode: 'KS.1',
      liftHolds: [{ near: true, count: 3, r: true }], liftTies: 'across' }, o)));
  const ties = (g) => g.members.filter((m) => m.group === 'tie').map((m) => m.tie.join('-'));
  // 4 løftepunkter (KS.1, KS.7, KS.13, KS.19) med naboerne: 12 knuder, 6 trækstænger gennem centrum
  const g = geo({});
  assert.deepEqual(g.errors, []);
  assert.equal(g.params.liftHolds[0].near, true);
  assert.deepEqual(ties(g).sort(), ['KS.1-KS.13', 'KS.12-KS.24', 'KS.2-KS.14', 'KS.6-KS.18', 'KS.7-KS.19', 'KS.8-KS.20']);
  assert.ok(!g.warnings.some((w) => /modstående/.test(w)));
  // rækken følger løftepunkterne
  assert.ok(ties(geo({ liftNode: 'KS.2' })).some((t) => t === 'KS.3-KS.15' || t === 'KS.15-KS.3'));
  // med sektionsspær er naboerne KSM-knuderne
  const gs = geo({ secOn: true });
  assert.deepEqual(gs.errors, []);
  assert.ok(ties(gs).includes('KSM.24-KSM.12') || ties(gs).includes('KSM.12-KSM.24'));
  // hver 2. knude: med sektionsspær er naboerne de næste radialbjælker
  const g2 = geo({ secOn: true, liftHolds: [{ near: true, count: 3, step: 2, r: true }] });
  assert.deepEqual(g2.errors, []);
  assert.deepEqual(ties(g2).sort(), ['KS.1-KS.13', 'KS.12-KS.24', 'KS.2-KS.14', 'KS.6-KS.18', 'KS.7-KS.19', 'KS.8-KS.20']);
  assert.ok(geo({ liftHolds: [{ near: true, count: 3, step: 0, r: true }] }).liftHoldErrors.some((e) => /afstanden/.test(e)));
  // løft i ringbjælken: knuderne ved svøbet på samme radialbjælker
  const gr = geo({ liftAt: 'ring', liftNode: 'KR.1' });
  assert.deepEqual(gr.errors, []);
  assert.equal(ties(gr).length, 6);
  // 1 = kun løftepunkterne; et lige antal er en fejl
  assert.equal(ties(geo({ liftHolds: [{ near: true, count: 1, r: true }] })).length, 2);
  assert.ok(geo({ liftHolds: [{ near: true, count: 2, r: true }] }).liftHoldErrors.some((e) => /ulige/.test(e)));
});

test('løft: trækstængernes E-modul', () => {
  const base = { liftOn: true, liftShellH: 0, secAxes: false, liftTies: 'across', liftHolds: [{ even: true, count: 8, start: 'KS.1', r: true }] };
  const geo = (o) => TR.computeGeometry(TR.normalizeParams(Object.assign({}, TR.DEFAULTS, base, o)));
  const g = geo({ liftTieE: '100000' });
  assert.deepEqual(g.errors, []);
  const xml = TR.buildStruxml(g.params, LIB, { geometry: g });
  const mats = [...xml.matchAll(/<material guid="([^"]+)"[^>]*name="([^"]+)"><steel[^>]*Ek="([^"]+)"[^>]*G="([^"]+)"/g)];
  assert.equal(mats.length, 2);
  const tm = mats.find((m) => m[3] === '100000');
  assert.ok(tm && /TS E100000/.test(tm[2]) && tm[4] === '38462');
  // kun trækstængerne bruger den
  const uses = [...xml.matchAll(/<bar name="([^"]+)"[^>]*>\s*<bar_part[^>]*complex_material="([^"]+)"/g)].filter((m) => m[2] === tm[1]).map((m) => m[1]);
  assert.deepEqual(uses, ['TS.1', 'TS.2', 'TS.3', 'TS.4']);
  // tom = stålets: ingen ekstra materiale
  const x0 = TR.buildStruxml(geo({}).params, LIB, { geometry: geo({}) });
  assert.equal((x0.match(/<material guid=/g) || []).length, 1);
  assert.ok(geo({ liftTieE: '-5' }).errors.some((e) => /E-modul/.test(e)));
  // meget stort E (fx 100 × stål) er tilladt og skrives uden eksponent
  const big = geo({ liftTieE: '21000000' });
  assert.ok(!big.errors.some((e) => /E-modul/.test(e)));
  assert.ok(/Ek="21000000"/.test(TR.buildStruxml(big.params, LIB, { geometry: big })));
});

test('løft: linjeforbindelse mellem svøbpladen og bundprofilet', () => {
  const base = { liftOn: true, liftEdgeModel: 'shell', liftShellH: 2000, liftShellT: 6, rotationDeg: 0, covers: 'all', secOn: true,
    liftBotOn: true, liftBotProf: 'LE|100*10', liftBotConn: true, liftStiffOn: true, liftSupBottom: true, liftPtBottom: true };
  const par = (o) => TR.normalizeParams(Object.assign({}, TR.DEFAULTS, base, o));
  const geo = (o) => TR.computeGeometry(par(o));
  const nEdge = (g) => g.members.filter((m) => m.group === 'edge').length;
  const rad = (q) => Math.hypot(q[0], q[1]);
  [0, 300].forEach((h) => {
    const g = geo({ liftBotH: h });
    assert.deepEqual(g.errors, []);
    const ep = TR.edgeShellPlates(LIB, g), D = ep.dims;
    TR.placeEdgeShellSupports(LIB, g);
    // bundprofilet flyttes 10 mm radialt udad og rører hverken pladerne, afstivningerne eller understøtningerne
    const kbb = g.members.filter((m) => m.group === 'bot');
    kbb.forEach((m) => {
      assert.ok(Math.abs(rad(m.start) - rad(m.nodeStart) - 0.01) < 1e-9);
      assert.ok(Math.abs(m.start[2] - m.nodeStart[2] - D.zKBB) < 1e-12);
    });
    const ends = [].concat(...kbb.map((m) => [m.start, m.end]));
    const hit = (q) => ends.some((e) => Math.hypot(e[0] - q[0], e[1] - q[1], e[2] - q[2]) < 1e-6);
    g.members.filter((m) => m.group !== 'bot').forEach((m) => assert.ok(!hit(m.start) && !hit(m.end), m.name));
    g.supports.forEach((sp) => assert.ok(!hit(sp.pos), sp.name));
    ep.plates.forEach((q) => q.pts.forEach((pt) => assert.ok(!hit(pt), q.name)));
    // én linjeforbindelse pr. svøbplade: første linje på stangen, anden i pladen i profilets højde
    const sv = ep.plates.filter((q) => /^KBS/.test(q.name));
    assert.equal(sv.length, nEdge(g));
    sv.forEach((q, i) => {
      const c = q.lineConn;
      assert.equal(c.bar.name, 'KBB.' + (i + 1));
      assert.ok(Math.abs(c.a[2] - (q.pts[0][2] + h / 1000)) < 1e-12 && Math.abs(c.barA[2] - c.a[2]) < 1e-12);
      assert.ok(Math.abs(rad(c.barA) - rad(c.a) - 0.01) < 1e-9);
    });
    const xml = TR.buildStruxml(par({ liftBotH: h }), LIB, { timestamp: '2000-01-01T00:00:00.000' });
    assert.equal((xml.match(/<edge_connection /g) || []).length, 0);
    assert.equal((xml.match(/<connected_lines /g) || []).length, nEdge(g));
    const cl = /<connected_lines [^>]*>([\s\S]*?)<\/connected_lines>/.exec(xml)[1];
    const refs = [...cl.matchAll(/<ref guid="([^"]+)"\/>/g)].map((r) => r[1]);
    assert.equal(refs.length, 2);
    assert.match(xml, new RegExp('<bar_part guid="' + refs[0] + '"[^>]*name="KBB\\.1\\.1"'));
    assert.match(xml, new RegExp('<slab_part guid="' + refs[1] + '"[^>]*name="KBS1\\.1\\.1"'));
    assert.match(cl, /<rigidity><motions x_neg="10000000"|<motions x_neg="10000000"/);
  });
  // egen stivhed og afstand ind mod centrum
  const xml1 = TR.buildStruxml(par({ liftBotConnK: 5e6, liftBotConnKr: 2000 }), LIB, { timestamp: '2000-01-01T00:00:00.000' });
  assert.match(xml1, /<motions x_neg="5000000"[^>]*\/>\s*<rotations x_neg="2000"/);
  const gi = geo({ liftBotConnOff: -20 });
  TR.edgeShellPlates(LIB, gi); TR.placeEdgeShellSupports(LIB, gi);
  gi.members.filter((m) => m.group === 'bot').forEach((m) => assert.ok(Math.abs(rad(m.start) - rad(m.nodeStart) + 0.02) < 1e-9));
  // slået fra: profilet i pladen som før, ingen forbindelser
  const g0 = geo({ liftBotConn: false });
  assert.ok(!TR.edgeShellPlates(LIB, g0).plates.some((q) => q.lineConn));
  TR.placeEdgeShellSupports(LIB, g0);
  g0.members.filter((m) => m.group === 'bot').forEach((m) => assert.ok(Math.abs(rad(m.start) - rad(m.nodeStart)) < 1e-12));
  assert.ok(!TR.edgeShellPlates(LIB, geo({ liftBotOn: false })).plates.some((q) => q.lineConn));
  assert.ok(geo({ liftBotConnK: 0 }).errors.some((e) => /linjeforbindelsens stivheder/.test(e)));
  assert.ok(geo({ liftBotConnOff: 0 }).errors.some((e) => /afstand fra svøbpladen/.test(e)));
});
test('løft: notional load som FEM-Designs (Imp. X+, X-, Y+ og Y-)', () => {
  const run = (o) => {
    const p = TR.normalizeParams(Object.assign({}, TR.DEFAULTS,
      { liftOn: true, liftShellH: 1000, liftShellT: 8, liftNotionalOn: true, liftNotional: 1 }, o));
    const g = TR.computeGeometry(p);
    assert.deepEqual(g.errors, []);
    return { p, g, L: TR.computeLoads(g, LIB) };
  };
  const steelWeight = (g, D) => {
    // stængerne (uden kantbjælken som skaller) og pladerne med ρ · g = 7850 · 9,81 N/m³
    let W = 0;
    g.members.forEach((m) => {
      if (D && m.group === 'edge') return;
      const s = TR.findSection(LIB, m.prof || { radial: g.params.profRadial, ring: g.params.profRing, udv: g.params.profUdv, edge: g.params.profEdge, brace: g.params.profBrace, sec: g.params.profSec, tie: g.params.liftTieProf, bot: g.params.liftBotProf }[m.group]);
      W += s.area * 7850 * 9.81 / 1000 * TR.memberLength(m);
    });
    return W;
  };
  // profilmodel: én vandret last pr. retning med resultanten φ · (stængernes vægt + tagpladen)
  const { g, L } = run({});
  assert.deepEqual(L.errors, []);
  const dead = L.cases.find((c) => c.key === 'dead');
  const nc = L.cases.filter((c) => c.notionalDir !== undefined);
  assert.deepEqual(nc.map((c) => c.name), ['Imp. X+', 'Imp. X-', 'Imp. Y+', 'Imp. Y-']);
  const H = 0.01 * (steelWeight(g) + dead.Fz);
  assert.ok(Math.abs(L.notional.H - H) < 1e-9);
  nc.forEach((c) => {
    const r = c.notionalDir * Math.PI / 180;
    assert.ok(Math.abs(c.F[0] - H * Math.cos(r)) < 1e-6 && Math.abs(c.F[1] - H * Math.sin(r)) < 1e-6 && Math.abs(c.F[2]) < 1e-9, c.name);
    assert.equal(c.type, 'notional');
    assert.equal(c.duration, 'permanent');
  });
  // højst én punktlast pr. knude (gitterstænger, der mødes i en knude, giver ellers identiske kopier i FEM-Design)
  nc.forEach((c) => {
    const keys = c.loads.filter((Ld) => Ld.kind === 'point').map((Ld) => Ld.pos.map((x) => x.toFixed(6)).join(','));
    assert.equal(new Set(keys).size, keys.length, c.name);
  });
  // kombinationerne: egenlasten og den vandrette last med samme faktor
  const cb = L.combos.find((c) => c.name === 'Løft, Imp. Y+');
  assert.deepEqual(cb.items.map((it) => [it.key, it.gamma]), [['dead', 1], ['liftNotYp', 1]]);
  assert.equal(cb.type, 'ultimate_ordinary');
  assert.ok(L.combos.some((c) => c.name === 'Løft, Imp. Y-, karakteristisk' && c.type === 'serviceability_characteristic'));
  assert.equal(L.combos.length, 2 + 2 * 4);
  // uden profilbiblioteket kan vægten ikke regnes
  assert.ok(TR.computeLoads(g).errors.some((e) => /profilbiblioteket/.test(e)));
  // fra: ingen vandrette lasttilfælde
  const off = run({ liftNotionalOn: false }).L;
  assert.ok(!off.cases.some((c) => c.notionalDir !== undefined));
  assert.equal(off.combos.length, 2);
  // kantbjælken som stålskaller: pladerne får vandrette fladelaster, og stængerne i bunden af svøbet ligger i deres kote
  const sh = run({ liftEdgeModel: 'shell', liftBotOn: true });
  assert.deepEqual(sh.L.errors, []);
  const S = TR.edgeShellPlates(LIB, sh.g);
  const Wp = S.plates.reduce((a, pl) => {
    // polygonens areal (Newell)
    const P = pl.pts, n = [0, 0, 0];
    P.forEach((a, k) => { const b = P[(k + 1) % P.length]; n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1]); });
    const A = Math.hypot(...n) / 2;
    return a + pl.t * 7850 * 9.81 / 1000 * A;
  }, 0);
  const c0 = sh.L.cases.find((c) => c.key === 'liftNotXp');
  assert.ok(Math.abs(c0.F[0] - 0.01 * (steelWeight(sh.g, true) + Wp + dead.Fz)) < 1e-6);
  assert.equal(c0.loads.filter((Ld) => Ld.slab).length, S.plates.length);
  const xml = TR.buildStruxml(sh.p, LIB, { geometry: sh.g, loads: sh.L });
  // som FEM-Design skriver den: lasttilfælde af typen notional, og lasterne markeret og tilknyttet stang eller plade
  assert.match(xml, /<load_case type="notional" duration_class="permanent" [^>]*name="Imp\. X-"/);
  const nGuid = /<load_case type="notional" [^>]*guid="([^"]+)"[^>]*name="Imp\. Y-"/.exec(xml)[1];
  const tags = xml.split('\n').filter((l) => l.includes('load_case="' + nGuid + '"'));
  assert.ok(tags.length > 0);
  tags.forEach((l) => assert.ok(/auto_force_dir="y" auto_force_sign="minus" auto_force_type="notional"/.test(l), l));
  tags.filter((l) => /<line_load/.test(l)).forEach((l) => assert.ok(/assigned_structure="[^"]+"/.test(l), l));
  const slabGuids = new Set([...xml.matchAll(/<slab_part guid="([^"]+)"/g)].map((m) => m[1]));
  assert.equal(tags.filter((l) => /<surface_load/.test(l) && slabGuids.has((/assigned_structure="([^"]+)"/.exec(l) || [])[1])).length, S.plates.length);
  // fejl
  const bad = (o) => TR.computeGeometry(TR.normalizeParams(Object.assign({}, TR.DEFAULTS, { liftOn: true, liftNotionalOn: true }, o))).errors;
  assert.ok(bad({ liftNotional: 0 }).some((e) => /notional load/.test(e)));
  assert.ok(bad({ liftNotional: 120 }).some((e) => /notional load/.test(e)));
});
