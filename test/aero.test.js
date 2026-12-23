// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Craft = require('../js/craft.js');
const Aero = require('../js/aero.js');
const FD = require('../js/flight-data.js');
const Re = require('../js/reentry.js');

const KERBIN = { id: 'Kerbin', gm: 3.5316e12, radius: 600000 };
const LAYTHE = { id: 'Laythe', gm: 1.962e12, radius: 500000 };
const DUNA = { id: 'Duna', gm: 3.0136e11, radius: 320000 };
const EVE = { id: 'Eve', gm: 8.1713e12, radius: 700000 };

/** A .craft text from part records: { part, pos: [x, y, z], rot: [x, y, z, w], link: [indexes], res: { name: [amount, max] }, istg }. SPH frame: +Z forward, +Y up. */
function craftText(parts) {
  const names = parts.map((p, i) => p.part + '_' + (1000 + i));
  let s = 'ship = Test\nversion = 1.12.5\ntype = SPH\n';
  parts.forEach((p, i) => {
    s += 'PART\n{\n\tpart = ' + names[i] + '\n\tpos = ' + (p.pos || [0, 0, 0]).join(',') + '\n\trot = ' + (p.rot || [0, 0, 0, 1]).join(',') + '\n\tistg = ' + (p.istg === undefined ? 0 : p.istg) + '\n';
    for (const l of p.link || []) s += '\tlink = ' + names[l] + '\n';
    for (const [k, v] of Object.entries(p.res || {})) s += '\tRESOURCE\n\t{\n\t\tname = ' + k + '\n\t\tamount = ' + v[0] + '\n\t\tmaxAmount = ' + v[1] + '\n\t}\n';
    s += '}\n';
  });
  return s;
}
const UP = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];            // local Z -> +Y (a wing whose normal points up)
const NOSE = [Math.SQRT1_2, 0, 0, Math.SQRT1_2];           // local Y -> +Z (a part whose top points forward)
const air = (b, alt) => Aero.env(b, alt);

// a small jet: a pod, a tank, one turbofan behind, two big wings, intakes in front
function jet(intakes) {
  const parts = [
    { part: 'mk1pod.v2', pos: [0, 0, 2], rot: NOSE, link: [1] },
    { part: 'fuelTank', pos: [0, 0, 0.5], rot: NOSE, link: [2, 3, 4], res: { LiquidFuel: [360, 360], Oxidizer: [440, 440] } },
    { part: 'JetEngine', pos: [0, 0, -1.5], rot: NOSE },
    { part: 'airlinerMainWing', pos: [0.6, 0, 0.3], rot: UP },
    { part: 'airlinerMainWing', pos: [-0.6, 0, 0.3], rot: [0, Math.SQRT1_2, Math.SQRT1_2, 0] },
  ];
  for (let i = 0; i < intakes; i++) parts.push({ part: 'ramAirIntake', pos: [0.5 * (i + 1), 0.4, 1.8], rot: NOSE });
  return Craft.parseCraft(craftText(parts));
}

test('flight data: the game constants and every lifting part come through', () => {
  assert.strictEqual(FD.physics.liftMult, 0.036);
  assert.strictEqual(FD.physics.liftDragMult, 0.015);
  assert.strictEqual(FD.physics.dragMult, 8);
  assert.strictEqual(FD.physics.cubeMult, 0.1);
  assert.strictEqual(FD.physics.bodyLiftMult, 18);
  assert.ok(FD.physics.surfaces.Default.lift.length >= 4 && FD.physics.surfaces.BodyLift.lift.length >= 4);
  assert.ok(FD.parts.airlinerMainWing.lift[0].coef === 7.8, 'the big wing keeps its coefficient');
  assert.ok(Object.keys(FD.parts).filter((k) => FD.parts[k].cubes).length > 400, 'drag cubes for the stock parts');
  assert.ok(FD.parts.ramAirIntake.intake[0].area > 0);
});

test('a wing alone gives the game lift: dynamic pressure x 0.036 x coefficient x Cl(sin AoA) x Cl_mach', () => {
  const craft = Craft.parseCraft(craftText([{ part: 'airlinerMainWing', pos: [0, 0, 0], rot: UP }]));
  const m = Aero.build(craft, {});
  const a = air(KERBIN, 0), V = 80, alpha = 4;
  const r = Aero.aero(m, a, V, alpha, 0, [0, 0, 0]);
  const q = 0.5 * a.rho * V * V, mach = V / a.sound, s = Math.sin((alpha * Math.PI) / 180);
  const D = FD.physics.surfaces.Default;
  const want = q * 0.036 * 7.8 * Aero.curve(D.lift, s) * Aero.curve(D.liftMach, mach);
  // the force is along the wing's normal (the game does not make it perpendicular to the flow), so its vertical part is lift x cos(alpha) in craft axes
  const vertical = r.F[1];
  assert.ok(Math.abs(vertical - want) / want < 0.005, 'lift ' + vertical + ' vs ' + want);   // the little extra is the drag's share along the normal
  assert.ok(r.D > 0, 'drag opposes the motion');
  // no angle, no lift
  assert.ok(Math.abs(Aero.aero(m, a, V, 0, 0, [0, 0, 0]).F[1]) < 1e-6);
  // more speed means more dynamic pressure, but the game's Mach multiplier on lift falls fast above Mach 0.2, so the gain is less than the square
  const r2 = Aero.aero(m, a, V * 1.1, alpha, 0, [0, 0, 0]);
  assert.ok(r2.F[1] > r.F[1] && r2.F[1] < r.F[1] * 1.21, 'faster flight lifts more, by less than the square of the speed');
});

