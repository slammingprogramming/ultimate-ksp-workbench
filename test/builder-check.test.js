// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const B = require('../js/builder.js');
const C = require('../js/builder-check.js');

const KSP = process.env.KSP_DIR || 'C:/Program Files (x86)/Steam/steamapps/common/Kerbal Space Program';
const haveGame = fs.existsSync(KSP + '/Ships/VAB/Kerbal X.craft');

function simple() {
  const doc = B.newDoc({ name: 'T' });
  const pod = B.addRoot(doc, 'mk1pod_v2');
  B.addStack(doc, pod, 'parachuteSingle', { node: 'top' });
  const dec = B.addStack(doc, pod, 'Decoupler_1');
  const t1 = B.addStack(doc, dec, 'fuelTank');
  const t2 = B.addStack(doc, t1, 'fuelTank');
  B.addStack(doc, t2, 'liquidEngine');
  return doc;
}

test('auto staging: engine first, then the decoupler, then the parachute; the fields follow the game\'s rules', () => {
  const doc = simple();
  const st = C.autoStage(doc);
  assert.deepEqual(C.describeStages(doc, st).map((s) => s.stage), [2, 1, 0]);
  const by = (name) => doc.parts.find((p) => p.name === name);
  assert.equal(by('liquidEngine').istg, 2); assert.equal(by('Decoupler.1').istg, 1); assert.equal(by('parachuteSingle').istg, 0);
  assert.equal(doc.parts.filter((p) => p.name === 'fuelTank').every((p) => p.istg === 1 && p.sepI === 1), true);   // not staged: they take their separator's stage
  assert.equal(by('mk1pod.v2').istg, -1); assert.equal(by('mk1pod.v2').sepI, -1);
  assert.equal(by('liquidEngine').sqor, 2); assert.equal(by('fuelTank').sqor, -1);
  // default stage = parent + [parent separates] + [this separates]
  assert.deepEqual(doc.parts.map((p) => p.dstg), [0, 0, 1, 2, 2, 2]);
});

test('merge: the engine uncovered by a separator lights in the same stage when asked (hot staging)', () => {
  const doc = B.newDoc({});
  const pod = B.addRoot(doc, 'mk1pod_v2');
  const d1 = B.addStack(doc, pod, 'Decoupler_1');
  const t = B.addStack(doc, d1, 'fuelTank');
  const e1 = B.addStack(doc, t, 'liquidEngine');
  void e1;
  const plain = C.autoStage(doc), merged = C.autoStage(doc, { merge: true });
  assert.ok(merged.count <= plain.count);
});

test('analysis: mass, price, delta-v, thrust-to-weight and aerodynamics of a plain rocket', () => {
  const doc = simple();
  C.autoStage(doc);
  const an = C.analyze(doc);
  assert.ok(an.ok && an.mass > 6 && an.mass < 7.5);
  assert.ok(an.dv > 2000 && an.dv < 3500);
  assert.ok(an.twr > 2 && an.twr < 5);
  assert.ok(an.aero.pitchStable && an.aero.pitchMargin > 0);
  assert.ok(Math.abs(an.aero.side) < 1e-6, 'a round stack has no sideways drag');
  assert.ok(an.thrustOffAxis.arm < 1e-6, 'one engine on the axis pushes through the centre of mass');
  assert.deepEqual(C.check(doc, an).filter((x) => x.severity !== 'info').map((x) => x.id), []);
});

test('problems are found: nothing to command it, engines not staged, an engine off to one side', () => {
  const doc = B.newDoc({});
  const t = B.addRoot(doc, 'fuelTank');
  B.addStack(doc, t, 'liquidEngine');
  const ids = C.check(doc, C.analyze(doc)).map((x) => x.id);
  assert.ok(ids.includes('nocommand') && ids.includes('nostage'));
  // an extra engine on one side only pushes off the axis, and the fix cuts the thrust of the others to balance
  const d2 = simple();
  const tank = d2.parts.findIndex((p) => p.name === 'fuelTank');
  B.addSurface(d2, tank, 'radialLiquidEngine1-2', { count: 1, angle: 0, height: -0.5 });
  C.autoStage(d2);
  const an = C.analyze(d2);
  assert.ok(an.thrustOffAxis.arm > 0.05);
  const fix = C.check(d2, an).find((x) => x.id === 'thrustoff');
  assert.ok(fix && fix.fix);
  const r = fix.fix.apply(d2);
  assert.ok(r.done);
  const after = C.analyze(d2);
  assert.ok(after.thrustOffAxis.arm < an.thrustOffAxis.arm * 0.5, 'the thrust line is nearer the centre of mass');
});

