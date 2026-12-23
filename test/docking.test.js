// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Dk = require('../js/docking.js');

test('docking: every stock port has a size and the game\'s defaults, and only equal sizes mate', () => {
  const a = Dk.spec('dockingPort2'), j = Dk.spec('dockingPort3'), s = Dk.spec('dockingPortLarge');
  assert.ok(a && j && s);
  assert.deepStrictEqual([j.type, a.type, s.type], ['size0', 'size1', 'size2']);
  assert.strictEqual(a.captureRange, 0.06); assert.strictEqual(a.acquireRange, 0.5); assert.strictEqual(a.captureMaxRvel, 0.3);
  assert.ok(Dk.compatible(a, Dk.spec('mk2DockingPort')) && !Dk.compatible(a, j) && !Dk.compatible(a, s));
  assert.strictEqual(Dk.spec('mk1pod.v2'), null);
});

test('docking: capture needs the nodes inside 6 cm, 3.6 degrees square and 0.3 m/s; the magnets reach 0.5 m and 45 degrees', () => {
  const a = Dk.spec('dockingPort2');
  const t = Dk.tolerances(a);
  assert.ok(Math.abs(t.angle - 3.62) < 0.02 && Math.abs(t.acquireAngle - 45.57) < 0.02);
  const good = Dk.contact(a, a, { dist: 0.04, angle: 2, speed: 0.2 });
  assert.ok(good.acquire.ok && good.capture.ok);
  assert.ok(!Dk.contact(a, a, { dist: 0.04, angle: 2, speed: 0.4 }).capture.ok, 'too fast');
  assert.ok(!Dk.contact(a, a, { dist: 0.04, angle: 5, speed: 0.1 }).capture.ok, 'too crooked for capture');
  assert.ok(Dk.contact(a, a, { dist: 0.4, angle: 30, speed: 0.1 }).acquire.ok && !Dk.contact(a, a, { dist: 0.4, angle: 50, speed: 0.1 }).acquire.ok);
  assert.ok(!Dk.contact(a, Dk.spec('dockingPort3'), { dist: 0.1, angle: 0, speed: 0 }).acquire.ok, 'different sizes never acquire');
});

test('docking: the pull follows the game\'s law, strongest near 22 cm, and heavier vessels reach the port slower', () => {
  const a = Dk.spec('dockingPort2');
  assert.ok(Math.abs(Dk.pull(a, 0.5) - 2) < 1e-9, '2 kN at the edge: ' + Dk.pull(a, 0.5));
  assert.ok(Dk.pull(a, 0.22) > Dk.pull(a, 0.5) && Dk.pull(a, 0.22) > Dk.pull(a, 0.06));
  assert.strictEqual(Dk.pull(a, 0.6), 0);
  const light = Dk.approach(a, 2, 2, { closing: 0.1 }), heavy = Dk.approach(a, 100, 100, { closing: 0.1 });
  assert.ok(light.reached && heavy.reached && light.speed > heavy.speed, 'speeds ' + light.speed + ' ' + heavy.speed);
  assert.ok(heavy.withinSpeed && !light.withinSpeed);
});

test('docking: the magnet slider (0 to 200%) scales the pull; light vessels capture only with weaker magnets; torque squares the ports', () => {
  const a = Dk.spec('dockingPort2');
  assert.ok(Math.abs(Dk.pull(Object.assign({}, a, { acquireForceTweak: 50 }), 0.5) - 1) < 1e-9);
  assert.strictEqual(Dk.pull(Object.assign({}, a, { acquireForceTweak: 0 }), 0.3), 0);
  const light = { mass: 5, inertia: 6, arm: 1.5 }, heavy = { mass: 100, inertia: 800, arm: 4 };
  const st = { lateral: 0.1, angle: 2, closing: 0.1, faces: false };      // the magnets alone: the vessels pass through each other
  assert.ok(!Dk.simulate(a, light, light, st).captured, 'full magnets throw a 5 t pair through the capture range');
  const r = Dk.tweakRange(a, light, light, st);
  assert.ok(r.good.length > 0 && r.good.every((t) => t < 100), 'gentler magnets capture: ' + JSON.stringify(r));
  assert.ok(Dk.simulate(a, heavy, heavy, st).captured, '100 t pair captures at full strength');
  // no magnets at all: the vessels just drift through (no capture)
  assert.ok(!Dk.simulate(a, heavy, heavy, Object.assign({ tweak: 0 }, st)).captured);
  // the torque turns a crooked port square: a 10 degree error shrinks
  const t = Dk.simulate(a, heavy, heavy, { lateral: 0, angle: 10, closing: 0.1 });
  assert.ok(t.path.length > 3 && t.path[t.path.length - 1][3] < 10, 'angle ends below 10: ' + t.path.map((p) => p[3].toFixed(1)).join(' '));
  // body(): mass, inertia and the lever of a stack along y
  const b = Dk.body([{ pos: [0, 0, 0], mass: 1 }, { pos: [0, 2, 0], mass: 1 }], { pos: [0, 2, 0], axis: [0, 1, 0] });
  assert.ok(Math.abs(b.mass - 2) < 1e-9 && Math.abs(b.arm - 1) < 1e-9 && b.inertia > 0);
});

test('docking: the faces bump, and the best magnet strength and closing speed capture the whole spread of pilot errors', () => {
  const a = Dk.spec('dockingPort2');
  const heavy = { mass: 100, inertia: 800, arm: 4 }, light = { mass: 5, inertia: 6, arm: 1.5 };
  // a fast head-on closing speed: the faces bump (restitution) before anything is captured; without faces the vessels pass through
  const fast = Dk.simulate(a, heavy, heavy, { lateral: 0, angle: 0, closing: 0.8, tweak: 100 });
  const ghost = Dk.simulate(a, heavy, heavy, { lateral: 0, angle: 0, closing: 0.8, tweak: 100, faces: false });
  assert.ok(fast.bounces > 0 && ghost.bounces === 0, 'faces bump: ' + fast.bounces + ' ' + ghost.bounces);
  // a gentle approach does not need to bump
  assert.strictEqual(Dk.simulate(a, heavy, heavy, { lateral: 0, angle: 0, closing: 0.1 }).bounces, 0);
  const o = Dk.optimize(a, light, light, {});
  assert.ok(o.best && o.best.tweak >= 0 && o.best.tweak <= 200 && o.best.tweak % 5 === 0);
  assert.ok(o.best.share >= 0.5, 'captures most of the spread: ' + JSON.stringify(o.best));
  assert.ok(o.best.tweak < 100, 'a light pair wants weaker magnets than the default');
  const hv = Dk.optimize(a, heavy, heavy, {});
  assert.ok(hv.best.share >= o.best.share && hv.bySpeed.length === 7);
});

test('the claw is not a docking port and captures by range, facing and speed from the part file', () => {
  assert.equal(Dk.spec('smallClaw'), null);
  const g = Dk.grappleSpec('smallClaw');
  assert.deepEqual([g.captureRange, g.captureMinFwdDot, g.captureMaxRvel], [0.1, 0.733, 1]);
  assert.ok(Dk.grapple('smallClaw', { dist: 0.05, angle: 20, speed: 0.5 }).ok);
  assert.ok(!Dk.grapple('smallClaw', { dist: 0.05, angle: 50, speed: 0.5 }).ok, '50 degrees off the axis is past arccos 0.733');
  assert.ok(!Dk.grapple('smallClaw', { dist: 0.05, angle: 0, speed: 1.5 }).ok);
  assert.equal(Dk.grapple('mk1pod_v2', {}), null);
});