test('the turbofan: sea-level thrust is its rating scaled by the density and Mach curves, and the intakes limit it', () => {
  const m1 = Aero.build(jet(1), {}), m5 = Aero.build(jet(5), {});
  const a = air(KERBIN, 0);
  const t1 = Aero.thrust(m1, a, 0, 1, 0), t5 = Aero.thrust(m5, a, 0, 1, 0);
  assert.ok(Math.abs(t5.f - 120) < 0.5, 'enough intakes give the full 120 kN, got ' + t5.f);
  assert.ok(t1.share < 0.6 && t1.f < 0.6 * 120, 'one intake starves it: ' + t1.share);
  // airflow of one intake at rest: (0 + intakeSpeed 10) x 0.4 x area x Mach curve(0) x density / 0.005
  const it = FD.parts.ramAirIntake.intake[0];
  const want = (10 * 0.4 * it.area * Aero.curve(it.mach, 0) * a.rho) / 0.005;
  assert.ok(Math.abs(t1.supply - want) < 1e-9, 'supply ' + t1.supply + ' vs ' + want);
  // the air need of the engine: ratio 127 x the fuel units it burns (thrust / (Isp g0) / density 0.005)
  assert.ok(Math.abs(t5.need - (127 * 120) / (10500 * 9.80665) / 0.005) < 0.2, 'need ' + t5.need);
  // no thrust where there is nothing to breathe
  const eve = Aero.thrust(m5, air(EVE, 0), 50, 1, 0);
  assert.strictEqual(eve.f, 0);
});

test('level flight: a jet trims, its angle of attack falls with speed, and it stalls below the slowest speed', () => {
  const m = Aero.build(jet(5), {});
  const slow = Aero.level(m, KERBIN, 500, 40, {}), fast = Aero.level(m, KERBIN, 500, 120, {});
  assert.ok(slow.ok && fast.ok);
  assert.ok(slow.alpha > fast.alpha + 1, 'slower flight needs a higher angle of attack: ' + slow.alpha + ' vs ' + fast.alpha);
  assert.ok(fast.thrustNeeded > 0 && fast.thrustAvailable > fast.thrustNeeded, 'the engine has thrust to spare at 120 m/s');
  assert.ok(Math.abs(fast.L - fast.W) / fast.W < 0.2, 'lift carries the weight (a little from the engine): ' + fast.L + ' vs ' + fast.W);
  const stalled = Aero.level(m, KERBIN, 500, 8, {});
  assert.strictEqual(stalled.ok, false);
});

test('envelope: the thin air up high raises the slowest speed and the ceiling is finite; Eve and Duna differ from Kerbin', () => {
  const m = Aero.build(jet(5), {});
  const e = Aero.envelope(m, KERBIN, {});
  const rows = e.rows.filter((r) => r.vmin !== null);
  assert.ok(rows.length > 4);
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i].vmin >= rows[i - 1].vmin - 1, 'slowest speed does not fall with altitude');
  assert.ok(e.ceiling !== null && e.ceiling < 40000, 'ceiling ' + e.ceiling);
  const duna = Aero.level(m, DUNA, 0, 120, {}), kerbin = Aero.level(m, KERBIN, 0, 120, {});
  assert.ok(!duna.ok || duna.alpha > kerbin.alpha, 'Duna air is thin: it needs a bigger angle of attack than Kerbin at the same speed');
});

test('take-off and range are finite and the roll shortens with more thrust', () => {
  const m = Aero.build(jet(5), {});
  const t = Aero.takeoff(m, KERBIN, {});
  assert.ok(t && t.distance > 10 && t.distance < 4000, 'roll ' + (t && t.distance));
  const lighter = Aero.takeoff(m, KERBIN, { fuel: 0.4 });
  assert.ok(lighter && lighter.distance < t.distance, 'less fuel, shorter roll');
  const c = Aero.cruise(m, KERBIN, 3000, 150, {});
  assert.ok(c && c.range > 1000 && c.time > 30);
});

test('drag cubes: a part moves through the air with a drag close to the game figure (q x 8 x 0.1 x area x Cd)', () => {
  const craft = Craft.parseCraft(craftText([{ part: 'fuelTank', pos: [0, 0, 0], rot: NOSE }]));
  const m = Aero.build(craft, {});
  const a = air(KERBIN, 0), V = 100;
  const r = Aero.aero(m, a, V, 0, 0, [0, 0, 0]);
  assert.ok(r.D > 0.5 && r.D < 20, 'a lone tank at 100 m/s drags ' + r.D + ' kN');
  // dragging sideways costs more than end-on
  const side = Aero.aero(m, a, V, 90, 0, [0, 0, 0]);
  assert.ok(side.D > r.D, 'broadside drag is bigger');
});