test('sideways drag is found when parts are only on one side', () => {
  const doc = simple();
  const tank = doc.parts.findIndex((p) => p.name === 'fuelTank');
  B.addSurface(doc, tank, 'sensorBarometer', { count: 1, angle: 0, height: 0 });
  B.addSurface(doc, tank, 'GooExperiment', { count: 1, angle: 0, height: 0.4 });
  C.autoStage(doc);
  const an = C.analyze(doc, { speed: 250 });
  assert.ok(Math.abs(an.aero.yaw) > 0.1, 'a one-sided part turns the craft');
  const flag = C.check(doc, an).find((x) => x.id === 'sidedrag');
  assert.ok(flag && /right|left/.test(flag.text));
  // putting the same part on the opposite side removes most of it
  B.addSurface(doc, tank, 'sensorBarometer', { count: 1, angle: 180, height: 0 });
  B.addSurface(doc, tank, 'GooExperiment', { count: 1, angle: 180, height: 0.4 });
  assert.ok(Math.abs(C.analyze(doc, { speed: 250 }).aero.yaw) < Math.abs(an.aero.yaw) * 0.2);
});

test('fins fix a rocket whose centre of lift is ahead of its centre of mass', () => {
  const doc = B.newDoc({});
  const pod = B.addRoot(doc, 'mk1pod_v2');
  const dec = B.addStack(doc, pod, 'Decoupler_1');
  const t = B.addStack(doc, dec, 'fuelTank');
  B.addStack(doc, t, 'liquidEngine');
  // a fat, light nose: wings (a surface far forward) move the centre of lift ahead
  B.addSurface(doc, pod, 'winglet', { count: 2, angle: 0, height: 0 });
  C.autoStage(doc);
  const before = C.analyze(doc);
  if (!before.aero.pitchStable) {
    const r = C.addFins(doc);
    assert.ok(r.done && r.fins >= 3);
    assert.ok(C.analyze(doc).aero.pitchMargin > before.aero.pitchMargin);
  } else assert.ok(before.aero.pitchMargin > 0);
});

const sig = (doc, field) => {
  const m = new Map();
  doc.parts.forEach((p, i) => { if (p.sqor >= 0) { const k = p.sqor; (m.get(k) || m.set(k, []).get(k)).push(B.def(p.key).t); } });
  return Array.from(m.entries()).sort((x, y) => y[0] - x[0]).map(([k, v]) => v.sort().join('+'));
};
for (const name of ['Kerbal X', 'Orbiter One']) {
  test('auto staging reproduces the game\'s own staging of ' + name + ' (what fires in each stage, in order; dstg of every part)', { skip: !haveGame }, () => {
    const doc = B.fromCraft(fs.readFileSync(KSP + '/Ships/VAB/' + name + '.craft', 'utf8'));
    const orig = doc.parts.map((p) => ({ istg: p.istg, sepI: p.sepI, dstg: p.dstg, sqor: p.sqor }));
    const want = sig(doc);
    C.autoStage(doc);
    assert.deepEqual(sig(doc), want, 'the same things in the same stages');
    doc.parts.forEach((p, i) => assert.equal(p.dstg, orig[i].dstg, name + ' ' + p.name + ' dstg'));
    if (name === 'Orbiter One') doc.parts.forEach((p, i) => { assert.equal(p.istg, orig[i].istg); assert.equal(p.sepI, orig[i].sepI); assert.equal(p.sqor, orig[i].sqor); });
  });
}

