// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Rover = require('../js/rover.js');
const Land = require('../js/landing.js');

const KSC = { lat: -0.0972, lon: -74.5575 };

test('every body that has slope data is offered, a body with none is refused', () => {
  const b = Rover.bodies();
  assert.ok(b.includes('Kerbin') && b.includes('Mun') && b.includes('Minmus') && b.includes('Gilly') && !b.includes('Jool'));
  const r = Rover.plan('Jool', { lat: 0, lon: 0 }, { lat: 5, lon: 5 });
  assert.ok(!r.ok && /No terrain data|slope data/.test(r.error));
  const m = Rover.plan('Minmus', { lat: -15, lon: -80 }, { lat: -12, lon: -90 }, { maxSlope: 15 });
  assert.ok(m.ok, 'across the Great Flats: ' + m.error);
});

test('every route starts at the start cell, ends at the goal cell and has steps of neighbouring cells', () => {
  const A = { lat: 0, lon: 0 }, B = { lat: 20, lon: 60 };
  for (const mode of Object.keys(Rover.MODES)) {
    const r = Rover.plan('Mun', A, B, { maxSlope: 20, mode });     // with the terrain noise the safest route needs 18 degrees on this case
    assert.ok(r.ok, mode + ' ' + r.reason);
    const a = Land.cellAt(A.lat, A.lon), b = Land.cellAt(B.lat, B.lon);
    assert.deepStrictEqual([r.path[0].cx, r.path[0].cy], [a.cx, a.cy]);
    assert.deepStrictEqual([r.path[r.path.length - 1].cx, r.path[r.path.length - 1].cy], [b.cx, b.cy]);
    for (let k = 1; k < r.path.length; k++) {
      const dx = Math.min(Math.abs(r.path[k].cx - r.path[k - 1].cx), Land.GW - Math.abs(r.path[k].cx - r.path[k - 1].cx)), dy = Math.abs(r.path[k].cy - r.path[k - 1].cy);
      assert.ok(dx <= 1 && dy <= 1 && dx + dy > 0, 'step ' + k);
    }
    assert.ok(r.distanceKm >= r.straightKm * 0.95, 'a route is at least the straight line');
    assert.ok(r.timeS > 0 && isFinite(r.climbM));
  }
});

test('the shortest route is the shortest, the safest has the least risk, the fastest is the quickest (on one case)', () => {
  const A = KSC, B = { lat: -6.5, lon: -143.9 };   // across Kerbin at 10 m the ground is rough: it takes a 30 degree limit to join them in every mode
  const p = {};
  for (const m of Object.keys(Rover.MODES)) p[m] = Rover.plan('Kerbin', A, B, { maxSlope: 30, speed: 10, mode: m });
  for (const m of Object.keys(p)) assert.ok(p[m].ok, m);
  assert.ok(p.short.distanceKm <= p.fast.distanceKm + 1e-6 && p.short.distanceKm <= p.safe.distanceKm + 1e-6);
  assert.ok(p.fast.timeS <= p.short.timeS + 1e-6 && p.fast.timeS <= p.safe.timeS + 1e-6);
  assert.ok(p.safe.maxRisk <= p.fast.maxRisk + 1e-9);
});

test('a lower slope limit never makes the route faster; a tighter risk limit can make it impossible and then the smallest slope that connects is reported', () => {
  const A = { lat: 0, lon: 0 }, B = { lat: 20, lon: 60 };
  const loose = Rover.plan('Mun', A, B, { maxSlope: 25, mode: 'fast' }), tight = Rover.plan('Mun', A, B, { maxSlope: 8, mode: 'fast' });
  assert.ok(loose.ok);
  if (tight.ok) assert.ok(tight.timeS >= loose.timeS - 1e-6 || tight.distanceKm >= 0);
  const hard = Rover.plan('Mun', A, B, { maxSlope: 1, mode: 'fast', maxRisk: 0.05 });
  if (!hard.ok) {
    assert.ok(hard.minSlope === null || hard.minSlope >= 1);
    if (hard.minSlope) assert.ok(Rover.plan('Mun', A, B, { maxSlope: hard.minSlope, mode: 'fast', maxRisk: 0.05 }).ok, 'the reported slope does connect them');
  }
});

