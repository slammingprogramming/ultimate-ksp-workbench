// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Heat = require('../js/heat.js');
const HD = require('../js/heat-data.js');

test('curve: Unity Hermite keys, clamped outside, zero tangents give a smooth step', () => {
  const c = Heat.curve([[0, 0, 0, 0], [10, 1, 0, 0]]);
  assert.strictEqual(c(-5), 0);
  assert.strictEqual(c(20), 1);
  assert.ok(Math.abs(c(5) - 0.5) < 1e-9);
  assert.ok(c(2.5) < 0.25, 'smooth start');
});

test('data: the ISRU, drills, RTG and radiators of the game are read', () => {
  for (const id of ['ISRU', 'MiniISRU', 'MiniDrill', 'RadialDrill', 'rtg', 'radPanelLg', 'foldingRadLarge']) assert.ok(HD.parts[id], id);
  assert.strictEqual(HD.parts.radPanelLg.radiator.max, 10000);
  assert.strictEqual(HD.parts.ISRU.core.CoreTempGoal, 1000);
  assert.deepStrictEqual(HD.parts.ISRU.converters.map((c) => c.name), ['Lf+Ox', 'Monoprop', 'LiquidFuel', 'Oxidizer']);
});

test('crew: the engineer bonus is capped for heat and grows with the level for output', () => {
  const c = HD.parts.ISRU.converters[0];
  assert.strictEqual(Heat.crew(c, -1).heat, 0);
  assert.ok(Math.abs(Heat.crew(c, 5).heat - 0.6) < 1e-9);
  assert.ok(Math.abs(Heat.crew(c, -1).eff - 0.05) < 1e-9);
  assert.ok(Math.abs(Heat.crew(c, 5).eff - 1.25) < 1e-9);
});

test('an ISRU without radiators runs hot and badly; enough radiators hold the goal temperature', () => {
  const hot = Heat.equilibrium('ISRU', { capacity: 0 });
  assert.ok(hot.temp > 1100 && !hot.heldAtGoal);
  assert.ok(hot.efficiency < Heat.equilibrium('ISRU', { capacity: 20000 }).efficiency);
  const cool = Heat.equilibrium('ISRU', { capacity: 20000 });
  assert.ok(cool.heldAtGoal && Math.abs(cool.temp - 1000) < 1e-6);
  assert.ok(Heat.equilibrium('MiniISRU', { capacity: 0 }).overheat, 'the small converter cooks itself');
});

test('more radiators never make the core hotter, and an engineer cuts the heat above the goal', () => {
  let last = Infinity;
  for (let n = 0; n <= 5; n++) { const t = Heat.equilibrium('RadialDrill', { capacity: n * 2500 }).temp; assert.ok(t <= last + 1e-9); last = t; }
  const a = Heat.equilibrium('ISRU', { capacity: 2500, level: -1 }).temp, b = Heat.equilibrium('ISRU', { capacity: 2500, level: 5 }).temp;
  assert.ok(b < a);
});

test('radiatorsNeeded: the count uses what a panel can really radiate (its own skin), not only the 10 MW transfer limit', () => {
  const lg = Heat.capacity('radPanelLg');
  assert.ok(lg < 10000 && lg > 5000, 'a large panel radiates about 7.8 MW before it overheats: ' + lg);
  const r = Heat.radiatorsNeeded('ISRU', 'radPanelLg', {});
  assert.strictEqual(r.count, 2);
  assert.ok(Math.abs(r.ec - 0.05) < 1e-9);
  const small = Heat.radiatorsNeeded('ISRU', 'radPanelSm', {});
  assert.strictEqual(small.count, 5);
});

test('radiatorOwn: a panel at 100 kW glows far below its limit; at its limit it sits at the part maximum temperature', () => {
  const o = Heat.radiatorOwn('radPanelLg', 100);
  assert.ok(o.skinT > 600 && o.skinT < 900 && !o.over, o.skinT);
  const lim = Heat.radiatorLimit('radPanelLg'), hot = Heat.radiatorOwn('radPanelLg', lim * 1.01);
  assert.ok(hot.over && Math.abs(Heat.radiatorOwn('radPanelLg', lim * 0.999).coreT - 2500) < 5);
});

test('RTG settles at its goal and warm-up of a converter takes a minute or so', () => {
  const e = Heat.equilibrium('rtg', {});
  assert.ok(Math.abs(e.temp - 350) < 1);
  const w = Heat.warmup('ISRU', { capacity: 10000 });
  assert.ok(w.reached && w.time > 20 && w.time < 200, 'warm-up ' + w.time);
});