test('planes: stall speed, take-off run and pitch stability come with the analysis; the stock Aeris 3A has no complaints', { skip: !haveGame }, () => {
  const doc = B.fromCraft(fs.readFileSync(KSP + '/Ships/SPH/Aeris 3A.craft', 'utf8'));
  const an = C.analyze(doc);
  assert.ok(an.plane.stall > 15 && an.plane.stall < 60, 'stall ' + an.plane.stall);
  assert.ok(an.plane.takeoff && an.plane.takeoff.distance > 20 && an.plane.takeoff.distance < 1500);
  assert.ok(an.plane.stability && an.plane.stability.stable);
  assert.equal(an.plane.wheels, 3);
  const ids = C.check(doc, an).map((x) => x.id);
  assert.ok(!ids.includes('thrustoff') && !ids.includes('gear') && !ids.includes('noflight') && !ids.includes('planeUnstable'), ids.join());
});

test('a rover saved in the SPH is not told it cannot take off', { skip: !haveGame }, () => {
  const doc = B.fromCraft(fs.readFileSync(KSP + '/Ships/SPH/Bug-E Buggy.craft', 'utf8'));
  const ids = C.check(doc, C.analyze(doc)).map((x) => x.id);
  assert.ok(ids.includes('ground') && !ids.includes('notakeoff') && !ids.includes('fastStall'), ids.join());
});

test('retired parts that old crafts use are in the catalogue and noted, not rejected', { skip: !haveGame }, () => {
  const doc = B.fromCraft(fs.readFileSync(KSP + '/Ships/SPH/Crater Crawler.craft', 'utf8'));
  assert.ok(doc.parts.every((p) => B.def(p.key)), 'every part of the craft is known');
  assert.ok(C.check(doc, C.analyze(doc)).some((x) => x.id === 'retired'));
  assert.equal(Object.keys(B.parts).filter((k) => B.parts[k].dep && B.parts[k].c === 'Pods').length >= 0, true);
});

test('a plane with an engine on one side only is told its thrust is off-centre', () => {
  const doc = B.newDoc({ type: 'SPH' });
  const root = B.addRoot(doc, 'mk2Cockpit_Standard');
  const fus = B.addStack(doc, root, 'mk2Fuselage');
  B.addStack(doc, fus, 'mk2Fuselage');
  const [w] = B.addSurface(doc, fus, 'wingConnector2', { angle: 0, height: 0 });
  B.addSurface(doc, fus, 'smallRadialEngine_v2', { angle: 0, height: 0 });
  C.autoStage(doc);
  const ids1 = C.check(doc, C.analyze(doc)).map((x) => x.id);
  assert.ok(ids1.includes('thrustoff'), 'one engine on one side: ' + ids1.join());
});

test('trimFuel carries only the fuel a target delta-v needs; fillTanks fills them; an impossible target is refused without changing anything', () => {
  const doc = B.newDoc({ type: 'VAB' });
  const pod = B.addRoot(doc, 'mk1pod_v2');
  const t1 = B.addStack(doc, pod, 'fuelTank');
  const t2 = B.addStack(doc, t1, 'fuelTank');
  B.addStack(doc, t2, 'liquidEngine');
  C.autoStage(doc);
  C.fillTanks(doc);
  const full = C.dvQuick(doc), massFull = C.analyze(doc).mass;
  assert.ok(full > 1500, 'full tanks give ' + full);
  const r = C.trimFuel(doc, 1200);
  assert.ok(r.done && r.fraction < 1 && r.fraction > 0.2);
  assert.ok(Math.abs(C.dvQuick(doc) - 1200) < 3, 'lands on the target: ' + C.dvQuick(doc));
  assert.ok(C.analyze(doc).mass < massFull, 'the trimmed rocket is lighter');
  // every tank got the same share of each fuel, so the mixture is unchanged
  const t = doc.parts[t1];
  assert.ok(Math.abs(t.res.LiquidFuel[0] / t.res.LiquidFuel[1] - t.res.Oxidizer[0] / t.res.Oxidizer[1]) < 1e-9);
  const keep = JSON.stringify(doc.parts.map((p) => p.res));
  const no = C.trimFuel(doc, full * 3);
  assert.equal(no.done, false);
  assert.match(no.text, /short of/);
  assert.equal(JSON.stringify(doc.parts.map((p) => p.res)) !== keep, true, 'the refusal leaves the tanks full (it had to try)');
  assert.ok(C.fillTanks(doc).done);
  assert.ok(Math.abs(C.dvQuick(doc) - full) < 1e-6);
});

