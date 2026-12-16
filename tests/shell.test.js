'use strict';
// Skalmodellen af én radialbjælke (TankShell): skallerne hænger sammen, lasterne er enhedslaster i ligevægt,
// og understøtningerne sidder i enderne og i topflangen ved udvekslingsringene.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load } = require('./load');

const { TR, TS, LIB } = load();
const CASES_DIR = path.join(__dirname, 'cases');
const TOL = 1e-6;

function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function len(a) { return Math.hypot(...a); }
function same(a, b) { return len(sub(a, b)) < TOL; }
function sameEdge(e, f) { return (same(e[0], f[0]) && same(e[1], f[1])) || (same(e[0], f[1]) && same(e[1], f[0])); }

// punktet q ligger i den plane firkant P (indenfor eller på kanten)
function onQuad(q, P) {
  const n = cross(sub(P[1], P[0]), sub(P[3], P[0])), ln = len(n);
  if (Math.abs(dot(sub(q, P[0]), n)) / ln > TOL) return false;
  for (let k = 0; k < 4; k++) {
    const a = P[k], b = P[(k + 1) % 4];
    if (dot(cross(sub(b, a), sub(q, a)), n) / ln < -TOL) return false;
  }
  return true;
}

function wellFormed(xml) {
  const stack = [], re = /<(\/?)([A-Za-z_][\w.-]*)[^>]*?(\/?)>/g;
  const body = xml.replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->/g, '');
  let m;
  while ((m = re.exec(body))) {
    if (m[3]) continue;
    if (!m[1]) stack.push(m[2]);
    else assert.equal(stack.pop(), m[2], 'forkert indlejring ved </' + m[2] + '>');
  }
  assert.deepEqual(stack, []);
}

fs.readdirSync(CASES_DIR).filter((f) => f.endsWith('.json')).sort().forEach((file) => {
  const spec = JSON.parse(fs.readFileSync(path.join(CASES_DIR, file), 'utf8'));
  const params = Object.assign({}, TR.DEFAULTS, spec.params);
  params.combos = TR.normCombos(params.combos);

  test('skalmodel af RB.1: ' + file, () => {
    const geom = TR.computeGeometry(params);
    let guid = 0;
    const res = TS.buildRafterStruxml(TR, geom, LIB, {
      timestamp: '2000-01-01T00:00:00.000', guid: () => '00000000-0000-4000-8000-' + String(++guid).padStart(12, '0')
    });
    const { xml, rafter: R, cases, supports } = res;
    const radial = geom.members.filter((m) => m.group === 'radial' && m.index === 0);
    wellFormed(xml);

    // tre skaller pr. stykke af RB.1, og bjælkemodellen ved siden af med én stang pr. stykke; ingen dæk
    assert.equal(R.pieces.length, radial.length);
    assert.equal((xml.match(/<slab /g) || []).length, 3 * radial.length);
    assert.equal((xml.match(/<bar /g) || []).length, radial.length);
    assert.ok(!xml.includes('<cover '));
    assert.equal((xml.match(/<load_case type=/g) || []).length, 6);
    assert.equal((xml.match(/<load_combination /g) || []).length, 6);
    assert.ok(xml.indexOf('<bar ') < xml.indexOf('<slab '), 'stængerne skal stå før skallerne');
    assert.ok(xml.includes('<sections>') && xml.indexOf('</entities>') < xml.indexOf('<sections>'));

    const allPlates = [];
    R.pieces.forEach((pc) => {
      const [web, top, bot] = pc.plates;
      allPlates.push(web.pts, top.pts, bot.pts);
      assert.equal(web.t, R.dims.tw);
      assert.equal(top.t, R.dims.tf);
      const n = cross(sub(web.pts[1], web.pts[0]), sub(web.pts[3], web.pts[0]));
      assert.ok(Math.abs(n[2]) / len(n) < 1e-9, 'kroppen er ikke lodret');
      pc.plates.forEach((pl) => {
        const nn = cross(sub(pl.pts[1], pl.pts[0]), sub(pl.pts[3], pl.pts[0]));
        assert.ok(Math.abs(dot(sub(pl.pts[2], pl.pts[0]), nn)) / len(nn) < 1e-9, 'skallen er ikke plan');
      });
      assert.ok(onQuad(web.pts[2], top.pts) && onQuad(web.pts[3], top.pts));
      assert.ok(onQuad(web.pts[0], bot.pts) && onQuad(web.pts[1], bot.pts));
    });
    // nabostykkerne deler endekanterne
    for (let j = 0; j < R.pieces.length - 1; j++) {
      for (let k = 0; k < 3; k++) {
        const P = R.pieces[j].plates[k].pts, Q = R.pieces[j + 1].plates[k].pts;
        assert.ok(sameEdge([P[1], P[2]], [Q[0], Q[3]]), 'stykke ' + (j + 1) + '/' + (j + 2) + ' skal ' + k + ' hænger ikke sammen');
      }
    }
    const onPlate = (q) => allPlates.some((P) => onQuad(q, P));

    // trykket: i ligevægt, N = 1 kN ind i hver ende, og hvert stykke får rent normalkraft
    let F = [0, 0, 0];
    cases[0].lines.forEach((l) => { F = add(F, scale(l.dir, l.val * len(sub(l.b, l.a)))); });
    cases[0].points.forEach((q) => { F = add(F, scale(q.dir, q.val)); });
    assert.ok(len(F) < 1e-9, 'trykket er ikke i ligevægt: ' + F);
    const first = R.pieces[0];
    let Nin = 0;
    cases[0].lines.slice(0, 3).forEach((l) => { Nin += dot(l.dir, first.x) * l.val * len(sub(l.b, l.a)); });
    assert.ok(Math.abs(Nin - TS.UNIT_N) < 1e-9, 'trykket ved ringbjælken er ' + Nin);
    assert.equal(cases[0].points.length, R.pieces.length - 1 - R.pieces.filter((pc, j) => j < R.pieces.length - 1 && same(pc.x, R.pieces[j + 1].x)).length);
    // linjelasterne: samlet q·L lodret, nedad og opad, langs overflangens midte
    const total = R.pieces.reduce((a, pc) => a + pc.length, 0);
    [[1, -1], [2, 1]].forEach(([ci, sgn]) => {
      let Fz = 0;
      cases[ci].lines.forEach((l) => {
        Fz += l.dir[2] * l.val * len(sub(l.b, l.a));
        assert.ok(R.pieces.some((pc) => onQuad(l.a, pc.plates[1].pts) && onQuad(l.b, pc.plates[1].pts)), 'lasten ligger ikke i overflangen');
      });
      assert.ok(Math.abs(Fz - sgn * TS.UNIT_Q * total) < 1e-9);
    });
    cases.forEach((c) => c.lines.forEach((l) => assert.ok(onPlate(l.a) && onPlate(l.b), 'en linjelast ligger ikke på en skal')));
    cases[0].points.forEach((q) => assert.ok(onPlate(q.pos)));

    // understøtningerne: gaffellejer i begge ender og én sidefastholdelse i topflangen pr. udvekslingsring
    supports.filter((s) => !/^B\./.test(s.name)).forEach((s) => assert.ok(onPlate(s.pos), s.name + ' sidder ikke på en skal'));

    // bjælkemodellen: 3 m vandret på tværs, samme laster i egne tilfælde, lejer i knuderne
    const ov = scale(R.pieces[0].y, 3);
    assert.ok(Math.abs(R.pieces[0].y[2]) < 1e-12);
    const bars = [...xml.matchAll(/<bar name="(RBB[^"]+)"[\s\S]*?<curve type="line">\s*<point x="([^"]+)" y="([^"]+)" z="([^"]+)"\/>\s*<point x="([^"]+)" y="([^"]+)" z="([^"]+)"\/>/g)];
    assert.equal(bars.length, R.pieces.length);
    bars.forEach((b, j) => {
      assert.ok(same([+b[2], +b[3], +b[4]], add(R.pieces[j].member.start, ov)) && same([+b[5], +b[6], +b[7]], add(R.pieces[j].member.end, ov)));
    });
    const bc = res.beamCases;
    assert.deepEqual(bc.map((c) => c.name), ['Tryk N – bjælkemodel', 'Last ned – bjælkemodel', 'Last op – bjælkemodel']);
    let FB = [0, 0, 0];
    bc[0].points.forEach((q) => { FB = add(FB, scale(q.dir, q.val)); });
    assert.ok(len(FB) < 1e-9);
    let FzB = 0;
    bc[1].lines.forEach((l) => { FzB += l.dir[2] * l.val * len(sub(l.b, l.a)); });
    assert.ok(Math.abs(FzB + TS.UNIT_Q * total) < 1e-9);
    const bs = supports.filter((s) => /^B\./.test(s.name));
    assert.equal(bs.length, 2 + R.holds.length);
    assert.deepEqual(bs.find((s) => s.name === 'B.GL.R').m, [true, true, true]);
    assert.deepEqual(bs.find((s) => s.name === 'B.GL.R').r, [true, false, false]);
    R.holds.forEach((h) => assert.ok(bs.some((s) => s.name === 'B.SF.' + h.ring && same(s.pos, add(h.node, ov)))));
    // trykket i bjælkemodellen: ingen punktlast står på en understøtning (FEM-Design fører den direkte ned i den),
    // men 1 mm inde på en af stængerne, og trykket i enderne går langs stængernes akse
    bc[0].points.forEach((q) => {
      bs.forEach((s) => assert.ok(len(sub(q.pos, s.pos)) > 0.0005, 'punktlast på ' + s.name));
      const onBar = R.pieces.some((pc) => {
        const a = add(pc.member.start, ov), b = add(pc.member.end, ov), t = dot(sub(q.pos, a), pc.x);
        return t > 0 && t < pc.length && len(sub(q.pos, add(a, scale(pc.x, t)))) < 1e-9;
      });
      assert.ok(onBar, 'punktlasten ligger ikke på en stang');
    });
    assert.ok(same(bc[0].points[0].pos, add(add(R.pieces[0].member.start, ov), scale(R.pieces[0].x, 0.001))));
    assert.ok(same(bc[0].points[1].pos, add(add(R.pieces[R.pieces.length - 1].member.end, ov), scale(R.pieces[R.pieces.length - 1].x, -0.001))));
    assert.equal(R.holds.length, geom.info.radii.length);
    R.holds.forEach((h) => {
      const top = h.piece.plates[1].pts;
      assert.ok(onQuad(h.pos, top), 'SF.' + h.ring + ' sidder ikke i topflangen');
      assert.ok(Math.abs(Math.hypot(h.node[0], h.node[1]) - geom.info.radii[h.ring - 1]) < TOL);
    });
    const sf = supports.filter((s) => /^SF\./.test(s.name));
    assert.equal(sf.length, geom.info.radii.length);
    sf.forEach((s) => assert.deepEqual(s.m, [false, true, false]));
    assert.equal(supports.filter((s) => s.m[0] && !/^B\./.test(s.name)).length, 1, 'aksialt fastholdt ét sted');
  });
});