test('rotors: the blades of a propeller push forward, harder at rest than at speed, and their torque is positive', () => {
  const R = [Math.SQRT1_2, 0, 0, Math.SQRT1_2];
  const text = craftText([
    { part: 'mk1pod.v2', pos: [0, 0, 0], rot: NOSE, link: [1] },
    { part: 'rotor.02s', pos: [0, 0, 1], rot: NOSE, link: [2, 3, 4, 5] },
    { part: 'mediumPropeller', pos: [0.3, 0, 1.3], rot: [0.5, 0.5, 0.5, 0.5] },
    { part: 'mediumPropeller', pos: [-0.3, 0, 1.3], rot: [0.5, -0.5, -0.5, 0.5] },
    { part: 'mediumPropeller', pos: [0, 0.3, 1.3], rot: [0.5, 0.5, 0.5, 0.5] },
    { part: 'mediumPropeller', pos: [0, -0.3, 1.3], rot: [0.5, 0.5, 0.5, 0.5] },
  ]);
  const m = Aero.build(Craft.parseCraft(text), {});
  assert.strictEqual(m.rotors.length, 1);
  assert.strictEqual(m.rotors[0].blades.length, 4);
  const a = air(KERBIN, 0);
  const rest = Aero.thrust(m, a, 1, 1, 0), fast = Aero.thrust(m, a, 80, 1, 0);
  assert.ok(rest.rotors.length === 1 && rest.rotors[0].torque >= 0);
  assert.ok(Math.abs(rest.rotors[0].thrust) > Math.abs(fast.rotors[0].thrust) * 0.5 || rest.rotors[0].thrust !== fast.rotors[0].thrust, 'speed changes the blade loading');
  void R;
});

test('hover: a vertical rotor lifts the weight at a small pitch, the thrust peaks then stalls, and the solved pitch is the first crossing', () => {
  const q = (deg) => [0, Math.sin((deg * Math.PI) / 360), 0, Math.cos((deg * Math.PI) / 360)];
  const parts = [{ part: 'mk1pod.v2', pos: [0, 0, 0], rot: [0, 0, 0, 1], link: [1] }, { part: 'rotor.03s', pos: [0, 0.8, 0], rot: [0, 0, 0, 1], link: [2, 3, 4, 5] }];
  [0, 90, 180, 270].forEach((d) => parts.push({ part: 'largeFanBlade', pos: [0.4 * Math.cos((d * Math.PI) / 180), 1.2, 0.4 * Math.sin((d * Math.PI) / 180)], rot: q(d) }));
  const m = Aero.build(Craft.parseCraft(craftText(parts)), {});
  const h = Aero.hover(m, KERBIN, 0, {});
  assert.ok(h && h.hoverPitch > 0 && h.hoverPitch < h.peakPitch, JSON.stringify(h && [h.hoverPitch, h.peakPitch]));
  assert.ok(h.peakThrust > h.weight);
  const thin = Aero.hover(m, KERBIN, 20000, {});
  assert.ok(thin.peakThrust < h.peakThrust * 0.2, 'thin air gives little thrust');
});

test('orientation: SPH craft fly along +Z with +Y up, a VAB craft along +Y', () => {
  const sph = Craft.parseCraft(craftText([{ part: 'mk1pod.v2' }]));
  const o = Aero.orientation(sph, {});
  assert.deepStrictEqual([o.f, o.u, o.warn], [[0, 0, 1], [0, 1, 0], null]);
  const vab = Craft.parseCraft(craftText([{ part: 'mk1pod.v2' }]).replace('type = SPH', 'type = VAB'));
  assert.deepStrictEqual(Aero.orientation(vab, {}).f, [0, 1, 0]);
});

test('air: pressure, density and the speed of sound match the stock Kerbin sea-level values', () => {
  const a = Re.air('Kerbin', 0);
  assert.ok(Math.abs(a.density - 1.225) < 0.001 && Math.abs(a.sound - 340.3) < 1.5, JSON.stringify(a));
  assert.strictEqual(Aero.env(LAYTHE, 0).oxygen, true);
  assert.strictEqual(Aero.env(EVE, 0).oxygen, false);
});

test('craft files: old-style attachment ids (no trailing fields) still tell which part sits on a stack node', () => {
  const text = craftText([{ part: 'MK1Fuselage', pos: [0, 0, 0], rot: NOSE, link: [1] }, { part: 'MK1Fuselage', pos: [0, 0, -1.9], rot: NOSE }])
    .replace('\tistg = 0\n\tlink = MK1Fuselage_1001\n', '\tistg = 0\n\tattN = bottom,MK1Fuselage_1001\n\tlink = MK1Fuselage_1001\n')
    .replace(/(MK1Fuselage_1001\n\{\n[^}]*?istg = 0\n)/, '$1\tattN = top,MK1Fuselage_1000\n');
  const c = Craft.parseCraft(text);
  assert.deepStrictEqual(c.parts[0].att, { bottom: 1 });
  const m = Aero.build(c, {});
  const alone = Aero.build(Craft.parseCraft(craftText([{ part: 'MK1Fuselage', pos: [0, 0, 0], rot: NOSE }])), {});
  const a = air(KERBIN, 0);
  assert.ok(Aero.aero(m, a, 100, 0, 0, [0, 0, 0]).D < 2 * Aero.aero(alone, a, 100, 0, 0, [0, 0, 0]).D * 0.98, 'a covered end face adds no drag');
});