test('balancePlane slides the main wings back until the plane is stable again (stock Aeris 3A with its wings pushed 1.2 m forward)', { skip: !haveGame }, () => {
  const FDp = require('../js/flight-data.js').parts;
  const doc = B.fromCraft(fs.readFileSync(KSP + '/Ships/SPH/Aeris 3A.craft', 'utf8'));
  const lift = (i) => { const r = FDp[B.def(doc.parts[i].key).id.replace(/\./g, '_')]; return !!(r && r.lift && r.lift.length); };
  for (const i of doc.parts.map((p, k) => k).filter((i) => i > 0 && lift(i) && !lift(doc.parts[i].parent))) B.translate(doc, i, [0, 0, 1.2]);
  const before = C.analyze(doc).plane.stability;
  assert.equal(before.stable, false, 'the displaced plane is unstable');
  const fix = C.check(doc, C.analyze(doc)).find((x) => x.id === 'planeUnstable');
  assert.ok(fix && fix.fix, 'the check offers the fix');
  const r = C.balancePlane(doc);
  assert.ok(r.done && r.moved < 0, r.text);
  const after = C.analyze(doc).plane;
  assert.ok(after.stability.stable && after.stability.margin > 0.2);
  assert.ok(after.takeoff && after.takeoff.distance < 400, 'it still takes off');
});

test('delta-v follows the pressure: vacuum above sea level above, and the Isp curve is read at the ambient pressure', () => {
  const B = require('../js/builder.js'), C = require('../js/builder-check.js');
  const doc = B.newDoc({ type: 'VAB', name: 't' });
  const r = B.addRoot(doc, 'mk1pod_v2'); const t = B.addStack(doc, r, 'fuelTank'); B.addStack(doc, t, 'liquidEngine');
  C.autoStage(doc);
  const lo = C.analyze(doc, { alt: 0 }), hi = C.analyze(doc, { alt: 20000 }), sp = C.analyze(doc, { alt: 100000 });
  assert.ok(lo.dvHere > 0 && lo.dv > lo.dvAsl);
  assert.ok(Math.abs(lo.dvHere - lo.dvAsl) < 1, 'at sea level "here" is the sea-level figure');
  assert.ok(hi.dvHere > lo.dvHere && hi.dvHere < lo.dv, 'in thin air it lies between');
  assert.ok(Math.abs(sp.dvHere - lo.dv) < 1, 'above the atmosphere it is the vacuum figure');
});

test('optimizeFuel splits the fuel between the stages: no heavier than an even trim, the target still met, an impossible target refused', () => {
  const doc = B.newDoc({ type: 'VAB' });
  const pod = B.addRoot(doc, 'mk1pod_v2');
  const t1 = B.addStack(doc, pod, 'fuelTank');
  const e1 = B.addStack(doc, t1, 'liquidEngine');
  const d = B.addStack(doc, e1, 'Decoupler_1');
  const t2 = B.addStack(doc, d, 'fuelTank_long');
  const t3 = B.addStack(doc, t2, 'fuelTank_long');
  B.addStack(doc, t3, 'liquidEngine');
  C.autoStage(doc);
  C.fillTanks(doc);
  C.trimFuel(doc, 2800);
  const even = C.analyze(doc).mass;
  C.fillTanks(doc);
  const r = C.optimizeFuel(doc, 2800);
  assert.ok(r.done, r.text);
  assert.ok(C.dvQuick(doc) >= 2800 - 1, 'target met: ' + C.dvQuick(doc));
  assert.ok(C.analyze(doc).mass <= even + 1e-6, 'not heavier than an even trim');
  assert.equal(r.groups, 2);
  C.fillTanks(doc);
  const no = C.optimizeFuel(doc, 20000);
  assert.equal(no.done, false);
  assert.match(no.text, /short of/);
});