test('skalmodel: tykkelser af IPE 330 og HE 300 B', () => {
  const near = (d, e) => Object.keys(e).forEach((k) => assert.ok(Math.abs(d[k] - e[k]) < 1e-9, k + ': ' + JSON.stringify(d)));
  near(TS.plateDims(TR, LIB, 'IPE|330'), { h: 0.33, b: 0.16, tf: 0.0115, tw: 0.0075 });
  near(TS.plateDims(TR, LIB, 'HE-B|300'), { h: 0.3, b: 0.3, tf: 0.019, tw: 0.011 });
});

test('skalmodel: andre profiler end I og H afvises', () => {
  assert.throws(() => TS.plateDims(TR, LIB, 'UPE|300'), /kun lave radialbjælker af/);
});

test('skalmodel: indstillingerne fra fanen Skalmodel', () => {
  const params = Object.assign({}, TR.DEFAULTS);
  params.combos = TR.normCombos(params.combos);
  const geom = TR.computeGeometry(params);
  const op = TS.options({ beam: '3', meshSize: '50', endPlate: '10', axialAt: 'shell', holdPos: 'centre', holdRings: '1; 3',
    holdStiff: '500', caseUp: false, N: '2', q: '2,5', qPos: 'bottom' }, geom);
  assert.deepEqual(op.errors, []);
  assert.equal(op.o.index, 2);
  const { xml, rafter: R, cases, supports } = TS.buildRafterStruxml(TR, geom, LIB, op.o);
  wellFormed(xml);
  // RB.3, fem stykker med krop og flanger plus to endeplader
  assert.ok(R.pieces.every((pc) => pc.member.index === 2));
  assert.equal((xml.match(/<slab /g) || []).length, 3 * R.pieces.length + 2);
  assert.equal((xml.match(/val="0.01"/g) || []).length, 2);
  assert.ok(/mesh_size="0.05"/.test(xml));
  R.endPlates.forEach((pl) => assert.ok(supports.filter((s) => /^GL\./.test(s.name)).some((s) => onQuad(s.pos, pl.pts))));
  // aksialt ved svøbet, sidefastholdelse som fjeder i systemlinjen ved ring 1 og 3
  assert.deepEqual(supports.filter((s) => s.m[0] === true).map((s) => s.name), ['GL.S', 'B.GL.S']);
  assert.deepEqual(R.holds.map((h) => h.ring), [1, 3]);
  R.holds.forEach((h) => assert.ok(same(h.pos, h.node)));
  supports.filter((s) => /^SF\./.test(s.name)).forEach((s) => assert.deepEqual(s.m, [false, 500, false]));
  assert.ok(xml.includes('y_neg="500" y_pos="500"'));
  // to lasttilfælde, N = 2 kN og q = 2,5 kN/m langs underflangen
  assert.deepEqual(cases.map((c) => c.name), ['Tryk N', 'Last ned på underflange']);
  let Nin = 0;
  cases[0].lines.slice(0, 3).forEach((l) => { Nin += dot(l.dir, R.pieces[0].x) * l.val * len(sub(l.b, l.a)); });
  assert.ok(Math.abs(Nin - 2) < 1e-9);
  const total = R.pieces.reduce((a, pc) => a + pc.length, 0);
  let Fz = 0;
  cases[1].lines.forEach((l) => {
    Fz += l.dir[2] * l.val * len(sub(l.b, l.a));
    assert.ok(R.pieces.some((pc) => onQuad(l.a, pc.plates[2].pts) && onQuad(l.b, pc.plates[2].pts)), 'lasten ligger ikke i underflangen');
  });
  assert.ok(Math.abs(Fz + 2.5 * total) < 1e-9);
  assert.equal((xml.match(/<load_combination /g) || []).length, 4);

  // ingen sidefastholdelse og ingen bjælkemodel
  const none = TS.buildRafterStruxml(TR, geom, LIB, TS.options({ holdPos: 'none', beamOffset: '0' }, geom).o);
  assert.equal(none.rafter.holds.length, 0);
  assert.ok(!none.xml.includes('name="SF.') && !none.xml.includes('<bar ') && !none.xml.includes('<sections>'));
  assert.equal(none.beamCases.length, 0);

  // fejl i indstillingerne
  const bad = TS.options({ beam: 99, meshSize: -1, holdRings: '7', holdStiff: '-2', caseN: false, caseDown: false, caseUp: false, beamOffset: '-1' }, geom);
  assert.equal(bad.errors.length, 6, bad.errors.join(' | '));
});