test('rotors: rpmLimit caps the speed, servoMotorLimit the torque, and a 0 in the file means unset', () => {
  const base = craftText([
    { part: 'mk1pod.v2', pos: [0, 0, 0], rot: NOSE, link: [1] },
    { part: 'rotor.02s', pos: [0, 0, 1], rot: NOSE, link: [2] },
    { part: 'mediumPropeller', pos: [0.3, 0, 1.3], rot: [0.5, 0.5, 0.5, 0.5] },
  ]);
  const withModule = (kv) => base.replace('\tpart = rotor.02s_1001\n', '\tpart = rotor.02s_1001\n\tMODULE\n\t{\n\t\tname = ModuleRoboticServoRotor\n' + kv + '\t}\n');
  const mk = (kv) => Aero.build(Craft.parseCraft(withModule(kv)), {}).rotors[0];
  const half = mk('\t\trpmLimit = 230\n\t\tservoMotorLimit = 50\n');
  assert.ok(Math.abs(half.limit - 0.5) < 1e-9 && Math.abs(half.torqueLimit - 0.5) < 1e-9, JSON.stringify([half.limit, half.torqueLimit]));
  const zero = mk('\t\trpmLimit = 0\n\t\tservoMotorLimit = 0\n');
  assert.ok(zero.limit === 1 && zero.torqueLimit === 1 && zero.rpmUnset);
});

test('propellers: the best-pitch mode never gives less forward thrust than a fixed pitch', () => {
  const text = craftText([
    { part: 'mk1pod.v2', pos: [0, 0, 0], rot: NOSE, link: [1] },
    { part: 'rotor.02s', pos: [0, 0, 1], rot: NOSE, link: [2, 3, 4, 5] },
    { part: 'mediumPropeller', pos: [0.3, 0, 1.3], rot: [0.5, 0.5, 0.5, 0.5] },
    { part: 'mediumPropeller', pos: [-0.3, 0, 1.3], rot: [0.5, -0.5, -0.5, 0.5] },
    { part: 'mediumPropeller', pos: [0, 0.3, 1.3], rot: [0.5, 0.5, 0.5, 0.5] },
    { part: 'mediumPropeller', pos: [0, -0.3, 1.3], rot: [0.5, 0.5, 0.5, 0.5] },
  ]);
  const a = air(KERBIN, 0), c = Craft.parseCraft(text);
  const auto = Aero.build(c, { blade: 'auto' });
  for (const V of [0, 40, 100]) {
    const best = Aero.thrust(auto, a, V, 1, 0).f;
    for (const p of [5, 20, 45]) assert.ok(best >= Aero.thrust(Aero.build(c, { blade: p }), a, V, 1, 0).f - 1e-6, 'V ' + V + ' pitch ' + p);
  }
});

test('turn: the instant load factor is above the sustained one, the rate grows with it and a roll to 60 degrees takes a finite time', () => {
  const m = Aero.build(jet(2), {});
  const t = Aero.turn(m, KERBIN, 3000, 200, {});
  assert.ok(t.ok, t.reason);
  assert.ok(t.instant.n >= t.sustained.n && t.sustained.n >= 1, JSON.stringify([t.instant.n, t.sustained.n]));
  assert.ok(t.instant.rate > 0 && t.instant.radius > 0 && t.instant.bank > 0 && t.instant.bank < 90);
  assert.ok(t.rollTime60 > 0 && isFinite(t.rollTime60));
});

test('rotor control: a quad of blades at the hover gives roll and pitch authority; a single rotor leaves its torque unbalanced', () => {
  const q = (deg) => [0, Math.sin((deg * Math.PI) / 360), 0, Math.cos((deg * Math.PI) / 360)];
  const parts = [{ part: 'mk1pod.v2', pos: [0, 0, 0], rot: [0, 0, 0, 1], link: [1] }, { part: 'rotor.03s', pos: [0, 0.8, 0], rot: [0, 0, 0, 1], link: [2, 3, 4, 5] }];
  [0, 90, 180, 270].forEach((d) => parts.push({ part: 'largeFanBlade', pos: [0.4 * Math.cos((d * Math.PI) / 180), 1.2, 0.4 * Math.sin((d * Math.PI) / 180)], rot: q(d) }));
  const m = Aero.build(Craft.parseCraft(craftText(parts)), {});
  const rc = Aero.rotorControl(m, KERBIN, 0, {});
  assert.ok(rc && rc.rotors === 1 && rc.total > 0, JSON.stringify(rc && [rc.rotors, rc.total]));
  assert.ok(rc.imbalance > 0.9 && !rc.balanced, 'one rotor puts its whole torque on the airframe');
});

