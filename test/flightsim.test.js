// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Craft = require('../js/craft.js');
const Sim = require('../js/flightsim.js');
const Data = require('../js/data.js');

const KERBIN = Data.bodies.find((b) => b.id === 'Kerbin');
const NOSE = [Math.SQRT1_2, 0, 0, Math.SQRT1_2];
const UP = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];

/** A VAB rocket along +Y: a pod, n long tanks and one engine. */
function rocket(n, engine) {
  const parts = [{ part: 'mk1pod.v2', pos: [0, 0, 0], link: [1] }];
  let y = -1.1;
  for (let i = 0; i < n; i++) { parts.push({ part: 'fuelTank_long', pos: [0, y, 0], link: [i + 2], res: true }); y -= 1.9; }
  parts.push({ part: engine, pos: [0, y - 0.1, 0] });
  return text(parts, 'VAB', [0, 0, 0, 1]);
}
function text(parts, type, defRot) {
  const names = parts.map((p, i) => p.part + '_' + (1000 + i));
  let s = 'ship = Test\nversion = 1.12.5\ntype = ' + type + '\n';
  parts.forEach((p, i) => {
    s += 'PART\n{\n\tpart = ' + names[i] + '\n\tpos = ' + p.pos.join(',') + '\n\trot = ' + (p.rot || defRot).join(',') + '\n\tistg = 0\n';
    for (const l of p.link || []) s += '\tlink = ' + names[l] + '\n';
    if (p.res) s += '\tRESOURCE\n\t{\n\t\tname = LiquidFuel\n\t\tamount = 360\n\t\tmaxAmount = 360\n\t}\n\tRESOURCE\n\t{\n\t\tname = Oxidizer\n\t\tamount = 440\n\t\tmaxAmount = 440\n\t}\n';
    s += '}\n';
  });
  return s;
}

test('orbitOf: a circular orbit has equal apoapsis and periapsis, an escape has none', () => {
  const R = KERBIN.radius, mu = KERBIN.gm, r = R + 80000, v = Math.sqrt(mu / r);
  const o = Sim.orbitOf(mu, R, [0, r], [v, 0]);
  assert.ok(Math.abs(o.ap - 80000) < 5 && Math.abs(o.pe - 80000) < 5, JSON.stringify(o));
  const e = Sim.orbitOf(mu, R, [0, r], [v * 1.5, 0]);
  assert.ok(e.ap === Infinity && !e.bound);
});

test('a big single-stage rocket from the pad reaches a low Kerbin orbit, with the g limit and the coast to the top', () => {
  const c = Craft.parseCraft(rocket(14, 'liquidEngineMainsail_v2'));
  const r = Sim.simulate(c, KERBIN, {});
  assert.strictEqual(r.start, 'pad');
  assert.ok(r.ok, r.reason + ' ' + Math.round(r.ap) + ' x ' + Math.round(r.pe));
  assert.ok(r.pe > 70000 && r.ap < 120000, 'orbit ' + Math.round(r.pe) + ' x ' + Math.round(r.ap));
  assert.ok(r.maxQ.q < 40000, 'the dynamic pressure stays in bounds');
  assert.ok(r.propellantUsed > 40 && r.propellantUsed < 56.5, 'propellant ' + r.propellantUsed);
});

test('a small rocket runs out of propellant short of orbit and says so; with no fuel it does not lift', () => {
  const r = Sim.simulate(Craft.parseCraft(rocket(3, 'liquidEngine2')), KERBIN, {});
  assert.ok(!r.ok && /propellant|came back|stall/.test(r.reason), r.reason);
  assert.ok(r.pe < 0);
  const dry = Sim.simulate(Craft.parseCraft(rocket(3, 'liquidEngine2')), KERBIN, { fuel: 0 });
  assert.ok(!dry.ok);
});