// regnearket til kalibrering af kipnings-β: skabelonen udfyldes for den valgte radialbjælke
test('skalmodel: regnearket til kalibrering af kipnings-β udfyldes', async () => {
  const { BETA_XLSX, TC } = load();
  const params = Object.assign({}, TR.DEFAULTS, { bkRadialTop: 0.8, bkRadialBottom: 1.2 });
  params.combos = TR.normCombos(params.combos);
  const geom = TR.computeGeometry(params);
  const ab = BETA_XLSX.buffer.slice(BETA_XLSX.byteOffset, BETA_XLSX.byteOffset + BETA_XLSX.length);
  const parts = TC.unzip(ab), files = {}, dec = new TextDecoder();
  for (const k of Object.keys(parts)) files[k] = dec.decode(await TC.inflate(parts[k]));
  const op = TS.options({ beam: 2 }, geom);
  const res = TS.betaWorkbook(TR, geom, LIB, op.o, files);
  const R = TS.rafter(TR, geom, LIB, op.o);
  const cell = (xml, ref) => { const m = new RegExp('<c r="' + ref + '"[^>]*?(?:/>|>([\\s\\S]*?)</c>)').exec(xml); assert.ok(m, ref); return m[1] || ''; };
  const num = (xml, ref) => Number(/<v>([^<]*)<\/v>/.exec(cell(xml, ref))[1]);
  const txt = (xml, ref) => (/<t[^>]*>([^<]*)<\/t>/.exec(cell(xml, ref)) || [])[1];
  const K = res.files['xl/worksheets/sheet2.xml'], S = res.files['xl/worksheets/sheet3.xml'], L = res.files['xl/worksheets/sheet4.xml'];
  wellFormed(K); wellFormed(S); wellFormed(L);
  // antal sektioner, længder og styrende sektion (midt på spæret)
  assert.equal(num(K, 'C5'), R.pieces.length);
  assert.equal(res.sections, R.pieces.length);
  const lens = R.pieces.map((pc) => pc.length), tot = lens.reduce((a, l) => a + l, 0);
  assert.ok(Math.abs(num(K, 'C6') - tot) < 1e-3);
  assert.equal(txt(K, 'C7'), 'Nej');
  lens.forEach((l, j) => assert.ok(Math.abs(num(S, 'C' + (11 + j)) - l) < 1e-3));
  assert.equal(cell(S, 'C' + (11 + lens.length)), '');
  // hvilken sektion er hvilken: nummereret fra ringbjælken, med stykkets navn og radier i kolonne J
  assert.match(txt(S, 'B10'), /1 = ved ringbjælken/);
  assert.equal(txt(S, 'K10'), 'Stykke i modellen');
  assert.match(txt(S, 'K11'), new RegExp('^' + R.pieces[0].member.name.replace('.', '\\.') + ', r = [\\d,]+–[\\d,]+ m, ved ringbjælken$'));
  assert.match(txt(S, 'K' + (10 + lens.length)), /ved svøbet \(kantbjælken\)$/);
  assert.ok(!S.includes('<c r="K' + (11 + lens.length) + '"'));
  assert.match(S, /<dimension ref="B1:K60"\/>/);
  assert.match(S, /<col min="11" max="11"/);
  // søjlevirkning: β søjle i kolonne J (formel), I_y og I_z udfyldt, α_cr tom, N_Ed = trykket
  assert.ok(cell(S, 'J11').includes('Kalibrering!$C$74/D11'));
  assert.ok(Math.abs(num(K, 'C72') - 11766.9) < 1);
  assert.ok(Math.abs(num(K, 'C73') - 788.1) < 0.5);
  assert.equal(cell(K, 'C67'), '');
  assert.equal(num(K, 'C68'), 1);
  assert.equal(txt(K, 'C70'), 'z');
  assert.ok(cell(K, 'C74').includes('PI()*SQRT('));
  assert.match(txt(K, 'E5'), /sektion 1 er ved ringbjælken/);
  let x = 0, gov = 0;
  while (x + lens[gov] < tot / 2) x += lens[gov++];
  assert.equal(num(K, 'C14'), gov + 1);
  assert.equal(num(K, 'C42'), gov + 1);
  // start-β fra modellens kipnings-β, og α_cr og M_Ed,max står tomme til brugeren
  assert.equal(num(K, 'C16'), 0.8);
  assert.equal(num(K, 'C44'), 1.2);
  ['C11', 'C12', 'C39', 'C40', 'F19', 'F21', 'D20', 'F47', 'F50'].forEach((r) => assert.equal(cell(K, r), '', r));
  assert.match(txt(K, 'E5'), /^RB\.2, IPE 330: \d+ sektioner/);
  assert.match(txt(K, 'E11'), /Last ned på overflange/);
  // formlerne og formaterne er urørte
  assert.match(K, /<c r="C13" s="\d+"[^>]*><f>IF\(OR\(C11="",C12=""\),"",C11\*C12\)<\/f>/);
  assert.match(K, /<c r="C16" s="17"><v>0.8<\/v><\/c>/);
  // lastformerne: eksemplerne er væk, de to lasttilfælde står klar
  assert.equal(txt(L, 'C6'), 'Last ned på overflange');
  assert.equal(txt(L, 'D7'), 'Bund');
  ['E6', 'F6', 'H6', 'I6', 'E7'].forEach((r) => assert.equal(cell(L, r), '', r));
  assert.ok(cell(L, 'G6').includes('<f'));
  assert.match(res.files['xl/workbook.xml'], /<calcPr[^>]*fullCalcOnLoad="1"\/>/);
  // skabelonens gemte resultater og beregningskæde er fjernet
  assert.ok(!/<\/f><v>/.test(K) && !/<\/f><v>/.test(S) && !/<\/f><v>/.test(L));
  assert.ok(!res.files['xl/calcChain.xml'] && !res.files['[Content_Types].xml'].includes('calcChain') && !res.files['xl/_rels/workbook.xml.rels'].includes('calcChain'));
  // kan pakkes som zip igen
  const z = await TC.zip(res.files);
  const back = TC.unzip(z.buffer);
  assert.deepEqual(Object.keys(back).sort(), Object.keys(files).filter((k) => k !== 'xl/calcChain.xml').sort());
});

test('skalmodel: lejerne vælges for hver ende og gælder også bjælkemodellen', () => {
  const params = Object.assign({}, TR.DEFAULTS);
  params.combos = TR.normCombos(params.combos);
  const geom = TR.computeGeometry(params);
  const op = TS.options({ supRing: 'lateral', supShell: 'fork', rotRing: 'fixed', rotShell: 'free' }, geom);
  assert.deepEqual(op.errors, []);
  assert.equal(TS.supportText(op.o), 'ved ringbjælken sidefastholdt med fri vridning, indspændt om den stærke akse og ved svøbet gaffelleje');
  assert.equal(TS.supportText(TS.options({}, geom).o), 'gaffellejer i begge ender');
  const { xml, supports } = TS.buildRafterStruxml(TR, geom, LIB, op.o);
  wellFormed(xml);
  const by = (n) => supports.find((s) => s.name === n);
  // ringbjælken: midten på tværs (fri vridning), over- og underkanten aksialt (indspændt)
  assert.deepEqual(by('GL.R').m, [true, true, true]);
  assert.deepEqual(by('GL.RO').m, [true, false, true]);
  assert.deepEqual(by('GL.RU').m, [true, false, true]);
  // svøbet: gaffelleje som standard
  assert.deepEqual(by('GL.S').m, [false, false, true]);
  assert.deepEqual(by('GL.SO').m, [false, true, true]);
  assert.deepEqual(by('B.GL.R').m, [true, true, true]);
  assert.deepEqual(by('B.GL.R').r, [false, true, false]);
  assert.deepEqual(by('B.GL.S').m, [false, true, true]);
  assert.deepEqual(by('B.GL.S').r, [true, false, false]);
  // fri på tværs ved svøbet: ingen fastholdelse på tværs og ingen vridning
  const o2 = TS.options({ supShell: 'free' }, geom).o, s2 = TS.buildRafterStruxml(TR, geom, LIB, o2).supports;
  ['GL.S', 'GL.SO', 'GL.SU', 'B.GL.S'].forEach((n) => assert.equal(s2.find((s) => s.name === n).m[1], false, n));
  assert.deepEqual(s2.find((s) => s.name === 'B.GL.S').r, [false, false, false]);
  // ustabile valg afvises
  assert.match(TS.options({ supRing: 'free', supShell: 'free', holdPos: 'none' }, geom).errors.join(' '), /på tværs et sted/);
  assert.match(TS.options({ supRing: 'lateral', supShell: 'lateral', holdPos: 'centre' }, geom).errors.join(' '), /mod vridning/);
  assert.deepEqual(TS.options({ supRing: 'lateral', supShell: 'lateral', holdPos: 'top' }, geom).errors, []);
  assert.match(TS.options({ supRing: 'x' }, geom).errors.join(' '), /Ukendt leje/);
});

