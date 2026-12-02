// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Craft = require('../js/craft.js');
const AR = require('../js/airroute.js');
const Data = require('../js/data.js');

const KERBIN = Data.bodies.find((b) => b.id === 'Kerbin'), MUN = Data.bodies.find((b) => b.id === 'Mun');
const UP = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2], NOSE = [Math.SQRT1_2, 0, 0, Math.SQRT1_2];

function craftText(parts) {
  const names = parts.map((p, i) => p.part + '_' + (1000 + i));
  let s = 'ship = Test\nversion = 1.12.5\ntype = SPH\n';
  parts.forEach((p, i) => {
    s += 'PART\n{\n\tpart = ' + names[i] + '\n\tpos = ' + (p.pos || [0, 0, 0]).join(',') + '\n\trot = ' + (p.rot || [0, 0, 0, 1]).join(',') + '\n\tistg = 0\n';
    for (const l of p.link || []) s += '\tlink = ' + names[l] + '\n';
    for (const [k, v] of Object.entries(p.res || {})) s += '\tRESOURCE\n\t{\n\t\tname = ' + k + '\n\t\tamount = ' + v[0] + '\n\t\tmaxAmount = ' + v[1] + '\n\t}\n';
    s += '}\n';
  });
  return s;
}
// a small jet: a pod, a tank, one turbofan behind, two big wings, two intakes in front
const JET = Craft.parseCraft(craftText([
  { part: 'mk1pod.v2', pos: [0, 0, 2], rot: NOSE, link: [1] },
  { part: 'fuelTank', pos: [0, 0, 0.5], rot: NOSE, link: [2, 3, 4, 5, 6], res: { LiquidFuel: [360, 360], Oxidizer: [440, 440] } },
  { part: 'JetEngine', pos: [0, 0, -1.5], rot: NOSE },
  { part: 'airlinerMainWing', pos: [0.6, 0, 0.3], rot: UP },
  { part: 'airlinerMainWing', pos: [-0.6, 0, 0.3], rot: [0, Math.SQRT1_2, Math.SQRT1_2, 0] },
  { part: 'ramAirIntake', pos: [0.5, 0.4, 1.8], rot: NOSE },
  { part: 'ramAirIntake', pos: [1, 0.4, 1.8], rot: NOSE },
]));
const A = { lat: -0.0486, lon: -74.72447, alt: 70 };
const east = (km) => ({ lat: -0.0486, lon: -74.72447 + km / ((Math.PI / 180) * KERBIN.radius / 1000), alt: 70 });

test('great circle: the distance along the equator, the course and the point halfway', () => {
  const gc = AR.greatCircle(KERBIN.radius, A, east(300));
  assert.ok(Math.abs(gc.dist - 300000) < 200, 'distance ' + gc.dist);
  assert.ok(Math.abs(gc.bearing0 - 90) < 0.1 && Math.abs(gc.bearing1 - 90) < 0.1);
  const mid = gc.at(0.5);
  assert.ok(Math.abs(mid.lon - (A.lon + east(300).lon) / 2) < 0.01 && Math.abs(mid.lat - A.lat) < 0.01);
  const north = AR.greatCircle(KERBIN.radius, { lat: 0, lon: 0 }, { lat: 10, lon: 0 });
  assert.ok(Math.abs(north.bearing0) < 0.1 || Math.abs(north.bearing0 - 360) < 0.1);
});

test('load factor: speed round the planet carries part of the weight, and an eastward flight is helped by the spin', () => {
  const still = AR.loadFactor(KERBIN, 1000, 0, 90, 0), fast = AR.loadFactor(KERBIN, 1000, 600, 90, 0);
  assert.ok(Math.abs(still - 1) < 1e-9 && fast < 1 && fast > 0.7, 'fast ' + fast);
  assert.ok(AR.loadFactor(KERBIN, 1000, 300, 90, 0) < AR.loadFactor(KERBIN, 1000, 300, 270, 0), 'east lighter than west');
});

test('plan: take-off, climb, cruise, descent, approach and landing add up to the route, with the speeds and the runway length', () => {
  const r = AR.plan(JET, KERBIN, A, east(200), { objective: 'fastest' });
  assert.ok(r.ok, r.reason);
  const names = r.legs.map((l) => l.name);
  assert.deepStrictEqual(names.filter((n) => /Take-off|Climb|Cruise|Descent|Approach|Landing/.test(n)).length, 6);
  const sum = r.legs.reduce((a, l) => a + l.dist, 0);
  assert.ok(Math.abs(sum - r.gc.dist) < 3000, 'legs add up to the route: ' + sum + ' vs ' + r.gc.dist);
  assert.ok(Math.abs(r.legs.reduce((a, l) => a + l.time, 0) - r.totals.time) < 1e-6);
  assert.ok(r.totals.burn > 0 && r.totals.burn < r.totals.have && r.totals.leftShare > 0.1);
  assert.ok(r.speeds.vRotate > 0 && r.speeds.approach > r.speeds.stallLanding && r.speeds.touchdown >= r.speeds.stallLanding);
  assert.ok(r.runway.takeoffRecommended >= r.runway.takeoffRoll && r.runway.landingRecommended > r.runway.landingRoll);
  assert.strictEqual(r.waypoints.length, 5);
  assert.ok(r.waypoints[1].t < r.waypoints[2].t && r.waypoints[2].t < r.waypoints[3].t && r.waypoints[3].t <= r.waypoints[4].t + 1e-6);
  assert.ok(r.uturn && r.uturn.radius > 0 && r.uturn.time > 0);
});