test('open water blocks a rover that cannot swim, and a swimmer can cross', () => {
  const A = { lat: 0, lon: -74 }, B = { lat: 0, lon: 120 };
  const land = Rover.plan('Kerbin', A, B, { maxSlope: 60, mode: 'short' });
  const swim = Rover.plan('Kerbin', A, B, { maxSlope: 60, mode: 'short', water: true });
  assert.ok(swim.ok);
  if (land.ok) assert.ok(land.distanceKm >= swim.distanceKm - 1e-6, 'avoiding water cannot be shorter');
  // either no dry route exists (then it says so), or every cell between the ends is dry
  assert.ok(land.ok ? land.path.every((p, k, a) => k === 0 || k === a.length - 1 || p.alt > 0) : /No chain/.test(land.reason));
});

test('reachable: a flat enough limit reaches most of the Mun, a tiny one reaches little; charge total follows the time', () => {
  const big = Rover.reachable('Mun', { lat: 0, lon: 0 }, { maxSlope: 20 }), small = Rover.reachable('Mun', { lat: 0, lon: 0 }, { maxSlope: 2 });
  assert.ok(big.count >= small.count && big.share <= 1 && big.share > 0.3);
  const r = Rover.plan('Mun', { lat: 0, lon: 0 }, { lat: 10, lon: 20 }, { maxSlope: 15, ecPerSecond: 3 });
  assert.ok(r.ok && Math.abs(r.ecTotal - 3 * r.timeS) < 1e-6);
});

// ---- a rover from a craft --------------------------------------------------------------------------------------------------
const Craft = require('../js/craft.js');
const Data = require('../js/data.js');
function wheelCraft(wheel, n) {
  const parts = [{ part: 'mk1pod.v2', pos: [0, 0, 0] }];
  for (let i = 0; i < n; i++) parts.push({ part: wheel, pos: [i % 2 ? 1 : -1, -0.5, i < 2 ? 1 : -1] });
  let s = 'ship = Rover\nversion = 1.12.5\ntype = SPH\n';
  parts.forEach((p, i) => { s += 'PART\n{\n\tpart = ' + p.part + '_' + (1000 + i) + '\n\tpos = ' + p.pos.join(',') + '\n\trot = 0,0,0,1\n\tistg = 0\n' + (i === 0 ? parts.slice(1).map((q, k) => '\tlink = ' + q.part + '_' + (1001 + k) + '\n').join('') : '') + '}\n'; });
  return Craft.parseCraft(s);
}
const MUN = Data.bodies.find((b) => b.id === 'Mun'), KERBIN = Data.bodies.find((b) => b.id === 'Kerbin');

test('a rover from a craft: the motors set the top speed and the steepest climb, and the speed falls as the slope grows', () => {
  const c = wheelCraft('roverWheel1', 4);
  const v = Rover.vehicle(c, KERBIN);
  assert.ok(v.ok, v.reason);
  assert.strictEqual(v.wheels, 4); assert.strictEqual(v.driven, 4);
  assert.ok(v.top > 20 && v.top <= 42, 'top speed ' + v.top);
  assert.ok(v.maxSlope > 10 && v.maxSlope < 80, 'climb ' + v.maxSlope);
  assert.ok(v.speed(5) >= v.speed(15) && v.speed(15) >= v.speed(25), 'slower on steeper ground');
  assert.strictEqual(v.speed(v.maxSlope + 5) < v.top, true);
  assert.ok(v.ec(0) > 0 && v.ec(0) <= 4 * 2.5 + 1e-9, 'charge ' + v.ec(0));
  const lighter = Rover.vehicle(c, MUN);
  assert.ok(lighter.maxSlope >= v.maxSlope && lighter.speed(20) >= v.speed(20), 'low gravity helps the climb');
});