test('skalmodel: fastholdelserne som linjeunderstøtninger', () => {
  const params = Object.assign({}, TR.DEFAULTS);
  params.combos = TR.normCombos(params.combos);
  const geom = TR.computeGeometry(params);
  const op = TS.options({ supType: 'line', supShell: 'lateral', rotShell: 'fixed', holdStiff: '300' }, geom);
  assert.deepEqual(op.errors, []);
  assert.match(TS.supportText(op.o), /linjeunderstøtninger/);
  const { xml, rafter: R, supports, lineSupports: ls } = TS.buildRafterStruxml(TR, geom, LIB, op.o);
  wellFormed(xml);
  const first = R.pieces[0], last = R.pieces[R.pieces.length - 1], by = (n) => ls.find((s) => s.name === n);
  // endekanterne: én linje fra under- til overkant af kroppen, lokal x langs linjen, lokal y på tværs
  const gr = by('GL.R'), gs = by('GL.S');
  assert.ok(same(gr.a, add(first.member.start, scale(first.mS, -R.d))) && same(gr.b, add(first.member.start, scale(first.mS, R.d))));
  assert.ok(same(gs.a, add(last.member.end, scale(last.mE, -R.d))) && same(gs.b, add(last.member.end, scale(last.mE, R.d))));
  [gr, gs].forEach((s) => { assert.ok(Math.abs(dot(s.x, s.y)) < 1e-9); assert.ok(same(s.y, first.y)); });
  // ringbjælken: gaffelleje og aksialt (punkt i midten); svøbet: kun sidefastholdt (punkt) og indspændt (linjen aksialt)
  assert.deepEqual(gr.m, [true, true, false]);
  assert.deepEqual(gs.m, [true, false, true]);
  assert.deepEqual(supports.find((s) => s.name === 'GL.R').m, [true, false, false]);
  assert.deepEqual(supports.find((s) => s.name === 'GL.S').m, [false, true, false]);
  assert.equal(supports.filter((s) => /^GL\.[RS][OU]$/.test(s.name)).length, 0);
  // sidefastholdelserne ved udvekslingerne er altid punkter i topflangen, med stivheden uændret
  assert.equal(ls.filter((s) => /^SF\./.test(s.name)).length, 0);
  const sf = supports.filter((s) => /^SF\./.test(s.name));
  assert.equal(sf.length, R.holds.length);
  sf.forEach((s, k) => { assert.ok(same(s.pos, R.holds[k].pos)); assert.deepEqual(s.m, [false, 300, false]); });
  assert.equal((xml.match(/<line_support /g) || []).length, 2);
  assert.ok(xml.includes('moving_local="false"'));
  assert.ok(xml.includes('x_neg="10000000" x_pos="10000000"'));
  // bjælkemodellen har stadig punkter
  assert.ok(supports.some((s) => s.name === 'B.GL.R') && supports.some((s) => s.name === 'B.GL.S'));
});

test('skalmodel: vridningsfastholdt i topflange og midt på kroppen', () => {
  const params = Object.assign({}, TR.DEFAULTS);
  params.combos = TR.normCombos(params.combos);
  const geom = TR.computeGeometry(params);
  const op = TS.options({ supShell: 'topWeb', holdPos: 'none' }, geom);
  assert.deepEqual(op.errors, []);
  assert.equal(TS.supportText(op.o), 'ved ringbjælken gaffelleje og ved svøbet vridningsfastholdt i topflangen og midt på kroppen');
  const { xml, rafter: R, supports } = TS.buildRafterStruxml(TR, geom, LIB, op.o);
  wellFormed(xml);
  const last = R.pieces[R.pieces.length - 1], by = (n) => supports.find((s) => s.name === n);
  // kun midten og overkanten på tværs, underkanten fri på tværs; lodret som altid
  assert.deepEqual(by('GL.S').m, [false, true, true]);
  assert.deepEqual(by('GL.SO').m, [false, true, true]);
  assert.deepEqual(by('GL.SU').m, [false, false, true]);
  assert.ok(same(by('GL.SO').pos, add(last.member.end, scale(last.mE, R.d))));
  assert.ok(!supports.some((s) => /^GL\.S[OU]\d$/.test(s.name)));
  // bjælkemodellen: på tværs og mod vridning som et gaffelleje
  assert.deepEqual(by('B.GL.S').m, [false, true, true]);
  assert.deepEqual(by('B.GL.S').r, [true, false, false]);
  // alene ved begge ender er bjælken fastholdt mod vridning
  assert.deepEqual(TS.options({ supRing: 'lateral', supShell: 'topWeb', holdPos: 'none' }, geom).errors, []);
  // som linjer: endekanten kun i sin retning, de to vandrette fastholdelser som punkter
  const L = TS.buildRafterStruxml(TR, geom, LIB, TS.options({ supType: 'line', supShell: 'topWeb' }, geom).o);
  assert.deepEqual(L.lineSupports.find((s) => s.name === 'GL.S').m, [true, false, false]);
  assert.deepEqual(L.supports.find((s) => s.name === 'GL.S').m, [false, true, false]);
  assert.deepEqual(L.supports.find((s) => s.name === 'GL.SO').m, [false, true, false]);
  assert.ok(!L.supports.some((s) => s.name === 'GL.SU'));
});

test('skalmodel: indspændt om den svage akse ved ringbjælken', () => {
  const params = Object.assign({}, TR.DEFAULTS);
  params.combos = TR.normCombos(params.combos);
  const geom = TR.computeGeometry(params);
  assert.match(TS.options({ weakRing: 'x' }, geom).errors.join(' '), /svage akse/);
  assert.match(TS.options({ weakRing: 'fixed', supRing: 'free' }, geom).errors.join(' '), /fastholdt på tværs/);
  assert.match(TS.options({ weakRing: 'fixed', weakDist: '0' }, geom).errors.join(' '), /Afstanden fra enden/);
  const op = TS.options({ weakRing: 'fixed' }, geom);
  assert.deepEqual(op.errors, []);
  assert.equal(op.o.weakDist, 0.29);
  assert.equal(TS.supportText(op.o), 'ved ringbjælken gaffelleje, indspændt om den svage akse og ved svøbet gaffelleje');
  assert.match(TS.supportText(TS.options({ weakRing: 'fixed', rotRing: 'fixed' }, geom).o), /indspændt om den stærke og den svage akse/);
  const { xml, rafter: R, supports } = TS.buildRafterStruxml(TR, geom, LIB, op.o);
  wellFormed(xml);
  const first = R.pieces[0], by = (n) => supports.find((s) => s.name === n);
  // gaffelleje: to vandrette fastholdelser 290 mm inde, i over- og underkanten, uden endeplade
  const W = add(first.member.start, scale(first.x, 0.29));
  assert.deepEqual(by('GL.RVO').m, [false, true, false]);
  assert.deepEqual(by('GL.RVU').m, [false, true, false]);
  assert.ok(same(by('GL.RVO').pos, add(W, scale(first.z, R.d))));
  assert.ok(same(by('GL.RVU').pos, add(W, scale(first.z, -R.d))));
  assert.ok(!by('GL.RV') && !supports.some((s) => /^GL\.SV/.test(s.name)));
  // den stærke akse er stadig fri
  assert.equal(by('GL.RO').m[0], false);
  // bjælkemodellen: rotationen om den svage akse fastholdt
  assert.deepEqual(by('B.GL.R').r, [true, false, true]);
  assert.deepEqual(by('B.GL.S').r, [true, false, false]);
  // i topflange og krop: overkanten og midten; afstanden kan ændres
  const s2 = TS.buildRafterStruxml(TR, geom, LIB, TS.options({ weakRing: 'fixed', supRing: 'topWeb', weakDist: '400' }, geom).o).supports;
  assert.ok(same(s2.find((s) => s.name === 'GL.RV').pos, add(first.member.start, scale(first.x, 0.4))));
  assert.ok(s2.some((s) => s.name === 'GL.RVO') && !s2.some((s) => s.name === 'GL.RVU'));
  // også med linjeunderstøtninger er det punkter
  const L = TS.buildRafterStruxml(TR, geom, LIB, TS.options({ weakRing: 'fixed', supType: 'line' }, geom).o);
  assert.ok(L.supports.some((s) => s.name === 'GL.RVO') && L.supports.some((s) => s.name === 'GL.RVU'));
});

