// SPDX-License-Identifier: AGPL-3.0-or-later
/* Wheels, suspension, steering and brakes of a craft (KSPChassis). Pure logic, no DOM access.
 *
 * Read from the game with tools/ildump (ModuleWheelSuspension, ModuleWheelSteering, ModuleWheelBrakes, VPWheelCollider; docs/RESEARCH.md section 14):
 *  - Suspension. The spring rate the game gives each wheel is springTweakable x springRatio x (the weight the wheel carries) in kN per metre (it was read as the weight of the
 *    mass the wheel collider reports as sprung on it: the statics of rover.js give the same share), at most springClampMax (5000 kN/m, rising to 10000 for vessels above 50 t);
 *    the damper is damperTweakable x sqrt(clamp(spring x damperRatio x damperFudge, 0.01, clampMax)) with damperFudge = lerp(1, 15, 10..100 on vessel mass x compression);
 *    on a world above 1.5 g (adjustForHighGee) the spring is x3 and the damper x1.2. The part file gives springRatio, damperRatio, suspensionDistance (the travel) and maximumLoad.
 *    Not read: how Unity's wheel collider applies the target position (so the ride height is the static sag W / k below fully extended), and the automatic setting of the two
 *    tweakables (autoSpringDamper), which this takes as 1 unless told otherwise.
 *  - Steering. steeringRange (deg) at the wheel; with autoSteeringAdjust the angle allowed falls with the speed of the wheel along the ground by steeringMaxAngleCurve (a share
 *    of the range); the wheels turn about a common centre on the line of the wheels that do not steer (Ackermann): radius = wheelbase / tan(angle).
 *  - Brakes. A wheel's brake torque is maxBrakeTorque x brakeTweakable / 100 (the slider, 50% unless changed) times the brake input.
 * Everything else (tyre forces beyond the friction peak the part file gives, the wheel's own mass, tipping dynamics) is simplified: see the notes in each function.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rover.js'), require('./craft.js'), require('./optimize.js'));
  else root.KSPChassis = factory(root.KSPRover, root.KSPCraft, root.KSPOptimize);
})(typeof self !== 'undefined' ? self : this, function (Rover, Craft, Opt) {
  'use strict';

  const G0 = 9.80665, DEG = Math.PI / 180;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const lerp = (a, b, t) => a + (b - a) * clamp(t, 0, 1);
  const inv = (a, b, x) => (b === a ? 0 : clamp((x - a) / (b - a), 0, 1));
  const curveAt = (k, x) => { if (!k || !k.length) return 1; if (x <= k[0][0]) return k[0][1]; for (let i = 1; i < k.length; i++) if (x <= k[i][0]) return k[i - 1][1] + ((k[i][1] - k[i - 1][1]) * (x - k[i - 1][0])) / (k[i][0] - k[i - 1][0] || 1); return k[k.length - 1][1]; };

  /**
   * Spring and damper of one wheel under a load. sus: the part's `susp` record; load (kN) = the weight on this wheel; g (m/s2); mass (t) of the whole vessel; opts: springTweak, damperTweak (1).
   * Returns { k (kN/m), c (kN s/m), sag (m, static compression), travel, sagShare, sprung (t), wn (rad/s), fn (Hz), zeta (damping ratio), overload (load above maximumLoad), highG }.
   */
  function suspension(sus, load, g, mass, opts) {
    opts = opts || {};
    const gee = g / G0, highG = gee > 1.5;
    const clampMax = lerp(5000, 10000, inv(50, 200, mass));
    const sprung = load / g;
    let k = (opts.springTweakAll || opts.springTweak || 1) * sus.spring * load;
    k = clamp(k, 0.01, clampMax);
    const travel = sus.dist || sus.maxTravel || 0.2;
    const sag0 = k > 0 ? load / k : travel;
    const fudge = lerp(1, 15, inv(10, 100, mass * clamp(sag0 / travel, 0, 1)));
    let c = Math.sqrt(clamp(k * (sus.damper === undefined ? 1 : sus.damper) * fudge, 0.01, clampMax)) * (opts.damperTweakAll || opts.damperTweak || 1);
    if (highG) { k *= 3; c *= 1.2; }
    k = Math.max(0.1, Math.round(k * 10) / 10); c = Math.max(0.1, Math.round(c * 10) / 10);
    const sag = load / k, wn = Math.sqrt(k / Math.max(sprung, 1e-6)), zeta = c / (2 * Math.sqrt(k * Math.max(sprung, 1e-6)));
    return { k: k, c: c, sag: sag, travel: travel, sagShare: sag / travel, sprung: sprung, wn: wn, fn: wn / (2 * Math.PI), zeta: zeta, overload: sus.maxLoad ? load / sus.maxLoad : null, highG: highG, bottomsAtRest: sag >= travel };
  }

  /**
   * The wheel hits a step of height h at speed v: the chassis over this wheel (sprung mass of the wheel) on its spring and damper, the ground rising h in the time the wheel takes to roll
   * up it (sqrt(2 R h) / v). Returns { peak (largest compression added to the static sag, m), total (with the sag), travel, bottoms (total beyond the travel), topsOut (the wheel
   * leaves the ground: it extends past full travel), accel (largest vertical acceleration of the chassis, in g) }.
   */
  function bump(s, radius, h, v, g) {
    const T = Math.max(0.01, Math.sqrt(2 * Math.max(radius, 0.05) * h) / Math.max(v, 0.1));
    const m = Math.max(s.sprung, 1e-6), dt = Math.min(0.0005, T / 200);
    let x = 0, w = 0, peak = 0, low = 0, aMax = 0;
    const zg = (t) => { const q = clamp(t / T, 0, 1); return h * q * q * (3 - 2 * q); };          // smooth step
    const zg2 = (t) => { const q = t / T; return q < 0 || q > 1 ? 0 : (h * (6 - 12 * q)) / (T * T); };
    for (let t = 0; t < 4; t += dt) {
      const a = zg2(t) - (s.k * x + s.c * w) / m;
      w += a * dt; x += w * dt;
      peak = Math.max(peak, x); low = Math.min(low, x);
      aMax = Math.max(aMax, Math.abs((s.k * x + s.c * w) / m));
    }
    return { peak: peak, total: s.sag + peak, travel: s.travel, bottoms: s.sag + peak > s.travel, topsOut: s.sag + low < 0, accel: aMax / g };
  }

  /**
   * Touchdown on this wheel at a sink speed vs (m/s): the wheel starts at full extension, the wings carry `lift` (0..1) of the weight, the rest and the sink speed compress the spring.
   * Returns { peak (compression, m), travel, bottoms, force (largest spring plus damper force, kN), load (that over the static load), time (s to the peak) }.
   */
  function touchdown(s, load, vs, g, lift) {
    const m = Math.max(s.sprung, 1e-6), dt = 0.0005, net = (1 - (lift === undefined ? 1 : lift)) * load;
    let x = 0, w = vs, peak = 0, force = 0, tp = 0;
    for (let t = 0; t < 4; t += dt) {
      const f = s.k * x + s.c * Math.max(w, -1e9);
      const a = (net - Math.max(0, f)) / m;
      w += a * dt; x += w * dt;
      if (x > peak) { peak = x; tp = t; }
      force = Math.max(force, Math.max(0, f));
      if (x < 0) break;
    }
    return { peak: peak, travel: s.travel, bottoms: peak > s.travel, force: force, load: load > 0 ? force / load : 0, time: tp };
  }

  /** The steering angle (deg) a wheel is allowed at a speed v (m/s along the ground). st: the part's `steer` record; angle = steeringRange x the curve when autoSteeringAdjust is on. */
  function steerLimit(st, v) {
    const range = st.range || 30;
    return st.auto === false || !st.maxAngle ? range : range * clamp(curveAt(st.maxAngle, v), 0, 1);
  }

  /** Brake force of the wheels (kN) at most: each wheel's torque (maxBrakeTorque x slider) over its radius, or what its grip holds (friction x load). pct = the brake slider; by default each wheel's own saved slider (50% unless the craft says otherwise). */
  function brakeForce(rows, pct) {
    return rows.reduce((a, w) => a + (w.brake ? Math.min((w.brake.torque * ((pct === undefined || pct === null ? w.brake.slider : pct) / 100)) / w.r, w.mu * w.load) : 0), 0);
  }

  /**
   * Everything about the wheels of a craft on a body. body = { gm, radius }; opts: slope (deg, 0), springTweak, damperTweak, brake (% slider, 50), forward/up (craft axes as for Rover.vehicle).
   * Returns { ok, reason?, wheels: [{ name, r, mu, load, steer, brake, susp, motor }], mass, g, W, wheelbase, track, cgHeight, steered, fixed, turn(v), turnTable, brake(v, slope),
   *   bump(h, v), touchdown(vs) , tip }.
   */
  function analyse(craft, body, opts) {
    opts = opts || {};
    const g = opts.g || body.gm / (body.radius * body.radius);
    const wp = Rover.wheelPoints(craft, opts);
    if (wp.pts.length < 1) return { ok: false, reason: 'No wheels in this craft.' };
    const mass = Craft.summarize(craft).mass, W = mass * g;
    let loads = null;
    try { const fn = Rover.wheelLoads(craft, W, opts); loads = fn ? fn(opts.slope || 0) : null; } catch (e) { loads = null; }
    if (!loads || loads.length !== wp.pts.length) loads = wp.pts.map(() => W / wp.pts.length);
    const num = (v, d) => { const x = parseFloat(v); return isFinite(x) ? x : d; };
    const wheels = wp.pts.map((q, k) => {
      const ex = (name) => (q.p.extra || []).find((m) => m.name === name) || {};
      const stM = ex('ModuleWheelSteering'), brM = ex('ModuleWheelBrakes'), suM = ex('ModuleWheelSuspension');
      const st = q.fd.steer && q.fd.steer[0], br = q.fd.brake && q.fd.brake[0], sus = q.fd.susp && q.fd.susp[0];
      const enabled = !!st && !/false/i.test(String(stM.steeringEnabled === undefined ? 'True' : stM.steeringEnabled));
      const load = loads[k] > 1e-6 ? loads[k] : W / wp.pts.length;                                   // a wheel the statics leave unloaded (craft hanging, centre of mass outside the wheels) is given an equal share
      const row = { i: q.i, name: q.p.name, id: q.p.db && q.p.db.id, r: q.base.radius, mu: q.base.peak || 1.5, load: load, x: q.x, y: q.y, steer: enabled ? st : null, steerOff: !!st && !enabled, invert: /true/i.test(String(stM.steeringInvert || '')),
        brake: br ? Object.assign({ slider: num(brM.brakeTweakable, 50) }, br) : null, motor: !!q.motor, susp: null, hub: q.hub };
      if (sus) row.susp = suspension(sus, load, g, mass, { springTweak: num(suM.springTweakable, 1) || 1, damperTweak: num(suM.damperTweakable, 1) || 1, springTweakAll: opts.springTweak, damperTweakAll: opts.damperTweak });
      row.sus = sus || null;
      return row;
    });
    const xs = wheels.map((w) => w.x), ys = wheels.map((w) => w.y);
    const steered = wheels.filter((w) => w.steer), fixed = wheels.filter((w) => !w.steer);
    let tip = null;
    try { tip = Rover.tipping(craft, opts); } catch (e) { tip = null; }
    const hcg = tip && tip.ok ? tip.height : null;
    const track = Math.max(...ys) - Math.min(...ys);
    const out = { ok: true, wheels: wheels, mass: mass, g: g, W: W, track: track, cgHeight: hcg, tip: tip, steered: steered.length, fixed: fixed.length };
    // steering: Ackermann about the line of the wheels that do not steer (the centre of mass when every wheel steers)
    if (steered.length) {
      const mean = (a) => a.reduce((t, w) => t + w.x, 0) / a.length;
      const cmx = wheels.reduce((t, w) => t + w.x * w.load, 0) / Math.max(1e-9, wheels.reduce((t, w) => t + w.load, 0));
      // wheels that do not steer set the line the turn is about; when every wheel steers, the turn is about the middle of the wheels (front and rear turn opposite ways)
      let L;
      if (fixed.length) L = Math.abs(mean(steered) - mean(fixed));
      else { const sx = steered.map((w) => w.x); L = (Math.max(...sx) - Math.min(...sx)) / 2; if (L < 0.05) L = Math.abs(mean(steered) - cmx); }
      L = Math.max(0.05, L);
      out.wheelbase = L; out.allSteer = !fixed.length;
      out.steerNote = !fixed.length ? 'Every wheel steers: the turn is taken about the middle of the wheels with the front and the rear turning opposite ways (set "invert steering" on one end; if both ends turn the same way the craft crabs instead).' : '';
      const mu = Math.min(...wheels.map((w) => w.mu));
      const aLim = Math.min(mu * g * 0.9, hcg && track > 0 ? (g * (track / 2)) / hcg : Infinity);        // sideways grip, and the roll-over limit (static: track / 2 over the height of the centre of mass)
      out.turnLimit = aLim;
      out.turn = (v) => {
        const d = Math.max(...steered.map((w) => steerLimit(w.steer, v)));
        const R = d > 0.01 ? L / Math.tan(d * DEG) : Infinity;
        return { angle: d, radius: R, outer: R + track / 2, lateral: R > 0 && isFinite(R) ? (v * v) / R : 0, ok: !isFinite(R) ? true : (v * v) / R <= aLim };
      };
      out.turnTable = [0.5, 2, 3, 5, 7.5, 10, 15, 20, 30].map((v) => Object.assign({ v: v }, out.turn(v)));
      let vSafe = 0; for (let v = 0.5; v <= 60; v += 0.25) { if (out.turn(v).ok) vSafe = v; else break; }
      out.fullLockSpeed = vSafe;                                                                            // fastest speed at which the full angle the game allows is still within grip and roll-over
      out.minRadius = out.turn(0.5).radius;
    }
    // brakes
    out.braking = (v, slope, pct) => {
      const F = brakeForce(wheels, pct === undefined ? opts.brake : pct), th = (slope || 0) * DEG;
      const aGrip = wheels.reduce((t, w) => t + (w.brake ? w.mu * w.load : 0), 0) / Math.max(mass, 1e-9);
      const aBrake = F / Math.max(mass, 1e-9);
      const dec = Math.max(1e-3, Math.min(aBrake, aGrip * Math.cos(th)) - g * Math.sin(th));           // slope = the downhill angle: the pull of gravity along the slope adds to or takes from the stop
      return { force: F, decel: dec, distance: (v * v) / (2 * dec), time: v / dec, gripLimited: aGrip * Math.cos(th) <= aBrake };
    };
    out.hasBrakes = wheels.some((w) => w.brake);
    // suspension events, for the wheel with the highest load share (the worst case)
    out.bump = (h, v) => wheels.filter((w) => w.susp).map((w) => Object.assign({ name: w.name }, bump(w.susp, w.r, h, v, g)));
    out.touchdown = (vs, lift) => wheels.filter((w) => w.susp).map((w) => Object.assign({ name: w.name }, touchdown(w.susp, w.load, vs, g, lift)));
    return out;
  }


  // ---- best settings --------------------------------------------------------------------------------------------------------------
  /** Slider ranges of the game (read with the field attributes of the part modules). */
  const SLIDERS = {
    spring: { lo: 0.05, hi: 3, step: 0.05, name: 'spring', label: 'Spring strength' },
    damper: { lo: 0.05, hi: 2, step: 0.05, name: 'damper', label: 'Damper strength' },
    brake: { lo: 0, hi: 200, step: 5, name: 'brake', label: 'Brake strength %' },
  };

  /**
   * The slider settings that suit a use, worked out from an `analyse` result `an`. Each part is only given when the craft has what it needs.
   *   sc: bumpH (m, 0.3), bumpV (m/s, 5): the step the ride is tuned for; sink (m/s), lift (0..1): a touchdown (gear on a plane); brakeV (m/s), slope (deg downhill); turnV (m/s).
   * Returns { ride, touchdown, brake, steer } where
   *   ride: { spring, damper, accel (g, worst wheel), zeta, bottoms, was: the same for the sliders as saved, top: other good pairs },
   *   touchdown: { spring, damper, peakForce (over the weight), bottoms }, brake: { slider, distance, decel, gripLimited, tipLimit, was },
   *   steer: { angle (deg to set the steering limiter to), curveAngle (what the game's own curve allows at that speed), lateral (m/s2 at that angle), limitedBy }.
   */
  function optimize(an, sc) {
    sc = sc || {};
    const out = {};
    const g = an.g, mass = an.mass, wheels = an.wheels.filter((w) => w.sus);
    const sus = (w, sp, dp) => suspension(w.sus, w.load, g, mass, { springTweakAll: sp, damperTweakAll: dp });
    const saved = (w) => w.susp;
    if (wheels.length) {
      const h = sc.bumpH === undefined ? 0.3 : sc.bumpH, v = sc.bumpV === undefined ? 5 : sc.bumpV;
      const rate = (sp, dp) => {
        let worst = 0, zeta = 9, bottoms = false, tops = false, sag = 0;
        for (const w of wheels) {
          const s = sp === null ? saved(w) : sus(w, sp, dp), b = bump(s, w.r, h, v, g);
          worst = Math.max(worst, b.accel); zeta = Math.min(zeta, s.zeta); bottoms = bottoms || b.bottoms; tops = tops || b.topsOut; sag = Math.max(sag, s.sagShare);
        }
        return { accel: worst, zeta: zeta, bottoms: bottoms, tops: tops, sag: sag };
      };
      // a good ride: the least shock to the chassis, no bottoming out, the wheel stays down, the damping near critical for the sprung mass, the weight not sitting on the stops
      const score = (r) => r.accel + (r.bottoms ? 100 : 0) + (r.tops ? 8 : 0) + Math.max(0, 0.35 - r.zeta) * 20 + Math.max(0, r.zeta - 1.2) * 2 + Math.max(0, r.sag - 0.6) * 30;
      const res = Opt.search((x) => Object.assign({ score: score(rate(x.spring, x.damper)) }, {}), [SLIDERS.spring, SLIDERS.damper], { budget: 600, keep: 6 });
      const was = rate(null);
      if (res.best) { const r = rate(res.best.x.spring, res.best.x.damper); out.ride = { spring: res.best.x.spring, damper: res.best.x.damper, accel: r.accel, zeta: r.zeta, bottoms: r.bottoms, sag: r.sag, was: was, top: res.top.map((t) => ({ spring: t.x.spring, damper: t.x.damper, score: t.score })), bumpH: h, bumpV: v, evals: res.evals }; }
      if (sc.sink !== undefined && sc.sink !== null) {
        const lift = sc.lift === undefined ? 1 : sc.lift;
        const td = (sp, dp) => { let force = 0, bottoms = false; for (const w of wheels) { const t = touchdown(sus(w, sp, dp), w.load, sc.sink, g, lift); force = Math.max(force, t.load); bottoms = bottoms || t.bottoms; } return { force: force, bottoms: bottoms }; };
        const r2 = Opt.search((x) => { const t = td(x.spring, x.damper); return t.force + (t.bottoms ? 100 : 0); }, [SLIDERS.spring, SLIDERS.damper], { budget: 600, keep: 4 });
        if (r2.best) { const t = td(r2.best.x.spring, r2.best.x.damper); out.touchdown = { spring: r2.best.x.spring, damper: r2.best.x.damper, force: t.force, bottoms: t.bottoms, sink: sc.sink }; }
      }
    }
    if (an.hasBrakes) {
      const v = sc.brakeV === undefined ? 10 : sc.brakeV, sl = sc.slope || 0;
      // the craft tips over its front wheels when the stop is harder than g x (distance from the centre of mass to the front wheel) / (height of the centre of mass)
      let tipLimit = null;
      if (an.cgHeight && an.cgHeight > 0) {
        const xs = an.wheels.map((w) => w.x), cmx = an.wheels.reduce((t, w) => t + w.x * w.load, 0) / Math.max(1e-9, an.wheels.reduce((t, w) => t + w.load, 0));
        tipLimit = (g * Math.min(Math.max(...xs) - cmx, cmx - Math.min(...xs))) / an.cgHeight;
      }
      const res = Opt.search((x) => { const b = an.braking(v, sl, x.brake); return b.distance + (tipLimit !== null && b.decel > tipLimit ? 1000 * (b.decel - tipLimit) : 0) + x.brake * 1e-6; }, [SLIDERS.brake], { keep: 4 });
      if (res.best) {
        const b = an.braking(v, sl, res.best.x.brake), w0 = an.braking(v, sl);
        out.brake = { slider: res.best.x.brake, distance: b.distance, decel: b.decel, time: b.time, gripLimited: b.gripLimited, tipLimit: tipLimit, tips: tipLimit !== null && b.decel > tipLimit, was: { distance: w0.distance, decel: w0.decel, gripLimited: w0.gripLimited }, v: v, slope: sl };
      }
    }
    if (an.turn) {
      const v = sc.turnV === undefined ? 5 : sc.turnV, L = an.wheelbase, aLim = an.turnLimit;
      const st = an.wheels.find((w) => w.steer);
      const range = st ? st.steer.range || 30 : 30;
      const byGrip = (Math.atan((L * aLim) / Math.max(v * v, 1e-6)) / DEG);
      const curve = st ? steerLimit(st.steer, v) : range;
      const angle = Math.max(0.05, Math.min(range, byGrip, curve));
      out.steer = { angle: Math.round(angle * 100) / 100, byGrip: byGrip, curveAngle: curve, range: range, radius: L / Math.tan(angle * DEG), lateral: (v * v) / (L / Math.tan(angle * DEG)), limitedBy: angle >= range - 1e-9 ? 'the steering range' : angle >= curve - 1e-9 ? 'the game\'s own speed curve' : 'grip and roll-over', v: v, aLim: aLim };
    }
    return out;
  }

  return { optimize: optimize, SLIDERS: SLIDERS, analyse: analyse, suspension: suspension, bump: bump, touchdown: touchdown, steerLimit: steerLimit, brakeForce: brakeForce };
});
