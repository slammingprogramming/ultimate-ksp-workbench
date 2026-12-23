// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Craft = require('../js/craft.js');
const H = require('../js/handling.js');
const FD = require('../js/flight-data.js');

function text(parts) {
  const names = parts.map((p, i) => p.part + '_' + (1000 + i));
  let s = 'ship = Test\nversion = 1.12.5\ntype = VAB\n';
  parts.forEach((p, i) => {
    s += 'PART\n{\n\tpart = ' + names[i] + '\n\tpos = ' + p.pos.join(',') + '\n\trot = 0,0,0,1\n\tistg = 0\n';
    for (const l of p.link || []) s += '\tlink = ' + names[l] + '\n';
    for (const [k, v] of Object.entries(p.res || {})) s += '\tRESOURCE\n\t{\n\t\tname = ' + k + '\n\t\tamount = ' + v[0] + '\n\t\tmaxAmount = ' + v[1] + '\n\t}\n';
    s += '}\n';
  });
  return s;
}

test('reaction wheel values come from the part files', () => {
  assert.deepEqual({ p: FD.parts['mk1-3pod'].rw.pitch, ec: FD.parts['mk1-3pod'].rw.ec }, { p: 15, ec: 0.45 });
  assert.equal(FD.parts.sasModule.rw.roll, 5);
});

test('handling: torque over inertia gives the turning acceleration, and a rest-to-rest turn takes 2 sqrt(angle / acceleration)', () => {
  const craft = Craft.parseCraft(text([{ part: 'mk1-3pod', pos: [0, 1, 0], link: [1] }, { part: 'fuelTank', pos: [0, 0, 0], res: { LiquidFuel: [360, 360], Oxidizer: [440, 440] } }]));
  const r = H.handling(craft, { angles: [90] });
  assert.ok(r.wheels.pitch === 15 && r.wheels.parts === 1);
  assert.ok(r.inertia.pitch > 0 && r.inertia.roll > 0 && r.inertia.roll < r.inertia.pitch, 'a long thin stack rolls more easily than it pitches');
  const accel = (r.wheels.pitch / r.inertia.pitch) * (180 / Math.PI);
  assert.ok(Math.abs(r.accel.pitch - accel) < 1e-9);
  assert.ok(Math.abs(r.turns[0].pitch - 2 * Math.sqrt(90 / accel)) < 1e-9);
  assert.ok(r.turns[0].roll < r.turns[0].pitch);
});

test('handling: less propellant turns faster; a craft with no wheel cannot turn; monopropellant gives RCS delta-v by the rocket equation', () => {
  const mk = (mono) => Craft.parseCraft(text([{ part: 'mk1-3pod', pos: [0, 1, 0], link: [1], res: mono ? { MonoPropellant: [30, 30] } : {} }, { part: 'fuelTank', pos: [0, 0, 0], link: [2], res: { LiquidFuel: [360, 360], Oxidizer: [440, 440] } }, { part: 'liquidEngine', pos: [0, -1, 0] }]));
  const full = H.handling(mk(true), { fuel: 1 }), empty = H.handling(mk(true), { fuel: 0 });
  assert.ok(empty.accel.pitch > full.accel.pitch);
  const dv = full.rcs.isp * 9.80665 * Math.log(full.mass / (full.mass - full.rcs.monoMass));
  assert.ok(full.rcs.monoUnits === 30 && Math.abs(full.rcs.dv - dv) < 1e-9 && full.rcs.dv > 0);
  assert.equal(H.handling(Craft.parseCraft(text([{ part: 'fuelTank', pos: [0, 0, 0] }])), {}).accel.pitch, null);
});

test('alternators: the rates come from the part files and the charge budget adds up', () => {
  assert.equal(FD.parts.liquidEngineMainsail_v2.alt[0].rate, 12);
  assert.deepEqual(FD.parts.turboJet.alt.map((a) => a.mode + ':' + a.rate), ['Wet:5', 'Dry:3']);
  const craft = Craft.parseCraft(text([{ part: 'mk1-3pod', pos: [0, 1, 0], link: [1], res: { ElectricCharge: [150, 150] } }, { part: 'fuelTank', pos: [0, 0, 0], link: [2], res: { LiquidFuel: [360, 360], Oxidizer: [440, 440] } }, { part: 'liquidEngine', pos: [0, -1, 0] }]));
  const p = H.handling(craft, {}).power;
  assert.equal(p.stored, 150);
  assert.ok(Math.abs(p.wheelsDraw - 0.45) < 1e-9 && Math.abs(p.minutesOnBatteries - 150 / 0.45 / 60) < 1e-9);
  assert.equal(p.alternatorsFull, 7);
  assert.ok(Math.abs(p.throttleToCover - 0.45 / 7) < 1e-9);
});

test('RCS layout: the Mk1-3 pod\'s eight thrusters give 0.9 m x 4 x 1 kN of roll, balanced; pitch about a far centre of mass leaves a net push', () => {
  const B = require('../js/builder.js');
  const doc = B.newDoc({ type: 'VAB' });
  const pod = B.addRoot(doc, 'mk1-3pod');
  B.addStack(doc, pod, 'fuelTank');B.addStack(doc, doc.parts.length - 1, 'fuelTank');B.addStack(doc, doc.parts.length - 1, 'fuelTank');
  const r = H.handling(Craft.parseCraft(B.serialize(doc)), {});
  const L = r.rcs.layout;
  assert.ok(L, 'the pod has thrusters in its model');
  assert.equal(L.thrusters, 8); assert.equal(L.parts, 1);
  assert.ok(Math.abs(L.rot.roll.plus - 3.6) < 0.05 && Math.abs(L.rot.roll.minus - 3.6) < 0.05, 'roll ' + L.rot.roll.plus);
  assert.ok(Math.max(L.rot.roll.leakPlus, L.rot.roll.leakMinus) < 1e-6, 'roll is a balanced couple');
  assert.ok(L.rot.pitch.plus > L.rot.roll.plus, 'the long arm to the centre of mass gives pitch far more torque');
  assert.ok(L.rot.pitch.leakPlus > 1.5, 'both thrusters on the same side fire, so the pod is pushed sideways as well');
  assert.ok(L.trans.right.plus > 0 && L.trans.up.plus > 0 && L.trans.forward.plus === 0, 'the pod pushes sideways only, never along the craft');
  assert.ok(L.accel.roll > 0 && L.accel.pitch > 0);
});

test('RCS block variants: the default Angled block has 4 thrusters in use, the orthogonal ones 4 to 5', () => {
  const g = FD.parts.RCSBlock_v2.rcsG[0];
  assert.equal(g.base, 'Angled');
  assert.deepEqual([g.variants.Angled.length, g.variants['4Horn'].length, g.variants['5Horn'].length, g.variants['2Horn'].length], [4, 4, 5, 2]);
});