test('skalmodel: fuldt vridningsfastholdt leje – hele endetværsnittet på tværs', () => {
  const params = Object.assign({}, TR.DEFAULTS);
  params.combos = TR.normCombos(params.combos);
  const geom = TR.computeGeometry(params);
  const op = TS.options({ supRing: 'full', supShell: 'full', rotShell: 'fixed', holdPos: 'none' }, geom);
  assert.deepEqual(op.errors, []);
  assert.match(TS.supportText(op.o), /^ved ringbjælken fuldt vridningsfastholdt og ved svøbet fuldt vridningsfastholdt, indspændt/);
  const { xml, rafter: R, supports } = TS.buildRafterStruxml(TR, geom, LIB, op.o);
  wellFormed(xml);
  const first = R.pieces[0], by = (n) => supports.find((s) => s.name === n);
  // ringbjælken: kroppen i midten, over- og underkant og alle fire flangespidser fastholdt på tværs
  ['GL.R', 'GL.RO', 'GL.RU', 'GL.RO1', 'GL.RO2', 'GL.RU1', 'GL.RU2'].forEach((n) => assert.equal(by(n).m[1], true, n));
  const tips = ['GL.RO1', 'GL.RO2', 'GL.RU1', 'GL.RU2'].map((n) => by(n).pos);
  tips.forEach((q) => assert.ok(first.plates.slice(1).some((pl) => pl.pts.some((c) => same(c, q))), 'flangespids'));
  // svøbet indspændt: kun kroppen (over- og underkant) aksialt, flangespidserne ikke
  ['GL.SO', 'GL.SU'].forEach((n) => assert.equal(by(n).m[0], true, n));
  ['GL.SO1', 'GL.SO2', 'GL.SU1', 'GL.SU2', 'GL.RO1'].forEach((n) => assert.equal(by(n).m[0], false, n));
  // også som linjer: indspændt fastholdes kun kroppens endekant aksialt
  const lsC = TS.buildRafterStruxml(TR, geom, LIB, TS.options({ supType: 'line', supShell: 'full', rotShell: 'fixed' }, geom).o).lineSupports;
  assert.deepEqual(lsC.find((s) => s.name === 'GL.S').m, [true, true, true]);
  ['GL.SO', 'GL.SU'].forEach((n) => assert.deepEqual(lsC.find((s) => s.name === n).m, [true, false, false], n));
  assert.deepEqual(by('B.GL.R').r, [true, false, false]);
  // som linjer: kroppens endekant og begge flanger i hele bredden
  const ls = TS.buildRafterStruxml(TR, geom, LIB, TS.options({ supType: 'line', supRing: 'full' }, geom).o).lineSupports;
  const fo = ls.find((s) => s.name === 'GL.RO'), fu = ls.find((s) => s.name === 'GL.RU');
  [fo, fu].forEach((s) => { assert.ok(Math.abs(len(sub(s.b, s.a)) - R.dims.b) < 1e-9); assert.deepEqual(s.m, [true, false, false]); });
  assert.ok(onQuad(fo.a, first.plates[1].pts) && onQuad(fo.b, first.plates[1].pts));
  assert.ok(onQuad(fu.a, first.plates[2].pts) && onQuad(fu.b, first.plates[2].pts));
  assert.deepEqual(ls.find((s) => s.name === 'GL.R').m, [true, true, false]);
});

test('skalmodel: lige og vandret version af bjælken', () => {
  const params = Object.assign({}, TR.DEFAULTS);
  params.combos = TR.normCombos(params.combos);
  const geom = TR.computeGeometry(params);
  const R0 = TS.rafter(TR, geom, LIB, TS.options({}, geom).o);
  const op = TS.options({ straight: true }, geom);
  assert.deepEqual(op.errors, []);
  const res = TS.buildRafterStruxml(TR, geom, LIB, op.o), R = res.rafter;
  wellFormed(res.xml);
  // samme stykker og længder, i forlængelse af hinanden på én vandret linje fra den inderste knude
  assert.equal(R.pieces.length, R0.pieces.length);
  assert.ok(same(R.pieces[0].member.start, R0.pieces[0].member.start));
  const z0 = R.pieces[0].member.start[2];
  R.pieces.forEach((pc, k) => {
    assert.ok(Math.abs(pc.length - R0.pieces[k].length) < 1e-12);
    assert.ok(same(pc.x, R.pieces[0].x) && Math.abs(pc.x[2]) < 1e-12);
    assert.ok(Math.abs(pc.member.start[2] - z0) < 1e-12 && Math.abs(pc.member.end[2] - z0) < 1e-12);
    if (k) assert.ok(same(pc.member.start, R.pieces[k - 1].member.end));
    assert.ok(pc.z[2] > 0.999, 'overflangen opad');
  });
  // fastholdelserne samme sted langs bjælken
  assert.equal(R.holds.length, R0.holds.length);
  R.holds.forEach((h, i) => {
    const h0 = R0.holds[i], s = (H, P) => P.pieces.slice(0, P.pieces.indexOf(H.piece)).reduce((a, pc) => a + pc.length, 0) + len(sub(H.node, H.piece.member.start));
    assert.ok(Math.abs(s(h, R) - s(h0, R0)) < 1e-9);
    assert.ok(Math.abs(h.pos[2] - z0 - R.d) < 1e-9, 'i topflangen');
  });
  // ingen afbøjningskræfter i knækkene, og bjælkemodellen ligger også lige
  assert.equal(res.cases[0].points.length, 0);
  res.beamCases[0].points.forEach((q) => assert.ok(Math.abs(q.dir[2]) < 1e-12));
  const bars = [...res.xml.matchAll(/<bar [\s\S]*?<\/bar>/g)].map((m) => m[0]);
  assert.equal(bars.length, R.pieces.length);
});