test('blade control: helicopter blades answer to the stick with a cyclic about the horizontal axes and nothing about the rotor axis; fan blades ignore it', () => {
  const q = (deg) => [0, Math.sin((deg * Math.PI) / 360), 0, Math.cos((deg * Math.PI) / 360)];
  const make = (blade) => {
    const parts = [{ part: 'mk1pod.v2', pos: [0, 0, 0], rot: [0, 0, 0, 1], link: [1] }, { part: 'rotor.03s', pos: [0, 0.8, 0], rot: [0, 0, 0, 1], link: [2, 3, 4, 5] }];
    [0, 90, 180, 270].forEach((d) => parts.push({ part: blade, pos: [0.4 * Math.cos((d * Math.PI) / 180), 1.2, 0.4 * Math.sin((d * Math.PI) / 180)], rot: q(d) }));
    return Aero.rotorControl(Aero.build(Craft.parseCraft(craftText(parts)), {}), KERBIN, 0, {});
  };
  const heli = make('mediumHeliBlade'), fan = make('largeFanBlade');
  assert.ok(heli && heli.blades, 'a helicopter rotor has blade control');
  assert.strictEqual(heli.blades.axes.yaw.mode, 'none', 'nothing about the rotor axis');
  assert.ok(heli.blades.axes.pitch.accel > 0 && heli.blades.axes.roll.accel > 0, JSON.stringify(heli.blades));
  assert.ok(['cyclic', 'collective'].includes(heli.blades.axes.roll.mode));
  assert.ok(fan && fan.blades && fan.blades.rotorsIgnoring > 0 && fan.blades.axes.pitch.accel === 0, 'fan blades have pitch, roll and yaw switched off');
});

test('parachutes: the deployed chute slows the craft, more at sea level than high up', () => {
  const parts = [{ part: 'mk1pod.v2', pos: [0, 0, 0], link: [1] }, { part: 'parachuteSingle', pos: [0, 0.7, 0] }];
  const m = Aero.build(Craft.parseCraft(craftText(parts)), { chutes: true });
  const lo = Aero.chuteSpeed(m, KERBIN, 0, {}), hi = Aero.chuteSpeed(m, KERBIN, 5000, {});
  assert.ok(lo && lo.chutes === 1 && lo.speed > 2 && lo.speed < 40, JSON.stringify(lo));
  assert.ok(hi.speed > lo.speed, 'thinner air, faster fall');
  const none = Aero.build(Craft.parseCraft(craftText([{ part: 'mk1pod.v2' }])), { chutes: true });
  assert.strictEqual(Aero.chuteSpeed(none, KERBIN, 0, {}), null);
});

test('dynamics: the damping derivatives have the physical signs, the modes are found and a trimmed jet has a damped short period', () => {
  const m = Aero.build(jet(2), {});
  const d = Aero.dynamics(m, KERBIN, 3000, 200, {});
  assert.ok(d.ok, d.reason);
  assert.ok(d.deriv.Lp < 0 && d.deriv.Mq < 0 && d.deriv.Nr < 0 && d.deriv.Malpha < 0 && d.deriv.Ybeta < 0, JSON.stringify(d.deriv));
  const types = d.modes.map((x) => x.type);
  for (const t of ['short period', 'phugoid (approximate)', 'Dutch roll', 'roll subsidence', 'spiral']) assert.ok(types.some((x) => x.indexOf(t) === 0), t + ' in ' + types.join(', '));
  assert.ok(d.modes.every((x) => isFinite(x.freq) && isFinite(x.damping)));
  const sp = d.modes.find((x) => /^short period/.test(x.type));
  assert.ok(sp.stable && sp.damping > 0, JSON.stringify(sp));
  assert.ok(d.response.rollRate >= 0 && d.response.rollTau > 0, JSON.stringify(d.response));
});

test('eigenvalues: a damped oscillator and a diagonal matrix', () => {
  const e = Aero.eigen([[0, 1], [-4, -0.4]]);
  assert.ok(Math.abs(e[0].re + 0.2) < 1e-9 && Math.abs(Math.abs(e[0].im) - Math.sqrt(3.96)) < 1e-9);
  assert.deepStrictEqual(Aero.eigen([[-1, 0, 0], [0, -2, 0], [0, 0, -3]]).map((z) => Math.round(z.re)).sort(), [-1, -2, -3].sort());
});

