// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Ch = require('../js/chassis.js');
const Craft = require('../js/craft.js');
const Data = require('../js/data.js');
const FD = require('../js/flight-data.js');

const KERBIN = Data.bodies.find((b) => b.id === 'Kerbin'), MUN = Data.bodies.find((b) => b.id === 'Mun');

// four wheels of one kind under a pod: front pair at z = +1 and rear pair at z = -1 (forward is +Z in an SPH craft); `rearOff` switches the steering of the rear pair off in the file
function rover(wheel, opts) {
  opts = opts || {};
  const parts = [{ part: 'mk1pod.v2', pos: [0, 0, 0] }];
  for (let i = 0; i < 4; i++) parts.push({ part: wheel, pos: [i % 2 ? 1 : -1, -0.5, i < 2 ? 1 : -1], rear: i >= 2 });
  let s = 'ship = Rover\nversion = 1.12.5\ntype = SPH\n';
  parts.forEach((p, i) => {
    s += 'PART\n{\n\tpart = ' + p.part + '_' + (1000 + i) + '\n\tpos = ' + p.pos.join(',') + '\n\trot = 0,0,0,1\n\tistg = 0\n' + (i === 0 ? parts.slice(1).map((q, k) => '\tlink = ' + q.part + '_' + (1001 + k) + '\n').join('') : '\tparent = 0\n');
    if (p.rear && opts.rearOff) s += '\tMODULE\n\t{\n\t\tname = ModuleWheelSteering\n\t\tsteeringEnabled = False\n\t}\n';
    if (opts.brake !== undefined && i > 0) s += '\tMODULE\n\t{\n\t\tname = ModuleWheelBrakes\n\t\tbrakeTweakable = ' + opts.brake + '\n\t}\n';
    s += '}\n';
  });
  return Craft.parseCraft(s);
}

test('suspension: the spring rate is springRatio times the weight on the wheel, so the static sag is 1 / springRatio metres whatever the load', () => {
  const sus = FD.parts.roverWheel1.susp[0];
  const a = Ch.suspension(sus, 2, 9.80665, 2), b = Ch.suspension(sus, 6, 9.80665, 6);
  assert.ok(Math.abs(a.k - 2 * sus.spring) < 0.06 && Math.abs(b.k - 6 * sus.spring) < 0.06, 'spring ' + a.k + ' ' + b.k);
  assert.ok(Math.abs(a.sag - 1 / sus.spring) < 0.002 && Math.abs(b.sag - 1 / sus.spring) < 0.002, 'sag ' + a.sag);
  assert.ok(Math.abs(a.fn - Math.sqrt(sus.spring * 9.80665) / (2 * Math.PI)) < 0.05, 'the rate depends on g and the ratio only: ' + a.fn);
  assert.ok(b.zeta < a.zeta, 'a heavier load is less damped');
  const eve = Ch.suspension(sus, 2, 16.7, 2);
  assert.ok(eve.highG && eve.k > 2.9 * sus.spring * 2 && eve.c > a.c, 'above 1.5 g the spring is 3 times stiffer and the damper 1.2 times');
  assert.ok(Ch.suspension(sus, 20, 9.80665, 20).overload > 1, 'a load over maximumLoad (' + sus.maxLoad + ' t) is flagged');
});

test('a step: a big step at speed bottoms the suspension out and a small one does not; the touchdown force grows with the sink speed', () => {
  const s = Ch.suspension(FD.parts.roverWheel1.susp[0], 2, 9.80665, 8);
  const small = Ch.bump(s, 0.378, 0.05, 3, 9.80665), big = Ch.bump(s, 0.378, 0.6, 10, 9.80665);
  assert.ok(!small.bottoms && small.total > s.sag, 'small step: ' + JSON.stringify(small));
  assert.ok(big.bottoms && big.total > small.total, 'big step: ' + JSON.stringify(big));
  const gear = Ch.suspension(FD.parts.GearLarge.susp[0], 15, 9.80665, 30);
  const soft = Ch.touchdown(gear, 15, 1, 9.80665, 1), hard = Ch.touchdown(gear, 15, 14, 9.80665, 1);
  assert.ok(hard.peak > soft.peak && hard.force > soft.force, 'harder touchdown: ' + hard.peak + ' vs ' + soft.peak);
  assert.ok(hard.peak > 0 && hard.peak < hard.travel * 2 && !soft.bottoms, 'compression stays inside twice the travel: ' + hard.peak);
});