test('the dynamic-pressure sweep list is sorted and the score prefers an orbit, then less propellant, then a higher periapsis', () => {
  assert.deepStrictEqual(Sim.QLIST.slice().sort((a, b) => a - b), Sim.QLIST);
  assert.ok(Sim.score({ ok: true, propellantUsed: 40, pe: 80000 }) > Sim.score({ ok: true, propellantUsed: 50, pe: 80000 }));
  assert.ok(Sim.score({ ok: true, propellantUsed: 90, pe: 80000 }) > Sim.score({ ok: false, propellantUsed: 10, pe: 60000 }));
  assert.ok(Sim.score({ ok: false, pe: -10 }) > Sim.score({ ok: false, pe: -300 }));
});

test('a jet on a runway lifts off, climbs and levels off when the air gives out, and the run ends with a reason', () => {
  const parts = [
    { part: 'mk1pod.v2', pos: [0, 0, 2], rot: NOSE, link: [1] },
    { part: 'fuelTank', pos: [0, 0, 0.5], rot: NOSE, link: [2, 3, 4], res: true },
    { part: 'JetEngine', pos: [0, 0, -1.5], rot: NOSE },
    { part: 'airlinerMainWing', pos: [0.6, 0, 0.3], rot: UP },
    { part: 'airlinerMainWing', pos: [-0.6, 0, 0.3], rot: [0, Math.SQRT1_2, Math.SQRT1_2, 0] },
    { part: 'ramAirIntake', pos: [0.5, 0.4, 1.8], rot: NOSE }, { part: 'ramAirIntake', pos: [1, 0.4, 1.8], rot: NOSE }, { part: 'ramAirIntake', pos: [1.5, 0.4, 1.8], rot: NOSE },
  ];
  const r = Sim.simulate(Craft.parseCraft(text(parts, 'SPH', [0, 0, 0, 1])), KERBIN, { tMax: 900 });
  assert.strictEqual(r.start, 'runway');
  assert.ok(r.liftoff && r.liftoff.V > 20 && r.liftoff.V < 120, JSON.stringify(r.liftoff));
  assert.ok(!r.ok && r.maxQ.q > 1000 && r.samples.length > 10);
  assert.ok(r.samples.every((s) => isFinite(s.alt) && isFinite(s.V) && isFinite(s.mass)));
});

/** A VAB stack along +Y with a stage number per part: [part, y, istg, resources?]. Each part links to the next. */
function stack(rows) {
  const names = rows.map((p, i) => p[0] + '_' + (1000 + i));
  let s = 'ship = Stack\nversion = 1.12.5\ntype = VAB\n';
  rows.forEach((p, i) => {
    s += 'PART\n{\n\tpart = ' + names[i] + '\n\tpos = 0,' + p[1] + ',0\n\trot = 0,0,0,1\n\tistg = ' + p[2] + '\n';
    if (i + 1 < rows.length) s += '\tlink = ' + names[i + 1] + '\n';
    if (p[3]) s += '\tRESOURCE\n\t{\n\t\tname = LiquidFuel\n\t\tamount = ' + p[3][0] + '\n\t\tmaxAmount = ' + p[3][0] + '\n\t}\n\tRESOURCE\n\t{\n\t\tname = Oxidizer\n\t\tamount = ' + p[3][1] + '\n\t\tmaxAmount = ' + p[3][1] + '\n\t}\n';
    s += '}\n';
  });
  return s;
}
function twoStage() {
  const rows = [['mk1pod.v2', 0, -1], ['fuelTank_long', -1.1, -1, [360, 440]], ['liquidEngine3_v2', -2.7, 1], ['Decoupler_1', -3.0, 1]];
  let y = -3.5;
  for (let i = 0; i < 4; i++) { rows.push(['fuelTank_long', y, -1, [360, 440]]); y -= 1.9; }
  rows.push(['liquidEngineMainsail_v2', y, 2]);
  return stack(rows);
}