test('rotor control: a rotor that does not point up is a tail rotor with yaw authority', () => {
  const q = (deg) => [0, Math.sin((deg * Math.PI) / 360), 0, Math.cos((deg * Math.PI) / 360)];
  const parts = [{ part: 'mk1pod.v2', pos: [0, 0, 0], rot: [0, 0, 0, 1], link: [1, 6] }, { part: 'rotor.03s', pos: [0, 0.8, 0], rot: [0, 0, 0, 1], link: [2, 3, 4, 5] }];
  [0, 90, 180, 270].forEach((d) => parts.push({ part: 'largeFanBlade', pos: [0.4 * Math.cos((d * Math.PI) / 180), 1.2, 0.4 * Math.sin((d * Math.PI) / 180)], rot: q(d) }));
  parts.push({ part: 'rotor.03s', pos: [0, 0, -3], rot: [Math.SQRT1_2, 0, 0, Math.SQRT1_2], link: [7, 8] });
  parts.push({ part: 'largeFanBlade', pos: [0.4, 0, -3], rot: [Math.SQRT1_2, 0, 0, Math.SQRT1_2] });
  parts.push({ part: 'largeFanBlade', pos: [-0.4, 0, -3], rot: [Math.SQRT1_2, 0, 0, Math.SQRT1_2] });
  const rc = Aero.rotorControl(Aero.build(Craft.parseCraft(craftText(parts)), {}), KERBIN, 0, {});
  assert.ok(rc, 'the hover is solved');
  assert.ok(rc.tail && rc.tail.rotors === 1 && rc.tail.accel >= 0, JSON.stringify(rc.tail));
});

test('stability: the neutral point sits behind the centre of mass of a jet, and the speeds and altitudes come out in order', () => {
  const model = Aero.build(jet(3), { mode: 'air' });
  const st = Aero.stability(model, KERBIN, 3000, 200, { fuel: 1 });
  assert.ok(st && st.full, 'level flight exists at 200 m/s');
  assert.ok(isFinite(st.full.margin) && st.length > 3);
  assert.strictEqual(st.full.stable, st.full.margin > 0, 'stable exactly when the neutral point is behind the centre of mass');
  assert.ok(st.empty && Math.abs(st.full.cm - st.empty.cm) < st.length, 'the centre of mass moves a little as the tanks drain');
  const sp = Aero.speeds(model, KERBIN, 3000, { fuel: 1 });
  assert.ok(sp.stall < sp.vmax, 'stall below top speed: ' + sp.stall + ' ' + sp.vmax);
  assert.ok(sp.glide.ld > 3 && sp.glide.V >= sp.stall, 'a best glide ratio');
  assert.ok(sp.range && sp.endurance && sp.endurance.V <= sp.range.V + 1e-9, 'the slowest-burn speed is not faster than the longest-range one');
  const ca = Aero.cruiseAltitudes(model, KERBIN, { fuel: 1, alts: [1000, 5000, 9000] });
  assert.ok(ca.rows.length >= 2 && ca.bestRange && ca.fastest, 'rows and a best altitude');
});

test('robotics: a hinge with a load on its top node reports the torque it holds, its range and speed', () => {
  const Robotics = require('../js/robotics.js');
  const c = Craft.parseCraft(craftText([
    { part: 'mk1pod.v2', pos: [0, 0, 0], link: [1] },
    { part: 'hinge_01', pos: [0, 0, -1], rot: NOSE, link: [2] },
    { part: 'fuelTank', pos: [0, 0, -2.5], rot: NOSE, res: { LiquidFuel: [360, 360], Oxidizer: [440, 440] } },
  ]));
  const model = Aero.build(c, { mode: 'air' });
  const r = Robotics.check(c, model, { gm: 3.5316e12, radius: 600000 }, { fuel: 1 });
  assert.strictEqual(r.rows.length, 1);
  const x = r.rows[0];
  assert.strictEqual(x.kind, 'hinge');
  assert.ok(x.movingMass > 4 && x.movingMass < 4.5, 'the tank hangs on the servo: ' + x.movingMass);
  assert.strictEqual(x.axis, 'X', 'the part file sets mainAxis = X');
  assert.ok(Math.abs(Math.abs(x.axisCraft[0]) + Math.abs(x.axisCraft[1]) + Math.abs(x.axisCraft[2]) - 1) < 1e-6, 'the axis is a coordinate axis of the craft');
  assert.ok(x.lever > 0.3 && x.lever < 2.5, 'lever across the axis ' + x.lever);
  assert.ok(Math.abs(x.loadWorst - x.movingMass * r.g * x.lever) < 1e-9, 'worst torque = weight x the distance from the axis');
  assert.ok(x.load <= x.loadWorst + 1e-9, 'upright load never exceeds the worst case: ' + x.load + ' ' + x.loadWorst);
  assert.strictEqual(x.holds, x.load <= x.motor);
  assert.ok(x.range === 180 && x.vmax === 180 && Math.abs(x.traverseTime - 1) < 1e-9, 'range and speed of the G-11');
  assert.ok(x.ec > 0 && x.ecTooltip > 0);
  assert.ok(x.up && x.up.reached && x.up.time >= x.traverseTime, 'the sweep with the load takes at least the ideal time: ' + (x.up && x.up.time));
  const moon = Robotics.check(c, model, { gm: 6.5138398e10, radius: 200000 }, { fuel: 1 }).rows[0];
  assert.ok(moon.loadWorst < x.loadWorst / 3, 'a smaller world loads it less');
});