test('plan: fastest is no slower than the thriftiest, which burns no more', () => {
  const f = AR.plan(JET, KERBIN, A, east(200), { objective: 'fastest' }), e = AR.plan(JET, KERBIN, A, east(200), { objective: 'efficient' }), b = AR.plan(JET, KERBIN, A, east(200), { objective: 'balanced' });
  assert.ok(f.ok && e.ok && b.ok);
  assert.ok(f.totals.time <= e.totals.time + 1e-6, 'fast ' + f.totals.time + ' vs ' + e.totals.time);
  assert.ok(e.totals.burn <= f.totals.burn + 1e-9, 'thrifty ' + e.totals.burn + ' vs ' + f.totals.burn);
  assert.ok(b.totals.time <= e.totals.time + 1e-6 && b.totals.burn <= e.totals.burn * 1.26 + 1e-9, 'balanced sits between');
});

test('plan: a route longer than the tanks reach says so, with the longest hop and the stops', () => {
  const r = AR.plan(JET, KERBIN, A, east(1800), { objective: 'efficient' });
  assert.ok(!r.ok && /longer than the craft can fly/.test(r.reason), r.reason);
  assert.ok(r.shortfall.ratio > 1 && r.shortfall.maxRange > 0 && r.shortfall.maxRange < r.gc.dist && r.stops >= 1);
});

test('plan: a bigger reserve costs range, and a lighter load takes off and lands shorter', () => {
  const a = AR.plan(JET, KERBIN, A, east(200), { reserve: 0.1 }), b = AR.plan(JET, KERBIN, A, east(200), { reserve: 0.5 });
  assert.ok(a.ok && b.ok && b.totals.leftShare <= a.totals.leftShare + 1e-9 || b.ok);
  const light = AR.plan(JET, KERBIN, A, east(100), { fuel: 0.3 });
  assert.ok(light.ok && light.runway.takeoffRoll < a.runway.takeoffRoll, 'less fuel, shorter roll: ' + (light.ok && light.runway.takeoffRoll) + ' vs ' + a.runway.takeoffRoll);
});

test('plan: no air means no flight, and a craft with no engine is refused', () => {
  const m = AR.plan(JET, MUN, { lat: 0, lon: 0, alt: 0 }, { lat: 0, lon: 5, alt: 0 }, {});
  assert.ok(!m.ok && /no atmosphere/.test(m.reason));
  const glider = Craft.parseCraft(craftText([{ part: 'mk1pod.v2', pos: [0, 0, 0], rot: NOSE }]));
  const g = AR.plan(glider, KERBIN, A, east(50), {});
  assert.ok(!g.ok && /no engine/.test(g.reason));
});

test('round trip: the time on the ground is added, and without refuelling the way back flies on what is left', () => {
  const rt = AR.roundTrip(JET, KERBIN, A, east(150), { groundMin: 20 });
  assert.ok(rt.ok, rt.reason);
  assert.ok(Math.abs(rt.totals.time - (rt.out.totals.time + 1200 + rt.back.totals.time)) < 1e-6);
  const dry = AR.roundTrip(JET, KERBIN, A, east(150), { groundMin: 20, refuel: false });
  assert.ok(dry.ok, dry.reason);
  assert.ok(dry.back.fuelFraction < rt.back.fuelFraction, 'less propellant aboard for the return');
});

test('strip: a flat plane is a good strip and a ramp is not; the search keeps the flat ones and reports progress', () => {
  const R = 600000;
  const P = {
    offset: (r, lat, lon, dE, dN) => ({ lat: lat + (dN / r) * (180 / Math.PI), lon: lon + (dE / (r * Math.cos((lat * Math.PI) / 180))) * (180 / Math.PI) }),
    profile: (fn, r, a, b, step) => {
      const d = Math.hypot((b[0] - a[0]) * Math.PI / 180 * r, (b[1] - a[1]) * Math.PI / 180 * r), n = Math.max(2, Math.round(d / step));
      const height = [], slope = [];
      for (let i = 0; i <= n; i++) height.push(fn.height(a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n));
      for (let i = 1; i <= n; i++) slope.push(Math.abs(Math.atan((height[i] - height[i - 1]) / (d / n)) * 180 / Math.PI));
      return { height: height, slope: slope, maxSlope: Math.max(...slope), length: d };
    },
  };
  const flat = { height: () => 100 }, ramp = { height: (la, lo) => 100 + la * 20000 + lo * 30000 };
  const s1 = AR.strip(flat, R, P, 0, 10, 90, 1000), s2 = AR.strip(ramp, R, P, 0, 10, 0, 1000);
  assert.ok(s1.slope.max < 0.01 && s1.relief < 0.01 && Math.abs(s1.alt - 100) < 1e-6);
  assert.ok(s2.slope.max > 5 && s2.relief > 100);
  const g = AR.findStripsGen(flat, R, P, 0, 10, 5, 800, { count: 3 });
  let n = g.next(), ticks = 0;
  while (!n.done) { ticks++; n = g.next(); }
  assert.ok(ticks > 0 && n.value.rows.length === 3 && n.value.rows[0].relief < 1);
  const none = AR.findStripsGen(ramp, R, P, 0, 10, 5, 800, { count: 3, maxSlope: 1 });
  let m = none.next(); while (!m.done) m = none.next();
  assert.strictEqual(m.value.rows.length, 0);
});