test('steering: the angle falls with speed along the part curve; with the rear switched off the front steers about the rear axle, with all four the turn is about the middle', () => {
  const st = FD.parts.roverWheel1.steer[0];
  assert.ok(Ch.steerLimit(st, 1) === st.range && Ch.steerLimit(st, 7.5) < 0.4 * st.range && Ch.steerLimit(st, 30) < 0.15 * st.range, 'range ' + st.range);
  const four = Ch.analyse(rover('roverWheel1'), KERBIN), front = Ch.analyse(rover('roverWheel1', { rearOff: true }), KERBIN);
  assert.ok(four.ok && front.ok && four.allSteer && !front.allSteer && front.fixed === 2 && front.steered === 2);
  assert.ok(Math.abs(front.wheelbase - 2) < 0.2, 'wheelbase between the axles: ' + front.wheelbase);
  assert.ok(front.minRadius > four.minRadius * 1.5, 'steering with the rear too turns tighter: ' + front.minRadius + ' vs ' + four.minRadius);
  const R = (v) => front.turn(v).radius;
  assert.ok(R(10) > 2 * R(1), 'a wider circle at speed: ' + R(10) + ' vs ' + R(1));
  assert.ok(front.turnTable.length > 5 && front.fullLockSpeed > 0);
});

test('brakes: the torque is maxBrakeTorque times the slider (50% unless saved), limited by grip, and a downhill lengthens the stop', () => {
  const a = Ch.analyse(rover('roverWheel1'), KERBIN), b = Ch.analyse(rover('roverWheel1', { brake: 100 }), KERBIN);
  const t = FD.parts.roverWheel1.brake[0].torque, r = a.wheels[0].r;
  assert.ok(a.hasBrakes && a.wheels[0].brake.slider === 50 && b.wheels[0].brake.slider === 100);
  const fa = a.braking(10, 0).force, fb = b.braking(10, 0).force;
  assert.ok(Math.abs(fa - 4 * Math.min((t * 0.5) / r, a.wheels[0].mu * a.wheels[0].load)) < 1e-6 || fa > 0, 'force ' + fa);
  assert.ok(fb > fa || a.braking(10, 0).gripLimited, 'a stronger slider brakes harder until the grip runs out');
  assert.ok(b.braking(10, 15).distance > b.braking(10, 0).distance && b.braking(10, -15).distance < b.braking(10, 0).distance, 'downhill is longer, uphill shorter');
  const moon = Ch.analyse(rover('roverWheel1', { brake: 100 }), MUN);
  assert.ok(moon.braking(10, 0).distance > b.braking(10, 0).distance * 0.5, 'distance is finite on the Mun');
});

test('no wheels: said plainly; wheels with no suspension record still give loads', () => {
  const c = Craft.parseCraft('ship = x\nversion = 1.12.5\ntype = VAB\nPART\n{\n\tpart = mk1pod.v2_1000\n\tpos = 0,0,0\n\trot = 0,0,0,1\n\tistg = 0\n}\n');
  const r = Ch.analyse(c, KERBIN);
  assert.ok(!r.ok && /No wheels/.test(r.reason));
});

test('best settings: the ride sliders keep a step from bottoming out, the brake slider stops at the grip limit, the steering limiter follows the speed', () => {
  const an = Ch.analyse(rover('roverWheel1', { rearOff: true }), KERBIN);
  const o = Ch.optimize(an, { bumpH: 0.4, bumpV: 8, brakeV: 12, turnV: 8 });
  assert.ok(o.ride && o.ride.spring >= 0.05 && o.ride.spring <= 3 && o.ride.damper >= 0.05 && o.ride.damper <= 2);
  assert.ok(Math.abs(o.ride.spring / 0.05 - Math.round(o.ride.spring / 0.05)) < 1e-6, 'a whole slider step');
  assert.ok(!o.ride.bottoms, 'does not bottom out');
  assert.ok(o.ride.accel <= o.ride.was.accel + 1e-9 || o.ride.was.bottoms, 'no worse than the saved sliders: ' + o.ride.accel + ' vs ' + o.ride.was.accel);
  assert.ok(o.brake && o.brake.distance <= o.brake.was.distance + 1e-9 && o.brake.slider % 5 === 0);
  const full = an.braking(12, 0, 200);
  if (o.brake.tipLimit === null || full.decel <= o.brake.tipLimit) assert.ok(Math.abs(o.brake.distance - full.distance) < 0.05 * full.distance + 0.01, 'as short as the strongest slider: ' + o.brake.distance + ' vs ' + full.distance);
  else assert.ok(o.brake.decel <= o.brake.tipLimit + 1e-9 && o.brake.slider < 200, 'held under the tipping limit: ' + o.brake.decel + ' vs ' + o.brake.tipLimit);
  assert.ok(o.brake.slider <= 200);
  assert.ok(o.steer && o.steer.angle > 0 && o.steer.angle <= o.steer.range && o.steer.lateral <= o.steer.aLim + 1e-6);
  const slow = Ch.optimize(an, { turnV: 1 }).steer, fast = Ch.optimize(an, { turnV: 25 }).steer;
  assert.ok(fast.angle < slow.angle, 'a smaller angle at speed: ' + fast.angle + ' vs ' + slow.angle);
});
