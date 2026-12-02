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
