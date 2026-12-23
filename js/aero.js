// SPDX-License-Identifier: AGPL-3.0-or-later
/* Aircraft and spaceplane performance on paper. Pure logic, no DOM access.
 *
 * It flies a .craft in steady states with the game's own aerodynamic rules (docs/RESEARCH.md, section 10, read from Assembly-CSharp.dll
 * and Physics.cfg with tools/ildump):
 *   - a lifting or control surface gives  lift = q x 0.036 x coef x Cl(|sin AoA|) x Cl_mach(M)  along its normal (q in Pa), and
 *     drag = q x 0.015 x coef x Cd(|sin AoA|) x Cd_mach(M)  against the motion; a control surface keeps (1 - area) of that at its
 *     neutral position and tilts the rest by its deflection;
 *   - every other part has drag cubes (area, drag and depth of its six faces): the area of a face is weighted by how the face meets the
 *     flow (tip, surface and tail curves of the Mach number), a face covered by a neighbour at an attachment node loses that much area,
 *     and the force is q(kPa) x 8 x 0.1 x sum(area x Cd) x a pseudo-Reynolds factor; a part without a lifting module also gives
 *     "body lift" (18 x q x the faces that look into the flow x the body-lift curve);
 *   - a jet's thrust follows the density curve and the Mach curve of its part, scaled by the Isp curve over pressure; the air it needs
 *     (IntakeAir, in units per second) comes from the intakes: (speed along the intake + intakeSpeed) x 0.4 x area x Mach curve x density / 0.005;
 *   - propeller and helicopter blades are control surfaces with an offset velocity point: lift is taken from the blade's own speed.
 * It is a steady-state tool (trim, envelope, climb, range, take-off); it does not fly the craft, so stability in roll and yaw, control
 * response, gear and landing-leg physics, heating and structural limits are not modelled. Where the game keeps a number inside a part model
 * that is not in its files (an intake's facing, an engine's thrust direction, a blade's pitch axis) the module states the assumption it made.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./flight-data.js'), require('./career-data.js'), require('./reentry.js'), require('./data.js'), require('./optimize.js'));
  else root.KSPAero = factory(root.KSPFlightData, root.KSPCareerData, root.KSPReentry, root.KSPData, root.KSPOptimize);
})(typeof self !== 'undefined' ? self : this, function (FD, CD, Re, Data, Opt) {
  'use strict';

  const G0 = 9.80665, GAS = 8.31447, RHO0 = 1.225;
  const P = FD.physics;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const clamp01 = (x) => clamp(x, 0, 1);

  // ---- vectors and quaternions (arrays; the craft's own frame, left-handed like the game's) -------------------------------------
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = (a) => Math.hypot(a[0], a[1], a[2]);
  const unit = (a) => { const l = len(a); return l > 0 ? mul(a, 1 / l) : [0, 0, 0]; };
  /** Rotate v by the unit quaternion q = [x, y, z, w] (what Unity's q * v does). */
  function rot(q, v) {
    const x = q[0], y = q[1], z = q[2], w = q[3];
    const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
    return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
  }
  const rotAbout = (v, axis, deg) => {                         // Rodrigues: v turned by deg about the unit axis
    const t = (deg * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
    return add(add(mul(v, c), mul(cross(axis, v), s)), mul(axis, dot(axis, v) * (1 - c)));
  };
  const AX = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] };

  /** Unity AnimationCurve over keys [t, value, inSlope, outSlope] (cubic Hermite, flat outside). */
  function curve(keys, x) {
    const n = keys.length;
    if (n === 1 || x <= keys[0][0]) return keys[0][1];
    if (x >= keys[n - 1][0]) return keys[n - 1][1];
    let i = 0;
    while (i + 2 < n && x >= keys[i + 1][0]) i++;
    const a = keys[i], b = keys[i + 1], dt = b[0] - a[0], t = (x - a[0]) / dt, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * a[1] + (t3 - 2 * t2 + t) * dt * (a[3] || 0) + (-2 * t3 + 3 * t2) * b[1] + (t3 - t2) * dt * (b[2] || 0);
  }

  // ---- the air ------------------------------------------------------------------------------------------------------------------
  const OXYGEN = { Kerbin: true, Laythe: true };               // atmosphereContainsOxygen: jets only breathe on these two
  /** Air state at an altitude of a body: density, pressure (kPa), temperature, speed of sound, gravity. gm and radius come from the world body. */
  function env(body, alt) {
    const a = Re.air(body.id, alt);
    return { rho: a.density, p: a.pressure, T: a.temperature, sound: a.sound, g: body.gm / Math.pow(body.radius + alt, 2), oxygen: OXYGEN[body.id] === true || (body.oxygen === true), alt: alt, body: body.id };
  }

  // ---- reading a craft ----------------------------------------------------------------------------------------------------------
  const resMasses = (p) => { const o = {}; for (const k of Object.keys(p.res)) { const m = p.res[k][0] * ((CD.resources[k] || {}).density || 0); if (m > 0) o[k] = m; } return o; };
  const KERBAL = 0.094;

  /** The axes a craft flies on: forward and up in the craft's own frame. SPH craft fly along +Z with +Y up; VAB craft along +Y, with up taken from the
   *  wings (the axis their normals share) and signed so the landing gear is below. opts.forward / opts.up (arrays) override. */
  function orientation(craft, opts) {
    opts = opts || {};
    const sz = craft.size;
    const upright = /sph/i.test(craft.type || '') && !opts.forward && Array.isArray(sz) && sz.length === 3 && sz[1] > 1.6 * Math.max(sz[0], sz[2]);     // saved as a plane but built standing on end: it flies along Y
    const sph = /sph/i.test(craft.type || '') && !upright;
    const warn = upright ? 'This craft is saved as an SPH craft but is built standing on end (it is much taller than wide), so it is read as a launch-pad craft that flies along its length.' : null;
    const f = opts.forward ? unit(opts.forward) : sph ? [0, 0, 1] : [0, 1, 0];
    if (opts.up) return { f: f, u: unit(opts.up), warn: warn };
    if (sph) return { f: f, u: [0, 1, 0], warn: warn };
    // wings: sum the (sign-fixed) normals weighted by coefficient
    let n = [0, 0, 0];
    for (const p of craft.parts) {
      const fd = p.db && FD.parts[p.db.id];
      if (!fd || !fd.lift) continue;
      for (const l of fd.lift) if (l.kind !== 'aero' && l.coef > 0.5) {
        let a = rot(p.rot, AX[l.dir || 'Z']);
        a = sub(a, mul(f, dot(a, f)));
        if (len(a) < 0.5) continue;
        n = add(n, mul(unit(a), dot(unit(a), n) < 0 ? -l.coef : l.coef));
      }
    }
    let u = len(n) > 0 ? unit(sub(n, mul(f, dot(n, f)))) : [0, 0, 1];
    let below = 0;
    for (const p of craft.parts) if (p.db && (FD.parts[p.db.id] || {}).wheel) below += dot(p.pos, u);
    if (below > 0) u = mul(u, -1);
    return { f: f, u: u, warn: warn };
  }

  /** Everything the flight maths needs about a craft. opts: fuel (0..1 of the tanks as saved), gear ('up'|'down'), mode ('atmosphere' | 'closed' for multi-mode engines),
   *  forward/up (axes), blade (degrees to override the blades' saved pitch). */
  function build(craft, opts) {
    opts = opts || {};
    const ax = orientation(craft, opts);
    const r = cross(ax.u, ax.f);                                // right-hand side in the craft's frame; only used for signs (roll and yaw are not modelled)
    const fuel = opts.fuel === undefined ? 1 : opts.fuel;
    const parts = [];
    craft.parts.forEach((p, i) => {
      if (!p.db) return;
      const fd = FD.parts[p.db.id] || {};
      const e = { i: i, id: p.name, p: p, fd: fd, pos: p.pos, q: p.rot, dry: p.db.mass - (p.db.crew || 0) * KERBAL + p.modMass + (p.stored ? p.stored.mass : 0), res: resMasses(p) };
      e.com = add(p.pos, fd.com ? rot(p.rot, fd.com) : [0, 0, 0]);
      e.col = add(p.pos, rot(p.rot, fd.col || fd.com || [0, 0, 0]));
      e.cop = add(p.pos, rot(p.rot, fd.cop || fd.com || [0, 0, 0]));
      parts.push(e);
    });
    const byIndex = {};
    parts.forEach((e) => { byIndex[e.i] = e; });
    // faces: area per cube face, with the area an attached neighbour covers at each stack node taken off
    const gearDown = opts.gear === 'down';
    for (const e of parts) {
      const cubes = e.fd.cubes;
      if (e.p.shielded) { e.cube = null; continue; }                  // inside a fairing: the air does not reach it
      if (e.p.fairing && e.p.fairingOn && e.p.fairing.length > 1) {   // a fairing on: its panels are a body of revolution along the part's Y axis (area and drag figures are my estimate)
        const S = e.p.fairing, R = Math.max(...S.map((x) => x[1])), H = Math.max(...S.map((x) => x[0]));
        let side = 0; for (let k = 1; k < S.length; k++) side += (S[k][1] + S[k - 1][1]) * Math.max(0, S[k][0] - S[k - 1][0]);
        e.cube = { area: [side / 2, side / 2, Math.PI * R * R, 0, side / 2, side / 2], cd: [0.6, 0.6, 0.35, 0, 0.6, 0.6], depth: [1, 1, 1, 1, 1, 1], center: [0, H / 2, 0] };
        continue;
      }
      if (!cubes || !cubes.length || e.fd.model === 'none') { e.cube = null; continue; }
      const pick = (re) => cubes.find((c) => re.test(c.name));
      const isChute = opts.chutes && /parachute/i.test(e.id);
      const c = isChute ? (pick(/^deployed$/i) || cubes[0]) : gearDown ? (pick(/extend|deploy|^b$/i) || cubes[0]) : (pick(/^(default|clean|neutral|retracted|packed|a|0)$/i) || cubes[0]);
      e.cube = { area: [], cd: [], depth: [], center: c.c };
      for (let k = 0; k < 6; k++) { e.cube.area.push(c.f[k * 3]); e.cube.cd.push(c.f[k * 3 + 1]); e.cube.depth.push(c.f[k * 3 + 2]); }
      if (isChute) {                                             // the three cubes the opening blends between: packed, semi-deployed, fully deployed
        const mk = (cc) => { const o = { area: [], cd: [], depth: [], center: cc.c }; for (let k = 0; k < 6; k++) { o.area.push(cc.f[k * 3]); o.cd.push(cc.f[k * 3 + 1]); o.depth.push(cc.f[k * 3 + 2]); } return { cube: o, area: o.area.slice() }; };
        e.chuteCubes = { packed: mk(pick(/^packed$/i) || cubes[0]), semi: mk(pick(/^semi/i) || c), full: mk(c) };
      }
    }
    const FACE = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    const facing = (e, dirLocal) => {                           // area of the part's faces that look along dirLocal
      if (!e.cube) return 0;
      let a = 0;
      for (let k = 0; k < 6; k++) a += Math.max(0, dot(dirLocal, FACE[k])) * e.cube.area[k];
      return a;
    };
    for (const e of parts) {
      if (!e.cube) continue;
      e.area = e.cube.area.slice();
      const nodes = e.fd.nodes || {};
      for (const [nodeName, otherIdx] of Object.entries(e.p.att || {})) {
        const o = byIndex[otherIdx], dir = nodes[nodeName];
        if (!o || !dir || !o.cube) continue;
        // the neighbour's faces that look back at this node, in the neighbour's frame
        const world = rot(e.q, unit(dir)), back = rot([-o.q[0], -o.q[1], -o.q[2], o.q[3]], mul(world, -1));
        const cover = facing(o, back);
        for (let k = 0; k < 6; k++) { const w = Math.max(0, dot(unit(dir), FACE[k])); if (w > 0) e.area[k] = Math.max(0, e.area[k] - cover * w); }
      }
    }
    // rotors: the blades on each one are the descendants of the rotor in the part tree (the base of a servo is the side that holds it to the craft)
    const kidsOf = craft.parts.map(() => []);
    craft.parts.forEach((p, i) => { if (p.parent >= 0) kidsOf[p.parent].push(i); });
    const rotors = [];
    craft.parts.forEach((p, i) => {
      const fd = p.db && FD.parts[p.db.id];
      if (!fd || !fd.rotor) return;
      const blades = [];
      const st = kidsOf[i].slice();
      while (st.length) {
        const x = st.pop(), q = craft.parts[x], bf = q && q.db && FD.parts[q.db.id];
        if (bf && bf.lift && bf.lift.some((l) => l.disp)) blades.push(x);
        for (const c of kidsOf[x]) st.push(c);
      }
      const R = fd.rotor[0];
      const extra = (p.extra || []).find((m) => m.name === 'ModuleRoboticServoRotor') || {};
      rotors.push({ i: i, id: p.name, blades: blades, pos: p.pos, axis: unit(rot(p.rot, AX[R.axis || 'Y'])), rpmMax: R.rpm || 460, motor: R.motor || 0, base: R.base, ref: R.ref, ccw: !/false/i.test(extra.rotateCounterClockwise || 'True'), limit: num(extra.rpmLimit, 0) > 0 ? Math.min(1, num(extra.rpmLimit, 0) / (R.rpm || 460)) : 1, rpmUnset: extra.rpmLimit !== undefined && num(extra.rpmLimit, 0) <= 0, torqueLimit: num(extra.servoMotorLimit, 0) > 0 ? Math.min(1, num(extra.servoMotorLimit, 100) / 100) : 1, size: num(extra.servoMotorSize, 0) });   // rpmLimit caps the speed, servoMotorLimit the torque; a 0 in the file is read as unset (full)
    });
    const model = { craft: craft, parts: parts, byIndex: byIndex, f: ax.f, u: ax.u, r: r, rotors: rotors, opts: opts, fuel: fuel, gear: opts.gear || 'up', cmDir: () => 1, warnings: ax.warn ? [ax.warn] : [] };
    model.ecCap = craft.parts.reduce((t, p) => t + (p.res && p.res.ElectricCharge ? p.res.ElectricCharge[0] : 0), 0);          // stored charge, units
    model.mass = (fuelFrac) => massProps(model, fuelFrac === undefined ? fuel : fuelFrac);
    // engines
    model.engines = [];
    for (const e of parts) {
      const d = e.p.db;
      if (!d.eng || !d.eng.length) continue;
      const list = d.eng, air = list.filter((m) => m.props.some((q) => q[0] === 'IntakeAir')), own = list.filter((m) => !m.props.some((q) => q[0] === 'IntakeAir'));
      const idxOf = (m) => (m ? list.indexOf(m) : -1);
      const iAir = idxOf(air[0]), iOwn = idxOf(own[0]);
      const mode = (k) => { const idx = k >= 0 ? k : 0; return { m: list[idx], c: (e.fd.eng && e.fd.eng[idx]) || null }; };
      model.engines.push({ e: e, modes: { air: mode(iAir), own: mode(iOwn) }, multi: iAir >= 0 && iOwn >= 0 && iAir !== iOwn, dir: unit(rot(e.q, [0, 1, 0])), pct: (e.p.thrust || 100) / 100, stage: e.p.istg });
    }
    // the resources the engines burn (what `fuel` scales): the propellants of the selected mode, without the air; everything else is carried as it was saved
    model.burn = new Set();
    for (const en of model.engines) {
      const m = en.multi ? (opts.mode === 'closed' ? en.modes.own.m : en.modes.air.m) : (en.modes.air.m || en.modes.own.m);
      for (const q of m.props) if (q[0] !== 'IntakeAir' && ((CD.resources[q[0]] || {}).density || 0) > 0) model.burn.add(q[0]);
    }
    model.intakes = [];
    for (const e of parts) for (const it of e.fd.intake || []) model.intakes.push({ e: e, it: it, axis: unit(rot(e.q, it.axis || [0, 1, 0])) });
    // a jet that burns intake air and a craft with no intake at all (old files from before KSP 1.0 relied on built-in intakes): the engines flame out in the game as well
    if (!model.intakes.length && (model.engines || []).some((en) => [en.modes && en.modes.air, en.modes && en.modes.own].some((md) => md && md.m && md.m.props && md.m.props.some((q) => q[0] === 'IntakeAir')))) {
      model.warnings.push('The jet engines burn intake air and this craft has no air intake part, so they get no air and flame out (as they do in the game: the Basic Jet Engine has no intake of its own in KSP 1.12; craft files from before KSP 1.0 relied on one being built in). Add intakes.');
    }
    return model;
  }
  const num = (v, d) => { const n = parseFloat(v); return isFinite(n) ? n : d; };

  function massProps(model, fuelFrac) {
    let m = 0, c = [0, 0, 0], fuel = 0;
    for (const e of model.parts) {
      // the propellant the engines burn scales with fuelFrac; the rest (monopropellant for RCS, an oxidiser a jet never burns) is carried as saved
      let rm = 0, fm = 0;
      for (const k of Object.keys(e.res)) { if (model.burn && model.burn.has(k)) { fm += e.res[k] * fuelFrac; } else rm += e.res[k]; }
      const pm = e.dry + rm + fm;
      m += pm; c = add(c, mul(e.com, pm)); fuel += fm;
    }
    return { mass: m, cm: m > 0 ? mul(c, 1 / m) : [0, 0, 0], fuel: fuel, dry: m - fuel };
  }

  // ---- forces -------------------------------------------------------------------------------------------------------------------
  const SET = P.surfaces;
  const liftCurves = (l) => l.curves || SET[l.set || 'Default'];

  /** Pseudo-Reynolds, drag-cube and body-lift terms of one part for the flow direction vl (unit, the direction the part is moving, in the part's own frame). */
  function cubeDrag(e, vl, mach, rhoV) {
    const cb = e.cube;
    let area = 0, areaDrag = 0, liftV = [0, 0, 0];
    const FACE = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    const mult = curve(P.mult, mach), tail = curve(P.tail, mach), surf = curve(P.surface, mach), tip = curve(P.tip, mach), pw = curve(P.cdPower, mach);
    const bl = SET.BodyLift;
    for (let k = 0; k < 6; k++) {
      const d = dot(vl, FACE[k]), t = (d + 1) / 2;
      const m = (t <= 0.5 ? tail + (surf - tail) * clamp01(t * 2) : surf + (tip - surf) * clamp01((t - 0.5) * 2)) * mult;
      const s = e.area[k] * m;
      area += s;
      let cd = cb.cd[k];
      if (cd < 1) cd = Math.pow(curve(P.cd, cd), pw);
      areaDrag += s * cd;
      if (d > 0) {
        const l = curve(bl.lift, d);
        if (isFinite(l)) liftV = add(liftV, mul(FACE[k], -(d * e.area[k] * cb.cd[k] * l)));
      }
    }
    return { areaDrag: area > 0 ? areaDrag : 0, lift: liftV, pr: curve(P.pseudoRe, rhoV) };
  }

  /** Aerodynamic force and moment on the craft in the craft's own frame at the air state `a`, speed V (m/s), angle of attack alpha (deg, positive nose up) and
   *  pitch-control deflection delta (-1..1). Returns forces in kN and a moment (kN m) about `cm`; also the lift, drag and pitch moment in wind axes. */
  function aero(model, a, V, alphaDeg, delta, cm, ext) {
    const al = (alphaDeg * Math.PI) / 180;
    const be = ext && ext.beta ? (ext.beta * Math.PI) / 180 : 0;                     // sideslip, degrees: the air comes from the right of the nose when positive
    const vhat = add(add(mul(model.f, Math.cos(al) * Math.cos(be)), mul(model.u, -Math.sin(al) * Math.cos(be))), mul(model.r, Math.sin(be)));      // direction the craft moves through the air, in craft axes
    const lhat = add(mul(model.f, Math.sin(al)), mul(model.u, Math.cos(al)));       // "up" perpendicular to it, in the pitch plane
    const mach = a.sound > 0 ? V / a.sound : 0;
    const qPa = 0.5 * a.rho * V * V, qkPa = qPa / 1000;
    // with a turning rate (ext.omega, rad/s in the craft's frame) every part meets the air at the velocity of the craft plus omega x its arm: the source of the damping terms
    const om = ext && ext.omega ? ext.omega : null;
    const loc = (at) => {
      if (!om) return { vh: vhat, q: qPa, qk: qkPa, mach: mach, V: V };
      const vv = add(mul(vhat, V), cross(om, sub(at, cm))), Vp = Math.max(1e-6, len(vv)), qq = 0.5 * a.rho * Vp * Vp;
      return { vh: mul(vv, 1 / Vp), q: qq, qk: qq / 1000, mach: a.sound > 0 ? Vp / a.sound : 0, V: Vp };
    };
    let F = [0, 0, 0], Mp = 0, Mv = [0, 0, 0];
    const apply = (f, at) => { F = add(F, f); Mp += moment(model, f, at, cm); Mv = add(Mv, cross(sub(at, cm), f)); };
    const parts = {};
    for (const e of model.parts) {
      let fp = [0, 0, 0];
      const fd = e.fd;
      const lc = loc(e.col);
      if (fd.lift) {
        for (const l of fd.lift) {
          if (l.disp) continue;                                                // blades are handled by the rotor code
          const cv = liftCurves(l);
          let ax0 = rot(e.q, mul(AX[l.dir || 'Z'], l.sign || 1));
          const one = (axis) => {
            const d = dot(lc.vh, axis), ad = l.omni === 0 ? clamp01(d) : Math.abs(d);
            let ls = (d < 0 ? -1 : 1) * curve(cv.lift, ad) * curve(cv.liftMach, lc.mach) * l.coef;
            ls = lc.q * (P.liftMult * ls);
            let fl = ls !== 0 && isFinite(ls) ? mul(axis, -ls) : [0, 0, 0];
            if (l.perp) { fl = mul(unit(sub(mul(axis, -ls), mul(lc.vh, dot(mul(axis, -ls), lc.vh)))), Math.abs(ls)); if (!isFinite(fl[0])) fl = [0, 0, 0]; }
            let fdr = [0, 0, 0];
            if (l.drag) { const ds = curve(cv.drag, ad) * curve(cv.dragMach, lc.mach) * l.coef; if (isFinite(ds)) fdr = mul(lc.vh, -(lc.q * P.liftDragMult * ds)); }
            return add(fl, fdr);
          };
          if (l.kind === 'ctrl' && l.area) {
            // the movable share tilts about the part's own X axis by the deflection; the rest stays at neutral
            const hinge = unit(rot(e.q, AX.X));
            let dl = 0;
            if (ext && ext.only) { if (ext.only.e === e) dl = ext.only.deg; } else
            if (!l.noPitch && Math.abs(dot(hinge, model.r)) > 0.7) dl = (delta || 0) * (l.range || 20) * ((l.auth === undefined ? 100 : l.auth) / 100) * (model.ctrlGain || 1) * Math.sign(dot(hinge, model.r)) * model.cmDir(e);
            const ax1 = dl ? rotAbout(ax0, hinge, dl) : ax0;
            fp = add(fp, add(mul(one(ax0), 1 - l.area), mul(one(ax1), l.area)));
          } else fp = add(fp, one(ax0));
        }
        if (fp[0] || fp[1] || fp[2]) apply(fp, e.col);
      }
      if (e.cube) {
        const lq = loc(e.cop);
        const vl = rot([-e.q[0], -e.q[1], -e.q[2], e.q[3]], lq.vh);
        const c = cubeDrag(e, vl, lq.mach, a.rho * lq.V);
        const drag = lq.qk * c.areaDrag * P.cubeMult * c.pr * P.dragMult;
        const fdr = mul(lq.vh, -drag);
        apply(fdr, e.cop);
        if (!(fd.lift && fd.lift.length) && c.lift && (c.lift[0] || c.lift[1] || c.lift[2])) {
          const bls = lq.qk * (e.fd.bodyLift === undefined ? 1 : e.fd.bodyLift) * P.bodyLiftMult * curve(SET.BodyLift.liftMach, lq.mach);
          const flv = mul(rot(e.q, c.lift), bls);
          apply(flv, e.col);
          fp = add(fp, flv);
        }
        fp = add(fp, fdr);
      }
      if (fp[0] || fp[1] || fp[2]) parts[e.id] = add(parts[e.id] || [0, 0, 0], fp);
    }
    return { F: F, vhat: vhat, lhat: lhat, D: -dot(F, vhat), L: dot(F, lhat), Mpitch: Mp, Mv: Mv, perPart: parts, q: qPa, mach: mach };
  }
  /** Pitching moment of force f applied at point `at` about cm, positive nose up: an upward force ahead of cm, or a backward force above it. Independent of the frame's handedness. */
  function moment(model, f, at, cm) {
    const d = sub(at, cm);
    return dot(d, model.f) * dot(f, model.u) - dot(d, model.u) * dot(f, model.f);
  }

  /** Sign each pitch-capable control surface so that a positive command raises the nose. */
  function pitchSigns(model, a, V, cm) {
    const sg = new Map();
    model.cmDir = () => 1;
    const m0 = aero(model, a, Math.max(V, 20), 0, 0, cm).Mpitch;
    for (const e of model.parts) {
      if (!e.fd.lift || !e.fd.lift.some((l) => l.kind === 'ctrl' && !l.noPitch && Math.abs(dot(unit(rot(e.q, AX.X)), model.r)) > 0.7)) continue;
      model.cmDir = (x) => (x === e ? 1 : 0);
      const m1 = aero(model, a, Math.max(V, 20), 0, 0.1, cm).Mpitch;
      sg.set(e, m1 - m0 >= 0 ? 1 : -1);
    }
    model.cmDir = (x) => sg.get(x) || 0;
    return sg;
  }

  // ---- engines ------------------------------------------------------------------------------------------------------------------
  /** Thrust the engines can give at the air state, speed, throttle 0..1: force vector (craft frame, kN), fuel flow (t/s), intake air needed and supplied (units/s),
   *  per-engine rows. Rotors with blades add their thrust through `rotorThrust`. */
  function thrust(model, a, V, throttle, alphaDeg) {
    const al = ((alphaDeg || 0) * Math.PI) / 180;
    const vhat = add(mul(model.f, Math.cos(al)), mul(model.u, -Math.sin(al)));
    const mach = a.sound > 0 ? V / a.sound : 0;
    const pAtm = a.p * 0.009869232667160128;
    const rows = [];
    let supply = 0;
    for (const it of model.intakes) {
      if (it.it.res !== 'IntakeAir' || a.rho <= 0 || a.p < 0.1) continue;
      if (it.it.oxygen && !a.oxygen) continue;
      const along = clamp01(dot(vhat, it.axis));
      supply += ((along * V + it.it.speed) * it.it.scalar * it.it.area * (it.it.mach ? curve(it.it.mach, mach) : 1) * a.rho) / 0.005;
    }
    let need = 0;
    for (const en of model.engines) {
      if (model.inactive && model.inactive.has(en.e.i)) continue;      // not lit yet, or out of propellant (set by the flight simulator)
      // a multi-mode engine (RAPIER) runs on air while there is air to breathe, unless opts.mode is 'closed'
      const pick = en.multi ? (model.opts.mode === 'closed' || !a.oxygen || a.rho <= 0 ? en.modes.own : en.modes.air) : (en.modes.air.m && en.modes.air.m.props.some((q) => q[0] === 'IntakeAir') ? en.modes.air : en.modes.own);
      en.m = pick.m; en.c = pick.c;
      const m = en.m, c = en.c;
      const ispKeys = c && c.isp && c.isp.length ? c.isp : null;
      const ispAt = (p) => (ispKeys ? curve(ispKeys, p) : p < 0.5 ? m.isp[0] : (m.isp[1] || m.isp[0]));
      const ispVac = ispAt(0);
      let flow = 1;
      if (c && c.flow) {
        const rr = a.rho * 0.8163265147242933;
        if (c.atm) flow = curve(c.atm, rr);
        if (c.vel) flow *= curve(c.vel, mach);
      } else if (c && c.vel) flow *= curve(c.vel, mach);
      const airBreathing = m.props.some((q) => q[0] === 'IntakeAir');
      let f = en.pct * m.thrust * (ispAt(pAtm) / ispVac) * flow * throttle;
      let reqMet = 1;
      let airNeed = 0;
      const fuelIsp = ispAt(pAtm);
      const fuelUnits = f / (fuelIsp * G0) / 0.005;            // units per second of the propellant that counts for Isp (density 0.005 t/unit for LF)
      if (airBreathing) {
        const ratio = (m.props.find((q) => q[0] === 'IntakeAir') || [0, 0])[1];
        const base = m.props.filter((q) => q[0] !== 'IntakeAir');
        const sumFuel = base.reduce((s, q) => s + q[1], 0) || 1;
        airNeed = (ratio * fuelUnits) / sumFuel;
        if (!a.oxygen || a.rho <= 0) reqMet = 0;
        need += airNeed;
      }
      const flameout = c && c.flameout && flow < c.flameout && flow < 1 ? true : false;
      const starved = !!(model.empty && model.empty.size && m.props.some((q) => q[0] !== 'IntakeAir' && model.empty.has(q[0])));   // a tank the engine draws from has run dry (set by the flight simulator)
      rows.push({ en: en, f: f, flow: flow, airNeed: airNeed, reqMet: reqMet, airBreathing: airBreathing, isp: fuelIsp, props: m.props, flameout: flameout || (airBreathing && !a.oxygen) || starved });
    }
    // rotors and propellers: the blades' own thrust at the rpm the throttle asks for
    const rrows = [];
    for (const rt of model.rotors) {
      if (!rt.blades.length) continue;
      const dirT = Math.abs(dot(rt.axis, model.f)) >= Math.abs(dot(rt.axis, model.u)) ? model.f : model.u;
      const rpm = (model.opts.rpm || rt.rpmMax) * rt.limit * throttle;
      const pitch = model.opts.blade === 'auto' ? bestPitch(model, rt, a, vhat, V, rpm, dirT) : model.opts.blade !== undefined ? model.opts.blade : bladePitch(model, rt);
      const r = rotorRun(model, rt, a, vhat, V, rpm, pitch, dirT);
      const cap = capOf(rt);
      rrows.push({ rotor: rt, rpm: r.rpmEff, limited: r.limited, pitch: pitch, F: r.F, torque: r.torque, power: r.power, thrust: r.thrust, motorTorque: cap });
    }
    // intakes feed all the engines alike: when they cannot supply the need, every air-breathing engine gets the same share
    const share = need > 0 ? clamp01(supply / need) : 1;
    let F = [0, 0, 0], Mp = 0, mdot = 0;
    const cm = model.cm || model.mass().cm;
    for (const r of rows) {
      if (r.airBreathing) r.f *= share;
      if (r.flameout) r.f = 0;
      const dirF = mul(r.en.dir, r.f);
      F = add(F, dirF);
      Mp += moment(model, dirF, r.en.e.pos, cm);
      const propMass = r.f / (r.isp * G0);                     // t/s of the propellant that counts for Isp
      r.mdot = propMass;
      mdot += propMass;
    }
    let ec = 0;
    for (const r of rrows) { F = add(F, r.F); Mp += moment(model, r.F, r.rotor.pos, cm); ec += ((r.rotor.base || 0.06) * Math.min(100, (100 * r.torque) / Math.max(1e-9, r.motorTorque)) * (r.rpm / (r.rotor.ref || 460))) || 0; }   // the servo draws base x output % x speed / reference speed
    return { F: F, Mpitch: Mp, mdot: mdot, supply: supply, need: need, share: share, rows: rows, rotors: rrows, ec: ec, f: dot(F, model.f) };
  }

  // ---- blades -------------------------------------------------------------------------------------------------------------------
  /** Thrust and torque of one rotor with its blades at the given rpm and blade pitch, in air moving at V along `vhat`. thrustDir picks the side the blades push toward
   *  (the pairing of spin and pitch decides that in the game; a builder sets them to push where they want). In forward flight the wind a blade sees changes with its
   *  turn angle (the advancing blade meets more air than the retreating one), so the blades are averaged over eight positions round the circle. */
  function rotorThrust(model, rotor, a, vhat, V, rpm, pitchDeg, thrustDir) {
    const w = (rpm * 2 * Math.PI) / 60;
    const aR = rotor.axis;
    const tau = dot(aR, thrustDir) >= 0 ? -1 : 1;
    let F = [0, 0, 0], Q = 0, Mp = 0;
    const mach0 = a.sound > 0 ? V / a.sound : 0;
    const vAir = mul(vhat, V);
    const naz = V > 2 ? 8 : 1;
    const cmv = model.cm || model.mass().cm;
    const th = pitchDeg;
    for (const bi of rotor.blades) {
      const e = model.byIndex[bi];
      const l = e.fd.lift.find((x) => x.disp);
      const pv = add(e.pos, rot(e.q, l.off));
      const radial = (P0) => { const d = sub(P0, rotor.pos); return sub(d, mul(aR, dot(d, aR))); };
      const rc0 = radial(e.col), rp0 = radial(pv);
      const cv = liftCurves(l);
      for (let k = 0; k < naz; k++) {
        const ang = (360 * k) / naz;
        const turn = (v) => (k ? rotAbout(v, aR, ang) : v);
        const rc = turn(rc0), rp = turn(rp0);
        // the game takes the dynamic pressure and the Mach number of a displaced-velocity blade from the speed of its offset point (rotation included)
        const vpt = add(vAir, mul(cross(aR, rp), w));
        const qPa = 0.5 * a.rho * dot(vpt, vpt);
        const nVel = unit(vpt);
        const span = unit(rp);
        const tangential = unit(cross(aR, span));
        const nrm = add(mul(aR, Math.cos((th * Math.PI) / 180)), mul(tangential, tau * Math.sin((th * Math.PI) / 180)));
        const mach = a.sound > 0 ? len(vpt) / a.sound : mach0;
        const d = dot(nVel, nrm), ad = Math.abs(d);
        const ls = qPa * P.liftMult * (d < 0 ? -1 : 1) * curve(cv.lift, ad) * curve(cv.liftMach, mach) * l.coef;
        let fb = mul(nrm, -ls);
        if (l.drag) { const ds = curve(cv.drag, ad) * curve(cv.dragMach, mach) * l.coef; fb = add(fb, mul(nVel, -(qPa * P.liftDragMult * ds))); }
        fb = mul(fb, 1 / naz);
        F = add(F, fb);
        Mp += moment(model, fb, add(rotor.pos, turn(sub(e.col, rotor.pos))), cmv);
        Q += dot(cross(rc, fb), aR);                              // torque about the axis the engine has to supply
      }
    }
    return { F: F, Q: Q, Mpitch: Mp, torque: Math.abs(Q), power: Math.abs(Q) * w, thrust: dot(F, aR) };
  }

  /** The torque a rotor's motor can give (kN m): the part's motor torque, scaled by the servo size and the torque limit set in the file; 0 when unknown. */
  const capOf = (rt) => rt.motor * (rt.size ? Math.min(1, rt.size / 15) : 1) * rt.torqueLimit;
  /** A rotor at the rpm asked for, slowed when its blades ask for more torque than the motor gives (torque grows with the square of the speed). */
  function rotorRun(model, rt, a, vhat, V, rpm, pitch, dirT) {
    let w = rpm, r = rotorThrust(model, rt, a, vhat, V, w, pitch, dirT);
    const cap = capOf(rt);
    let limited = false;
    for (let i = 0; i < 4 && cap > 0 && r.torque > cap * 1.001; i++) { limited = true; w *= Math.sqrt(cap / r.torque); r = rotorThrust(model, rt, a, vhat, V, w, pitch, dirT); }
    r.rpmEff = w; r.limited = limited;
    return r;
  }

  /** The blade pitch (degrees) that pushes hardest along dirT at this speed and rpm: what a pilot gets by working the pitch (variable-pitch propeller). Memoised per speed band. */
  function bestPitch(model, rt, a, vhat, V, rpm, dirT) {
    const key = rt.i + '|' + Math.round(V / 2) + '|' + a.rho.toFixed(4) + '|' + Math.round(rpm) + '|' + dirT.join(',');
    model._bp = model._bp || {};
    if (model._bp[key] !== undefined) return model._bp[key];
    let best = 0, bt = -Infinity;
    for (const p of [2, 4, 6, 9, 13, 18, 25, 33, 42, 52, 62, 72]) {
      const t = dot(rotorThrust(model, rt, a, vhat, V, rpm, p, dirT).F, dirT);
      if (t > bt) { bt = t; best = p; }
    }
    model._bp[key] = best;
    return best;
  }

  /** The pitch a rotor's blades are set to in the craft file (deployAngle, degrees; the first blade stands for all of them). */
  function bladePitch(model, rt) {
    const e = model.byIndex[rt.blades[0]];
    const m = ((e && e.p.extra) || []).find((x) => x.name === 'ModuleControlSurface') || {};
    const deploy = !/false/i.test(m.deploy || 'True');
    return deploy ? num(m.deployAngle, 0) : 0;
  }

  // ---- steady flight ------------------------------------------------------------------------------------------------------------
  const illinois = (f, a, b, fa, fb, n) => {                  // root of f on [a, b] (f(a), f(b) of opposite sign), at most n steps
    let side = 0;
    for (let i = 0; i < n; i++) {
      const c = (a * fb - b * fa) / (fb - fa), fc = f(c);
      if (!isFinite(fc)) return c;
      if (Math.abs(fc) < 1e-6 * (Math.abs(fa) + Math.abs(fb) + 1)) return c;
      if (fc * fb > 0) { b = c; fb = fc; if (side === -1) fa /= 2; side = -1; } else { a = c; fa = fc; if (side === 1) fb /= 2; side = 1; }
    }
    return (a * fb - b * fa) / (fb - fa);
  };

  function ready(model, fuelFrac) {
    const mp = model.mass(fuelFrac);
    model.cm = mp.cm;
    if (!model._signed) { pitchSigns(model, env({ id: 'Kerbin', gm: 3.5316e12, radius: 600000 }, 0), 100, mp.cm); model._signed = true; }
    return mp;
  }

  /** Straight and level at an altitude and speed. Finds the angle of attack (and the pitch-surface deflection that holds it) that makes lift plus the
   *  engines' upward share equal to the weight, then the thrust that cancels the drag. opts: fuel (0..1), alphaMax (deg, default 20).
   *  Returns { ok: false, reason } when no angle of attack up to alphaMax gives enough lift. */
  function level(model, body, alt, V, opts) {
    opts = opts || {};
    const mp = ready(model, opts.fuel === undefined ? model.fuel : opts.fuel);
    const a = env(body, alt), W = mp.mass * a.g * (opts.load || 1);          // load: the weight to carry in g's (a turn)
    const alphaMax = opts.alphaMax || 20;
    const t1 = (al) => thrust(model, a, V, 1, al);
    const maxPitchSurface = model.parts.some((e) => e.fd.lift && e.fd.lift.some((l) => l.kind === 'ctrl' && !l.noPitch && Math.abs(dot(unit(rot(e.q, AX.X)), model.r)) > 0.7));
    // thrust needed to cancel the drag at (alpha, deflection), and the moment of aero plus that thrust
    const state = (al, dl) => {
      const r = aero(model, a, V, al, dl, mp.cm), tt = t1(al);
      const tdir = len(tt.F) > 1e-9 ? unit(tt.F) : null;
      const along = tdir ? dot(tdir, r.vhat) : 0;
      const need = Math.max(0, r.D / (tdir && along > 1e-6 ? along : 1));        // thrust needed (kN); with no thrust the drag itself
      const have = tdir ? len(tt.F) : 0;
      const frac = have > 0 ? Math.min(1, need / have) : 0;
      const Mp = r.Mpitch + tt.Mpitch * frac;
      const vert = tdir ? need * dot(tdir, r.lhat) : 0;
      return { r: r, tt: tt, need: need, have: have, Mp: Mp, g: r.L + vert - W, vert: vert, tdir: tdir };
    };
    const trimDelta = (al) => {
      const s0 = state(al, 0);
      if (!maxPitchSurface) return { dl: 0, s: s0, ok: true };
      const sP = state(al, 1), sN = state(al, -1);
      if (sP.Mp * sN.Mp > 0) { const dl = Math.abs(sP.Mp) < Math.abs(sN.Mp) ? 1 : -1; return { dl: dl, s: dl === 1 ? sP : sN, ok: false }; }
      const dl = illinois((x) => state(al, x).Mp, -1, 1, sN.Mp, sP.Mp, 12);
      return { dl: dl, s: state(al, dl), ok: true };
    };
    const G = (al) => trimDelta(al).s.g;
    const lo = -3, hi = alphaMax, glo = G(lo), ghi = G(hi);
    if (ghi < 0 && glo < 0) return { ok: false, reason: 'stalled: no angle of attack up to ' + alphaMax + ' degrees gives enough lift', V: V, alt: alt, mass: mp.mass, W: W };
    const alpha = glo > 0 ? lo : illinois(G, lo, hi, glo, ghi, 14);
    const td = trimDelta(alpha), s = td.s;
    const m1 = state(alpha + 0.5, td.dl).Mp, m0 = state(alpha - 0.5, td.dl).Mp;     // pitch stability: moment change with alpha at the trimmed deflection
    const flame = s.tt.rows.some((x) => x.flameout);
    return { ok: true, trimmed: td.ok, alpha: alpha, delta: td.dl, L: s.r.L, D: s.r.D, ld: s.r.L / Math.max(1e-9, s.r.D), thrustNeeded: s.need, thrustAvailable: s.have,
      excess: s.have - s.need, throttle: s.have > 0 ? Math.min(1, s.need / s.have) : 0, stable: m1 - m0 < 0, dMda: m1 - m0, mach: s.r.mach, q: s.r.q, mass: mp.mass, W: W, V: V, alt: alt,
      airShare: s.tt.share, flameout: flame, fuelFlow: s.tt.mdot, ec: s.tt.ec, rotors: s.tt.rotors, rows: s.tt.rows, vert: s.vert };
  }


  /** Hovering on rotors: the rotors whose axis is vertical push up; at the rpm they spin at (opts.rpm, or the rotor's limit) and a blade pitch (degrees) the
   *  thrust is summed in still air. Returns the pitch at which thrust equals weight (null when even 45 degrees is not enough), and at that pitch the torque each
   *  rotor needs against what its motor gives, the electric charge per second, and the thrust margin at the saved pitch. */
  function hover(model, body, alt, opts) {
    opts = opts || {};
    const mp = ready(model, opts.fuel === undefined ? model.fuel : opts.fuel);
    const a = env(body, alt || 0), W = mp.mass * a.g;
    const up = model.u;
    const lifters = model.rotors.filter((r) => r.blades.length && Math.abs(dot(r.axis, up)) > 0.7);
    if (!lifters.length) return null;
    const at = (pitch) => {
      let T = 0, ec = 0;
      const rows = lifters.map((rt) => {
        const rpm = (opts.rpm || model.opts.rpm || rt.rpmMax) * rt.limit;
        const r = rotorRun(model, rt, a, model.f, 0, rpm, pitch, up);
        const up1 = dot(r.F, up);
        T += up1;
        const used = Math.min(100, (100 * r.torque) / Math.max(1e-9, rt.motor * (rt.size ? Math.min(1, rt.size / 15) : 1) * rt.torqueLimit));
        ec += ((rt.base || 0.06) * used * (rpm / (rt.ref || 460))) || 0;
        return { id: rt.id, rpm: rpm, thrust: up1, torque: r.torque, motor: rt.motor * (rt.size ? Math.min(1, rt.size / 15) : 1) * rt.torqueLimit };
      });
      return { T: T, ec: ec, rows: rows };
    };
    const saved = lifters[0].blades.length ? bladePitch(model, lifters[0]) : 0;
    // thrust rises with pitch, peaks, then the blades stall and it falls: scan for the first pitch that carries the weight, then refine inside that step
    let found = null, peak = { T: -1, pitch: 0 }, prev = 0;
    for (let p = 0.25; p <= 45; p += 0.25) {
      const T = at(p).T;
      if (T > peak.T) peak = { T: T, pitch: p };
      if (found === null && T >= W) {
        let lo = prev, hi = p;
        for (let i = 0; i < 24; i++) { const mid = (lo + hi) / 2; if (at(mid).T >= W) hi = mid; else lo = mid; }
        found = hi;
      }
      prev = p;
    }
    const sv = at(opts.pitch === undefined ? saved : opts.pitch);
    const need = found === null ? null : at(found);
    return { peakThrust: peak.T, peakPitch: peak.pitch, weight: W, mass: mp.mass, savedPitch: saved, thrustAtSaved: sv.T, margin: sv.T / W, hoverPitch: found, atHover: need, rotors: lifters.length, ecAtSaved: sv.ec, rows: sv.rows };
  }


  /** Moments of inertia (t m^2) about the craft's roll (forward), pitch (right) and yaw (up) axes through the centre of mass, treating each part as a point mass at its
   *  centre of mass (the part's own spread is left out, so a long tank looks a little lighter to turn than it is). */
  function inertia(model, fuelFrac) {
    const mp = model.mass(fuelFrac);
    const out = { roll: 0, pitch: 0, yaw: 0, mass: mp.mass };
    for (const e of model.parts) {
      let rm = 0, fm = 0;
      for (const k of Object.keys(e.res)) { if (model.burn && model.burn.has(k)) fm += e.res[k] * (fuelFrac === undefined ? model.fuel : fuelFrac); else rm += e.res[k]; }
      const m = e.dry + rm + fm;
      const d = sub(e.com, mp.cm), df = dot(d, model.f), du = dot(d, model.u), dr = dot(d, model.r);
      out.roll += m * (du * du + dr * dr); out.pitch += m * (df * df + du * du); out.yaw += m * (df * df + dr * dr);
    }
    return out;
  }

  /** What full deflection of the control surfaces can do about each axis (kN m): every surface that is not set to ignore the axis is moved alone to both ends of its
   *  travel and the change in moment about the axis is summed. Roll is about the forward axis, yaw about the up axis, pitch about the right axis. */
  function authority(model, a, V, alphaDeg, cm) {
    const out = { pitch: 0, yaw: 0, roll: 0 };
    const axes = { pitch: model.r, yaw: model.u, roll: model.f };
    for (const e of model.parts) {
      if (!e.fd.lift) continue;
      for (const l of e.fd.lift) {
        if (l.kind !== 'ctrl' || !l.area || l.disp) continue;
        const rng = (l.range || 20) * ((l.auth === undefined ? 100 : l.auth) / 100);
        const hi = aero(model, a, V, alphaDeg, 0, cm, { only: { e: e, deg: rng } }).Mv, lo = aero(model, a, V, alphaDeg, 0, cm, { only: { e: e, deg: -rng } }).Mv;
        for (const k of ['pitch', 'yaw', 'roll']) {
          if ((k === 'pitch' && l.noPitch) || (k === 'yaw' && l.noYaw) || (k === 'roll' && l.noRoll)) continue;
          out[k] += Math.abs(dot(sub(hi, lo), axes[k])) / 2;
        }
      }
    }
    return out;
  }

  /** Sideways stability and control at an altitude, speed and angle of attack. Weathercock (directional) stability: does the craft turn its nose toward the wind when it
   *  slips? Dihedral effect: does it roll the windward wing up? Then the control power of the surfaces and the angular acceleration it gives with the craft's inertia,
   *  and how much sideslip the rudders can hold (the crosswind a landing can take, ignoring the wheels). Surfaces' moments come from the same part forces as the rest. */
  function lateral(model, body, alt, V, alphaDeg, opts) {
    opts = opts || {};
    const frac = opts.fuel === undefined ? model.fuel : opts.fuel;
    const mp = ready(model, frac);
    const a = env(body, alt), cm = mp.cm;
    const b0 = aero(model, a, V, alphaDeg, 0, cm), b1 = aero(model, a, V, alphaDeg, 0, cm, { beta: 2 });
    const dM = mul(sub(b1.Mv, b0.Mv), 1 / 2), dF = mul(sub(b1.F, b0.F), 1 / 2);
    const Nb = dot(dM, unit(cross(model.f, model.r)));                // positive: the nose turns toward the side the air comes from
    const Lb = dot(dM, unit(cross(model.r, model.u)));                // positive: the windward wing (the side the craft is heading toward) is lifted
    const auth = authority(model, a, V, alphaDeg, cm);
    const I = inertia(model, frac);
    const deg = 180 / Math.PI;
    const betaMax = Nb > 1e-6 ? Math.min(30, auth.yaw / Nb) : null;
    return {
      yawStable: Nb > 0, yawStiffness: Nb, dihedralStable: Lb > 0, dihedral: Lb, sideForce: dot(dF, model.r), authority: auth, inertia: I,
      accel: { pitch: (auth.pitch / Math.max(1e-9, I.pitch)) * deg, roll: (auth.roll / Math.max(1e-9, I.roll)) * deg, yaw: (auth.yaw / Math.max(1e-9, I.yaw)) * deg },     // deg/s^2 at full deflection
      sideslipHeld: betaMax, crosswind: betaMax === null ? null : V * Math.sin((betaMax * Math.PI) / 180), V: V, alt: alt, alpha: alphaDeg,
    };
  }


  /** Eigenvalues of a small real matrix (n <= 6): the roots of its characteristic polynomial by Durand-Kerner. Returns [{ re, im }]. */
  function eigen(M) {
    const n = M.length;
    // Faddeev-LeVerrier: the coefficients c[k] of lambda^(n-k) in det(lambda I - M)
    const mm = (X, Y) => X.map((r, i) => Y[0].map((_, j) => r.reduce((s, _x, t) => s + X[i][t] * Y[t][j], 0)));
    const c = [1];
    let Mk = M.map((r, i) => r.map((_, j) => (i === j ? 1 : 0)));
    for (let k = 1; k <= n; k++) {
      const AM = mm(M, Mk);
      let tr = 0; for (let i = 0; i < n; i++) tr += AM[i][i];
      const ck = -tr / k;
      c.push(ck);
      Mk = AM.map((r, i) => r.map((v, j) => v + (i === j ? ck : 0)));
    }
    // Durand-Kerner on the monic polynomial
    const pv = (z) => { let re = 1, im = 0; for (let k = 1; k <= n; k++) { const nr = re * z.re - im * z.im + c[k], ni = re * z.im + im * z.re; re = nr; im = ni; } return { re: re, im: im }; };
    let roots = []; for (let i = 0; i < n; i++) roots.push({ re: Math.cos(0.7 * i + 0.3) * (1 + i), im: Math.sin(0.7 * i + 0.3) * (1 + i) });
    const scale = Math.max(1, ...c.map((x, k) => Math.pow(Math.abs(x), 1 / Math.max(1, k))));
    roots = roots.map((r) => ({ re: r.re * scale * 0.3, im: r.im * scale * 0.3 }));
    for (let it = 0; it < 400; it++) {
      let moved = 0;
      roots = roots.map((z, i) => {
        let dr = 1, di = 0;
        roots.forEach((w, j) => { if (j !== i) { const a = z.re - w.re, b = z.im - w.im, nr = dr * a - di * b, ni = dr * b + di * a; dr = nr; di = ni; } });
        const p = pv(z), den = dr * dr + di * di || 1e-30, qr = (p.re * dr + p.im * di) / den, qi = (p.im * dr - p.re * di) / den;
        moved = Math.max(moved, Math.abs(qr) + Math.abs(qi));
        return { re: z.re - qr, im: z.im - qi };
      });
      if (moved < 1e-12 * scale) break;
    }
    return roots;
  }

  /** Flight dynamics of the trimmed craft at an altitude and speed: the stability and damping derivatives from the part forces (the craft turned slowly about each axis, every
   *  part meeting the air at its own velocity), then the natural modes of the linearised motion. Longitudinal: short period and phugoid. Lateral-directional: roll
   *  subsidence, spiral and Dutch roll. Each mode: { type, re, im, freq (rad/s), damping (ratio), half (s, time to halve; negative = to double) }. The inertia is diagonal (parts as
   *  point masses) and the craft is assumed to be in trim at the angle of attack of its level flight; small-angle theory, so nothing is said about big manoeuvres. */
  function dynamics(model, body, alt, V, opts) {
    opts = opts || {};
    const lv = level(model, body, alt, V, opts);
    if (!lv.ok) return { ok: false, reason: lv.reason };
    const frac = opts.fuel === undefined ? model.fuel : opts.fuel;
    const mp = ready(model, frac), cm = mp.cm, a = env(body, alt), m = mp.mass, g = a.g;
    const al = lv.alpha, I = inertia(model, frac), rad = Math.PI / 180;
    // (forward, right, up) is a right-handed triple here (forward x right = up): a turn of the nose to the right is about +up, a nose-up turn about -right, a right wing down about -forward
    let ext = 1; for (const e of model.parts) ext = Math.max(ext, len(sub(e.col || e.com, cm)));
    const w = 0.03 * V / ext;                                                    // turning rate for the finite differences (rad/s)
    const base = aero(model, a, V, al, 0, cm);
    const dRate = (axis) => { const hi = aero(model, a, V, al, 0, cm, { omega: mul(axis, w) }), lo = aero(model, a, V, al, 0, cm, { omega: mul(axis, -w) }); return { F: mul(sub(hi.F, lo.F), 1 / (2 * w)), Mv: mul(sub(hi.Mv, lo.Mv), 1 / (2 * w)), Mp: (hi.Mpitch - lo.Mpitch) / (2 * w) }; };
    const dBeta = () => { const b = 2, hi = aero(model, a, V, al, 0, cm, { beta: b }), lo = aero(model, a, V, al, 0, cm, { beta: -b }); return { F: mul(sub(hi.F, lo.F), 1 / (2 * b * rad)), Mv: mul(sub(hi.Mv, lo.Mv), 1 / (2 * b * rad)) }; };
    const dAlpha = () => { const d = 1, hi = aero(model, a, V, al + d, 0, cm), lo = aero(model, a, V, al - d, 0, cm); return { L: (hi.L - lo.L) / (2 * d * rad), Mp: (hi.Mpitch - lo.Mpitch) / (2 * d * rad) }; };
    const pr = dRate(mul(model.f, -1)), qr = dRate(mul(model.r, -1)), rr = dRate(model.u), bt = dBeta(), at = dAlpha();
    const Lb = -dot(bt.Mv, model.f), Nb = dot(bt.Mv, model.u), Yb = dot(bt.F, model.r);        // rolling moment: right wing down is positive
    const Lp = -dot(pr.Mv, model.f), Np = dot(pr.Mv, model.u), Lr = -dot(rr.Mv, model.f), Nr = dot(rr.Mv, model.u);
    const Mq = qr.Mp, Ma = at.Mp, Za = -(at.L + base.D);
    const half = (re) => (re === 0 ? Infinity : Math.log(2) / -re);
    const out = { ok: true, V: V, alt: alt, alpha: al, mass: m, deriv: { Lbeta: Lb, Nbeta: Nb, Ybeta: Yb, Lp: Lp, Np: Np, Lr: Lr, Nr: Nr, Mq: Mq, Malpha: Ma, Zalpha: Za }, modes: [] };
    // longitudinal: short period (alpha, q) with the lift curve slope for the alpha equation
    {
      const zA = Za / (m * V), mA = Ma / I.pitch, mQ = Mq / I.pitch;
      const tr = zA + mQ, det = zA * mQ - mA;                                     // alpha' = zA alpha + q, q' = mA alpha + mQ q
      const disc = tr * tr - 4 * det;
      const re = tr / 2, im = disc < 0 ? Math.sqrt(-disc) / 2 : 0;
      if (disc < 0) { const wn = Math.sqrt(det); out.modes.push({ type: 'short period', re: re, im: im, freq: wn, damping: -re / wn, half: half(re), stable: re < 0 }); }
      else { const l1 = re + Math.sqrt(disc) / 2, l2 = re - Math.sqrt(disc) / 2; out.modes.push({ type: 'short period (two real roots)', re: Math.max(l1, l2), im: 0, freq: Math.sqrt(Math.abs(det)), damping: 1, half: half(Math.max(l1, l2)), stable: Math.max(l1, l2) < 0 }); }
      // phugoid by Lanchester's approximation: omega = g sqrt(2) / V, damping = 1 / (sqrt(2) L/D)
      const LD = Math.max(0.1, lv.L ? lv.L / Math.max(1e-6, lv.D) : (m * g) / Math.max(1e-6, lv.D));
      const wp = (g * Math.SQRT2) / V, zp = 1 / (Math.SQRT2 * LD);
      out.modes.push({ type: 'phugoid (approximate)', re: -zp * wp, im: wp * Math.sqrt(Math.max(0, 1 - zp * zp)), freq: wp, damping: zp, half: half(-zp * wp), stable: true });
    }
    // lateral-directional: states beta, p, r, phi
    {
      const yB = Yb / (m * V);
      const A = [
        [yB, 0, -1, g / V],
        [Lb / I.roll, Lp / I.roll, Lr / I.roll, 0],
        [Nb / I.yaw, Np / I.yaw, Nr / I.yaw, 0],
        [0, 1, 0, 0],
      ];
      const ev = eigen(A).sort((x, y) => x.re - y.re);
      const used = new Set();
      const cplx = ev.filter((z) => Math.abs(z.im) > 1e-7 && z.im > 0);
      cplx.forEach((z) => { const wn = Math.hypot(z.re, z.im); out.modes.push({ type: 'Dutch roll', re: z.re, im: z.im, freq: wn, damping: -z.re / wn, half: half(z.re), stable: z.re < 0 }); });
      const real = ev.filter((z) => Math.abs(z.im) <= 1e-7).sort((x, y) => x.re - y.re);
      if (real.length >= 1) out.modes.push({ type: 'roll subsidence', re: real[0].re, im: 0, freq: Math.abs(real[0].re), damping: 1, half: half(real[0].re), stable: real[0].re < 0 });
      if (real.length >= 4) real.slice(1, real.length - 1).forEach((z) => out.modes.push({ type: 'Dutch roll (overdamped: real roots)', re: z.re, im: 0, freq: Math.abs(z.re), damping: 1, half: half(z.re), stable: z.re < 0 }));
      if (real.length >= 2) { const sp = real[real.length - 1]; out.modes.push({ type: 'spiral', re: sp.re, im: 0, freq: Math.abs(sp.re), damping: 1, half: half(sp.re), stable: sp.re < 0 }); }
      void used;
    }
    const au = authority(model, a, V, al, cm), rd = 180 / Math.PI;
    out.response = {
      rollRate: Lp < 0 ? (au.roll / -Lp) * rd : null,           // steady roll rate at full aileron (deg/s)
      rollTau: Lp < 0 ? I.roll / -Lp : null,                    // time constant to reach it (s)
      pitchRate: Mq < 0 ? (au.pitch / -Mq) * rd : null,         // steady pitch rate at full elevator (deg/s)
      yawRate: Nr < 0 ? (au.yaw / -Nr) * rd : null,             // steady yaw rate at full rudder (deg/s), no sideslip build-up
    };
    out.stable = out.modes.every((x) => x.stable);
    return out;
  }

  /** A rotor craft in level forward flight: for a speed, the collective (blade pitch) and the forward tilt of the craft that carry the weight and balance the drag, with
   *  the rotors at their set speed. Returns { ok, pitch, alpha (negative = nose down), torqueShare (blade torque over what the motors give), ec, rpm, thrust } or
   *  { ok: false, reason }. Not a flight-dynamics model: no flapping and the cyclic is not used for trim; the blades are averaged round the circle. */
  function rotorLevel(model, body, alt, V, opts) {
    opts = opts || {};
    const mp = ready(model, opts.fuel === undefined ? model.fuel : opts.fuel);
    const a = env(body, alt), W = mp.mass * a.g, VV = Math.max(V, 3);
    const saved = model.opts.blade;
    const at = (al, p) => {
      model.opts.blade = p;
      const r = aero(model, a, VV, al, 0, mp.cm), tt = thrust(model, a, VV, 1, al);
      return { r: r, tt: tt, fy: r.L + dot(tt.F, r.lhat) - W, fx: dot(tt.F, r.vhat) - r.D };
    };
    const pitchFor = (al) => {                                   // the smallest blade pitch that carries the weight at this tilt
      let prev = 0;
      for (let p = 1; p <= 45; p += 1) {
        if (at(al, p).fy >= 0) { let lo = prev, hi = p; for (let i = 0; i < 14; i++) { const mid = (lo + hi) / 2; if (at(al, mid).fy >= 0) hi = mid; else lo = mid; } return hi; }
        prev = p;
      }
      return null;
    };
    try {
      let last = null, found = null;
      for (let al = 6; al >= -50; al -= 2) {
        const p = pitchFor(al);
        if (p === null) { last = null; continue; }
        const st = at(al, p);
        if (last && last.fx < 0 && st.fx >= 0) { found = { lo: last.al, hi: al, plo: last.p }; break; }
        last = { al: al, p: p, fx: st.fx };
      }
      if (!found) return { ok: false, reason: last === null ? 'the blades cannot carry the weight at any pitch up to 45 degrees' : 'not enough forward thrust to hold this speed (even tilted 50 degrees forward)', V: V };
      let lo = found.lo, hi = found.hi;
      for (let i = 0; i < 14; i++) { const mid = (lo + hi) / 2, p = pitchFor(mid); if (p === null) { lo = mid; continue; } if (at(mid, p).fx < 0) lo = mid; else hi = mid; }
      const al = (lo + hi) / 2, p = pitchFor(al);
      const st = at(al, p);
      const rows = st.tt.rotors;
      return { ok: true, V: V, pitch: p, alpha: al, thrust: len(st.tt.F), drag: st.r.D, lift: st.r.L, torqueShare: Math.max(0, ...rows.map((x) => (x.motorTorque > 0 ? x.torque / x.motorTorque : 0))), limited: rows.some((x) => x.limited), ec: st.tt.ec, rpm: rows.length ? rows[0].rpm : 0, weight: W };
    } finally { model.opts.blade = saved; }
  }

  /** rotorLevel over a range of speeds (m/s): the table of collective, tilt, motor load and charge, and the fastest speed it can hold. */
  function rotorEnvelope(model, body, alt, opts) {
    opts = opts || {};
    const speeds = opts.speeds || [10, 20, 30, 40, 50, 60, 80, 100, 120];
    const rows = speeds.map((V) => rotorLevel(model, body, alt, V, opts));
    let vmax = 0;
    for (const r of rows) if (r.ok && (r.torqueShare <= 1.001 || r.limited)) vmax = r.V;
    return { rows: rows, vmax: vmax };
  }


  /** Turning at an altitude and speed: the most load factor the wings can give (at the angle of attack limit), the most the engines can hold (the thrust that cancels the
   *  extra drag), the turn rate and radius and the bank angle for each, and the time to roll to 60 degrees of bank from the control power. The craft is a point mass
   *  turning in a plane; no structural limit (the game has none for the parts' load beyond joint strength, which is not modelled), no pilot. */
  function turn(model, body, alt, V, opts) {
    opts = opts || {};
    const base = level(model, body, alt, V, opts);
    if (!base.ok) return { ok: false, reason: base.reason };
    const at = (n) => level(model, body, alt, V, Object.assign({}, opts, { load: n }));
    const most = (good) => { let lo = 1, hi = 15; if (good(at(hi))) return hi; for (let i = 0; i < 16; i++) { const mid = (lo + hi) / 2; if (good(at(mid))) lo = mid; else hi = mid; } return lo; };
    const nMax = most((r) => r.ok), nSus = most((r) => r.ok && r.excess >= 0);
    const g = base.W / base.mass, rad = Math.PI / 180;
    const pack = (n) => { const w = n > 1 ? (g * Math.sqrt(n * n - 1)) / V : 0; return { n: n, rate: w / rad, radius: w > 0 ? V / w : Infinity, bank: Math.acos(1 / n) / rad }; };
    const la = lateral(model, body, alt, V, base.alpha, opts);
    const accel = Math.max(1e-6, la.accel.roll * rad);
    return { ok: true, instant: pack(nMax), sustained: pack(nSus), rollTime60: 2 * Math.sqrt((60 * rad) / accel), rollAccel: la.accel.roll, V: V, alt: alt };
  }

  /** What the game does with the stick on a rotor blade (ModuleControlSurface.RotatingCtrlSurfaceUpdate, read from the code; the labels "cyclic", "collective" and "none" are the
   *  game's own words for it). Each blade turns by range x authority x 0.01 x input x (its share for that axis), plus its deploy angle:
   *  - an axis along the rotor's own axis: none (a lone rotor cannot yaw the craft by its blade pitch);
   *  - otherwise the torque of the blade's lift about the hub (the arm from the hub to the blade's centre of lift, crossed with the lift) is compared with the torque the hub's
   *    distance from the centre of mass gives about that axis: when the first is larger the blade gets the normalised component of its own torque (cyclic: the blade's pitch
   *    follows where it is in the turn); when the hub offset wins the blade gets plus or minus one by the side of the centre of mass it is on (collective, so a quadcopter
   *    changes the pitch of whole rotors).
   *  Here: for each rotor whose blades answer to the controls (the helicopter blades; the propeller and fan blades have all three switched off), the torque a full stick gives on
   *  each axis, averaged round the turn, and the mode it works in. Returns { axes: { pitch, roll, yaw: { accel (deg/s^2), mode, moment } }, rotors } or null. */
  function bladeControl(model, hv, run, cm, I, dp, up) {
    const rotors = model.rotors.filter((r) => r.blades.length);
    const axes = [['pitch', model.r, I.pitch], ['roll', model.f, I.roll], ['yaw', up, I.yaw]];
    const out = { pitch: { moment: 0, modes: {} }, roll: { moment: 0, modes: {} }, yaw: { moment: 0, modes: {} } };
    let any = false, ignored = 0;
    for (const rt of rotors) {
      const es = rt.blades.map((bi) => model.byIndex[bi]).filter(Boolean);
      const usable = es.filter((e) => { const l = e.fd.lift.find((x) => x.disp); return l && l.range && !(l.noPitch && l.noRoll && l.noYaw); });
      if (!usable.length) { ignored += es.length; continue; }
      const hi = run(rt, hv.hoverPitch + dp), lo = run(rt, hv.hoverPitch - dp);
      const dF = mul(sub(hi.F, lo.F), 1 / (2 * dp));                       // the change of the rotor's force for one degree of blade pitch (kN)
      const kN = len(dF);
      if (!(kN > 0)) continue;
      const L = unit(dF), k = kN / es.length;                               // per blade
      const hubArm = sub(rt.pos, cm), v8 = cross(hubArm, L);
      const radial = (P0) => { const d = sub(P0, rt.pos); return sub(d, mul(rt.axis, dot(d, rt.axis))); };
      for (const [key, ax] of axes) {
        const along = Math.abs(dot(rt.axis, ax)) >= 0.9962;                 // the axis is the rotor's own axis: no blade control
        if (along) { out[key].modes.none = (out[key].modes.none || 0) + 1; continue; }
        let sum = 0, nPh = 12, cyc = 0, col = 0;
        for (let ph = 0; ph < nPh; ph++) {
          for (const e of usable) {
            const l = e.fd.lift.find((x) => x.disp);
            if ((key === 'pitch' && l.noPitch) || (key === 'roll' && l.noRoll) || (key === 'yaw' && l.noYaw)) continue;
            const rc = rotAbout(radial(e.col), rt.axis, (360 * ph) / nPh + (360 * es.indexOf(e)) / es.length);
            const v7 = cross(rc, L), a7 = dot(v7, ax), a8 = dot(v8, ax), m7 = len(v7);
            let comp;
            if (m7 > Math.abs(a8)) { comp = m7 > 0 ? a7 / m7 : 0; cyc++; }
            else { const m8 = len(v8); comp = m8 > 0 && Math.abs(a8 / m8) >= 0.01 ? Math.sign(a8) : 0; col++; }
            const dMax = l.range * (l.auth === undefined ? 100 : l.auth) * 0.01;      // degrees of blade pitch at full stick
            sum += k * dMax * comp * dot(cross(add(hubArm, rc), L), ax);
          }
        }
        out[key].moment += sum / nPh;
        const m = cyc > col ? 'cyclic' : 'collective';
        out[key].modes[m] = (out[key].modes[m] || 0) + 1;
        any = true;
      }
    }
    if (!any && !ignored) return null;
    const deg = 180 / Math.PI, res = { rotorsIgnoring: ignored, axes: {} };
    for (const [key, , Iz] of axes) {
      const o = out[key], modes = Object.keys(o.modes).sort((a, b) => o.modes[b] - o.modes[a]);
      res.axes[key] = { moment: Math.abs(o.moment), accel: (Math.abs(o.moment) / Math.max(1e-9, Iz)) * deg, mode: modes.length ? modes[0] : 'none' };
    }
    return res;
  }

  /** A helicopter's yaw and differential control at the hover: the torque the rotors put on the airframe (signed by the way each spins; counter-rotating rotors cancel),
   *  how much is left over, and what a change of blade pitch of `dp` degrees (default 2) on one side against the other can do about roll, pitch and yaw. */
  function rotorControl(model, body, alt, opts) {
    opts = opts || {};
    const hv = hover(model, body, alt, opts);
    if (!hv || hv.hoverPitch === null) return null;
    const a = env(body, alt || 0), up = model.u, dp = opts.dp || 2;
    const mp = ready(model, opts.fuel === undefined ? model.fuel : opts.fuel), cm = mp.cm;
    const lifters = model.rotors.filter((r) => r.blades.length && Math.abs(dot(r.axis, up)) > 0.7);
    const run = (rt, p) => { const rpm = (opts.rpm || model.opts.rpm || rt.rpmMax) * rt.limit; return rotorRun(model, rt, a, model.f, 0, rpm, p, up); };
    let net = 0, total = 0;
    const rows = lifters.map((rt) => {
      const r0 = run(rt, hv.hoverPitch), spin = rt.ccw ? 1 : -1, axUp = Math.sign(dot(rt.axis, up)) || 1;
      const q = spin * axUp * r0.torque;                                   // the torque the blades put back on the craft about the vertical, sign = way round
      net += q; total += r0.torque;
      const arm = sub(rt.pos, cm);
      return { rt: rt, r0: r0, q: q, armF: dot(arm, model.f), armR: dot(arm, model.r), dT: 0, dQ: 0 };
    });
    // raise the blade pitch on the side that is wanted up and lower it on the other, for each axis
    const moment = (armKey) => rows.reduce((m, r) => { if (!r[armKey]) return m; const up1 = run(r.rt, hv.hoverPitch + dp), dn1 = run(r.rt, hv.hoverPitch - dp); return m + Math.abs(r[armKey]) * (dot(up1.F, up) - dot(dn1.F, up)) / 2; }, 0);
    const Mroll = moment('armR'), Mpitch = moment('armF');
    let Myaw = 0;
    for (const r of rows) Myaw += (run(r.rt, hv.hoverPitch + dp).torque - run(r.rt, hv.hoverPitch - dp).torque) / 2;      // pitch up on the rotors that turn one way and down on the others: the changes add
    const I = inertia(model, opts.fuel === undefined ? model.fuel : opts.fuel), deg = 180 / Math.PI;
    // rotors that do not point up (a tail rotor): the thrust they can add or take away, at their arm from the centre of mass, turns the craft about the vertical
    const side = model.rotors.filter((r) => r.blades.length && Math.abs(dot(r.axis, up)) <= 0.7);
    let tail = null;
    if (side.length) {
      let My = 0, T0 = 0;
      for (const rt of side) {
        const hi = run(rt, hv.hoverPitch + dp), lo = run(rt, hv.hoverPitch - dp), arm = sub(rt.pos, cm);
        const dF = mul(sub(hi.F, lo.F), 0.5);
        My += Math.abs(dot(cross(arm, dF), up));
        T0 += len(run(rt, hv.hoverPitch).F);
      }
      tail = { rotors: side.length, thrust: T0, moment: My, accel: (My / Math.max(1e-9, I.yaw)) * deg };
    }
    const blades = bladeControl(model, hv, run, cm, I, dp, up);
    return { blades: blades, tail: tail, rotors: rows.length, net: net, total: total, imbalance: total > 0 ? Math.abs(net) / total : 0, balanced: total > 0 && Math.abs(net) / total < 0.05,
      roll: { moment: Mroll, accel: (Mroll / Math.max(1e-9, I.roll)) * deg }, pitch: { moment: Mpitch, accel: (Mpitch / Math.max(1e-9, I.pitch)) * deg }, yaw: { moment: Math.abs(Myaw), accel: (Math.abs(Myaw) / Math.max(1e-9, I.yaw)) * deg }, dp: dp, hoverPitch: hv.hoverPitch };
  }

  /** The speed a craft comes down at under its deployed parachutes at an altitude (m/s): the drag of the chutes' deployed drag cubes, flow along the chute's own axis,
   *  against the weight (the rest of the craft's drag is left out, so this is a little high). model must be built with opts.chutes. */
  function chuteSpeed(model, body, alt, opts) {
    opts = opts || {};
    const mp = ready(model, opts.fuel === undefined ? model.fuel : opts.fuel), a = env(body, alt), W = mp.mass * a.g;
    const chutes = model.parts.filter((e) => /parachute/i.test(e.id) && e.cube);
    if (!chutes.length) return null;
    const force = (V) => {
      const mach = a.sound > 0 ? V / a.sound : 0, qk = (0.5 * a.rho * V * V) / 1000;
      let f = 0;
      for (const e of chutes) { const c = cubeDrag(e, [0, -1, 0], mach, a.rho * V); f += qk * c.areaDrag * P.cubeMult * c.pr * P.dragMult; }
      return f;
    };
    if (a.rho <= 0 || force(300) < W) return { speed: null, weight: W, chutes: chutes.length, reason: 'the air is too thin for these parachutes to slow this craft' };
    let lo = 0.5, hi = 300;
    for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (force(mid) < W) lo = mid; else hi = mid; }
    return { speed: (lo + hi) / 2, weight: W, mass: mp.mass, chutes: chutes.length };
  }

  /** A parachute descent flown the way the game opens the chutes (ModuleParachute.FixedUpdate, read from its code): straight down from a height and speed, every chute armed at the start.
   *  A chute goes SEMI-DEPLOYED when the static pressure (atmospheres) is above its `minAirPressureToOpen` (or the height rule below is met) and the craft is moving; the semi animation lasts
   *  1 / semiDeploymentSpeed seconds, and the drag moves from the packed to the semi-deployed drag cube as (progress ^ deploymentCurve); it goes FULLY DEPLOYED once the craft is under
   *  `deployAltitude` above sea level or has ground within that distance below it, with 1 / deploymentSpeed seconds to the deployed cube. Drag from the chutes only (as chuteSpeed: the rest of
   *  the craft is left out). opts: alt (m above sea level to start), speed (m/s down), ground (height of the ground above sea level, m), fuel, dt. Returns { events [{ t, alt, speed, what }],
   *  touchdown speed, time, peakG, openG (the worst load while a chute opens), samples [{ t, alt, speed, g }] } or null with no parachute. model must be built with opts.chutes. */
  function chuteDescent(model, body, opts) {
    opts = opts || {};
    const chutes = model.parts.filter((e) => e.chuteCubes && e.fd && e.fd.chute);
    if (!chutes.length) return null;
    const mp = ready(model, opts.fuel === undefined ? model.fuel : opts.fuel), a0 = env(body, 0), g = a0.g, m = mp.mass, ground = opts.ground || 0;
    const st = chutes.map((e) => ({ e: e, state: 'armed', t0: 0 }));
    let alt = opts.alt === undefined ? 5000 : opts.alt, v = opts.speed === undefined ? 100 : opts.speed, t = 0;
    const dt = opts.dt || 0.05, events = [], samples = [];
    let peakG = 0, openG = 0, nextSample = 0;
    const pAtm = (a) => a.p * 0.009869232667160128;
    const force = (a, V) => {
      let f = 0;
      const mach = a.sound > 0 ? V / a.sound : 0, qk = (0.5 * a.rho * V * V) / 1000;
      for (const c of st) {
        const cc = c.e.chuteCubes, fd = c.e.fd.chute;
        let w1 = cc.packed, w2 = cc.packed, L = 0;
        if (c.state === 'semi' || c.state === 'semiDone' || c.state === 'full') {
          const dur = c.state === 'full' ? 1 / fd.full : 1 / fd.semi;
          const prog = c.state === 'semiDone' ? 1 : Math.min(1, (t - c.t0) / dur);
          L = Math.pow(prog, fd.curve);
          if (c.state === 'full') { w1 = cc.semi; w2 = cc.full; } else { w1 = cc.packed; w2 = cc.semi; }
        }
        const one = (w) => { const q = cubeDrag(w, [0, -1, 0], mach, a.rho * V); return qk * q.areaDrag * P.cubeMult * q.pr * P.dragMult; };
        f += (1 - L) * one(w1) + (L > 0 ? L * one(w2) : 0);
      }
      return f;
    };
    for (let i = 0; i < 400000; i++) {
      const a = env(body, Math.max(0, alt));
      for (const c of st) {
        const fd = c.e.fd.chute, high = alt - ground;
        const should = alt < fd.alt || high <= fd.alt;
        if (c.state === 'armed' && (pAtm(a) > fd.open || should) && v > 1) { c.state = 'semi'; c.t0 = t; events.push({ t: t, alt: alt, speed: v, what: (c.e.id || 'chute') + ' semi-deployed' }); }
        else if (c.state === 'semi' && t - c.t0 >= 1 / fd.semi) c.state = 'semiDone';
        if ((c.state === 'semiDone' || c.state === 'semi') && should && (c.state === 'semiDone')) { c.state = 'full'; c.t0 = t; events.push({ t: t, alt: alt, speed: v, what: (c.e.id || 'chute') + ' fully deployed' }); }
      }
      const F = force(a, v), acc = g - F / m;       // down is positive
      const gl = F / (m * 9.80665);
      if (gl > peakG) peakG = gl;
      if (st.some((c) => c.state === 'semi' || c.state === 'full') && t > 0 && gl > openG) openG = gl;
      if (t >= nextSample) { samples.push({ t: t, alt: alt, speed: v, g: gl }); nextSample += 1; }
      v = Math.max(0, v + acc * dt); alt -= v * dt; t += dt;
      if (alt <= ground) { events.push({ t: t, alt: ground, speed: v, what: 'touchdown' }); return { events: events, touchdown: v, time: t, peakG: peakG, openG: openG, samples: samples, mass: m, chutes: chutes.length }; }
    }
    return { events: events, touchdown: v, time: t, peakG: peakG, openG: openG, samples: samples, mass: m, chutes: chutes.length, unfinished: true };
  }

  /** The area (m2) the game uses for a parachute's heating: its deployed drag cube along the fall direction, times the drag multipliers (ModuleParachute.GetArea). */
  function chuteArea(e) {
    const q = cubeDrag(e.chuteCubes.full, [0, -1, 0], 0, 0);
    return q.areaDrag * P.cubeMult * P.dragMult;
  }

  /** Climb rate (m/s) and flight-path angle (degrees) at full throttle from the level-flight figures (the excess thrust over weight). */
  function climb(lv) {
    if (!lv || !lv.ok) return null;
    const sg = clamp(lv.excess / lv.W, -1, 1);
    return { gamma: (Math.asin(sg) * 180) / Math.PI, rate: lv.V * sg };
  }

  /** Envelope of a craft over altitudes and speeds on a body: for each altitude the slowest level speed, the fastest, the best climb rate and the speed for it,
   *  and the service ceiling (the highest altitude where the best climb rate is still 0.5 m/s). opts: alts (m), speeds (m/s), fuel, alphaMax. */
  function envelope(model, body, opts) {
    opts = opts || {};
    const top = (Data.ATMOSPHERES[body.id] || { depth: 0 }).depth;
    const alts = opts.alts || Array.from({ length: 15 }, (_, i) => Math.round((i * top * 0.55) / 14 / 100) * 100);
    const speeds = opts.speeds || [];
    if (!speeds.length) for (let v = 20; v <= 1400; v *= 1.12) speeds.push(Math.round(v));
    const rows = [];
    let ceiling = null;
    for (const alt of alts) {
      let vmin = null, vmax = null, best = null;
      for (const V of speeds) {
        const lv = level(model, body, alt, V, { fuel: opts.fuel, alphaMax: opts.alphaMax });
        if (!lv.ok) continue;
        if (vmin === null) vmin = V;
        const cl = climb(lv);
        if (lv.excess >= 0) { vmax = V; if (!best || cl.rate > best.rate) best = { V: V, rate: cl.rate, gamma: cl.gamma, alpha: lv.alpha }; }
      }
      rows.push({ alt: alt, vmin: vmin, vmax: vmax, best: best });
      if (best && best.rate >= 0.5) ceiling = alt;
    }
    return { rows: rows, ceiling: ceiling };
  }

  /** Cruise range and endurance at a constant altitude and speed: the fuel burns in steps and the trim is solved again as the craft gets lighter.
   *  Returns { range (m), time (s), fuelUsed (t) }, or null when the craft cannot cruise there at the start. */
  function cruise(model, body, alt, V, opts) {
    opts = opts || {};
    const f0 = opts.fuel === undefined ? model.fuel : opts.fuel;
    const fuelMass = model.mass(f0).fuel;
    let burned = 0, t = 0, x = 0;
    const steps = 24;
    for (let i = 0; i < steps; i++) {
      const lv = level(model, body, alt, V, { fuel: Math.max(0, f0 * (1 - burned / Math.max(1e-9, fuelMass))), alphaMax: opts.alphaMax });
      if (!lv.ok || lv.thrustAvailable < lv.thrustNeeded) return i === 0 ? null : { range: x, time: t, fuelUsed: burned };
      const flow = lv.fuelFlow * (lv.thrustNeeded / Math.max(1e-9, lv.thrustAvailable));     // fuel flow follows the thrust used
      if (!(flow > 0)) return i === 0 ? null : { range: x, time: t, fuelUsed: burned };
      const dm = (fuelMass * (1 - (opts.reserve || 0))) / steps, dt = dm / flow;
      t += dt; x += V * dt; burned += dm;
    }
    return { range: x, time: t, fuelUsed: burned };
  }

  /** Ground roll to lift-off with the engines at full throttle, wheels rolling with friction coefficient mu. The craft rolls with its nose at `groundPitch` degrees (0: the wheels hold it
   *  level) until the speed reaches `rotate` (m/s; by default the speed at which the lift at `pitch` would carry the weight), then the pilot raises the nose to `pitch` at `rate` degrees
   *  per second (4) and the craft leaves the ground when lift (plus the engines' upward share) reaches the weight. opts: fuel, alt, mu, pitch (8), groundPitch (0), rotate, rate, tail
   *  (the highest pitch the tail clears, deg; only reported). Returns { distance, time, vRotate (speed at lift-off), vR (speed the nose was raised), alpha, rotateTime } or null if the craft never gets there. */
  function takeoff(model, body, opts) {
    opts = opts || {};
    const mu = opts.mu === undefined ? 0.03 : opts.mu, pitch = opts.pitch === undefined ? 8 : opts.pitch, ground = opts.groundPitch === undefined ? 0 : opts.groundPitch, rate = opts.rate || 4;
    const mp = ready(model, opts.fuel === undefined ? model.fuel : opts.fuel);
    const a = env(body, opts.alt || 70), W = mp.mass * a.g;
    const liftAt = (V, al) => { const r = aero(model, a, Math.max(V, 0.1), al, 0, mp.cm), tt = thrust(model, a, Math.max(V, 0.1), 1, al); return { r: r, tt: tt, lift: r.L + dot(tt.F, r.lhat) }; };
    // the speed the lift at the take-off pitch carries the weight: the default rotation speed
    let vR = opts.rotate;
    let vMin = null;
    if (vR === undefined) {
      for (let V = 5; V <= 400; V *= 1.03) if (liftAt(V, pitch).lift >= W) { vMin = V; break; }
      if (vMin === null) return null;
    }
    // a craft short of thrust cannot swing its nose up at that speed (the drag of the lift stops it accelerating): a pilot rolls faster first, so later rotation speeds are tried
    const tries = opts.rotate !== undefined ? [opts.rotate] : [1, 1.15, 1.3, 1.5, 1.75, 2, 2.4].map((k) => vMin * k);
    for (const vr of tries) {
      const r = run(vr);
      if (r) return r;
    }
    return null;
    function run(vR) {
      let V = 0, x = 0, t = 0, al = ground, rotating = false, tr = 0;
      for (let i = 0; i < 8000; i++) {
        if (!rotating && V >= vR) rotating = true;
        if (rotating) { al = Math.min(pitch, al + rate * 0.1); }
        const st = liftAt(V, al);
        if (st.lift >= W && (rotating || al >= pitch || ground >= pitch)) return { distance: x, time: t, vRotate: V, vR: vR, alpha: al, rotateTime: tr, tail: opts.tail };
        const accel = (dot(st.tt.F, st.r.vhat) - st.r.D - mu * Math.max(0, W - st.lift)) / mp.mass;
        if (accel <= 0.01 && V > 1) return null;
        const dt = rotating ? 0.1 : Math.min(0.5, 1 / Math.max(accel, 0.5));
        V += accel * dt; x += V * dt; t += dt; if (rotating) tr += dt;
      }
      return null;
    }
  }

  /**
   * The take-off settings that give the shortest ground run: the pitch the nose is raised to (up to `maxPitch`, 20 by default: the tail strike angle depends on the craft's geometry, so
   * set it) and the speed it is raised at (from 0.6 to 1.6 times the speed that lift carries the weight at that pitch). Returns { best: { pitch, rotate, distance, time, vRotate }, rows,
   * saved (the run with opts.pitch and the default rotation speed), evals }. opts as `takeoff`.
   */
  function bestTakeoff(model, body, opts) {
    opts = opts || {};
    const maxPitch = opts.maxPitch === undefined ? 20 : opts.maxPitch;
    const base = takeoff(model, body, Object.assign({}, opts, { pitch: Math.min(maxPitch, opts.pitch === undefined ? 8 : opts.pitch) }));
    if (!base) return { best: null, rows: [], saved: null };
    const res = Opt.search((x) => { const r = takeoff(model, body, Object.assign({}, opts, { pitch: x.pitch, rotate: x.rotate })); return r ? { score: r.distance + r.time * 0.01, r: r } : { score: Infinity }; },
      [{ name: 'pitch', lo: 2, hi: Math.max(3, maxPitch), step: 1 }, { name: 'rotate', lo: Math.max(5, Math.round(base.vR * 0.6)), hi: Math.round(base.vR * 1.6) + 1, step: 1 }], { budget: 150, keep: 6, maxEval: 400 });
    const rows = res.top.map((t) => ({ pitch: t.x.pitch, rotate: t.x.rotate, distance: t.info.r.distance, time: t.info.r.time, vRotate: t.info.r.vRotate }));
    return { best: rows[0] || null, rows: rows, saved: base, evals: res.evals };
  }

  /** Static pitch stability at an altitude and speed. The neutral point is where the aerodynamic forces' change with angle of attack acts: ahead of the centre of mass
   *  it is unstable. margin = how far the neutral point lies behind the centre of mass (m, positive = stable), measured along the craft's forward axis, as a share of
   *  the craft's length too. Worked out with the propellant full and nearly empty, since the centre of mass moves as the tanks drain, and at the trimmed angle of attack.
   *  opts: fuel (0..1, the state to report first), alphaMax. Returns null when the craft cannot fly level there. */
  function stability(model, body, alt, V, opts) {
    opts = opts || {};
    const a = env(body, alt);
    let lo = Infinity, hi = -Infinity;
    for (const e of model.parts) { const p = dot(e.pos, model.f); if (p < lo) lo = p; if (p > hi) hi = p; }
    const length = Math.max(1, hi - lo);
    const at = (frac) => {
      const lv = level(model, body, alt, V, { fuel: frac, alphaMax: opts.alphaMax });
      if (!lv.ok) return null;
      const mp = ready(model, frac), cm = mp.cm, al = lv.alpha;
      const r1 = aero(model, a, V, al + 0.5, lv.delta, cm), r0 = aero(model, a, V, al - 0.5, lv.delta, cm);
      const dL = r1.L - r0.L, dM = r1.Mpitch - r0.Mpitch;                    // per degree
      if (!(Math.abs(dL) > 1e-9)) return { frac: frac, alpha: al, dL: dL, dM: dM, margin: null, stable: dM < 0, cm: dot(cm, model.f), trimmed: lv.trimmed };
      const margin = -dM / dL;                                                // m behind the centre of mass; sign: dM and dL in kN m and kN per degree
      return { frac: frac, alpha: al, dL: dL, dM: dM, margin: margin, share: margin / length, stable: dM < 0, cm: dot(cm, model.f), np: dot(cm, model.f) - margin, trimmed: lv.trimmed, mass: mp.mass };
    };
    const f0 = opts.fuel === undefined ? model.fuel : opts.fuel;
    const full = at(f0), empty = at(Math.min(f0, 0.05));
    if (!full) return null;
    return { full: full, empty: empty, length: length, V: V, alt: alt, shift: empty ? full.cm - empty.cm : null };
  }

  /** The speeds that matter at one altitude, from level flight solved over a range of speeds with the propellant at opts.fuel: the stall (slowest level speed), the top speed,
   *  the best glide (highest lift over drag, engines off, so the glide ratio and the sink rate), the speed for the longest range (most distance per tonne of propellant,
   *  or per charge unit for an electric craft) and the longest endurance (least flow). Returns null when the craft cannot fly level anywhere there. */
  function speeds(model, body, alt, opts) {
    opts = opts || {};
    const list = opts.speeds || (() => { const o = []; for (let v = 20; v <= 1500; v *= 1.1) o.push(Math.round(v)); return o; })();
    let stall = null, vmax = null, glide = null, range = null, endur = null;
    for (const V of list) {
      const lv = level(model, body, alt, V, { fuel: opts.fuel, alphaMax: opts.alphaMax });
      if (!lv.ok) continue;
      if (stall === null) stall = V;
      if (!glide || lv.ld > glide.ld) glide = { V: V, ld: lv.ld, sink: V / Math.max(1e-9, lv.ld), alpha: lv.alpha };
      if (lv.excess < 0) continue;
      vmax = V;
      const share = lv.thrustAvailable > 0 ? lv.thrustNeeded / lv.thrustAvailable : 0;
      let flow = lv.fuelFlow * share, unit = 't', electric = false;
      if (!(flow > 0) && lv.ec) { flow = lv.ec * (lv.rotors ? 1 : share); unit = 'charge'; electric = true; }
      if (!(flow > 0)) continue;
      const row = { V: V, flow: flow, perUnit: V / flow, unit: unit, electric: electric, throttle: lv.throttle, alpha: lv.alpha };
      if (!range || row.perUnit > range.perUnit) range = row;
      if (!endur || row.flow < endur.flow) endur = row;
    }
    if (stall === null) return null;
    return { alt: alt, stall: stall, vmax: vmax, glide: glide, range: range, endurance: endur };
  }

  /** Cruising altitudes: the speeds at each altitude and which gives the longest range, the longest endurance, the highest top speed. Returns { rows, bestRange, bestEndurance, fastest }
   *  (rows carry the altitude and `speeds`' fields). opts: alts (m), fuel. */
  function cruiseAltitudes(model, body, opts) {
    opts = opts || {};
    const top = (Data.ATMOSPHERES[body.id] || { depth: 0 }).depth;
    const alts = opts.alts || Array.from({ length: 13 }, (_, i) => Math.round((i * top * 0.55) / 12 / 100) * 100);
    const rows = [];
    for (const alt of alts) {
      const s = speeds(model, body, alt, { fuel: opts.fuel, alphaMax: opts.alphaMax, speeds: opts.speeds });
      if (s) rows.push(s);
    }
    const best = (f, dir) => rows.filter((r) => f(r) !== null && f(r) !== undefined).reduce((b, r) => (!b || dir * (f(r) - f(b)) > 0 ? r : b), null);
    return { rows: rows, bestRange: best((r) => r.range && r.range.perUnit, 1), bestEndurance: best((r) => r.endurance && r.endurance.flow, -1), fastest: best((r) => r.vmax, 1) };
  }

  return { chuteArea: chuteArea, stability: stability, speeds: speeds, cruiseAltitudes: cruiseAltitudes, dynamics: dynamics, eigen: eigen, turn: turn, rotorControl: rotorControl, chuteSpeed: chuteSpeed, chuteDescent: chuteDescent, inertia: inertia, authority: authority, lateral: lateral, rotorLevel: rotorLevel, rotorEnvelope: rotorEnvelope, rotorRun: rotorRun, capOf: capOf, ready: ready, hover: hover, level: level, climb: climb, envelope: envelope, cruise: cruise, takeoff: takeoff, bestTakeoff: bestTakeoff, bladePitch: bladePitch, moment: moment, G0: G0, curve: curve, env: env, build: build, aero: aero, thrust: thrust, rotorThrust: rotorThrust, pitchSigns: pitchSigns, orientation: orientation, massProps: massProps, rot: rot, dot: dot, add: add, sub: sub, mul: mul, cross: cross, unit: unit, OXYGEN: OXYGEN };
});
