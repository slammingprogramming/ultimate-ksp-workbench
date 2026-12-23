// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../js/maneuver.js');
const { createWorld } = require('../js/world.js');

const world = createWorld({});
const K = world.index.get('Kerbin'), MUN = world.index.get('Mun'), EVE = world.index.get('Eve');
const kerbin = { id: 'Kerbin', gm: K.gm, radius: K.radius, atmo: K.atmo };

test('flyby: the turn angle and the periapsis for a wanted turn are inverses; a closer pass turns more; speed at infinity is kept', () => {
  const vinf = 1200, rp = MUN.radius + 20000;
  const d = M.turnAngle(MUN.gm, vinf, rp);
  assert.ok(Math.abs(M.periapsisForTurn(MUN.gm, vinf, d) - rp) < 1e-3 * rp);
  assert.ok(M.turnAngle(MUN.gm, vinf, MUN.radius + 5000) > d);
  // a hand check: e = 1 + rp v^2 / mu, turn = 2 asin(1/e)
  const e = 1 + (rp * vinf * vinf) / MUN.gm;
  assert.ok(Math.abs(d - (2 * Math.asin(1 / e) * 180) / Math.PI) < 1e-9);
  assert.equal(M.periapsisForTurn(MUN.gm, vinf, 180), null);
});

test('flyby seen from the star: the two sides are mirror images head on, and a pass behind-to-front gains the speed the geometry says', () => {
  const o = { gm: EVE.gm, radius: EVE.radius, atmo: EVE.atmo, vinf: 3000, alt: 100000, bodySpeed: Math.sqrt(K.parentBody.gm / EVE.orbit.a), bodyRadius: EVE.orbit.a, star: EVE.parentBody.gm };
  const head = M.flyby(Object.assign({}, o, { angle: 180 }));
  assert.ok(Math.abs(head.left.speed - head.right.speed) < 1e-6, 'a head-on arrival is symmetric');
  const f = M.flyby(Object.assign({}, o, { angle: 150 }));
  // the relative speed never changes, so the star-frame speed lies between |u - v| and u + v
  const u = o.bodySpeed;
  for (const s of [f.left, f.right, f.before]) assert.ok(s.speed >= Math.abs(u - o.vinf) - 1 && s.speed <= u + o.vinf + 1);
  assert.ok(f.gain > 0 && f.best);
  assert.ok(f.ok, 'a 100 km pass over Eve clears its atmosphere');
  // the same pass inside the air is reported as not ok
  assert.equal(M.flyby(Object.assign({}, o, { angle: 150, alt: 20000 })).ok, false);
});

test('flyby: the heliocentric orbit after the pass comes from the same energy rule as any state vector', () => {
  const a = M.orbitOfState(K.parentBody.gm, K.orbit.a, 0, Math.sqrt(K.parentBody.gm / K.orbit.a));
  assert.ok(Math.abs(a.a - K.orbit.a) < 1e-3 * K.orbit.a && a.e < 1e-6, 'the circular speed gives a circle');
  const b = M.orbitOfState(K.parentBody.gm, K.orbit.a, 0, Math.sqrt(2 * K.parentBody.gm / K.orbit.a) + 1);
  assert.equal(b.escape, true);
});

test('drag pass: nothing above the air; a deep pass costs speed, lowers the apoapsis and stays inside what energy allows; far too deep hits the ground', () => {
  const ap = K.radius + 3000000;
  assert.equal(M.pass({ body: kerbin, ap: ap, pe: K.radius + 80000, beta: 600 }).noContact, true);
  const shallow = M.pass({ body: kerbin, ap: ap, pe: K.radius + 60000, beta: 600 });
  const deeper = M.pass({ body: kerbin, ap: ap, pe: K.radius + 50000, beta: 600 });
  assert.ok(shallow.dv > 0 && deeper.dv > shallow.dv, 'a lower pass loses more speed');
  assert.ok(deeper.ap < shallow.ap && shallow.ap < ap, 'the apoapsis falls');
  assert.ok(deeper.peakG > shallow.peakG);
  assert.equal(M.pass({ body: kerbin, ap: ap, pe: K.radius + 10000, beta: 20 }).crashed, true, 'a light craft this deep does not come out');
  // a heavier craft (larger beta) loses less
  assert.ok(M.pass({ body: kerbin, ap: ap, pe: K.radius + 55000, beta: 2000 }).dv < M.pass({ body: kerbin, ap: ap, pe: K.radius + 55000, beta: 200 }).dv);
});