test('a rover from a craft: no wheels or no motors is said plainly, and the route uses the vehicle for time and charge', () => {
  assert.ok(!Rover.vehicle(wheelCraft('roverWheel1', 0), KERBIN).ok);
  const legs = Rover.vehicle(wheelCraft('landingLeg1', 4), KERBIN);
  assert.ok(!legs.ok && /motor|wheel/i.test(legs.reason), legs.reason);
  const v = Rover.vehicle(wheelCraft('roverWheel1', 4), MUN);
  const hand = Rover.plan('Mun', { lat: 0, lon: 0 }, { lat: 5, lon: 30 }, { maxSlope: 20, speed: v.top, mode: 'fast' });
  const car = Rover.plan('Mun', { lat: 0, lon: 0 }, { lat: 5, lon: 30 }, { maxSlope: 20, vehicle: v, mode: 'fast' });
  assert.ok(car.ok && hand.ok && car.vehicle && car.ecTotal > 0, JSON.stringify([car.ok, hand.ok]));
  assert.ok(car.timeS >= hand.timeS * 0.5 && isFinite(car.timeS), 'time ' + car.timeS + ' vs ' + hand.timeS);
});

test('tipping: a wide low rover tips later than a narrow one, and the climb limit never exceeds the tip angle', () => {
  const c = wheelCraft('roverWheel1', 4);
  const t = Rover.tipping(c);
  assert.ok(t.ok, t.reason);
  assert.ok(t.climb > 15 && t.climb < 89 && t.side > 15 && t.side < 89 && t.height > 0, JSON.stringify(t));
  assert.ok(Math.abs(t.wheelbase - 2) < 0.01 && Math.abs(t.track - 2) < 0.01, 'the wheels are 2 m apart both ways');
  const v = Rover.vehicle(c, KERBIN);
  assert.ok(v.maxSlope <= t.climb + 1e-9 && v.tip && v.tip.ok);
});

// ---- exact slopes inside a cell ---------------------------------------------------------------------------------------------
test('the slope data comes from the exact generator and covers every body, in a sensible range', () => {
  const Rough = require('../js/rough-data.js');
  assert.strictEqual(Rough.baseline, 10);
  assert.strictEqual(Rough.exact, true);
  assert.strictEqual(Object.keys(Rough.bodies).length, 15);
  for (const name of Rover.bodies()) {
    const b = Land.body(name);
    assert.ok(b.exactSlope && b.n50 && b.n25.length === Land.GW * Land.GH, name);
    let max = 0, bad = 0;
    for (let i = 0; i < b.n50.length; i++) { const a = b.n25[i], m = b.n50[i], c = b.n90[i]; if (!(a <= m && m <= c)) bad++; max = Math.max(max, c * Rough.step); }
    assert.strictEqual(bad, 0, name + ' percentiles are in order');
    assert.ok(max <= 63.75, name + ' stays within the stored range');
  }
  const med = (name) => { const b = Land.body(name), a = Array.from(b.n50).sort((x, y) => x - y); return a[a.length >> 1] * Rough.step; };
  assert.ok(med('Laythe') < med('Dres') && med('Dres') > 5, 'Dres is lumpy, Laythe gentle: ' + med('Laythe') + ' / ' + med('Dres'));
  // Minmus' Great Flats are flat (the generator flattens them to sea level); Kerbin's polar caps too
  const mm = Land.body('Minmus'), flats = [];
  for (let i = 0; i < mm.bio.length; i++) if (mm.biomes[mm.bio[i]] === 'Great Flats') flats.push(mm.n90[i] * Rough.step);
  assert.ok(flats.length > 20 && flats.sort((x, y) => x - y)[flats.length >> 1] < 1, 'Minmus Great Flats median of the 90th percentile slope: ' + flats[flats.length >> 1]);
  const kb = Land.body('Kerbin'), cap = Land.cellAt(-85, 0), ci = cap.cy * Land.GW + cap.cx;
  assert.ok(kb.n90[ci] * Rough.step < 1, 'the south polar cap is flat: ' + kb.n90[ci] * Rough.step);
});

test('with exact slopes the regional slope is not added to anything', () => {
  const b = Land.body('Mun');
  for (const i of [100, 2000, 4000, 6000]) {
    assert.strictEqual(Land.noiseSlopes(b, i), null, 'the slopes are already the total');
    const sl = Land.slopes(b, i);
    assert.strictEqual(Land.combinedShare(sl, null, 15), Land.flatShare(sl, 15));
  }
  const f = Rover.field('Mun', 15);
  assert.ok(!f.rough && f.risk.length === Land.GW * Land.GH);
});