test('skalmodel: torsionsstang for rundingerne', () => {
  // profilets I_t med rundinger som i profiltabellerne
  [['IPE|330', 28.15], ['HE-B|300', 185.0], ['IPE|200', 6.98], ['HE-A|300', 85.17]].forEach(([k, It]) => {
    const dm = TS.plateDims(TR, LIB, k);
    assert.ok(Math.abs(dm.It * 1e8 - It) / It < 0.002, k + ': ' + dm.It * 1e8);
    const tb = TS.torsionTube(dm);
    // røret har netop den I_t, skallerne mangler
    const ro = tb.rm + tb.t / 2, ri = tb.rm - tb.t / 2;
    assert.ok(Math.abs(Math.PI / 2 * (ro ** 4 - ri ** 4) - (dm.It - dm.ItShell)) < 1e-14);
  });
  const dm = TS.plateDims(TR, LIB, 'IPE|330'), tb = TS.torsionTube(dm);
  assert.ok(Math.abs(dm.ItShell * 1e8 - 20.70) < 0.01);
  assert.ok(Math.abs(tb.D - 0.0466) < 0.0001 && Math.abs(tb.A - 143.3e-6) < 0.5e-6);
  const params = Object.assign({}, TR.DEFAULTS);
  params.combos = TR.normCombos(params.combos);
  const geom = TR.computeGeometry(params);
  const op = TS.options({ torsionBar: true }, geom);
  assert.deepEqual(op.errors, []);
  const { xml, rafter: R } = TS.buildRafterStruxml(TR, geom, LIB, op.o);
  wellFormed(xml);
  // én stang pr. stykke langs systemlinjen (kroppens plan), med rørtværsnittet (to cirkler)
  const bars = [...xml.matchAll(/<bar name="(RT[^"]*)"[\s\S]*?<\/bar>/g)];
  assert.equal(bars.length, R.pieces.length);
  bars.forEach((m, k) => {
    const pts = [...m[0].matchAll(/<point x="([^"]+)" y="([^"]+)" z="([^"]+)"/g)].map((q) => [+q[1], +q[2], +q[3]]);
    assert.ok(same(pts[0], R.pieces[k].member.start) && same(pts[1], R.pieces[k].member.end));
  });
  const sec = /<section [^>]*fd_name_type="Torsionsstang"[\s\S]*?<\/section>/.exec(xml)[0];
  assert.equal((sec.match(/<contour>/g) || []).length, 2);
  assert.equal((sec.match(/type="arc"/g) || []).length, 4);
  // sammen med bjælkemodellen: alle <section> før de sammensatte <complex_section> (FEM-Designs skema)
  const secs = /<sections>([\s\S]*?)<\/sections>/.exec(xml)[1], kinds = [...secs.matchAll(/<(section(?= guid)|complex_section) /g)].map((m) => m[1]);
  assert.deepEqual(kinds, ['section', 'section', 'complex_section', 'complex_section']);
  // uden valget: ingen torsionsstang
  assert.ok(!/name="RT/.test(TS.buildRafterStruxml(TR, geom, LIB, TS.options({}, geom).o).xml));
});

test('skalmodel: skalprofilet i fuld højde, og torsionsstangen følger med', () => {
  const params = Object.assign({}, TR.DEFAULTS);
  params.combos = TR.normCombos(params.combos);
  const geom = TR.computeGeometry(params);
  const full = TS.rafter(TR, geom, LIB, TS.options({}, geom).o), mid = TS.rafter(TR, geom, LIB, TS.options({ shellHeight: 'mid' }, geom).o);
  // standard: flangeskallerne i yderfladerne, kroppen h høj
  assert.ok(Math.abs(full.d - 0.165) < 1e-12 && Math.abs(mid.d - (0.33 - 0.0115) / 2) < 1e-12);
  const pc = full.pieces[0], web = pc.plates[0].pts;
  assert.ok(Math.abs(len(sub(web[3], web[0])) - 0.33) < 1e-9, 'kroppen er h høj');
  // skallernes I_t følger kroppens højde, og røret har netop forskellen til profilets I_t
  [full, mid].forEach((R) => {
    assert.ok(Math.abs(R.dims.ItShell - (2 * R.dims.b * R.dims.tf ** 3 + 2 * R.d * R.dims.tw ** 3) / 3) < 1e-15);
    const tb = TS.torsionTube(R.dims), ro = tb.rm + tb.t / 2, ri = tb.rm - tb.t / 2;
    assert.ok(Math.abs(Math.PI / 2 * (ro ** 4 - ri ** 4) - (R.dims.It - R.dims.ItShell)) < 1e-14);
  });
  assert.ok(Math.abs(full.dims.ItShell * 1e8 - 20.86) < 0.01 && Math.abs(mid.dims.ItShell * 1e8 - 20.70) < 0.01);
  assert.ok(TS.torsionTube(full.dims).D < TS.torsionTube(mid.dims).D);
  // filen bruger den samme rør-diameter som infoboksen
  const res = TS.buildRafterStruxml(TR, geom, LIB, TS.options({ torsionBar: true }, geom).o);
  assert.ok(Math.abs(res.rafter.tube.rm - TS.torsionTube(full.dims).rm) < 1e-15);
  assert.match(TS.options({ shellHeight: 'x' }, geom).errors.join(' '), /højde af skalprofilet/);
});

test('skalmodel: normalkraft og moment i enden', () => {
  const params = Object.assign({}, TR.DEFAULTS);
  params.combos = TR.normCombos(params.combos);
  const geom = TR.computeGeometry(params);
  assert.ok(TS.options({ caseEnd: true, endN: '0', endM: '0' }, geom).errors.length);
  // normalkraft kun i den ende, der er fastholdt aksialt (eller indspændt), går direkte i lejet
  assert.match(TS.options({ caseEnd: true, endNAt: 'ring', axialAt: 'ring' }, geom).errors.join(' '), /direkte i lejet/);
  assert.match(TS.options({ caseEnd: true, endNAt: 'shell', axialAt: 'ring', rotShell: 'fixed' }, geom).errors.join(' '), /indspændt/);
  assert.deepEqual(TS.options({ caseEnd: true, endNAt: 'shell', axialAt: 'ring' }, geom).errors, []);
  assert.deepEqual(TS.options({ caseEnd: true }, geom).errors, []);
  assert.ok(TS.options({ caseEnd: true, endMAt: 'x' }, geom).errors.length);
  // resultanten af linjelasterne i en ende: kraft langs bjælken (ind = tryk) og moment om tværaksen y
  function resultant(c, pc, P0, into) {
    let Nn = 0, M = 0;
    c.lines.forEach((l) => {
      const L = len(sub(l.b, l.a)), vb = l.valB === undefined ? l.val : l.valB;
      if (len(sub(l.a, P0)) > 0.5 && len(sub(l.b, P0)) > 0.5) return;
      const f = dot(l.dir, into);
      Nn += f * (l.val + vb) / 2 * L;
      // tyngdepunktet af en trapezlast ligger L·(va + 2vb)/(3(va + vb)) fra a
      const za = dot(sub(l.a, P0), pc.z), zb = dot(sub(l.b, P0), pc.z), tot = l.val + vb;
      const zc = tot === 0 ? za : za + (zb - za) * (l.val + 2 * vb) / (3 * tot);
      M += f * tot / 2 * L * zc;
    });
    return { N: Nn, M: M };
  }
  [['compression', 'top', 1, 1], ['tension', 'bottom', -1, -1]].forEach(([nDir, mDir, sn, sm]) => {
    ['ring', 'shell', 'both'].forEach((at) => {
      const op = TS.options({ caseN: false, caseDown: false, caseUp: false, caseEnd: true, endNAt: at, endMAt: at, axialAt: at === 'ring' ? 'shell' : 'ring', endN: '20', endNDir: nDir, endM: '15', endMDir: mDir }, geom);
      assert.deepEqual(op.errors, []);
      const { xml, rafter: R, cases, beamCases } = TS.buildRafterStruxml(TR, geom, LIB, op.o);
      wellFormed(xml);
      assert.equal(cases.length, 1);
      assert.match(cases[0].name, /^N og M (ved ringbjælken|ved svøbet|i begge ender)$/);
      const first = R.pieces[0], last = R.pieces[R.pieces.length - 1];
      const ends = { ring: [[first, first.member.start, first.x]], shell: [[last, last.member.end, scale(last.x, -1)]] };
      ends.both = ends.ring.concat(ends.shell);
      const other = at === 'ring' ? ends.shell : (at === 'shell' ? ends.ring : []);
      ends[at].forEach(([pc, P0, into]) => {
        const r = resultant(cases[0], pc, P0, into);
        assert.ok(Math.abs(r.N - sn * 20) < 1e-6, 'N = ' + r.N);
        // tryk i overflangen: z > 0 skubbes ind i bjælken
        assert.ok(Math.abs(r.M - sm * 15) < 1e-6, 'M = ' + r.M);
      });
      other.forEach(([pc, P0, into]) => assert.equal(resultant(cases[0], pc, P0, into).N, 0));
      cases[0].lines.forEach((l) => assert.ok(l.val >= 0 && l.valB >= 0));
      // bjælkemodellen: en punktlast og et punktmoment pr. ende
      assert.equal(beamCases[0].points.length, 2 * ends[at].length);
      beamCases[0].points.filter((q) => q.moment).forEach((q) => assert.ok(Math.abs(Math.abs(dot(q.dir, R.pieces[0].y)) - 1) < 1e-6 || at !== 'ring'));
      assert.ok(/load_type="moment"/.test(xml));
    });
  });
  // momentvektoren i bjælkemodellen svarer til skallens kraftpar: tryk i overflangen ved ringbjælken giver M om +y
  const op = TS.options({ caseEnd: true, endMAt: 'ring', endN: '0', endM: '1' }, geom);
  const res = TS.buildRafterStruxml(TR, geom, LIB, op.o), pc = res.rafter.pieces[0];
  const mom = res.beamCases.find((c) => c.key === 'end').points[0];
  assert.ok(mom.moment && Math.abs(dot(mom.dir, pc.y) - 1) < 1e-9);
  assert.equal(res.beamCases.find((c) => c.key === 'end').points.length, 1);
  assert.equal(res.cases.find((c) => c.key === 'end').name, 'M ved ringbjælken');
  // hver i sin ende: N ved svøbet, M ved ringbjælken
  const op2 = TS.options({ caseEnd: true, endNAt: 'shell', endMAt: 'ring', endN: '20', endM: '15' }, geom);
  assert.deepEqual(op2.errors, []);
  const r2 = TS.buildRafterStruxml(TR, geom, LIB, op2.o), c2 = r2.cases.find((c) => c.key === 'end');
  assert.equal(c2.name, 'N ved svøbet og M ved ringbjælken');
  const f2 = r2.rafter.pieces[0], l2 = r2.rafter.pieces[r2.rafter.pieces.length - 1];
  const atR = resultant(c2, f2, f2.member.start, f2.x), atS = resultant(c2, l2, l2.member.end, scale(l2.x, -1));
  assert.ok(Math.abs(atR.N) < 1e-6 && Math.abs(atR.M - 15) < 1e-6, 'ringbjælken: ' + JSON.stringify(atR));
  assert.ok(Math.abs(atS.N - 20) < 1e-6 && Math.abs(atS.M) < 1e-6, 'svøbet: ' + JSON.stringify(atS));
  const b2 = r2.beamCases.find((c) => c.key === 'end').points;
  assert.equal(b2.length, 2);
  assert.ok(b2.find((q) => q.moment).pos[0] !== b2.find((q) => !q.moment).pos[0] || b2.find((q) => q.moment).pos[1] !== b2.find((q) => !q.moment).pos[1]);
});

test('skalmodel: sidefastholdelsens afstand fra oversiden, pr. ring', () => {
  const params = Object.assign({}, TR.DEFAULTS);
  params.combos = TR.normCombos(params.combos);
  const geom = TR.computeGeometry(params);
  assert.ok(TS.options({ holdDepth: 'x' }, geom).errors.length);
  assert.ok(TS.options({ holdDepth: '1: 90; 99: 10' }, geom).errors.length);
  const base = TS.rafter(TR, geom, LIB, TS.options({}, geom).o);
  assert.ok(base.holds.length >= 2);
  const height = (h, R) => dot(sub(h.pos, h.node), h.piece.z) / dot(h.piece.z, h.piece.z);
  // ét tal for alle: 90 mm under oversiden, på kroppen
  const all = TS.rafter(TR, geom, LIB, TS.options({ holdDepth: '90' }, geom).o);
  all.holds.forEach((h) => {
    assert.ok(Math.abs(height(h) - (all.dims.h / 2 - 0.09)) < 1e-9, 'ring ' + h.ring);
    assert.equal(h.depth, 0.09);
    assert.ok(h.piece.plates[0].pts && onQuad(h.pos, h.piece.plates[0].pts), 'ikke på kroppen');
  });
  // pr. ring: kun den nævnte ring flyttes, de øvrige bliver i topflangen
  const r1 = base.holds[0].ring, r2 = base.holds[1].ring;
  const one = TS.rafter(TR, geom, LIB, TS.options({ holdDepth: r1 + ': 120' }, geom).o);
  assert.ok(Math.abs(height(one.holds[0]) - (one.dims.h / 2 - 0.12)) < 1e-9);
  assert.ok(same(one.holds[1].pos, base.holds[1].pos) && one.holds[1].ring === r2 && one.holds[1].depth === undefined);
  // midterflader: oversiden af profilet ligger tf/2 over flangeskallen, så 0 mm er uden for kroppen
  assert.throws(() => TS.rafter(TR, geom, LIB, TS.options({ shellHeight: 'mid', holdDepth: '0' }, geom).o), /skal ligge på kroppen/);
  const mid = TS.rafter(TR, geom, LIB, TS.options({ shellHeight: 'mid', holdDepth: '90' }, geom).o);
  assert.ok(Math.abs(height(mid.holds[0]) - (mid.dims.h / 2 - 0.09)) < 1e-9);
  // bjælkemodellen: stadig i systemlinjen
  const res = TS.buildRafterStruxml(TR, geom, LIB, TS.options({ holdDepth: '90' }, geom).o);
  const bsf = res.supports.filter((q) => /^B\.SF\./.test(q.name));
  assert.equal(bsf.length, all.holds.length);
});

test('skalmodel: "ingen" udvekslingsringe fastholder bjælken', () => {
  const params = Object.assign({}, TR.DEFAULTS);
  params.combos = TR.normCombos(params.combos);
  const geom = TR.computeGeometry(params);
  const op = TS.options({ holdRings: 'ingen' }, geom);
  assert.equal(op.errors.length, 0);
  assert.deepEqual(op.o.holdRings, []);
  assert.equal(TS.rafter(TR, geom, LIB, op.o).holds.length, 0);
});

test('skalmodel: N og M i enden – skallens linjelaster i filen har samme resultant som bjælkemodellens punktlast og -moment', () => {
  const params = Object.assign({}, TR.DEFAULTS);
  params.combos = TR.normCombos(params.combos);
  const geom = TR.computeGeometry(params);
  const P = (s, tag) => { const m = new RegExp('<' + tag + ' x="([^"]+)" y="([^"]+)" z="([^"]+)"').exec(s); return [+m[1], +m[2], +m[3]]; };
  [{ shellHeight: 'mid', torsionBar: true }, { shellHeight: 'full' }, { straight: true, endNDir: 'tension', endMDir: 'bottom' }].forEach((extra) => {
    const op = TS.options(Object.assign({ caseN: false, caseDown: false, caseUp: false, caseEnd: true, endNAt: 'both', endMAt: 'both', endN: '170', endM: '43' }, extra), geom);
    assert.deepEqual(op.errors, []);
    const { xml, rafter: R } = TS.buildRafterStruxml(TR, geom, LIB, op.o);
    const names = {};
    for (const m of xml.matchAll(/<load_case type="static"[^>]*guid="([^"]+)"[^>]*name="([^"]+)"/g)) names[m[1]] = m[2];
    const ends = [R.pieces[0].member.start, R.pieces[R.pieces.length - 1].member.end];
    const shell = ends.map(() => ({ F: [0, 0, 0], M: [0, 0, 0] })), beam = ends.map(() => ({ F: [0, 0, 0], M: [0, 0, 0] }));
    const near = (q) => ends.findIndex((E) => len(sub(q, E)) < 0.5);
    for (const m of xml.matchAll(/<line_load load_case="([^"]+)"[\s\S]*?<\/line_load>/g)) {
      const e = /<edge type="line"><point x="([^"]+)" y="([^"]+)" z="([^"]+)"\/><point x="([^"]+)" y="([^"]+)" z="([^"]+)"/.exec(m[0]);
      const A = [+e[1], +e[2], +e[3]], B = [+e[4], +e[5], +e[6]], dir = P(m[0].replace(/<edge[\s\S]*?<\/edge>/, ''), 'direction');
      const v = [...m[0].matchAll(/<load [^>]*val="([^"]+)"/g)].map((q) => +q[1]), Fm = (v[0] + v[1]) / 2 * len(sub(B, A));
      const C = add(A, scale(sub(B, A), (v[0] + 2 * v[1]) / (3 * (v[0] + v[1])))), k = near(C);
      shell[k].F = add(shell[k].F, scale(dir, Fm));
      shell[k].M = add(shell[k].M, cross(sub(C, ends[k]), scale(dir, Fm)));
    }
    for (const m of xml.matchAll(/<point_load load_case="([^"]+)"[^>]*load_type="([^"]+)">([\s\S]*?)<\/point_load>/g)) {
      assert.match(names[m[1]], /bjælkemodel$/);
      const q = /<load x="([^"]+)" y="([^"]+)" z="([^"]+)" val="([^"]+)"/.exec(m[3]), pos = [+q[1], +q[2], +q[3]];
      const k = ends.findIndex((E) => len(sub(sub(pos, E), scale(R.pieces[0].y, R.beamOffset))) < 0.01);
      if (m[2] === 'moment') beam[k].M = add(beam[k].M, scale(P(m[3], 'direction'), +q[4]));
      else beam[k].F = add(beam[k].F, scale(P(m[3], 'direction'), +q[4]));
    }
    [0, 1].forEach((k) => {
      assert.ok(len(sub(shell[k].F, beam[k].F)) < 1e-6, 'kraft i ende ' + k + ': ' + shell[k].F + ' / ' + beam[k].F);
      assert.ok(len(sub(shell[k].M, beam[k].M)) < 1e-6, 'moment i ende ' + k + ': ' + shell[k].M + ' / ' + beam[k].M);
      assert.ok(Math.abs(len(beam[k].F) - 170) < 1e-6 && Math.abs(len(beam[k].M) - 43) < 1e-6);
    });
  });
});

