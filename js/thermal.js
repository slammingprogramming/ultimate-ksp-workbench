// SPDX-License-Identifier: AGPL-3.0-or-later
/* Skin and core heating of a craft in the air, and ablative heat shields (KSPThermal). Pure logic, no DOM access.
 *
 * The equations are the game's own (FlightIntegrator, ModuleAblator, OcclusionCone/OcclusionData, read from Assembly-CSharp.dll with tools/ildump; constants from
 * Physics.cfg through js/flight-data.js, part values from the part files): docs/RESEARCH.md section 13.
 *  - shock temperature  = speed (low Mach) blended to 21 * speed^0.75 (high Mach) by clamp01((M - 2) / 3)^3, times the body's shock multiplier; the air next to the part is
 *    max(air temperature, that);
 *  - convective coefficient = density term * (8.14 + speed) * 4 (low Mach) blended to 1e-7 * 7 * density term * speed^3 by the same factor; the density term is
 *    sqrt(density) up to 1 kg/m3, density above;
 *  - per part: area = Lerp(radiative area, exposed area, -0.2 + (M - 0.8) / 0.7), flux = (Lerp(air T, shock T, temperature multiplier) - skin T) * coefficient * area * 0.001 *
 *    the part's convective constant * the occlusion's coefficient multiplier * the turbulence multiplier (1 to 50 as density * speed * Cd goes 100 to 200), the coefficient capped
 *    by skin thermal mass * exposed share; skin radiates sigma * T^4 * emissivity * area; the skin and the core exchange heat by conduction;
 *  - ablator: above its threshold temperature it burns loss = lossConst * exp(lossExp / skin T) * its capacity (units per second), carrying away
 *    pyrolysisLossFactor * specific heat * (loss * density) kW from the skin, and conducts only reentryConductivity into the craft while it faces the air.
 * Simplified (said in the docs): the shock cones are worked out for parts on the flow axis from their bounding boxes; one skin temperature per part (no separate
 * exposed and unexposed skin); sunlight and heat from the planet are left out; links between parts use a contact area estimated from the stack nodes; engine heat is not
 * included. Nothing here is compared with a real flight.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./flight-data.js'), require('./career-data.js'), require('./aero.js'));
  else root.KSPThermal = factory(root.KSPFlightData, root.KSPCareerData, root.KSPAero);
})(typeof self !== 'undefined' ? self : this, function (FD, CD, A) {
  'use strict';

  const K = FD.physics.thermal;
  const P = FD.physics;
  const SIGMA = 5.670373e-8;
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const lerp = (a, b, t) => a + (b - a) * clamp01(t);               // the game's UtilMath.Lerp clamps
  const lerpU = (a, b, t) => a + (b - a) * t;
  const FACE = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  // OcclusionCone constants (static fields of the class)
  const OC = { detHeat: 0.5, detCoeff: 1, behindHeat: 0.4, behindCoeff: 1, machAngle: 0.05, startAngle: 1.5393804002589986, endAngle: 1.1309733552923256,
    obAngle: 0.8, obPart: 0.25, obMin: 1.05, coneHeat: 0.75, coneCoeff: 1, cylHeat: 0.55, cylCoeff: 1 };

  /** Shock temperature and convective coefficient of the air at density rho (kg/m3), speed V (m/s), Mach mach, air temperature T (K); body = { shock, convection } multipliers. */
  function air(rho, V, mach, T, body) {
    body = body || {};
    const f = Math.pow(clamp01((mach - K.newtonianMachTempLerpStartMach) / (K.newtonianMachTempLerpEndMach - K.newtonianMachTempLerpStartMach)), K.newtonianMachTempLerpExponent);
    const lowT = K.newtonianTemperatureFactor * V, highT = K.machTemperatureScalar * Math.pow(Math.max(0, V), K.machTemperatureVelocityExponent);
    const shockT = lerpU(lowT, highT, f) * (body.shock === undefined ? 1 : body.shock) * (body.heatScale === undefined ? 1 : body.heatScale);
    const dens = (e) => (rho <= 1 ? Math.pow(Math.max(0, rho), e) : rho);
    const low = dens(K.newtonianDensityExponent) * (K.newtonianConvectionFactorBase + Math.pow(V, K.newtonianVelocityExponent)) * K.newtonianConvectionFactorTotal;
    const high = 1e-7 * K.machConvectionFactor * dens(K.machConvectionDensityExponent) * Math.pow(V, K.machConvectionVelocityExponent);
    const coeff = lerpU(low, high, f) * (body.convection === undefined ? 1 : body.convection);
    return { shockT: shockT, extT: Math.max(T, shockT), coeff: coeff, f: f };
  }

  // ---- geometry of one part for a flow direction ------------------------------------------------------------------------------------------
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
  const conj = (q) => [-q[0], -q[1], -q[2], q[3]];

  /** Bounding box of a part in craft axes: eight corners from the drag cube's centre and size. */
  function corners(e) {
    const cb = e.fd.cubes && e.fd.cubes[0];
    if (!cb) return null;
    const c = cb.c, s = cb.s, out = [];
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
      const loc = [c[0] + sx * s[0] / 2, c[1] + sy * s[1] / 2, c[2] + sz * s[2] / 2];
      const w = A.rot(e.q, loc);
      out.push([w[0] + e.pos[0], w[1] + e.pos[1], w[2] + e.pos[2]]);
    }
    return out;
  }

  /** Occlusion of every part by the ones upstream: temperature, coefficient and area multipliers (the game's cone model, for parts on the flow axis).
   *  vh: the direction the craft moves, in craft axes. */
  function occlusion(parts, vh, mach) {
    const sqm = Math.sqrt(Math.max(0, mach));
    const e1 = Math.abs(vh[1]) < 0.9 ? unit(cross(vh, [0, 1, 0])) : unit(cross(vh, [1, 0, 0])), e2 = cross(vh, e1);
    const info = parts.map((p) => {
      if (!p.corners) return null;
      let dmin = 1e9, dmax = -1e9, x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, cd = 0;
      for (const c of p.corners) {
        const d = dot(c, vh), x = dot(c, e1), y = dot(c, e2);
        dmin = Math.min(dmin, d); dmax = Math.max(dmax, d); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); cd += d / 8;
      }
      const w = x1 - x0, h = y1 - y0, radius = Math.max(1e-3, Math.sqrt(Math.max(w * h, 1e-6)) / 2), len = Math.max(1e-3, dmax - dmin);
      return { p: p, dmax: dmax, dmin: dmin, cd: cd, x0: x0, x1: x1, y0: y0, y1: y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, radius: radius, inv: Math.min(1, radius / len) };
    });
    const order = info.filter(Boolean).sort((a, b) => b.dmax - a.dmax);          // the part furthest into the flow first
    const cones = [];
    const ang = mach > 0 ? Math.asin(Math.min(1, 1 / Math.max(1, sqm))) : 1.5;
    const thresh = 0.7957 * (1 - 1 / Math.max(1, mach * sqm));
    for (const o of order) {
      let temp = 1, coeff = 1, area = 1;
      for (const c of cones) {
        const w = o.x1 - o.x0, h = o.y1 - o.y0;
        // share of the part's projected box that lies over the occluder's box (the rectangle intersection of the game)
        const ox = Math.max(0, Math.min(o.x1, c.x1) - Math.max(o.x0, c.x0)), oy = Math.max(0, Math.min(o.y1, c.y1) - Math.max(o.y0, c.y0));
        const f = w * h > 0 ? clamp01((ox * oy) / (w * h)) : 0;
        if (f <= 0) continue;
        // inside the shock cone at the part's depth: the fraction of its projected disc within the cone's radius there
        const rs = c.radius + Math.max(0, c.noseDot - o.cd) * Math.tan(c.shockAngle);
        const dist = Math.hypot(o.cx - c.cx, o.cy - c.cy);
        let inCone = f;
        if (f < 0.99) inCone = clamp01((Math.min(rs, o.radius + dist) - Math.max(0, dist - o.radius)) / (2 * o.radius));
        inCone = Math.max(inCone, 0);
        // inside the cylinder (the occluder's own radius, behind its nose): the share of the part's eight corners there
        let g = 0;
        for (const q of o.p.corners) {
          const dx = dot(q, e1) - c.cx, dy = dot(q, e2) - c.cy;
          if (dx * dx + dy * dy <= c.radius * c.radius && dot(q, vh) < c.cylNoseDot) g += 0.125;
        }
        g = Math.min(g, inCone);
        const fc = inCone;
        temp = (1 - fc) * temp + (fc - g) * c.shockTemp + g * c.occTemp;
        coeff = (1 - fc) * coeff + (fc - g) * c.shockCoeff + g * c.occCoeff;
        area *= (1 - g) + g * c.occArea;
        if (area <= 0.001) { area = 0; break; }
      }
      o.p.mult = { temp: temp, coeff: coeff, area: area };
      if (area > 0) {
        const blunt = Math.asin(o.inv) > thresh;
        const c = { x0: o.x0, x1: o.x1, y0: o.y0, y1: o.y1, cx: o.cx, cy: o.cy, radius: o.radius, cylNoseDot: o.dmax, noseDot: o.dmax };
        if (blunt) {
          c.shockAngle = lerp(OC.endAngle, OC.startAngle, sqm * OC.machAngle);
          c.occTemp = 0; c.occCoeff = 0; c.occArea = 0;
          c.shockTemp = OC.behindHeat; c.shockCoeff = OC.behindCoeff;
          o.p.mult.temp = temp < OC.detHeat - 0.05 ? OC.behindHeat : OC.detHeat;
          o.p.mult.coeff = coeff < OC.detCoeff - 0.05 ? OC.behindCoeff : OC.detCoeff;
        } else {
          c.shockAngle = Math.max(Math.asin(o.inv) * OC.obMin, ang * OC.obAngle + Math.asin(o.inv) * OC.obPart);
          c.occArea = 1;
          c.occTemp = Math.min(Math.max(temp, OC.behindHeat), OC.cylHeat); c.shockTemp = Math.min(Math.max(temp, OC.behindHeat), OC.coneHeat);
          c.occCoeff = Math.min(Math.max(coeff, OC.behindCoeff), OC.cylCoeff); c.shockCoeff = Math.min(Math.max(coeff, OC.behindCoeff), OC.coneCoeff);
        }
        cones.push(c);
      }
    }
    return cones.length;
  }

  // ---- the craft ---------------------------------------------------------------------------------------------------------------------------
  /** Thermal state of every part of a built craft model (Aero.build): masses, areas, limits, ablator stock. opts: fuel (0..1 of the burnable propellant left, default 0.1), startT (K, 300). */
  function prepare(model, opts) {
    opts = opts || {};
    const frac = opts.fuel === undefined ? 0.1 : opts.fuel, T0 = opts.startT === undefined ? 300 : opts.startT;
    const shc0 = K.standardSpecificHeatCapacity;
    const parts = [];
    for (const e of model.parts) {
      const th = e.fd.th || {};
      let mass = e.dry;
      for (const k of Object.keys(e.res)) mass += e.res[k] * (model.burn && model.burn.has(k) ? frac : 1);
      const area = e.area ? e.area.reduce((a, b) => a + b, 0) : 0;
      const shc = shc0 * (th.tmm === undefined ? 1 : th.tmm);
      const skinMass = Math.max(0.1, Math.min(0.001 * (th.skinMass === undefined ? 1 : th.skinMass) * (th.skinTmm === undefined ? 1 : th.skinTmm) * area * shc, mass * shc * 0.5));
      const core = Math.max(0.1, mass * shc - skinMass);
      const ab = th.ablator && th.ablator.res ? th.ablator : null;
      const abRes = ab && e.p.res && e.p.res[ab.res] ? e.p.res[ab.res] : null;
      parts.push({
        e: e, i: e.i, id: e.id, mass: mass, area: area, corners: corners(e), skinMass: skinMass, core: core,
        skinT: T0, coreT: T0, peakSkin: T0, peakCore: T0,
        maxT: th.maxTemp === undefined ? 2000 : th.maxTemp, skinMax: th.skinMaxTemp === undefined || th.skinMaxTemp < 0 ? (th.maxTemp === undefined ? 2000 : th.maxTemp) : th.skinMaxTemp,
        emissive: th.emissive === undefined ? 0.4 : th.emissive, cond: th.cond === undefined ? 0.12 : th.cond, convConst: th.convConst === undefined ? 1 : th.convConst,
        skinIntMult: th.skinIntMult === undefined ? 1 : th.skinIntMult,
        ab: ab && abRes ? { cfg: ab, units: abRes[0], max: abRes[1] || abRes[0], start: abRes[0], density: (CD.resources[ab.res] || {}).density || 0.001, hsp: (K.hsp || {})[ab.res] || 400, orig: th.cond === undefined ? 0.12 : th.cond } : null,
        mult: { temp: 1, coeff: 1, area: 1 }, frontal: 0,
      });
    }
    // heat links: parts joined at a stack or surface attachment; contact area from the smaller part's end face (an estimate: the game takes it from the node sizes)
    const byIdx = {}; parts.forEach((p) => { byIdx[p.i] = p; });
    const links = [];
    for (const p of parts) {
      for (const idx of Object.values(p.e.p.att || {})) {
        const o = byIdx[idx]; if (!o || o === p || p.i > o.i) continue;
        const face = (q) => { const a = q.e.area || []; return Math.max(0.01, Math.min.apply(null, [a[2] || 0, a[3] || 0, a[0] || 0].filter((x) => x > 0).concat([1]))); };
        links.push([p, o, Math.min(face(p), face(o))]);
      }
    }
    return { parts: parts, links: links, t: 0, flown: 0 };
  }

  /** One integration step of dt seconds. env: { rho, V (m/s), mach, T (air temperature, K), vh (flow direction in craft axes), body {shock, convection}, redo (re-run the occlusion) }. */
  function step(st, env, dt) {
    const eng = env.engines || {};
    const a = air(env.rho, env.V, env.mach, env.T, env.body);
    if (env.redo !== false) occlusion(st.parts, env.vh, env.mach);
    const turbT = (cd) => { const re = env.rho * env.V * cd; return re <= K.turbulentConvectionStart ? 1 : re >= K.turbulentConvectionEnd ? K.turbulentConvectionMult : lerpU(1, K.turbulentConvectionMult, (re - K.turbulentConvectionStart) / (K.turbulentConvectionEnd - K.turbulentConvectionStart)); };
    // the background the skin radiates to: the air (or the shock layer on the exposed side) in dense air, the cold of space as the air thins; the share is
    // 0.0625 over the density behind the shock (the game's CalculateDensityThermalLerp)
    const gm = env.gamma || 1.4, rho2 = env.mach > 1 ? env.rho * (gm + 1) * env.mach * env.mach / ((gm - 1) * env.mach * env.mach + 2) : env.rho;
    const dtl = rho2 > 0 ? clamp01(0.0625 / rho2) : 1;
    const bg = lerpU(env.T, K.spaceTemperature, dtl), bgShock = lerpU(a.extT, K.spaceTemperature, dtl);
    const core = new Map();
    for (const p of st.parts) {
      const e = p.e;
      let exposed = 0, cd = 0, wsum = 0;
      if (e.cube && p.area > 0) {
        const vl = A.rot(conj(e.q), env.vh);
        const mult = A.curve(P.mult, env.mach), tail = A.curve(P.tail, env.mach), surf = A.curve(P.surface, env.mach), tip = A.curve(P.tip, env.mach);
        for (let k = 0; k < 6; k++) {
          const d = dot(vl, FACE[k]), tt = (d + 1) / 2;
          const m = (tt <= 0.5 ? tail + (surf - tail) * clamp01(tt * 2) : surf + (tip - surf) * clamp01((tt - 0.5) * 2)) * mult;
          const s = e.area[k] * m;
          exposed += s;
          let c = e.cube.cd[k]; if (c < 1) c = Math.pow(A.curve(P.cd, c), A.curve(P.cdPower, env.mach));
          cd += s * c; wsum += s;
          if (k === 3) p.frontal = d;
        }
        cd = wsum > 0 ? cd / wsum : 0.5;
      }
      if (!(p.area > 0) || !e.cube) { p.q = 0; continue; }
      const convArea = lerp(p.area, exposed, -K.fullConvectionAreaMin + (env.mach - K.fullToCrossSectionLerpStart) / (K.fullToCrossSectionLerpEnd - K.fullToCrossSectionLerpStart)) * p.mult.area;
      const frac = p.area > 0 ? clamp01(convArea / p.area) : 0;
      // convection
      let coeff = a.coeff * convArea * 0.001 * p.convConst * p.mult.coeff * turbT(Math.max(0.05, cd));
      coeff = Math.min(coeff, p.skinMass * Math.max(frac, 1e-3));
      const extT = lerpU(env.T, a.extT, p.mult.temp);
      let flux = convArea > 0 ? (extT - p.skinT) * coeff : 0;
      p.conv = flux; p.convA = convArea;
      // radiation out of the skin (exposed side sees the shock-heated air, the rest the background)
      const bgExp = lerpU(bg, bgShock, p.mult.temp), emis = p.emissive * K.radiationFactor * 0.001;
      flux -= (Math.pow(p.skinT, 4) - Math.pow(bgExp, 4)) * SIGMA * emis * p.area * frac;
      flux -= (Math.pow(p.skinT, 4) - Math.pow(bg, 4)) * SIGMA * emis * p.area * (1 - frac);
      // the ablator
      let lossRate = 0;
      if (p.ab && p.ab.units > 0 && p.skinT > p.ab.cfg.thresh) {
        const c = p.ab.cfg;
        let loss = c.lossConst * Math.exp(c.lossExp / p.skinT) * p.ab.max;           // units per second
        loss = Math.min(loss, p.ab.units / dt);
        p.ab.units -= loss * dt;
        lossRate = loss * p.ab.density * c.pyro * p.ab.hsp;                              // kW: mass rate (t/s) * pyrolysis factor * specific heat (kJ per tonne and K)
        flux -= lossRate;
      }
      if (p.ab) p.cond = p.mult.area > 0.1 && p.frontal > 0 ? p.ab.cfg.reentryCond : p.ab.orig;
      // skin and core
      const condMult = K.conductionFactor * 10 * p.cond;
      const si = (p.skinT - p.coreT) * p.area * frac * condMult * 0.5 * K.skinInternalConductionFactor * p.skinIntMult;
      flux -= si;
      p.skinT = Math.max(K.spaceTemperature, p.skinT + flux / p.skinMass * dt);
      core.set(p, (core.get(p) || 0) + si);
      // an engine heats its own core: heatProduction * throttle * 0.025 kelvin per second (ModuleEngines.ThrustUpdate adds that times the part's thermal mass)
      if (eng[p.i] && p.e.fd.th && p.e.fd.th.engine) core.set(p, core.get(p) + engineHeat(p, eng[p.i], env));
      p.q = flux; p.loss = lossRate;
    }
    // part to part, through the attachment faces
    for (const [x, y, ca] of st.links) {
      const cx = K.conductionFactor * 10 * x.cond * y.cond;
      const f = ca * cx * (y.coreT - x.coreT);
      core.set(x, (core.get(x) || 0) + f); core.set(y, (core.get(y) || 0) - f);
    }
    for (const p of st.parts) {
      p.coreT = Math.max(K.spaceTemperature, p.coreT + (core.get(p) || 0) / p.core * dt);
      if (p.skinT > p.peakSkin) p.peakSkin = p.skinT;
      if (p.coreT > p.peakCore) p.peakCore = p.coreT;
    }
    st.t += dt;
  }

  /** Heat (kW) an engine part puts into its core at a throttle (0..1): the game's heatProduction * throttle * 0.025 * thermal mass, more above its Mach limit. */
  function engineHeat(p, throttle, env) {
    let sum = 0;
    for (const e of p.e.fd.th.engine) {
      let m = 1;
      if (env.mach > e.machLimit) m += (env.mach - e.machLimit) * env.rho * e.machMult;
      sum += m * e.prod * (e.norm ? 1 : 1 / (e.flow || 1)) * throttle;
    }
    return sum * K.internalHeatProductionFactor * p.core;
  }

  /** Every engine of the model burning for `seconds` at `throttle` (0..1) in vacuum: the core and skin temperatures against the limits (heat from the engines, radiation to
   *  space, conduction between parts; no cooling by propellant, which the game does not model either). Returns the same report as `report`, plus the hottest core's rise rate. */
  function burn(model, seconds, throttle, opts) {
    opts = opts || {};
    const st = prepare(model, { fuel: opts.fuel === undefined ? 1 : opts.fuel, startT: opts.startT });
    const eng = {}; for (const p of st.parts) if (p.e.fd.th && p.e.fd.th.engine && p.e.p.db && p.e.p.db.eng && p.e.p.db.eng.length) eng[p.i] = throttle;
    const dt = opts.dt || 0.5;
    for (let t = 0; t < seconds; t += dt) step(st, { rho: 0, V: 0, mach: 0, T: K.spaceTemperature, vh: [0, 0, 1], engines: eng, redo: t === 0 }, dt);
    const r = report(st); r.engines = Object.keys(eng).length;
    return r;
  }

  /** What happened: the hottest parts against their limits. */
  function report(st) {
    const rows = st.parts.filter((p) => p.area > 0).map((p) => ({
      i: p.i, id: p.id, mass: p.mass, peakSkin: p.peakSkin, skinMax: p.skinMax, peakCore: p.peakCore, maxT: p.maxT,
      skinRatio: p.peakSkin / p.skinMax, coreRatio: p.peakCore / p.maxT, ablator: p.ab ? { left: p.ab.units, start: p.ab.start, share: p.ab.start > 0 ? p.ab.units / p.ab.start : 0 } : null,
      fails: p.peakSkin > p.skinMax || p.peakCore > p.maxT,
    }));
    rows.sort((a, b) => Math.max(b.skinRatio, b.coreRatio) - Math.max(a.skinRatio, a.coreRatio));
    return { rows: rows, failing: rows.filter((r) => r.fails), ok: rows.every((r) => !r.fails) };
  }

  return { burn: burn, engineHeat: engineHeat, air: air, prepare: prepare, step: step, report: report, occlusion: occlusion, constants: K };
});