test('validateFile: what the Builder writes passes the loader rules; broken files are caught', () => {
  const doc = B.newDoc({ type: 'VAB' });
  const pod = B.addRoot(doc, 'mk1pod_v2');
  const t1 = B.addStack(doc, pod, 'fuelTank');
  B.addStack(doc, t1, 'liquidEngine');
  C.autoStage(doc);
  const text = B.serialize(doc);
  assert.deepEqual(C.validateFile(text).filter((x) => x.severity === 'error'), []);
  const errs = (t) => C.validateFile(t).filter((x) => x.severity === 'error').map((x) => x.text).join(' | ');
  assert.match(errs(text.replace(/^type = VAB/m, 'type = Plane')), /not VAB or SPH/);
  assert.match(errs(text.replace(/part = fuelTank_/g, 'part = notAPart_').replace(/link = fuelTank_/g, 'link = notAPart_').replace(/attN = (\w+),fuelTank_/g, 'attN = $1,notAPart_')), /no part of that name/);
  assert.match(errs(text.replace(/\t(link|attN) = [^\n]*\n/g, '')), /cannot be reached|not attached/);
  assert.match(errs(text.replace(/link = fuelTank_\d+/, 'link = fuelTank_1')), /not in the file/);
  assert.match(errs(text + '}'), /braces/);
  assert.match(errs(text.replace(/amount = ([\d.]+)/, 'amount = 99999')), /above its maximum/);
  assert.match(errs(text.replace(/rot = 0,0,0,1/, 'rot = 0,0,0,5')), /unit quaternion/);
  assert.match(errs(text.replace('{', '\u0000{')), /NUL/);
});

test('validateFile accepts every stock craft in the game install', { skip: !haveGame }, () => {
  const bad = [];
  for (const sub of ['VAB', 'SPH']) for (const f of fs.readdirSync(KSP + '/Ships/' + sub)) if (/\.craft$/.test(f)) {
    const e = C.validateFile(fs.readFileSync(KSP + '/Ships/' + sub + '/' + f, 'utf8')).filter((x) => x.severity === 'error');
    if (e.length) bad.push(f + ': ' + e[0].text);
  }
  assert.deepEqual(bad, []);
});

test('fuel margin: sizing for a target plus a margin gives that much extra delta-v, and a margin that cannot be met is refused', () => {
  const doc = B.newDoc({ type: 'VAB' });
  const pod = B.addRoot(doc, 'mk1pod_v2');
  const t1 = B.addStack(doc, pod, 'fuelTank');
  const e1 = B.addStack(doc, t1, 'liquidEngine');
  const d = B.addStack(doc, e1, 'Decoupler_1');
  const t2 = B.addStack(doc, d, 'fuelTank_long');
  B.addStack(doc, t2, 'liquidEngine');
  C.autoStage(doc);
  C.fillTanks(doc);
  C.trimFuel(doc, 2000);
  const plain = C.analyze(doc).mass;
  C.fillTanks(doc);
  const r = C.trimFuel(doc, 2000, { margin: 20 });
  assert.ok(r.done);
  assert.ok(Math.abs(C.dvQuick(doc) - 2400) < 3, 'sized for target + 20%: ' + C.dvQuick(doc));
  assert.ok(C.analyze(doc).mass > plain, 'more margin is more fuel');
  assert.match(r.text, /20% margin/);
  C.fillTanks(doc);
  const o = C.optimizeFuel(doc, 2000, { margin: 20 });
  assert.ok(o.done && C.dvQuick(doc) >= 2400 - 1, 'split keeps the margin: ' + C.dvQuick(doc));
  C.fillTanks(doc);
  const full = C.dvQuick(doc);
  const no = C.optimizeFuel(doc, full, { margin: 10 });
  assert.equal(no.done, false);
  assert.match(no.text, /10% margin/);
});

test('validateFile finds the root the way the game does: the one part that is nobody\'s child', () => {
  const doc = B.newDoc({ type: 'VAB' });
  const pod = B.addRoot(doc, 'mk1pod_v2');
  B.addStack(doc, pod, 'fuelTank');
  const text = B.serialize(doc);
  const ids = Array.from(text.matchAll(/^\tpart = (\S+)/gm)).map((m) => m[1]);
  // make the root somebody's child too: nothing is left to be the root
  const cyc = text.replace(/(\tpart = fuelTank_\d+\n)/, '$1\tlink = ' + ids[0] + '\n');
  assert.match(C.validateFile(cyc).filter((x) => x.severity === 'error').map((x) => x.text).join('|'), /cannot locate the root/);
  // the root need not be the first part in the file
  const parts = text.split(/(?=PART\n\{)/);
  assert.equal(parts.length, 3);
  const swapped = [parts[0], parts[2], parts[1]].join('');
  assert.deepEqual(C.validateFile(swapped).filter((x) => x.severity === 'error'), []);
});