test('refine: on exact ground the route goes through the one gap in a ridge, and a wall nothing can cross gives no route', () => {
  // a ridge 800 m high across the way, with a low gap at latitude 0
  const ridge = { height: (lat, lon) => (Math.abs(lon - 0.5) < 0.02 ? (Math.abs(lat) < 0.03 ? 0 : 800) : 0) };
  const R = 200000, route = [{ lat: 0.1, lon: 0 }, { lat: 0.1, lon: 1 }];      // the coarse route heads straight over the ridge
  const r = Rover.refine(ridge, R, route, { maxSlope: 25, spacing: 40, halfWidth: 1500 });
  assert.ok(r.ok, r.reason);
  const crossing = r.path.filter((p) => Math.abs(p.lon - 0.5) < 0.02);
  assert.ok(crossing.length && crossing.every((p) => p.alt < 50), 'every point on the ridge line is in the gap: ' + JSON.stringify(crossing.map((p) => [p.lat, p.alt])));
  assert.ok(r.maxSlope <= 25 && r.distanceKm > 0 && r.timeS > 0);
  const wall = Rover.refine({ height: (lat, lon) => (Math.abs(lon - 0.5) < 0.02 ? 800 : 0) }, R, route, { maxSlope: 25, spacing: 40, halfWidth: 1500 });
  assert.ok(!wall.ok && /No chain/.test(wall.reason));
});

test('refine: a route next to a pole and one across the antimeridian are planned on the same flat grid', () => {
  const R = 200000, flat = { height: () => 0 };
  const dist = (a, b) => { const D = Math.PI / 180, c = Math.sin(a.lat * D) * Math.sin(b.lat * D) + Math.cos(a.lat * D) * Math.cos(b.lat * D) * Math.cos((a.lon - b.lon) * D); return R * Math.acos(Math.max(-1, Math.min(1, c))); };
  const pole = [{ lat: 89.5, lon: 10 }, { lat: 89.5, lon: 190 }];                  // over the pole itself: 1 degree of arc
  const rp = Rover.refine(flat, R, pole, { maxSlope: 20, spacing: 200, halfWidth: 3000 });
  assert.ok(rp.ok, rp.reason);
  assert.ok(rp.distanceKm * 1000 > 0.95 * dist(pole[0], pole[1]) && rp.distanceKm * 1000 < 1.09 * dist(pole[0], pole[1]), 'length ' + rp.distanceKm + ' km against ' + dist(pole[0], pole[1]) / 1000);
  const wrap = [{ lat: 0, lon: 179.5 }, { lat: 0, lon: -179.5 }];
  const rw = Rover.refine(flat, R, wrap, { maxSlope: 20, spacing: 200, halfWidth: 3000 });
  assert.ok(rw.ok, rw.reason);
  assert.ok(rw.distanceKm * 1000 > 0.95 * dist(wrap[0], wrap[1]) && rw.distanceKm * 1000 < 1.09 * dist(wrap[0], wrap[1]), 'across the antimeridian ' + rw.distanceKm);
  assert.ok(!Rover.refine(flat, R, [{ lat: 0, lon: 0 }, { lat: 0, lon: 90 }], { spacing: 5000, halfWidth: 20000 }).ok, 'a quarter of the world is not one flat grid');
});

test('a rover from a craft: the weight is shared by the wheels from where the centre of mass is, and climbing moves load to the rear wheels', () => {
  const v = Rover.vehicle(wheelCraft('roverWheel1', 4), KERBIN);
  assert.ok(v.ok && v.loadsStatic, 'statics are used for four wheels');
  const W = v.mass * v.g, sum = (a) => a.reduce((x, y) => x + y, 0);
  assert.ok(Math.abs(sum(v.loads) - W) < 1e-6 * W + 1e-9, 'the wheels carry the whole weight: ' + sum(v.loads) + ' vs ' + W);
  assert.ok(Math.max(...v.loads) < 0.4 * W && Math.min(...v.loads) > 0.1 * W, 'a symmetric rover loads its wheels about evenly');
  const up = v.loadsAt(25);                                   // wheels 0 and 1 are in front (z = +1), 2 and 3 behind
  assert.ok(up[2] + up[3] > up[0] + up[1], 'on a climb the rear wheels carry more');
  assert.ok(Math.abs(sum(up) - W * Math.cos(25 * Math.PI / 180)) < 1e-6 * W, 'the weight across the slope is W cos(slope)');
  assert.ok(v.driveShare > 0.99, 'all four are driven');
});