test('staging: the first stage burns dry, the decoupler drops it, the upper engine lights and the craft reaches orbit (without the stage numbers it does not)', () => {
  const c = Craft.parseCraft(twoStage());
  const r = Sim.simulate(c, KERBIN, {});
  assert.ok(r.ok, r.reason + ' ' + Math.round(r.ap) + ' x ' + Math.round(r.pe));
  assert.ok(r.stages.length >= 2 && r.dropped > 5, JSON.stringify(r.stages));
  assert.ok(r.events.some((e) => /Stage 1: drops/.test(e.what)), JSON.stringify(r.events));
  assert.ok(r.mass1 < r.mass0 - 20, 'the dropped stage leaves the mass');
  const un = Sim.simulate(c, KERBIN, { stage: false });
  assert.ok(!un.ok, 'one big lump of everything cannot get there: ' + un.reason);
});

test('staging: the engines of a stage that has not fired do not burn, and a decoupler only lets go of what hangs below it', () => {
  const c = Craft.parseCraft(twoStage());
  const S = Sim.makeStaging(c, 1, false);
  assert.ok(S.running() === false && S.hasNext());
  S.fire();                                   // stage 2: the Mainsail
  assert.ok(S.running());
  const all = S.sub().craft.parts.length;
  assert.strictEqual(all, c.parts.length, 'nothing has dropped yet');
  S.lit.forEach((i) => S.starved.add(i));     // out of propellant
  assert.ok(!S.running());
  S.fire();                                   // stage 1: decoupler + upper engine
  assert.ok(S.running() && S.sub().craft.parts.length < all, 'the lower stack is gone and the upper engine is lit');
  assert.ok(S.sub().craft.parts.every((p) => p.name !== 'liquidEngineMainsail_v2'));
});

test('a craft with no engine says so instead of failing in silence', () => {
  const r = Sim.simulate(Craft.parseCraft(stack([['mk1pod.v2', 0, 0], ['fuelTank_long', -1.1, 0, [360, 440]]])), KERBIN, {});
  assert.ok(!r.ok && /no engine/.test(r.reason));
});

test('entry: a pod comes down through the air, its peak g, dynamic pressure and heating are finite, and an airless body is refused', () => {
  const c = Craft.parseCraft(stack([['mk1pod.v2', 0, 0], ['fuelTank_long', -1.1, 0, [30, 40]], ['liquidEngine3_v2', -2.7, 1]]));
  const r = Sim.descend(c, KERBIN, {});
  assert.ok(r.ok, r.reason);
  assert.ok(r.peakG > 0.1 && r.peakG < 15 && r.peakQ > 1000 && r.peakHeat > 0 && r.heatLoad > 0 && r.speedEnd > 10, JSON.stringify([r.peakG, r.peakQ, r.peakHeat, r.speedEnd]));
  assert.ok(r.samples.every((s) => isFinite(s.alt) && isFinite(s.V) && isFinite(s.g)));
  const mun = Data.bodies.find((b) => b.id === 'Mun');
  assert.ok(!Sim.descend(c, mun, {}).ok);
});

test('landing: the jet has a stall speed, an approach speed above it, a glide angle and a roll that is shorter with the brakes', () => {
  const parts = [
    { part: 'mk1pod.v2', pos: [0, 0, 2], rot: NOSE, link: [1] },
    { part: 'fuelTank', pos: [0, 0, 0.5], rot: NOSE, link: [2, 3, 4], res: true },
    { part: 'JetEngine', pos: [0, 0, -1.5], rot: NOSE },
    { part: 'airlinerMainWing', pos: [0.6, 0, 0.3], rot: UP },
    { part: 'airlinerMainWing', pos: [-0.6, 0, 0.3], rot: [0, Math.SQRT1_2, Math.SQRT1_2, 0] },
    { part: 'landingGear', pos: [0, -0.5, 0], rot: NOSE },
  ];
  const c = Craft.parseCraft(text(parts, 'SPH', [0, 0, 0, 1]));
  const r = Sim.landing(c, KERBIN, {});
  assert.ok(r.ok, r.reason);
  assert.ok(r.vApproach > r.vStall && r.vTouchdown > r.vStall && r.vTouchdown < r.vApproach);
  assert.ok(r.glideAngle > 0 && r.glideAngle < 60 && r.rollBraking > 0 && r.rollBraking < r.rollCoasting);
});

