// SPDX-License-Identifier: AGPL-3.0-or-later
/* Servos of a craft (KSPRobotics): hinges, pistons and rotation servos of Breaking Ground. Pure logic, no DOM access.
 *
 * Read with tools/ildump from Expansions.Serenity (docs/RESEARCH.md section 14); values from the part files (js/flight-data.js, `servo`) and from the servo's module in the craft file.
 *  - The axis: the part file's `mainAxis` (X, X-, Y, Y-, Z, Z-; the game's default is Z) in the part's own frame, turned by the part's rotation in the craft file. The craft file stores
 *    the servo transform as `servoTransformRotation` = AngleAxis(targetAngle, mainAxis): in the stock craft and saves checked here (one hinge about X, three rotors about Y) the axis
 *    of that quaternion is exactly the part file's mainAxis. The pivot is the part's origin (`servoTransformPosition` is 0,0,0).
 *  - The moving side: the parts on the servo's `servoAttachNodes` node and everything hanging on them, never going back through the servo.
 *  - The motor: motorOutput = maxMotorOutput x servoMotorSize/100 x servoMotorLimit/100 (kN m for hinges and rotation servos, kN for pistons). The joint drive the game sets on its
 *    ConfigurableJoint: spring = motorOutput x 100 (per radian or per metre), damper = 20 x maxMotorOutput x servoMotorSize/100 x damping/100 (hingeDamping or pistonDamping, 100 by
 *    default, 0 to 200), maximum force = motorOutput. Each physics step the drive's target moves toward the commanded value by traverseVelocity x dt (MoveTowards, a constant rate),
 *    and the joint pulls the load after it.
 *  - Electric charge while moving: baseResourceConsumptionRate x motorOutput x (velocity / referenceConsumptionVelocity); mass of the motor motorizedMassPerKN x driveUnit.
 * `check` gives, per servo, the torque (or force) gravity puts on it over its travel with the craft upright and in the worst attitude, whether the motor holds it, and a simulated
 * sweep with the load (`move`): a spring-damper drive with the force limit, the load's inertia about the axis and gravity. Not modelled: the joint's own flexing (the parts are rigid
 * here), connectedMassScale, aerodynamic loads on the moving parts, and the angular limits' soft springs.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./flight-data.js'), require('./aero.js'), require('./optimize.js'));
  else root.KSPRobotics = factory(root.KSPFlightData, root.KSPAero, root.KSPOptimize);
})(typeof self !== 'undefined' ? self : this, function (FD, A, Opt) {
  'use strict';

  const KIND = { hinge: 'Hinge', piston: 'Piston', rotation: 'Rotation servo' };
  const AXV = { X: [1, 0, 0], 'X-': [-1, 0, 0], Y: [0, 1, 0], 'Y-': [0, -1, 0], Z: [0, 0, 1], 'Z-': [0, 0, -1] };
  const RAD = Math.PI / 180;
  const num = (v, d) => { const n = parseFloat(v); return isFinite(n) ? n : d; };
  const pair = (v) => { const m = /\(?\s*(-?[\d.eE+-]+)\s*,\s*(-?[\d.eE+-]+)\s*\)?/.exec(String(v || '')); return m ? [parseFloat(m[1]), parseFloat(m[2])] : null; };
  const rotAbout = (v, axis, deg) => {
    const t = deg * RAD, c = Math.cos(t), s = Math.sin(t);
    return A.add(A.add(A.mul(v, c), A.mul(A.cross(axis, v), s)), A.mul(axis, A.dot(axis, v) * (1 - c)));
  };

  /** The drive the game sets on a servo's joint: { K (kN m/rad or kN/m), C (kN m s/rad or kN s/m), T (the force limit, kN m or kN) }. */
  function drive(s, mod) {
    const size = num(mod && mod.servoMotorSize, 100) * 0.01, limit = num(mod && mod.servoMotorLimit, 100) * 0.01;
    const damp = num(mod && (s.kind === 'piston' ? mod.pistonDamping : mod.hingeDamping), 100) * 0.01;
    const out = s.motor * size * limit;
    return { K: out * 100, C: 20 * s.motor * size * damp, T: out, size: size, limit: limit, damping: damp };
  }

  /**
   * Move one servo with its load from `from` to `to` (degrees, or metres for a piston). row: one row of `check` (it carries the drive, the load's inertia or mass and the gravity
   * geometry). The target of the drive moves at `rate` (deg/s or m/s; the top rate by default); the joint follows with the spring, damper and force limit. Returns
   * { reached (within half a degree or 5 mm), settled, time, peak (largest drive torque or force), sag (target minus where it rests), stalled, overshoot, path }.
   */
  function move(row, from, to, opts) {
    opts = opts || {};
    const rate = opts.rate || row.vmax || 1, d = row.drive, linear = row.kind === 'piston';
    const sc = linear ? 1 : RAD;                                           // the drive works in radians or metres
    const mass = linear ? Math.max(row.movingMass, 1e-3) : Math.max(row.inertia, 1e-3);
    const wn = Math.sqrt(Math.max(d.K, 1e-9) / mass);
    const dt = Math.min(0.005, Math.max(2e-5, 0.1 / wn));
    const tmax = opts.tmax || 120, tol = linear ? 0.005 : 0.5;
    let x = from, w = 0, tgt = from, t = 0, peak = 0, over = 0, i = 0;                // w: rad/s or m/s
    const dir = Math.sign(to - from) || 1;
    const path = [];
    while (t < tmax) {
      const step = rate * dt;
      tgt = Math.abs(to - tgt) <= step ? to : tgt + dir * step;
      const Ts = d.K * (tgt - x) * sc, gr = row.gravityAt(x);
      // the damper is taken implicitly (stable for any step), the force limit clamps the drive
      let w2 = (w + dt * (Ts + gr) / mass) / (1 + dt * d.C / mass);
      let T = Ts - d.C * w2;
      if (T > d.T || T < -d.T) { T = T > 0 ? d.T : -d.T; w2 = w + dt * (T + gr) / mass; }
      peak = Math.max(peak, Math.abs(T));
      w = w2; x += (w / sc) * dt; t += dt; i++;
      over = Math.max(over, dir * (x - to));
      if (path.length < 300 && i % Math.max(1, Math.round(0.05 / dt)) === 0) path.push([t, x]);
      // at rest: the spring leaves a sag under a steady load (a drive with no integral term); at the force limit it cannot hold or lift
      if (tgt === to && Math.abs(w) < (linear ? 0.01 : 0.0087)) {
        const xeq = to + gr / (d.K * sc), atLimit = Math.abs(T) >= d.T * 0.999;
        if (atLimit && Math.abs(T + gr) < 1e-3 * Math.max(1, d.T) && Math.abs(to - x) > tol * 4) return { reached: false, settled: true, time: t, peak: peak, sag: to - x, stalled: true, overshoot: Math.max(0, over), path: path };
        if (Math.abs(x - xeq) < tol * 0.5) return { reached: Math.abs(to - x) < tol, settled: true, time: t, peak: peak, sag: to - x, stalled: false, overshoot: Math.max(0, over), path: path };
      }
    }
    return { reached: false, settled: false, time: t, peak: peak, sag: to - x, stalled: true, overshoot: Math.max(0, over), position: x, path: path };
  }

  /** Servos of a craft with the load each carries. model = Aero.build(craft); body = { gm, radius }; opts: fuel (0..1), down (unit vector, which way gravity pulls in the craft's axes; default: down for a craft sitting upright). */
  function check(craft, model, body, opts) {
    opts = opts || {};
    const g = body.gm / (body.radius * body.radius);
    const frac = opts.fuel === undefined ? model.fuel : opts.fuel;
    const down = A.unit(opts.down || A.mul(model.u || [0, 1, 0], -1));
    const byIdx = new Map(model.parts.map((e) => [e.i, e]));
    const massOf = (e) => { let m = Math.max(0, e.dry); for (const k of Object.keys(e.res)) m += e.res[k] * (model.burn && model.burn.has(k) ? frac : 1); return m; };      // an empty external seat comes out slightly negative from the crew rule: floor at 0
    const adj = craft.parts.map(() => new Set());
    craft.parts.forEach((p, i) => { for (const c of p.links || []) { adj[i].add(c); adj[c].add(i); } if (p.parent >= 0) { adj[i].add(p.parent); adj[p.parent].add(i); } });
    const rows = [];
    craft.parts.forEach((p, i) => {
      const fd = p.db && FD.parts[p.db.id];
      if (!fd || !fd.servo) return;
      const s = fd.servo[0];
      const e = byIdx.get(i);
      if (!e) return;
      const mod = (p.extra || []).find((x) => /^ModuleRobotic(ServoHinge|ServoPiston|RotationServo)$/.test(x.name)) || {};
      // the moving side: the parts on the servo's top node(s), and everything hanging on them, never going back through the servo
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
      const arm = A.sub(com, e.pos);
      const axisName = s.axis || 'Z';
      const axisW = A.unit(A.rot(e.q, AXV[axisName] || AXV.Z));
      const weight = m * g;                                                     // kN
      const F = A.mul(down, weight);
      const along = A.dot(arm, axisW), perpV = A.sub(arm, A.mul(axisW, along)), perp = A.len ? A.len(perpV) : Math.hypot(perpV[0], perpV[1], perpV[2]);
      const soft = (s.kind === 'piston' ? pair(mod.softMinMaxExtension) : pair(mod.softMinMaxAngles)) || (s.soft && s.soft.length > 1 ? s.soft : null) || (s.hard && s.hard.length > 1 ? s.hard : [0, 0]);
      const cur = num(s.kind === 'piston' ? mod.targetExtension : mod.targetAngle, soft[0]);   // where the craft was saved
      const vmax = num(mod.traverseVelocity, s.tv && s.tv.length > 1 ? s.tv[1] : 0), vmin = s.tv && s.tv.length ? s.tv[0] : 0;
      // gravity's pull along the axis (kN m for turning servos, kN for a piston) with the servo at x, the craft having been saved at cur
      let gravityAt, load = 0, loadWorst = 0, unit = 'kN m', peakAt = cur;
      if (s.kind === 'piston') {
        const f = A.dot(F, axisW);
        gravityAt = () => f;
        load = Math.abs(f); loadWorst = weight; unit = 'kN';
      } else {
        gravityAt = (x) => A.dot(axisW, A.cross(rotAbout(arm, axisW, x - cur), F));
        for (let a = soft[0]; a <= soft[1] + 1e-9; a += Math.max(0.5, (soft[1] - soft[0]) / 360)) { const tq = Math.abs(gravityAt(a)); if (tq > load) { load = tq; peakAt = a; } }
        loadWorst = weight * perp;
      }
      // inertia about the axis (turning servos) and the mass (piston)
      let inertia = 0;
      for (const j of seen) { const q = byIdx.get(j); if (!q) continue; const rr = A.sub(q.com, e.pos), a = A.dot(rr, axisW); const pv = Math.hypot(rr[0] - a * axisW[0], rr[1] - a * axisW[1], rr[2] - a * axisW[2]); inertia += massOf(q) * (pv * pv + 0.1); }
      const dr = drive(s, mod);
      const range = soft[1] - soft[0];
      const power = s.base * dr.T * (vmax / (s.ref || vmax || 1));                // charge/s moving at the top rate
      const row = {
        i: i, id: p.name, kind: s.kind, label: KIND[s.kind], axis: axisName, axisCraft: axisW, motor: dr.T, motorFull: s.motor, load: load, loadWorst: loadWorst, unit: unit, peakAt: peakAt,
        margin: dr.T > 0 ? dr.T / Math.max(1e-9, load) : null, marginWorst: dr.T > 0 ? dr.T / Math.max(1e-9, loadWorst) : null, holds: load <= dr.T, holdsWorst: loadWorst <= dr.T,
        movingMass: m, lever: perp, arm: arm, parts: seen.size, vmax: vmax, vmin: vmin, vlimit: s.tv && s.tv.length > 1 ? s.tv[1] : vmax, range: range, soft: soft, current: cur, drive: dr, inertia: inertia, gravityAt: gravityAt,
        traverseTime: vmax > 0 ? range / vmax : null, ec: power, ecTooltip: s.base * s.motor * (dr.size) / (s.eff || 0.75), driveMass: s.perKN * s.motor, damping: dr.damping,
      };
      // a sweep end to end with the load, both ways
      if (range > 0 && vmax > 0) { row.up = move(row, soft[0], soft[1]); row.back = move(row, soft[1], soft[0]); row.sweepTime = Math.max(row.up.time, row.back.time); row.sweepOk = row.up.settled && row.back.settled && !row.up.stalled && !row.back.stalled; row.sag = Math.max(Math.abs(row.up.sag), Math.abs(row.back.sag)); }
      rows.push(row);
    });
    return { ok: true, g: g, down: down, rows: rows };
  }


  /** The slider ranges of the game's servo modules (read with the field attributes): traverse velocity 1 to 180 (deg/s or m/s, within the part's own limits), motor limit 0 to 100 %, damping 0 to 200 %. */
  const SLIDERS = { limit: { name: 'limit', lo: 5, hi: 100, step: 5, label: 'Motor limit %' }, damping: { name: 'damping', lo: 0, hi: 200, step: 10, label: 'Damping %' } };

  /**
   * The servo settings that do a move best. row: one row of `check`; from, to in the row's unit. opts: objective 'fast' (least time, default) or 'frugal' (the weakest motor that still
   * makes `maxTime` s), maxOvershoot (deg, or m for a piston: 1 deg / 1 cm), tol (how close the load must come: 1 deg / 1 cm), maxTime (s, 10).
   * Searches the traverse velocity, the motor limit and the damping; a setting that stalls, sags beyond `tol` or overshoots is not allowed. Returns { best: { rate, limit, damping,
   * time, overshoot, sag, ok }, saved (the same for the settings in the craft), rows }.
   */
  function optimize(row, from, to, opts) {
    opts = opts || {};
    const linear = row.kind === 'piston';
    const maxOver = opts.maxOvershoot === undefined ? (linear ? 0.01 : 1) : opts.maxOvershoot, tol = opts.tol === undefined ? (linear ? 0.01 : 1) : opts.tol, maxTime = opts.maxTime || 10;
    const d0 = row.drive, base = d0.size * d0.limit > 0 ? d0.T / (d0.size * d0.limit) : row.motorFull;      // motor output at full limit and size 1
    const mk = (limit, damping) => { const out = base * d0.size * (limit / 100); return Object.assign({}, d0, { K: out * 100, C: 20 * base * d0.size * (damping / 100), T: out, limit: limit / 100, damping: damping / 100 }); };
    const run = (rate, limit, damping) => { const r = move(Object.assign({}, row, { drive: mk(limit, damping) }), from, to, { rate: rate, tmax: Math.max(maxTime * 3, 30) }); r.ok = r.reached && !r.stalled && r.overshoot <= maxOver && Math.abs(r.sag) <= tol; return r; };
    const hi = Math.max(row.vlimit || row.vmax || 1, 1), lo = Math.max(1, row.vmin || 1);
    const dims = [{ name: 'rate', lo: Math.min(lo, hi), hi: linear ? hi : Math.min(180, hi), step: linear ? Math.max(0.05, hi / 40) : 1 }, SLIDERS.limit, SLIDERS.damping];
    const frugal = opts.objective === 'frugal';
    const res = Opt.search((x) => {
      const r = run(x.rate, x.limit, x.damping);
      if (!r.ok) return { score: Infinity, r: r };
      if (frugal) return { score: r.time <= maxTime ? x.limit + r.time * 1e-3 : Infinity, r: r };
      return { score: r.time + x.limit * 1e-4, r: r };
    }, dims, { budget: 300, keep: 6, maxEval: 900 });
    const rows = res.top.map((t) => ({ rate: t.x.rate, limit: t.x.limit, damping: t.x.damping, time: t.info.r.time, overshoot: t.info.r.overshoot, sag: t.info.r.sag, peak: t.info.r.peak }));
    const sv = move(row, from, to, { tmax: Math.max(maxTime * 3, 30) });
    return { best: rows[0] || null, rows: rows, saved: { rate: row.vmax, limit: Math.round(d0.limit * 100), damping: Math.round(d0.damping * 100), time: sv.time, overshoot: sv.overshoot, sag: sv.sag, ok: sv.reached && !sv.stalled }, evals: res.evals };
  }

  return { optimize: optimize, SLIDERS: SLIDERS, check: check, move: move, drive: drive, AXV: AXV };
});
