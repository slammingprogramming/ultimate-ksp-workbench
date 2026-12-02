// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Craft = require('../js/craft.js');
const Sim = require('../js/flightsim.js');
const Th = require('../js/thermal.js');
const Data = require('../js/data.js');

const KERBIN = Data.bodies.find((b) => b.id === 'Kerbin');

/** A stack of parts along Y, top first: rows [name, y]; heat shields carry their ablator. */
function capsule(rows) {
  const names = rows.map((p, i) => p[0] + '_' + (1000 + i));
  let s = 'ship = Capsule\nversion = 1.12.5\ntype = VAB\n';
  rows.forEach((p, i) => {
    s += 'PART\n{\n\tpart = ' + names[i] + '\n\tpos = 0,' + p[1] + ',0\n\trot = 0,0,0,1\n\tistg = -1\n';
    if (i + 1 < rows.length) s += '\tlink = ' + names[i + 1] + '\n';
    if (/^HeatShield/.test(p[0])) s += '\tRESOURCE\n\t{\n\t\tname = Ablator\n\t\tamount = 200\n\t\tmaxAmount = 200\n\t}\n';
    s += '}\n';
  });
  return Craft.parseCraft(s);
}
const enter = (c, apo) => Sim.descend(c, KERBIN, { forward: [0, -1, 0], up: [0, 0, 1], periapsis: 30000, alpha: 0, orbitAlt: apo });

test('thermal: the shock temperature and convective coefficient follow the game\'s two regimes', () => {
  const slow = Th.air(0.5, 300, 0.9, 280, { shock: 1 });
  assert.strictEqual(slow.shockT, 300, 'low Mach: the temperature equals the speed in m/s');
  assert.strictEqual(slow.extT, 300);
  const fast = Th.air(1e-3, 2400, 8, 200, { shock: 1 });
  assert.ok(Math.abs(fast.shockT - 21 * Math.pow(2400, 0.75)) < 1e-6, 'high Mach: 21 * speed^0.75');
  const duna = Th.air(1e-3, 2400, 8, 200, { shock: 1.1 });
  assert.ok(Math.abs(duna.shockT / fast.shockT - 1.1) < 1e-9, 'the body multiplier scales it');
  assert.ok(fast.coeff > 0 && Th.air(0.01, 2400, 8, 200).coeff > fast.coeff, 'denser air convects more');
});

test('thermal: a pod with an ablative shield comes back from the Mun, the bare pod does not, and the ablator is partly used', () => {
  const shield = enter(capsule([['mk1pod.v2', 0], ['HeatShield1', -0.5]]), 12e6);
  assert.ok(shield.ok, shield.reason);
  const rows = Object.fromEntries(shield.thermal.rows.map((r) => [r.id, r]));
  assert.ok(shield.thermal.ok, 'nothing over its limit: ' + JSON.stringify(shield.thermal.failing));
  assert.ok(rows.HeatShield1.ablator.share > 0.3 && rows.HeatShield1.ablator.share < 0.98, 'some but not all of the ablator burns: ' + rows.HeatShield1.ablator.share);
  assert.ok(rows.HeatShield1.peakSkin > 1000, 'the shield skin gets hot: ' + rows.HeatShield1.peakSkin);
  const bare = enter(capsule([['mk1pod.v2', 0]]), 12e6);
  assert.ok(!bare.thermal.ok && bare.thermal.failing[0].id === 'mk1pod.v2', 'the bare pod goes over its skin limit');
  assert.ok(bare.thermal.rows[0].peakSkin > rows['mk1pod.v2'].peakSkin, 'the shield shades the pod behind it');
});

test('thermal: nothing burns below the ablation threshold, and a gentle low orbit entry is milder than a return from the Mun', () => {
  const low = enter(capsule([['mk1pod.v2', 0], ['HeatShield1', -0.5]]), 80000), high = enter(capsule([['mk1pod.v2', 0], ['HeatShield1', -0.5]]), 12e6);
  const ab = (r) => r.thermal.rows.find((x) => x.id === 'HeatShield1').ablator.share;
  assert.ok(ab(low) > ab(high), 'a return from the Mun burns more ablator than one from low orbit');
  assert.ok(low.peakHeat < high.peakHeat);
  const none = Sim.descend(capsule([['mk1pod.v2', 0], ['HeatShield1', -0.5]]), KERBIN, { forward: [0, -1, 0], up: [0, 0, 1], thermal: false });
  assert.strictEqual(none.thermal, null, 'the model can be switched off');
});

test('thermal: a burning engine heats its own core by heatProduction x 0.025 kelvin per second, and a long burn can pass the limit', () => {
  const Aero = require('../js/aero.js');
  const c = capsule([['liquidEngine', 0]]);
  const model = Aero.build(c, { mode: 'closed' });
  const short = Th.burn(model, 20, 1), long = Th.burn(model, 600, 1);
  assert.strictEqual(short.engines, 1);
  const rise = short.rows[0].peakCore - 300;
  assert.ok(rise > 60 && rise < 100, 'about 4.8 K/s for 20 s, less the cooling: ' + rise);
  assert.ok(long.rows[0].peakCore > short.rows[0].peakCore, 'it keeps warming');
  assert.ok(Th.burn(model, 20, 0).rows[0].peakCore < 301, 'a stopped engine does not heat');
});