test('guidance search: a pad rocket gets kick-over candidates, a runway craft only pressure limits, and the search returns the best flown', () => {
  assert.ok(Sim.candidates(true).length >= 12 && Sim.candidates(true).some((c) => c.kick > 0));
  assert.ok(Sim.candidates(false).every((c) => c.kick === 0));
  const best = Sim.search(Craft.parseCraft(twoStage()), KERBIN, {});
  assert.ok(best && best.r.ok && best.cand.qMax > 0, best && best.r.reason);
});

test('pad staging: a rocket whose first stage cannot lift it lights the next stage at once instead of failing', () => {
  // a Mainsail in stage 2 with a weak engine in stage 1 under the whole stack
  const c = Craft.parseCraft(stack([['mk1pod.v2', 0, -1], ['fuelTank_long', -1.1, -1, [360, 440]], ['fuelTank_long', -3, -1, [360, 440]], ['liquidEngine3_v2', -4.9, 2], ['liquidEngineMainsail_v2', -4.9, 1]]));
  const r = Sim.simulate(c, KERBIN, {});
  assert.ok(!/never lifts off/.test(r.reason || ''), r.reason);
});

test('a craft that cannot lift says why, with the thrust and the weight', () => {
  const c = Craft.parseCraft(stack([['mk1pod.v2', 0, -1], ['fuelTank_long', -1.1, -1, [360, 440]], ['fuelTank_long', -3, -1, [360, 440]], ['fuelTank_long', -4.9, -1, [360, 440]], ['microEngine_v2', -6.8, 1]]));
  const r = Sim.simulate(c, KERBIN, {});
  assert.ok(!r.ok && /never lifts off: .* kN .* weight of/.test(r.reason), r.reason);
});

test('parachute: a pod with a chute comes down slowly at sea level, and a body with no air or a craft with no chute is refused', () => {
  const c = Craft.parseCraft(stack([['mk1pod.v2', 0, -1], ['parachuteSingle', 0.7, -1]]));
  const r = Sim.parachute(c, KERBIN, {});
  assert.ok(r.ok && r.chutes === 1 && r.rows[0].speed > 2 && r.rows[0].speed < 40, JSON.stringify(r));
  assert.ok(!Sim.parachute(c, Data.bodies.find((b) => b.id === 'Mun'), {}).ok);
  assert.ok(!Sim.parachute(Craft.parseCraft(stack([['mk1pod.v2', 0, -1]])), KERBIN, {}).ok);
});

test('fairing: the panels weigh until their stage fires, then the mass goes and nothing is left shielded', () => {
  const c = Craft.parseCraft(stack([['mk1pod.v2', 0, 2], ['fuelTank_long', -1.1, -1, [360, 440]], ['liquidEngine3_v2', -2.7, 1]]));
  c.parts[0].fairing = [[0, 0.6], [1, 1.2]]; c.parts[0].modMass = 0.3;
  const S = Sim.makeStaging(c, 1, false);
  const pod = () => S.sub().craft.parts[0];
  assert.ok(pod().fairingOn && Math.abs(pod().modMass - 0.3) < 1e-9, 'panels on, their mass counted');
  S.fire();                                      // stage 2: the fairing
  assert.ok(!pod().fairingOn && pod().modMass === 0 && !pod().shielded);
});

test('an old part name is read as its current part', () => {
  const c = Craft.parseCraft(stack([['mk1pod.v2', 0, -1], ['fuelTank_long', -1.1, -1, [360, 440]], ['liquidEngine1-2', -2.7, 1]]));
  assert.ok(c.parts.every((p) => p.db), 'the deprecated engine name resolves');
});