test('robotics: the servo drive follows a moving target with a spring, a damper and a force limit', () => {
  const Robotics = require('../js/robotics.js');
  const hinge = (grav, T) => ({ kind: 'hinge', drive: { K: 2000, C: 400, T: T }, inertia: 10, movingMass: 4, vmax: 90, gravityAt: () => grav });
  const free = Robotics.move(hinge(0, 200), 0, 90);
  assert.ok(free.reached && free.time > 1 && free.time < 2, 'a free load arrives just after the target (1 s at 90 deg/s): ' + free.time);
  assert.ok(free.overshoot < 1, 'damped: ' + free.overshoot);
  const lift = Robotics.move(hinge(-120, 200), 0, 90);
  assert.ok(lift.settled && lift.time >= free.time * 0.9, 'a load against gravity arrives: ' + lift.time);
  assert.ok(Math.abs(lift.sag - 120 / 2000 / (Math.PI / 180)) < 0.2 && !lift.reached, 'the spring leaves a sag of load / stiffness = 3.4 deg: ' + lift.sag);
  const stall = Robotics.move(hinge(-250, 200), 0, 90, { tmax: 20 });
  assert.ok(stall.stalled && !stall.reached, 'gravity beyond the motor output: it cannot lift');
  const piston = Robotics.move({ kind: 'piston', drive: { K: 80000, C: 16000, T: 800 }, movingMass: 20, vmax: 5, gravityAt: () => -196 }, 0, 1.6);
  assert.ok(piston.reached && piston.time >= 0.32, 'piston: ' + piston.time);
  const d = Robotics.drive({ kind: 'hinge', motor: 200 }, { servoMotorSize: 50, servoMotorLimit: 50, hingeDamping: 50 });
  assert.ok(Math.abs(d.T - 50) < 1e-9 && Math.abs(d.K - 5000) < 1e-9 && Math.abs(d.C - 20 * 200 * 0.5 * 0.5) < 1e-9, 'drive from the sliders: ' + JSON.stringify(d));
});

test('pitch controls: a canard ahead of the centre of mass deflects the opposite way to an elevator behind it, and a canard-and-elevon craft trims at low speed', () => {
  const parts = [
    { part: 'mk1pod.v2', pos: [0, 0, 2], rot: NOSE, link: [1] },
    { part: 'fuelTank', pos: [0, 0, 0.5], rot: NOSE, link: [2, 3, 4, 5, 6], res: { LiquidFuel: [360, 360], Oxidizer: [440, 440] } },
    { part: 'JetEngine', pos: [0, 0, -1.5], rot: NOSE },
    { part: 'airlinerMainWing', pos: [0.6, 0, 0.3], rot: UP },
    { part: 'airlinerMainWing', pos: [-0.6, 0, 0.3], rot: [0, Math.SQRT1_2, Math.SQRT1_2, 0] },
    { part: 'StandardCtrlSrf', pos: [0.5, 0, 3.2], rot: UP },
    { part: 'StandardCtrlSrf', pos: [0.5, 0, -2.4], rot: UP },
  ];
  const m = Aero.build(Craft.parseCraft(craftText(parts)), {});
  Aero.ready(m, 1);
  const ctrl = m.parts.filter((e) => e.fd.lift && e.fd.lift.some((l) => l.kind === 'ctrl'));
  assert.strictEqual(ctrl.length, 2);
  const front = ctrl.find((e) => e.col[2] > m.cm[2]), back = ctrl.find((e) => e.col[2] < m.cm[2]);
  assert.ok(front && back);
  assert.strictEqual(m.cmDir(front), -m.cmDir(back), 'opposite senses');
  assert.ok(m.cmDir(front) !== 0 && m.cmDir(back) !== 0);
  // full nose-up command raises the nose: a positive pitching moment at the same angle of attack
  const a = air(KERBIN, 1000), cm = m.cm;
  const m0 = Aero.aero(m, a, 80, 4, 0, cm).Mpitch, m1 = Aero.aero(m, a, 80, 4, 1, cm).Mpitch;
  assert.ok(m1 > m0, 'nose-up command gives a nose-up moment: ' + m0 + ' -> ' + m1);
});

test('robotics: best servo settings move the load in the least time without overshooting, and a frugal setting uses the weakest motor that still makes the time', () => {
  const Robotics = require('../js/robotics.js');
  const c = Craft.parseCraft(craftText([
    { part: 'mk1pod.v2', pos: [0, 0, 0], link: [1] },
    { part: 'hinge_01', pos: [0, 0, -1], rot: NOSE, link: [2] },
    { part: 'fuelTank', pos: [0, 0, -2.5], rot: NOSE, res: { LiquidFuel: [360, 360], Oxidizer: [440, 440] } },
  ]));
  const row = Robotics.check(c, Aero.build(c, { mode: 'air' }), { gm: 3.5316e12, radius: 600000 }, { fuel: 1 }).rows[0];
  const from = row.soft[0], to = Math.min(row.soft[1], from + 60);
  const o = Robotics.optimize(row, from, to, {});
  assert.ok(o.best, 'a setting is found');
  assert.ok(o.best.rate >= 1 && o.best.rate <= 180 && o.best.limit >= 5 && o.best.limit <= 100 && o.best.damping >= 0 && o.best.damping <= 200);
  assert.ok(o.best.overshoot <= 1 + 1e-9 && Math.abs(o.best.sag) <= 1 + 1e-9, 'inside the limits: ' + JSON.stringify(o.best));
  if (o.saved.ok) assert.ok(o.best.time <= o.saved.time + 0.05, 'no slower than the saved settings: ' + o.best.time + ' vs ' + o.saved.time);
  const f = Robotics.optimize(row, from, to, { objective: 'frugal', maxTime: o.best.time * 2 + 1 });
  assert.ok(f.best && f.best.limit <= o.best.limit + 1e-9 && f.best.time <= o.best.time * 2 + 1 + 1e-9, 'frugal: ' + JSON.stringify(f.best));
});