test('skalmodel: spejlet til én stor bue med et stift element mellem de indre ender', () => {
  const params = Object.assign({}, TR.DEFAULTS);
  params.combos = TR.normCombos(params.combos);
  const geom = TR.computeGeometry(params);
  const op = TS.options({ mirror: true, endPlate: '10', caseEnd: true, endNAt: 'both', endMAt: 'shell' }, geom);
  assert.deepEqual(op.errors, []);
  const res = TS.buildRafterStruxml(TR, geom, LIB, op.o), { xml, rafter: R, supports } = res, M = R.mirror;
  wellFormed(xml);
  const n = R.pieces.length, A0 = R.pieces[0], B0 = M.pieces[0];
  // den modstående radialbjælke (RB13 over for RB1 ved 24), drejet 180° om tankens akse, med lokal z stadig opad
  assert.equal(M.label, String(params.numRadial / 2 + 1));
  assert.equal(M.pieces.length, n);
  M.pieces.forEach((pc, k) => {
    const a = R.pieces[k];
    assert.ok(same(pc.member.start, [-a.member.start[0], -a.member.start[1], a.member.start[2]]));
    assert.ok(pc.z[2] > 0 && Math.abs(pc.length - a.length) < 1e-12);
    assert.equal(pc.member.name, a.member.name.replace(/^RB1/, 'RB' + M.label));
  });
  assert.equal((xml.match(/<slab /g) || []).length, 2 * 3 * n + 4);
  assert.equal((xml.match(/<bar /g) || []).length, 2 * n);
  assert.ok(new RegExp('name="RBK' + M.label + '\\.1"').test(xml) && /name="RBE13\.1"/.test(xml));
  // ringbjælkens diameter mellem de indre ender
  assert.ok(Math.abs(len(sub(A0.member.start, B0.member.start)) - 2 * R.rIn) < 1e-9);
  assert.ok(Math.abs(M.gap - 2 * R.rIn) < 1e-12);
  // det stive element: tre stive linjeforbindelser mellem endekanterne og én stiv punktforbindelse i bjælkemodellen
  assert.equal((xml.match(/<connected_lines /g) || []).length, 3);
  assert.equal((xml.match(/<connected_points /g) || []).length, 1);
  assert.ok(xml.indexOf('<connected_points ') < xml.indexOf('<connected_lines '), 'FEM-Designs skema: connected_points før connected_lines');
  assert.ok(xml.indexOf('</supports>') < xml.indexOf('<advanced-fem>') && xml.indexOf('</advanced-fem>') < xml.indexOf('</entities>'));
  R.links.filter((c) => c.type === 'line').forEach((c, i) => {
    assert.ok(onQuad(c.a, A0.plates[i].pts) && onQuad(c.b, A0.plates[i].pts), c.name + ' ligger ikke på endekanten');
    assert.ok(onQuad(c.a2, B0.plates[i].pts) && onQuad(c.b2, B0.plates[i].pts), c.name + ' ligger ikke på den spejlede endekant');
    // hvert punkt er forbundet med sit spejlbillede: samme højde og samme afstand på tværs
    assert.ok(Math.abs(c.a[2] - c.a2[2]) < 1e-12 && Math.abs(dot(sub(c.a, c.a2), A0.y)) < 1e-9);
    assert.ok(Math.abs(dot(c.x, c.y)) < 1e-12);
  });
  const cp = R.links.find((c) => c.type === 'point'), ov = scale(A0.y, 3);
  assert.ok(same(cp.a, add(A0.member.start, ov)) && same(cp.a2, add(B0.member.start, ov)));
  assert.ok(xml.includes('x_neg="10000000" x_pos="10000000"') && /<connected_points[^>]*>[\s\S]*?rotations x_neg="10000000000"/.test(xml));
  // ingen lejer ved ringbjælken; lejerne ved svøbet i begge ender, aksialt kun i den ene; sidefastholdelser på begge halvdele
  assert.ok(!supports.some((s) => /^(B\.)?GL\.R/.test(s.name)));
  assert.deepEqual(supports.filter((s) => s.m[0] === true).map((s) => s.name), ['GL.S', 'B.GL.S']);
  assert.ok(supports.some((s) => s.name === 'GL.SM') && supports.some((s) => s.name === 'B.GL.SM'));
  assert.equal(supports.filter((s) => /^SF\.\d+M$/.test(s.name)).length, R.holds.length);
  // trykket N er i ligevægt i skal- og bjælkemodellen og virker i buens ender ved svøbet
  let F = [0, 0, 0], FB = [0, 0, 0];
  res.cases[0].points.forEach((q) => { F = add(F, scale(q.dir, q.val)); });
  res.cases[0].lines.forEach((l) => { F = add(F, scale(l.dir, l.val * len(sub(l.b, l.a)))); });
  res.beamCases[0].points.forEach((q) => { FB = add(FB, scale(q.dir, q.val)); });
  assert.ok(len(F) < 1e-9 && len(FB) < 1e-9);
  assert.equal(res.beamCases[0].points.filter((q) => q.val === 1 && !q.moment).length >= 2, true);
  assert.ok(res.cases[0].lines.every((l) => Math.hypot(l.a[0], l.a[1]) > R.rOut - 0.2), 'trykket virker kun ved svøbet');
  // kun afbøjningskræfter, hvor retningen skifter: i knækkene og ved de indre ender mod det vandrette stive element
  assert.ok(res.cases[0].points.some((q) => same(q.pos, A0.member.start)) && res.cases[0].points.some((q) => same(q.pos, B0.member.start)));
  // normalkraft og moment i buens to ender ved svøbet
  const ce = res.cases.find((c) => c.key === 'end');
  assert.ok(ce.lines.every((l) => Math.hypot(l.a[0], l.a[1]) > R.rOut - 0.2));
  assert.match(TS.supportText(op.o), /ingen lejer ved ringbjælken/);
});

