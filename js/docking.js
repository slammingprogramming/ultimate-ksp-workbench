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
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./flight-data.js'), require('./optimize.js'));
  else root.KSPDocking = factory(root.KSPFlightData, root.KSPOptimize);
})(typeof self !== 'undefined' ? self : this, function (FD, Opt) {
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
    if (!d || d.grapple) return null;                   // a claw is not a port: no magnets, no mating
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

  /** The claw (ModuleGrappleNode) of a part id, or null. It has no magnets: the game captures a target that is inside captureRange, faced within captureMinFwdDot and slower than captureMaxRvel. */
  function grappleSpec(id) {
    const fd = FD.parts[id], d = fd && fd.dock && fd.dock.find((x) => x.grapple);
    return d ? { id: id, type: d.type, captureRange: d.captureRange, captureMinFwdDot: d.captureMinFwdDot, captureMaxRvel: d.captureMaxRvel } : null;
  }
  /** Will the claw close on a target? state: { dist (m from the claw's node to the target's grab point), angle (deg off the claw's axis), speed (m/s relative) }. */
  function grapple(id, state) {
    const g = grappleSpec(id);
    if (!g) return null;
    const cosA = Math.cos((state.angle || 0) * DEG), row = (name, value, limit, ok, unit) => ({ name: name, value: value, limit: limit, ok: ok, unit: unit });
    const checks = [row('Distance', state.dist, g.captureRange, state.dist < g.captureRange, 'm'), row('Facing dot', cosA, g.captureMinFwdDot, cosA > g.captureMinFwdDot, ''),
      row('Relative speed', state.speed, g.captureMaxRvel, state.speed <= g.captureMaxRvel, 'm/s')];
    return { ok: checks.every((c) => c.ok), checks: checks, tolerances: { lateral: g.captureRange, angle: Math.acos(Math.min(1, g.captureMinFwdDot)) / DEG, speed: g.captureMaxRvel } };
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

  /**
   * Mass, centre of mass, moment of inertia and the port's lever of a vessel, from its parts. parts: [{ pos: [x, y, z], mass }], port: { pos, axis } (craft axes). The inertia
   * is about the centre of mass for a turn across the port axis (the mean of the two perpendicular axes, parts as points plus a 0.25 m ball each); arm is the distance from the
   * centre of mass to the port along its axis (positive when the port is in front of the centre of mass).
   */
  function body(parts, port) {
    let m = 0; const c = [0, 0, 0];
    for (const q of parts) { m += q.mass; for (let k = 0; k < 3; k++) c[k] += q.pos[k] * q.mass; }
    if (m <= 0) return { mass: 0, inertia: 0, arm: 0 };
    for (let k = 0; k < 3; k++) c[k] /= m;
    const ax = port.axis, n = Math.hypot(ax[0], ax[1], ax[2]) || 1, u = [ax[0] / n, ax[1] / n, ax[2] / n];
    let I = 0;
    for (const q of parts) {
      const r = [q.pos[0] - c[0], q.pos[1] - c[1], q.pos[2] - c[2]];
      const along = r[0] * u[0] + r[1] * u[1] + r[2] * u[2];
      const perp2 = r[0] * r[0] + r[1] * r[1] + r[2] * r[2] - along * along;
      I += q.mass * (0.5 * perp2 + along * along + 0.4 * 0.25 * 0.25);
    }
    const pr = [port.pos[0] - c[0], port.pos[1] - c[1], port.pos[2] - c[2]];
    return { mass: m, inertia: I, arm: pr[0] * u[0] + pr[1] * u[1] + pr[2] * u[2], com: c };
  }

  /**
   * Both vessels in a plane, with the game's magnet force AND alignment torque (ModuleDockingNode acquire state), integrated every 2 ms. vA, vB: { mass (t), inertia (t m2),
   * arm (m, centre of mass to the port along the port axis) }. opts: lateral (m, offset of the nodes across the axis when they enter 0.5 m), angle (deg the target's port is off
   * square), closing (m/s towards each other), spinA, spinB (deg/s), tweak (magnet strength %, the game's slider goes 0..200), dt, tmax.
   * The run ends when the capture test passes (nodes inside the capture range, facing dot above the limit and, for ports on different vessels, relative speed at most the limit),
   * when the nodes leave the reach of the magnets again, or after tmax. Returns { captured, reason, time, dist, angle (deg at the end), speed, minDist, path }.
   * The port faces are flat discs of the port's size (radius 0.31, 0.63 or 1.25 m for size0, 1 and 2: this tool's assumption from the attach node sizes, the collider meshes were not read):
   * when the node of one port passes the face plane of the other inside the discs, the two bump with a restitution of opts.restitution (0.25, an assumption) along the port axis
   * (opts.faces = false lets the vessels pass through each other as before). Not modelled: your own RCS, any hold of attitude, rims catching on a tilt, friction between the faces.
   */
  function simulate(a, vA, vB, opts) {
    opts = opts || {};
    const sp = Object.assign({}, a);
    if (opts.tweak !== undefined) sp.acquireForceTweak = opts.tweak;
    const twA = sp.acquireForceTweak * 0.01, twB = (opts.tweakB === undefined ? sp.acquireForceTweak : opts.tweakB) * 0.01, R = sp.acquireRange, dt = opts.dt || 0.002, tmax = opts.tmax || 120;
    const mA = vA.mass, mB = vB.mass, IA = Math.max(vA.inertia, 1e-3), IB = Math.max(vB.inertia, 1e-3), armA = vA.arm || 0, armB = vB.arm || 0;
    // A sits at the origin facing +x (angle 0); B faces back at it (angle pi + error)
    let thA = 0, thB = Math.PI + (opts.angle || 0) * DEG, wA = (opts.spinA || 0) * DEG, wB = (opts.spinB || 0) * DEG;
    const lat = Math.min(opts.lateral || 0, R * 0.999), x0 = Math.sqrt(R * R - lat * lat);
    const A = [0, 0, 0, 0], B = [0, 0, 0, 0];                                    // x, y, vx, vy of each centre of mass
    const f = (th) => [Math.cos(th), Math.sin(th)];
    const uA0 = f(thA), uB0 = f(thB);
    const pa0 = [A[0] + armA * uA0[0], A[1] + armA * uA0[1]];
    B[0] = pa0[0] + x0 - armB * uB0[0]; B[1] = pa0[1] + lat - armB * uB0[1]; B[2] = -(opts.closing === undefined ? 0.1 : opts.closing);
    let t = 0, minD = Infinity, i = 0, atMin = { speed: 0, angle: 0 }, bounces = 0;
    const path = [];
    const faceR = opts.radius || (sp.type === 'size0' ? 0.3125 : sp.type === 'size2' ? 1.25 : 0.625), rest = opts.restitution === undefined ? 0.25 : opts.restitution, faces = opts.faces !== false;
    while (t < tmax) {
      const uA = f(thA), uB = f(thB);
      const pa = [A[0] + armA * uA[0], A[1] + armA * uA[1]], pb = [B[0] + armB * uB[0], B[1] + armB * uB[1]];
      const dx = pb[0] - pa[0], dy = pb[1] - pa[1], d = Math.hypot(dx, dy);
      const dotF = -(uA[0] * uB[0] + uA[1] * uB[1]);                           // dot(a.forward, -b.forward)
      const angDeg = Math.acos(Math.max(-1, Math.min(1, dotF))) / DEG;
      const va = [A[2] - wA * armA * uA[1], A[3] + wA * armA * uA[0]], vb = [B[2] - wB * armB * uB[1], B[3] + wB * armB * uB[0]];
      const rel = Math.hypot(vb[0] - va[0], vb[1] - va[1]);
      if (d < minD) { minD = d; atMin = { speed: rel, angle: angDeg }; }
      if (i % 50 === 0 && path.length < 600) path.push([t, d, rel, angDeg]);
      if (d < sp.captureRange && dotF > sp.captureMinFwdDot && rel <= sp.captureMaxRvel) {
        return { captured: true, bounces: bounces, time: t, dist: d, angle: angDeg, speed: rel, minDist: minD, path: path, reason: (bounces ? 'bumps ' + bounces + ' time(s), then ' : '') + 'captures after ' + t.toFixed(1) + ' s at ' + rel.toFixed(2) + ' m/s and ' + angDeg.toFixed(1) + '° off square' };
      }
      if (d > R && t > 0.05 && (dx * (B[2] - A[2]) + dy * (B[3] - A[3])) > 0) {
        return { captured: false, bounces: bounces, time: t, dist: d, angle: angDeg, speed: rel, minDist: minD, path: path,
          atMin: atMin, reason: minD < sp.captureRange ? 'comes within ' + (minD * 100).toFixed(1) + ' cm, but at ' + atMin.speed.toFixed(2) + ' m/s and ' + atMin.angle.toFixed(1) + '° off square there (outside the limits), and leaves the reach of the magnets'
            : 'closes to ' + (minD * 100).toFixed(0) + ' cm only, not the ' + (sp.captureRange * 100).toFixed(0) + ' cm of capture, and leaves the reach of the magnets' };
      }
      if (faces) {
        const sAx = dx * uA[0] + dy * uA[1], lat2 = -dx * uA[1] + dy * uA[0];
        const vN = (vb[0] - va[0]) * uA[0] + (vb[1] - va[1]) * uA[1];
        if (sAx < 0 && sAx > -0.5 && Math.abs(lat2) < 2 * faceR && vN < 0 && t > 0.01) {
          const J = (-(1 + rest) * vN) / (1 / mA + 1 / mB);
          A[2] -= (J / mA) * uA[0]; A[3] -= (J / mA) * uA[1]; B[2] += (J / mB) * uA[0]; B[3] += (J / mB) * uA[1];
          bounces++;
        }
      }
      if (d <= R) {
        // force on A toward B's node, equal and opposite on B, each applied at its port; the torque turns each port to face the other
        // each port's own module applies its own force with its own slider setting (twA on A, twB on B)
        const q = 1 / Math.max(d * d, 0.05);
        const FAx = dx * sp.acquireForce * 0.5 * twA * q, FAy = dy * sp.acquireForce * 0.5 * twA * q;
        const FBx = -dx * sp.acquireForce * 0.5 * twB * q, FBy = -dy * sp.acquireForce * 0.5 * twB * q;
        const crossAB = uA[0] * (-uB[1]) - uA[1] * (-uB[0]);
        const TA = sp.acquireTorque * 0.5 * twA * q * crossAB, TB = -sp.acquireTorque * 0.5 * twB * q * crossAB;
        A[2] += (FAx / mA) * dt; A[3] += (FAy / mA) * dt; B[2] += (FBx / mB) * dt; B[3] += (FBy / mB) * dt;
        wA += ((armA * uA[0]) * FAy - (armA * uA[1]) * FAx + TA) / IA * dt;
        wB += ((armB * uB[0]) * FBy - (armB * uB[1]) * FBx + TB) / IB * dt;
      }
      A[0] += A[2] * dt; A[1] += A[3] * dt; B[0] += B[2] * dt; B[1] += B[3] * dt; thA += wA * dt; thB += wB * dt; t += dt; i++;
    }
    return { captured: false, bounces: bounces, time: t, dist: minD, angle: 0, speed: 0, minDist: minD, path: path, reason: 'does not capture within ' + tmax + ' s' };
  }

  /** The magnet strengths (the game's slider, 0..200 % in steps of 5) that capture in the given state: { good: [...], best } (best = the capture with the lowest relative speed). */
  function tweakRange(a, vA, vB, opts) {
    const good = []; let best = null;
    for (let tw = 5; tw <= 200; tw += 5) {
      const r = simulate(a, vA, vB, Object.assign({}, opts, { tweak: tw }));
      if (r.captured) { good.push(tw); if (!best || r.speed < best.speed) best = { tweak: tw, speed: r.speed, time: r.time }; }
    }
    return { good: good, best: best };
  }


  /**
   * The magnet strength (the slider, 0 to 200 % in steps of 5) and the closing speed that capture most surely: every pair is flown against a spread of the errors a pilot makes
   * (sideways offsets and angles about `lateral` and `angle`, both signs) and scored by how many of them capture, then by the time to capture. opts: lateral (m, 0.3), angle (deg, 5),
   * speeds (list of closing speeds in m/s, default 0.05 to 0.6), plus whatever `simulate` takes (spinA ...). Returns { best: { tweak, closing, share, time }, rows (best first),
   * bySpeed: the best strength at each speed, tweakOnly: the best strength at the closing speed in opts.closing (the pilot's own) }.
   */
  function optimize(a, vA, vB, opts) {
    opts = opts || {};
    const L = opts.lateral === undefined ? 0.3 : opts.lateral, An = opts.angle === undefined ? 5 : opts.angle;
    const errs = [[0, 0], [L, 0], [-L, 0], [0, An], [0, -An], [L, An], [-L, -An]];
    const speeds = opts.speeds || [0.05, 0.1, 0.15, 0.2, 0.3, 0.4, 0.6];
    const base = Object.assign({}, opts); delete base.speeds;
    const rate = (tw, v) => { let ok = 0, tsum = 0; for (const e of errs) { const r = simulate(a, vA, vB, Object.assign({}, base, { tweak: tw, closing: v, lateral: Math.abs(e[0]), angle: e[1] * (e[0] < 0 ? -1 : 1) })); if (r.captured) { ok++; tsum += r.time; } } return { share: ok / errs.length, time: ok ? tsum / ok : Infinity }; };
    const res = Opt.search((x) => { const r = rate(x.tweak, x.closing); return { score: (1 - r.share) * 1000 + (isFinite(r.time) ? r.time : 500), share: r.share, time: r.time }; },
      [{ name: 'tweak', lo: 0, hi: 200, step: 5 }, { name: 'closing', lo: speeds[0], hi: speeds[speeds.length - 1], step: 0.05 }], { budget: 150, keep: 8, maxEval: 400 });
    const rows = res.top.map((t) => ({ tweak: t.x.tweak, closing: t.x.closing, share: t.info.share, time: t.info.time }));
    const bySpeed = speeds.map((v) => { let best = null; for (let tw = 5; tw <= 200; tw += 15) { const r = rate(tw, v); if (!best || r.share > best.share || (r.share === best.share && r.time < best.time)) best = { tweak: tw, closing: v, share: r.share, time: r.time }; } return best; });
    return { best: rows[0] || null, rows: rows, bySpeed: bySpeed, errors: errs.length, evals: res.evals };
  }

  return { grappleSpec: grappleSpec, grapple: grapple, optimize: optimize, spec: spec, ports: ports, compatible: compatible, pull: pull, turn: turn, contact: contact, tolerances: tolerances, approach: approach, body: body, simulate: simulate, tweakRange: tweakRange, DEFAULTS: DEFAULTS };
});