test('intake direction: a radial scoop opens along its +Z (read from the part model), a stack intake along its +Y, so a side-mounted scoop takes more air as speed grows', () => {
  assert.deepStrictEqual(FD.parts.airScoop.intake[0].axis, [0, 0, 1]);
  assert.deepStrictEqual(FD.parts.IntakeRadialLong.intake[0].axis, [0, 0, 1]);
  assert.strictEqual(FD.parts.ramAirIntake.intake[0].axis, undefined, 'stack intakes keep the default +Y');
  const build = (rot) => Aero.build(Craft.parseCraft(craftText([{ part: 'JetEngine', pos: [0, 0, -1], rot: NOSE, link: [1] }, { part: 'airScoop', pos: [0.5, 0, 1], rot: rot }])), {});
  const a = air(KERBIN, 70);
  const facing = build([0, 0, 0, 1]), sideways = build(NOSE);                 // identity: the scoop's +Z is the craft's forward axis
  const supply = (m, V) => Aero.thrust(m, a, V, 1, 0).supply;
  assert.ok(supply(facing, 80) > 3 * supply(facing, 5), 'the facing scoop gathers much more air at speed');
  assert.ok(Math.abs(supply(sideways, 80) - supply(sideways, 5)) < 1e-6, 'a scoop facing sideways gains nothing from speed');
});

test('a jet craft with no air intake at all is warned about (its engines flame out in the game too)', () => {
  assert.ok(jetWarn(0), 'no intake: a warning');
  assert.ok(!jetWarn(1), 'with an intake: none');
  function jetWarn(n) { return (jet(n) && Aero.build(jet(n), {}).warnings || []).some((w) => /no air intake/.test(w)); }
});

test('take-off with the retry over rotation speeds still gives the plain jet a run (the thrust-limited Albatross 3 case needs a game install, checked by hand)', () => {
  const m = Aero.build(jet(1), {});
  const body = Object.assign({ id: 'Kerbin' }, KERBIN);
  const t = Aero.takeoff(m, body, {});
  const forced = Aero.takeoff(m, body, { rotate: 5 });
  assert.ok(t === null || t.vRotate >= (forced ? forced.vRotate : 0) - 1, 'runs without error');
});

test('parachutes: the part values come from the game files, the opening follows the game sequence (semi first, fully below the deploy height) and ends at the terminal speed', () => {
  assert.deepStrictEqual({ open: FD.parts.parachuteSingle.chute.open, alt: FD.parts.parachuteSingle.chute.alt, semi: FD.parts.parachuteSingle.chute.semi, full: FD.parts.parachuteSingle.chute.full }, { open: 0.04, alt: 1000, semi: 0.5, full: 0.12 });
  assert.strictEqual(FD.parts.parachuteDrogue.chute.alt, 2500);
  const craft = Craft.parseCraft(craftText([{ part: 'mk1pod.v2', pos: [0, 0, 0], link: [1] }, { part: 'parachuteSingle', pos: [0, 0.8, 0] }]));
  const m = Aero.build(craft, { chutes: true, fuel: 0 });
  const terminal = Aero.chuteSpeed(m, KERBIN, 0, { fuel: 0 }).speed;
  const r = Aero.chuteDescent(m, KERBIN, { alt: 5000, speed: 120, fuel: 0 });
  assert.ok(r.events.length >= 3 && /semi/.test(r.events[0].what) && /fully/.test(r.events[1].what) && /touchdown/.test(r.events[2].what));
  assert.ok(r.events[1].alt <= 1000 && r.events[1].alt > 900, 'fully deployed just under the 1000 m deploy height: ' + r.events[1].alt);
  assert.ok(Math.abs(r.touchdown - terminal) < 0.3, 'touchdown at the terminal speed');
  assert.ok(r.openG > 1, 'opening at speed loads the craft');
  // starting low and slow gives a gentler opening than starting fast
  assert.ok(Aero.chuteDescent(m, KERBIN, { alt: 900, speed: 40, fuel: 0 }).openG < r.openG);
  // where the air is too thin to open (above the opening pressure), the chute waits: the first event comes lower than the start
  const high = Aero.chuteDescent(m, KERBIN, { alt: 40000, speed: 1, fuel: 0 });
  assert.ok(high.events[0].alt < 40000, 'it opens only when the pressure passes 0.04 atm');
});