test('aerobrake and periapsisFor: the periapsis found for one pass really gives the wanted apoapsis; several shallow passes reach it too', () => {
  const ap = K.radius + 1500000, target = K.radius + 400000;
  const one = M.periapsisFor(kerbin, ap, target, 300);
  assert.ok(one && one.alt > 0 && one.alt < K.atmo);
  const check = M.pass({ body: kerbin, ap: ap, pe: K.radius + one.alt, beta: 300 });
  assert.ok(Math.abs(check.ap - target) < 2000, 'the pass leaves the wanted apoapsis within 2 km');
  const ab = M.aerobrake({ body: kerbin, ap: ap, pe: K.radius + 65000, beta: 300, targetAp: target });
  assert.ok(ab.passes.length > 1 && ab.done, 'a shallow periapsis needs several passes');
  for (let i = 1; i < ab.passes.length; i++) assert.ok(ab.passes[i].ap < ab.passes[i - 1].ap, 'every pass lowers the apoapsis');
});

test('orbit lifetime: above the air for ever; low circular orbits fall; a heavier craft lasts longer', () => {
  assert.equal(M.lifetime({ body: kerbin, ap: K.radius + 100000, pe: K.radius + 100000, beta: 400 }).outcome, 'stable');
  const low = M.lifetime({ body: kerbin, ap: K.radius + 45000, pe: K.radius + 45000, beta: 400 });
  assert.equal(low.outcome, 'decays');
  assert.ok(low.seconds < 6 * 3600, 'a 45 km circular orbit lasts hours at most');
  const heavy = M.lifetime({ body: kerbin, ap: K.radius + 66000, pe: K.radius + 66000, beta: 4000 });
  const light = M.lifetime({ body: kerbin, ap: K.radius + 66000, pe: K.radius + 66000, beta: 100 });
  assert.ok(heavy.seconds > light.seconds);
});

test('burn schedule: one stage follows the rocket equation, the centred start is shorter than the burn, and a stack that cannot do the delta-v says what is missing', () => {
  const ve = 345 * 9.80665, m0 = 10, m1 = 6, thrust = 60;             // t, kN
  const stage = { stage: 1, dv: ve * Math.log(m0 / m1), m0: m0, m1: m1, thrust: thrust };
  const dv = 800, plan = M.burnSchedule([stage], dv);
  const mdot = thrust / ve;
  assert.ok(Math.abs(plan.time - (m0 / mdot) * (1 - Math.exp(-dv / ve))) < 1e-6);
  assert.ok(plan.startBefore < plan.time && plan.startBefore > plan.time / 3);
  assert.equal(plan.enough, true);
  const big = M.burnSchedule([stage], stage.dv + 500);
  assert.equal(big.enough, false);
  assert.ok(Math.abs(big.short - 500) < 1e-6);
  // two stages: the second one's burn starts after the first has given its delta-v
  const two = M.burnSchedule([stage, { stage: 0, dv: 1000, m0: 3, m1: 1.5, thrust: 20 }], stage.dv + 300);
  assert.ok(two.enough && two.stages === 2 && two.time > M.burnSchedule([stage], stage.dv).time);
});

test('delta-v table: the Mun and Minmus transfers sit within the community figures for a 100 km orbit, and every world has a row', () => {
  const rows = M.deltaVMap(world, {});
  const by = (id) => rows.find((r) => r.id === id);
  assert.ok(rows.length >= 15);
  const mun = by('Mun'), minmus = by('Minmus');
  assert.ok(mun.transfer.dv > 1000 && mun.transfer.dv < 1350, 'Mun, with capture at 14 km: ' + mun.transfer.dv);
  assert.ok(minmus.transfer.dv > 900 && minmus.transfer.dv < 1300, 'Minmus: ' + minmus.transfer.dv);
  assert.ok(by('Eve').transfer.dv > by('Duna').transfer.dv - 400 && by('Jool').transfer.dv > 3500);
  assert.ok(mun.up > 700 && mun.up < 1000 && mun.down > 500 && mun.down < 600);
  assert.equal(by('Eve').down, null, 'a world with air is landed with a shield and chutes, not a burn');
}, { timeout: 120000 });
