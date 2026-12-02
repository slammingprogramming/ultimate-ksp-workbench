// SPDX-License-Identifier: AGPL-3.0-or-later
/* Docking ports (KSPDocking): which ports mate, when the magnets take hold and when the port captures. Pure logic, no DOM access.
 *
 * The rules are the game's own (ModuleDockingNode: constructor defaults, CheckDockContact, the acquire force and torque, the capture test; read from Assembly-CSharp.dll with
 * tools/ildump, docs/RESEARCH.md section 14); the per-part values come from the part files through js/flight-data.js (every stock port uses the constructor defaults and sets only
 * its size).
 *  - two ports mate when their node types are equal (size0 / size1 / size2);
 *  - CheckDockContact(a, b, range, minFwdDot, minRollDot): the node transforms are closer than `range`, dot(a.forward, -b.forward) > minFwdDot, and (with a roll limit) the roll
 *    dot of the two "up" axes is at least minRollDot. Acquire uses (0.5 m, 0.7), capture (0.06 m, 0.998);
 *  - capture also needs the relative speed of the two parts at most captureMaxRvel (0.3 m/s);
 *  - in the acquire state each part gets a force toward the other node of acquireForce * 0.5 * (tweak / 100) * d / max(d^2, 0.05) kN (d = separation in m) and a torque
 *    that turns the ports to face each other of acquireTorque * 0.5 * (tweak / 100) / max(d^2, 0.05) per unit of the cross product of the facing axes.
 * Assumed (not read): the face of a port points along its part's +Y (the `top` attachment node of every stock port); the mass of each vessel is the sum of its parts.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./flight-data.js'));
  else root.KSPDocking = factory(root.KSPFlightData);
})(typeof self !== 'undefined' ? self : this, function (FD) {
  'use strict';

  const NEG = -3.4028235e38;
  // ModuleDockingNode constructor defaults
  const DEFAULTS = { acquireRange: 0.5, acquireMinFwdDot: 0.7, acquireMinRollDot: NEG, acquireForceTweak: 100, acquireForce: 2, acquireTorque: 2, acquireTorqueRoll: 0,
    captureRange: 0.06, captureMinFwdDot: 0.998, captureMinRollDot: NEG, captureMaxRvel: 0.3, undockEjectionForce: 10, minDistanceToReEngage: 1 };
  const DEG = Math.PI / 180;

  /** The docking behaviour of a part id: the game's defaults overridden by what its file sets, or null if it is not a port. */
  function spec(id) {
    const fd = FD.parts[id];
    const d = fd && fd.dock && fd.dock[0];
    if (!d) return null;
    const out = Object.assign({}, DEFAULTS);
    for (const k of Object.keys(DEFAULTS)) if (d[k] !== undefined) out[k] = d[k];
    out.type = d.type || 'size1'; out.id = id; out.rotates = !!d.rotate; out.motor = d.motor || 0;
    return out;
  }

  /** The docking ports of a parsed craft: { i, name, spec, pos (craft coordinates), axis (unit, where the port faces, craft axes) }. */
  function ports(craft, rot) {
    const out = [];
    craft.parts.forEach((p, i) => {
      const s = p.db && spec(p.db.id);
      if (!s) return;
      const q = p.rot || [0, 0, 0, 1];
      const axis = rot ? rot(q, [0, 1, 0]) : [0, 1, 0];
      out.push({ i: i, name: p.name, id: p.db.id, spec: s, pos: p.pos, axis: axis });
    });
    return out;
  }

  /** Whether two ports mate: the node types must be equal. */
  const compatible = (a, b) => !!a && !!b && a.type === b.type;

  /** The pull of one port's magnet on its part (kN) at a separation d (m); the other part is pulled the same way: relative acceleration is this times (1/m1 + 1/m2). */
  function pull(a, d) {
    if (d > a.acquireRange) return 0;
    return a.acquireForce * 0.5 * (a.acquireForceTweak * 0.01) * d / Math.max(d * d, 0.05);
  }

  /** The alignment torque (kN m) the magnets apply at separation d for ports whose axes differ by `angleDeg` (the angle between a.forward and -b.forward). */
  function turn(a, d, angleDeg) {
    return a.acquireTorque * 0.5 * (a.acquireForceTweak * 0.01) * Math.sin(Math.abs(angleDeg) * DEG) / Math.max(d * d, 0.05);
  }

  /** Test the two checks of the game for a relative state. state: { dist (m between the two node transforms), angle (deg between the port axes' anti-parallel line, 0 = facing squarely),
   *  roll (deg of roll error, optional), speed (m/s relative speed of the two parts) }. Returns { acquire: { ok, checks }, capture: { ok, checks } }. */
  function contact(a, b, state) {
    const cosA = Math.cos((state.angle || 0) * DEG), cosR = Math.cos((state.roll || 0) * DEG);
    const row = (name, value, limit, ok, unit) => ({ name: name, value: value, limit: limit, ok: ok, unit: unit });
    const mate = compatible(a, b);
    const acquire = [
      row('Same node type', a.type + ' / ' + b.type, 'equal', mate, ''),
      row('Distance', state.dist, a.acquireRange, state.dist < a.acquireRange, 'm'),
      row('Facing dot', cosA, a.acquireMinFwdDot, cosA > a.acquireMinFwdDot, ''),
    ];
    if (a.acquireMinRollDot > NEG / 2) acquire.push(row('Roll dot', cosR, a.acquireMinRollDot, cosR >= a.acquireMinRollDot, ''));
    const capture = [
      row('Distance', state.dist, a.captureRange, state.dist < a.captureRange, 'm'),
      row('Facing dot', cosA, a.captureMinFwdDot, cosA > a.captureMinFwdDot, ''),
      row('Relative speed', state.speed, a.captureMaxRvel, state.speed <= a.captureMaxRvel, 'm/s'),
    ];
    if (a.captureMinRollDot > NEG / 2) capture.push(row('Roll dot', cosR, a.captureMinRollDot, cosR >= a.captureMinRollDot, ''));
    return { compatible: mate, acquire: { ok: acquire.every((c) => c.ok), checks: acquire }, capture: { ok: acquire.every((c) => c.ok) && capture.every((c) => c.ok), checks: capture } };
  }

  /** The widest the ports may be misaligned for the game to capture: lateral offset (m, the capture range), angle (deg), roll if limited. */
  function tolerances(a) {
    return { lateral: a.captureRange, angle: Math.acos(Math.min(1, a.captureMinFwdDot)) / DEG, acquireAngle: Math.acos(a.acquireMinFwdDot) / DEG, speed: a.captureMaxRvel, acquireRange: a.acquireRange };
  }

  /**
   * The last half metre with the magnets only: two vessels of mass mA and mB (t) enter the acquire range with their ports facing squarely, a lateral offset and a closing speed. The
   * magnets pull the nodes together by the game's force law (relative acceleration = pull * (1/mA + 1/mB)); the run ends when the nodes come within the capture range, when the
   * vessels drift out of the acquire range, or after 120 s. Returns { reached, withinSpeed, speed (m/s relative speed on reaching the capture range), time, dist, reason, path }.
   * Not modelled: the contact between the two port faces, the vessels' own thrust and the alignment torque. The game captures only at <= captureMaxRvel (0.3 m/s), and its magnets
   * have no damping in the code that was read, so light vessels reach the capture range faster than that: `withinSpeed` says whether the magnets alone stay inside the limit, which is
   * a caution for light craft and a reason to come in slowly, not proof that the game fails to dock.
   */
  function approach(a, mA, mB, opts) {
    opts = opts || {};
    const R = a.acquireRange, lat = Math.min(opts.lateral || 0, R * 0.999), dt = opts.dt || 0.002;
    const k = 1 / mA + 1 / mB;
    let x = Math.sqrt(R * R - lat * lat), y = lat, vx = -(opts.closing === undefined ? 0.1 : opts.closing), vy = 0, t = 0;
    const path = [[0, R, Math.abs(vx)]];
    let i = 0;
    while (t < 120) {
      const d = Math.hypot(x, y);
      if (d < a.captureRange) {
        const sp = Math.hypot(vx, vy), ok = sp <= a.captureMaxRvel;
        return { reached: true, withinSpeed: ok, speed: sp, time: t, dist: d, path: path, reason: 'reaches the capture range after ' + t.toFixed(1) + ' s at ' + sp.toFixed(2) + ' m/s' + (ok ? ', inside the ' + a.captureMaxRvel + ' m/s limit' : ', above the ' + a.captureMaxRvel + ' m/s limit') };
      }
      if (d > R) return { reached: false, withinSpeed: false, speed: Math.hypot(vx, vy), time: t, dist: d, path: path, reason: 'drifts out of the reach of the magnets again (it is moving away, or the offset is too wide for the closing speed)' };
      const f = pull(a, d) * k;                                              // kN per tonne = m/s2
      vx -= f * (x / d) * dt; vy -= f * (y / d) * dt;
      x += vx * dt; y += vy * dt; t += dt; i++;
      if (path.length < 400 && i % 25 === 0) path.push([t, Math.hypot(x, y), Math.hypot(vx, vy)]);
    }
    return { reached: false, withinSpeed: false, speed: Math.hypot(vx, vy), time: t, dist: Math.hypot(x, y), path: path, reason: 'does not come together in 120 s (the closing speed is too low for the offset)' };
  }

  return { spec: spec, ports: ports, compatible: compatible, pull: pull, turn: turn, contact: contact, tolerances: tolerances, approach: approach, DEFAULTS: DEFAULTS };
});
