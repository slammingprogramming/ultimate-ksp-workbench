// SPDX-License-Identifier: AGPL-3.0-or-later
/* KSPHandling: how fast a craft turns in space and how far its monopropellant goes. Pure logic, no DOM access.
 *
 * Reaction wheels (ModuleReactionWheel: PitchTorque, YawTorque, RollTorque in kN m, read from the part files) turn the craft about its own axes; the angular acceleration is the summed
 * torque over the moment of inertia about that axis (kN m over t m^2 gives rad/s^2). The moments are the parts as point masses at their centres of mass (Aero.inertia) plus each part's own spread: a
 * uniform box the size of its drag cube, turned with the part (so a tank on the axis still has a roll inertia). A turn from rest to rest is bang-bang (accelerate to the half way, brake the rest): t = 2 sqrt(angle / acceleration).
 * Charge: the stored charge, what the wheels draw and what the alternators of the running engines make (rate x throttle, from the part files).
 * RCS: the monopropellant in the tanks and the rocket equation with the thruster's Isp (stock 240 s in vacuum) give the delta-v RCS has; how hard the thrusters push in a direction and
 * the torque they give depend on where each thruster sits and points (inside the part's model file) and are NOT computed. SAS and the game's own turning-rate limits are not modelled either. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./aero.js'), require('./career-data.js'));
  else root.KSPHandling = factory(root.KSPAero, root.KSPCareerData);
})(typeof self !== 'undefined' ? self : this, function (Aero, CD) {
  'use strict';

  const G0 = 9.80665;
  const DEG = 180 / Math.PI;
  const byId = {};
  for (const p of CD.parts) byId[p.id] = p;
  const mono = (CD.resources.MonoPropellant || { density: 0.004 }).density;

  /** Moments of inertia (t m^2) about the craft's pitch, yaw and roll axes: Aero.inertia (parts as points) plus each part's own box, m/12 x the squared sides across the axis. */
  function inertiaOf(model, fuel) {
    const I = Aero.inertia(model, fuel);
    const out = { pitch: I.pitch, yaw: I.yaw, roll: I.roll, mass: I.mass };
    const axes = { pitch: model.r, yaw: model.u, roll: model.f };
    for (const e of model.parts) {
      const cubes = e.fd && e.fd.cubes;
      if (!cubes || !cubes.length || !e.q) continue;
      const size = cubes[0].s;
      if (!size) continue;
      let rm = 0, fm = 0;
      for (const k of Object.keys(e.res)) { if (model.burn && model.burn.has(k)) fm += e.res[k] * fuel; else rm += e.res[k]; }
      const m = e.dry + rm + fm, qc = [-e.q[0], -e.q[1], -e.q[2], e.q[3]];
      for (const k of Object.keys(axes)) {
        const n = Aero.rot(qc, axes[k]);                              // the axis in the part's own frame
        out[k] += (m / 12) * ((size[1] * size[1] + size[2] * size[2]) * n[0] * n[0] + (size[0] * size[0] + size[2] * size[2]) * n[1] * n[1] + (size[0] * size[0] + size[1] * size[1]) * n[2] * n[2]);
      }
    }
    return out;
  }

  /** The RCS thrusters of a craft: where each one is and which way it pushes (js/flight-data.js `rcsG`, read from the part models; the force on the craft is thrusterPower x the limiter
   *  along minus the thruster's up, ModuleRCS.GetPotentialTorque). Torque of a thruster = (its position - the centre of mass) x its force. For each rotation axis the capacity is the
   *  sum of the thrusters' torque components in that sense (a thruster fires for a command only when its torque helps), and `leak` is the net force left over when exactly those
   *  thrusters fire: zero for a balanced layout, large when the thrusters sit all on one side (the craft then drifts as it turns). Same for the three translation axes with the net torque
   *  they leave. Returns null when the craft has no RCS part with a model. */
  function rcsLayout(model, fuel, limiter) {
    const cm = Aero.ready(model, fuel).cm, pct = (limiter === undefined ? 100 : limiter) / 100;
    const axes = { pitch: model.r, yaw: model.u, roll: model.f }, lin = { right: model.r, up: model.u, forward: model.f };
    const th = [];
    for (const e of model.parts) {
      const groups = e.fd && e.fd.rcsG;
      if (!groups) continue;
      const mod = (e.p.extra || []).find((x) => x.name === 'ModulePartVariants');
      const mir = e.p.mir || [1, 1, 1];
      for (const g of groups) {
        let use = g.thrusters.map((t, k) => k);
        const v = mod && mod.selectedVariant ? mod.selectedVariant : g.base;
        if (g.variants && v && g.variants[v]) use = g.variants[v];
        for (const k of use) {
          const t = g.thrusters[k];
          const lp = [t.pos[0] * mir[0], t.pos[1] * mir[1], t.pos[2] * mir[2]], ld = [t.dir[0] * mir[0], t.dir[1] * mir[1], t.dir[2] * mir[2]];
          const pos = Aero.add(e.pos, Aero.rot(e.q, lp)), dir = Aero.rot(e.q, ld), F = Aero.mul(dir, g.power * pct);
          th.push({ part: e.id, index: e.i, pos: pos, dir: dir, force: F, power: g.power * pct, arm: Aero.sub(pos, cm), enable: { pitch: g.pitch, yaw: g.yaw, roll: g.roll, x: g.x, y: g.y, z: g.z } });
        }
      }
    }
    if (!th.length) return null;
    for (const t of th) t.torque = Aero.cross(t.arm, t.force);
    const total = th.reduce((s, t) => s + t.power, 0);
    const rot = {}, trans = {};
    for (const k of Object.keys(axes)) {
      rot[k] = { plus: 0, minus: 0, leakPlus: 0, leakMinus: 0 };
      for (const sgn of [1, -1]) {
        let tq = 0, F = [0, 0, 0];
        for (const t of th) { if (!t.enable[k]) continue; const c = sgn * Aero.dot(t.torque, axes[k]); if (c > 1e-9) { tq += c; F = Aero.add(F, t.force); } }
        rot[k][sgn > 0 ? 'plus' : 'minus'] = tq; rot[k][sgn > 0 ? 'leakPlus' : 'leakMinus'] = Aero.len ? Aero.len(F) : Math.hypot(F[0], F[1], F[2]);
      }
    }
    const flag = { right: 'x', up: 'y', forward: 'z' };
    for (const k of Object.keys(lin)) {
      trans[k] = { plus: 0, minus: 0, twistPlus: 0, twistMinus: 0 };
      for (const sgn of [1, -1]) {
        let f = 0, M = [0, 0, 0];
        for (const t of th) { if (!t.enable[flag[k]]) continue; const c = sgn * Aero.dot(t.force, lin[k]); if (c > 1e-9) { f += c; M = Aero.add(M, t.torque); } }
        trans[k][sgn > 0 ? 'plus' : 'minus'] = f; trans[k][sgn > 0 ? 'twistPlus' : 'twistMinus'] = Math.hypot(M[0], M[1], M[2]);
      }
    }
    return { thrusters: th.length, parts: new Set(th.map((t) => t.index)).size, total: total, rot: rot, trans: trans, cm: cm };
  }

  /** Handling of a parsed craft. opts: fuel (propellant fraction for the moments, default 1 = as saved full), the angles to time (default 45, 90, 180). Returns { ok, mass, dry, wheels: { pitch, yaw, roll (kN m), ec (charge per second at full use), parts },
   *  inertia { pitch, yaw, roll (t m^2) } at that fuel, accel { pitch, yaw, roll (deg/s^2) } or null for an axis with no torque, turns [{ angle, pitch, yaw, roll (s), peak (deg/s) of pitch }], rcs { monoUnits, monoMass, isp, dv, sources } } */
  function handling(craft, opts) {
    opts = opts || {};
    const model = Aero.build(craft, { fuel: opts.fuel === undefined ? 1 : opts.fuel });
    const fuel = opts.fuel === undefined ? 1 : opts.fuel;
    const wheels = { pitch: 0, yaw: 0, roll: 0, ec: 0, parts: 0 };
    for (const e of model.parts) { const w = e.fd && e.fd.rw; if (w) { wheels.pitch += w.pitch; wheels.yaw += w.yaw; wheels.roll += w.roll; wheels.ec += w.ec; wheels.parts++; } }
    const I = inertiaOf(model, fuel), mp = model.mass(fuel);
    const accel = {};
    for (const k of ['pitch', 'yaw', 'roll']) accel[k] = wheels[k] > 0 && I[k] > 0 ? (wheels[k] / I[k]) * DEG : null;
    const turns = (opts.angles || [45, 90, 180]).map((ang) => {
      const row = { angle: ang };
      for (const k of ['pitch', 'yaw', 'roll']) row[k] = accel[k] ? 2 * Math.sqrt(ang / accel[k]) : null;
      row.peak = accel.pitch ? Math.sqrt(ang * accel.pitch) : null;
      return row;
    });
    // RCS: where the thrusters are, the torque they can make about each axis, and what that turns the craft at
    const layout = rcsLayout(model, fuel, opts.rcsLimiter);
    if (layout) {
      layout.accel = {}; layout.turns = []; layout.flowFull = 0;
      for (const k of ['pitch', 'yaw', 'roll']) {
        const r = layout.rot[k];
        r.accelPlus = I[k] > 0 ? (r.plus / I[k]) * DEG : 0; r.accelMinus = I[k] > 0 ? (r.minus / I[k]) * DEG : 0;
        layout.accel[k] = Math.min(r.accelPlus, r.accelMinus) || null;                      // a turn needs both senses: the weaker one sets the time
      }
      layout.turns = (opts.angles || [45, 90, 180]).map((ang) => { const row = { angle: ang }; for (const k of ['pitch', 'yaw', 'roll']) row[k] = layout.accel[k] ? 2 * Math.sqrt(ang / layout.accel[k]) : null; return row; });
    }
    // RCS: propellant and delta-v
    let units = 0; const sources = [];
    let isp = 0, ispW = 0;
    for (const e of craft.parts) {
      const db = e.db || byId[e.name];
      if (db && db.rcs && db.rcs.prop === 'MonoPropellant') { sources.push({ part: db.title || db.id, thrusterPower: db.rcs.thrust, isp: db.rcs.isp }); isp += db.rcs.isp; ispW++; }
    }
    for (const e of craft.parts) if (e.res && e.res.MonoPropellant) units += e.res.MonoPropellant[0] * (1);
    const monoMass = units * mono;
    const ispUse = ispW ? isp / ispW : 240;
    const dv = monoMass > 0 && mp.mass > monoMass ? ispUse * G0 * Math.log(mp.mass / (mp.mass - monoMass)) : 0;
    // charge: stored, drawn by the wheels at full use, made by the alternators of running engines (output = rate x the engine's normalised output, so x throttle; a two-mode engine
    // has one rate per mode: the larger is used) and by rotor alternators (not counted: they need a spinning rotor)
    let stored = 0, altFull = 0, altParts = 0;
    for (const e of craft.parts) if (e.res && e.res.ElectricCharge) stored += e.res.ElectricCharge[0];
    for (const e of model.parts) { const al = e.fd && e.fd.alt; if (al) { const eng = al.filter((x) => !x.rotor); if (eng.length) { altFull += Math.max.apply(null, eng.map((x) => x.rate)); altParts++; } } }
    const draw = wheels.ec;
    const power = { stored: stored, wheelsDraw: draw, alternatorsFull: altFull, alternatorParts: altParts, minutesOnBatteries: draw > 0 ? stored / draw / 60 : null, throttleToCover: draw > 0 && altFull > 0 ? Math.min(1, draw / altFull) : null };
    return { ok: true, mass: mp.mass, wheels: wheels, inertia: I, accel: accel, turns: turns, power: power, rcs: { monoUnits: units, monoMass: monoMass, isp: ispUse, dv: dv, sources: sources, thrusters: ispW, layout: layout } };
  }

  return { handling: handling };
});