test('skalmodel: spejlet bue – ugyldige valg', () => {
  const params = Object.assign({}, TR.DEFAULTS);
  params.combos = TR.normCombos(params.combos);
  const geom = TR.computeGeometry(params);
  assert.ok(TS.options({ mirror: true, axialAt: 'shell' }, geom).errors.some((e) => /trykket N går direkte i lejerne/.test(e)));
  assert.deepEqual(TS.options({ mirror: true, axialAt: 'shell', caseN: false }, geom).errors, []);
  assert.ok(TS.options({ mirror: true, caseEnd: true, endNAt: 'ring' }, geom).errors.some((e) => /ved svøbet i begge ender af buen/.test(e)));
  // uden lejer ved ringbjælken skal svøbet eller udvekslingerne holde buen på tværs
  assert.ok(TS.options({ mirror: true, supShell: 'free', holdPos: 'none' }, geom).errors.length > 0);
  assert.deepEqual(TS.options({ mirror: true, supRing: 'free', weakRing: 'fixed' }, geom).errors, []);
  // med et ulige antal radialbjælker får den spejlede halvdel bjælkens eget nummer med M
  const p2 = Object.assign({}, params, { numRadial: 23 });
  const g2 = TR.computeGeometry(p2);
  if (!g2.errors.length) {
    const r2 = TS.buildRafterStruxml(TR, g2, LIB, TS.options({ mirror: true }, g2).o);
    assert.equal(r2.rafter.mirror.label, '1M');
    assert.ok(/name="RBK1M\.1"/.test(r2.xml));
  }
});
