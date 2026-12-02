// SPDX-License-Identifier: AGPL-3.0-or-later
/* Servos of a craft (KSPRobotics): hinges, pistons and rotation servos of Breaking Ground. Pure logic, no DOM access.
 *
 * Values come from the part files (js/flight-data.js, `servo`); the rules from BaseServo (Expansions.Serenity) read with tools/ildump: the electric charge a moving servo draws is
 * baseResourceConsumptionRate * motorOutput * (velocity / referenceConsumptionVelocity); the tooltip's most is baseRate * (motor size / 100) * maxMotorOutput / efficiency; the mass
 * of the motor is motorizedMassPerKN * driveUnit. Static check, not a physics run: a servo holds a load when the torque (hinge, rotation servo: kN m) or force (piston: kN) the
 * attached mass puts on it is below the motor's output (maxMotorOutput). The gravity used is the body's surface gravity.
 * What is read from the craft: the servo's moving side is the part (and everything hanging on it) that sits on its `top` attachment node (or, for a rotation servo, any of its
 * other nodes); the lever is the distance from the servo to the centre of mass of that part of the craft. Which way the hinge turns is not known from the craft file, so the
 * hinge holding load is the worst case (the lever across gravity).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./flight-data.js'), require('./aero.js'));
  else root.KSPRobotics = factory(root.KSPFlightData, root.KSPAero);
})(typeof self !== 'undefined' ? self : this, function (FD, A) {
  'use strict';

  const KIND = { hinge: 'Hinge', piston: 'Piston', rotation: 'Rotation servo' };

  /** Servos of a craft with the load each carries. model = Aero.build(craft); body = { gm, radius }; opts: fuel (0..1). */
  function check(craft, model, body, opts) {
    opts = opts || {};
    const g = body.gm / (body.radius * body.radius);
    const frac = opts.fuel === undefined ? model.fuel : opts.fuel;
    const byIdx = new Map(model.parts.map((e) => [e.i, e]));
    const massOf = (e) => { let m = e.dry; for (const k of Object.keys(e.res)) m += e.res[k] * (model.burn && model.burn.has(k) ? frac : 1); return m; };
    const adj = craft.parts.map(() => new Set());
    craft.parts.forEach((p, i) => { for (const c of p.links || []) { adj[i].add(c); adj[c].add(i); } if (p.parent >= 0) { adj[i].add(p.parent); adj[p.parent].add(i); } });
    const rows = [];
    craft.parts.forEach((p, i) => {
      const fd = p.db && FD.parts[p.db.id];
      if (!fd || !fd.servo) return;
      const s = fd.servo[0];
      const e = byIdx.get(i);
      if (!e) return;
      // the moving side: the parts on the servo's top node (and for a rotation servo its other nodes), and everything hanging on them, never going back through the servo
      const nodes = (s.top || 'top').split(',').map((x) => x.trim());
      const start = [];
      for (const nm of nodes) { const j = p.att && p.att[nm]; if (j !== undefined && j !== i) start.push(j); }
      if (!start.length) for (const j of adj[i]) if (j !== p.parent) start.push(j);        // no node names in the file: what hangs below the servo in the tree moves
      const seen = new Set([i]), stack = start.slice();
      for (const j of start) seen.add(j);
      while (stack.length) { const j = stack.pop(); for (const c of adj[j]) if (!seen.has(c)) { seen.add(c); stack.push(c); } }
      seen.delete(i);
      let m = 0, c = [0, 0, 0];
      for (const j of seen) { const q = byIdx.get(j); if (!q) continue; const mm = massOf(q); m += mm; c = A.add(c, A.mul(q.com, mm)); }
      const com = m > 0 ? A.mul(c, 1 / m) : e.pos;
      const arm = A.sub(com, e.pos), lever = A.len ? A.len(arm) : Math.hypot(arm[0], arm[1], arm[2]);
      const weight = m * g;                                                       // kN
      const axisW = A.unit(A.rot(e.q, [0, 1, 0]));                                 // the part's own Y axis in craft axes
      let load = 0, unit = 'kN m', note = '';
      if (s.kind === 'hinge') { load = weight * lever; note = 'the hinge axis is not known from the craft file: the lever is taken across gravity (worst case)'; }
      else if (s.kind === 'piston') { load = weight; unit = 'kN'; note = 'a vertical piston carries the whole weight; tilted, less'; }
      else {
        // a rotation servo turns the load about its axis: gravity only loads it when the axis is not vertical; the worst case is the lever across the axis
        const perp = Math.hypot(arm[0] - A.dot(arm, axisW) * axisW[0], arm[1] - A.dot(arm, axisW) * axisW[1], arm[2] - A.dot(arm, axisW) * axisW[2]);
        load = weight * perp; note = 'holding torque with the axis horizontal (worst case); with the axis vertical gravity does not load it';
      }
      // inertia about the axis (rotation servo, hinge): the sum of m r^2 of the moving parts about the line through the servo along its axis, parts as points
      let inertia = 0;
      for (const j of seen) { const q = byIdx.get(j); if (!q) continue; const rr = A.sub(q.com, e.pos), a = A.dot(rr, axisW); const perpv = Math.hypot(rr[0] - a * axisW[0], rr[1] - a * axisW[1], rr[2] - a * axisW[2]); inertia += massOf(q) * perpv * perpv; }
      const vmax = s.tv && s.tv.length > 1 ? s.tv[1] : 0, vmin = s.tv && s.tv.length ? s.tv[0] : 0;
      const range = s.kind === 'piston' ? (s.soft && s.soft.length > 1 ? s.soft[1] - s.soft[0] : 0) : (s.soft && s.soft.length > 1 ? s.soft[1] - s.soft[0] : 0);
      const power = s.base * s.motor * (vmax / (s.ref || vmax || 1));                // charge/s moving at the top rate
      rows.push({
        i: i, id: p.name, kind: s.kind, label: KIND[s.kind], motor: s.motor, load: load, unit: unit, margin: s.motor > 0 ? s.motor / Math.max(1e-9, load) : null, holds: load <= s.motor,
        movingMass: m, lever: lever, parts: seen.size, vmax: vmax, vmin: vmin, range: range, traverseTime: vmax > 0 ? range / vmax : null,
        spinUp: s.kind === 'piston' || inertia <= 0 ? null : (inertia * (vmax * Math.PI / 180)) / Math.max(1e-9, s.motor),           // s to reach the top rate at full motor torque
        inertia: inertia, ec: power, ecTooltip: s.base * s.motor / (s.eff || 0.75), note: note, driveMass: s.perKN * s.motor,
      });
    });
    return { ok: true, g: g, rows: rows };
  }

  return { check: check };
});
