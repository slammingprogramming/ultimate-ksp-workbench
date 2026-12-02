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
 * The craft keeps three temperatures per part as the game does (core, exposed skin, unexposed skin), moved in 0.05 s sub-steps with the game's convergence factor (0.63) on
 * every convection and conduction flux: skin to skin inside the part, each skin to the core, core to core and skin to skin between attached parts through the attachment
 * faces (a shielded part conducts at 0.01), the sun (flux from the distance to the star, split between the skins by how much of the light faces the air) and the light of
 * a planet (given by the caller). Engines heat their cores.
 * Simplified (said in the docs): the shock cones are worked out from the parts' bounding boxes (the game's cone tests are ported, its exact mesh-based areas are not);
 * the planet's own heat and light model is a flux the caller gives, not the game's body model. Nothing here is compared with a real flight.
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
  /** The game's CalculateDensityThermalLerp: how far the air next to a part has thinned towards space, 0 (dense) to 1 (vacuum). The density is taken behind the shock above Mach 1. */
  function densityLerp(rho, mach, gamma) {
    let d = rho;
    if (mach > 1) { const m2 = mach * mach; d = rho * ((gamma + 1) * m2) / (2 + (gamma - 1) * m2); }
    if (d < 0.0625) return 1 - Math.sqrt(Math.sqrt(Math.max(0, d)));
    if (d < 0.25) return 0.75 - Math.sqrt(d);
    return 0.0625 / d;
  }

  /** Sunlight on a craft: the flux (W/m2) at a distance from the middle of the star, as the game computes it. The game's luminosity is the flux at the home world's orbit times
   *  the area of the sphere through it, and the distance it divides by is measured to the star's surface (CalculateSunBodyFlux), so a little more reaches the craft than
   *  the figure at home: 1,414 W/m2 at the home world's orbit instead of 1,360. */
  function solarFlux(distance, opts) {
    opts = opts || {};
    const home = opts.homeOrbit || 13599840256, R = opts.starRadius === undefined ? 261600000 : opts.starRadius, d = Math.max(1, distance - R);
    return K.solarLuminosityAtHome * (home * home) / (d * d);
  }

  /** Thermal state of every part of a built craft model (Aero.build): masses, areas, limits, ablator stock. Every part has a core, an exposed skin and an unexposed skin (the
   *  game's Part.temperature, skinTemperature and skinUnexposedTemperature). opts: fuel (0..1 of the burnable propellant left, default 0.1), startT (K, 300). */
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
      const emissive = th.emissive === undefined ? 0.4 : th.emissive;
      parts.push({
        e: e, i: e.i, id: e.id, mass: mass, area: area, corners: corners(e), skinMass: skinMass, core: core,
        skinT: T0, skinU: T0, coreT: T0, peakSkin: T0, peakCore: T0, exposed: false, frac: 1,
        maxT: th.maxTemp === undefined ? 2000 : th.maxTemp, skinMax: th.skinMaxTemp === undefined || th.skinMaxTemp < 0 ? (th.maxTemp === undefined ? 2000 : th.maxTemp) : th.skinMaxTemp,
        emissive: emissive, absorb: th.absorptive === undefined || th.absorptive < 0 ? emissive : th.absorptive,
        cond: th.cond === undefined ? 0.12 : th.cond, convConst: th.convConst === undefined ? 1 : th.convConst,
        skinIntMult: th.skinIntMult === undefined ? 1 : th.skinIntMult, skinSkinMult: th.skinSkinMult === undefined ? 1 : th.skinSkinMult,
        shielded: !e.cube,
        ab: ab && abRes ? { cfg: ab, units: abRes[0], max: abRes[1] || abRes[0], start: abRes[0], density: (CD.resources[ab.res] || {}).density || 0.001, hsp: (K.hsp || {})[ab.res] || 400, orig: th.cond === undefined ? 0.12 : th.cond } : null,
        mult: { temp: 1, coeff: 1, area: 1 }, frontal: 0,
      });
    }
    // heat links: parts joined at a stack or surface attachment. The game's contact area is the area of the drag-cube face that looks at the neighbour (AttachNode.contactArea of
    // the node on the hotter part's side), so each link keeps the face area of both ends and the face that looks at the other part.
    const byIdx = {}; parts.forEach((p) => { byIdx[p.i] = p; });
    const toward = (q, o) => {
      const l = A.rot(conj(q.e.q), sub(o.e.pos, q.e.pos));
      let best = -1, bi = 0;
      for (let k = 0; k < 6; k++) { const d = dot(l, FACE[k]); if (d > best) { best = d; bi = k; } }
      return Math.max(0.01, (q.e.area && q.e.area[bi]) || 0.01);
    };
    const links = [];
    const seen = new Set();
    for (const p of parts) {
      // stack nodes (attN), and the parent link, which also covers surface attachments
      const nb = Object.values(p.e.p.att || {});
      if (p.e.p.parent >= 0 && p.e.p.parent !== undefined) nb.push(p.e.p.parent);
      for (const idx of nb) {
        const o = byIdx[idx]; if (!o || o === p) continue;
        const key = Math.min(p.i, o.i) + ':' + Math.max(p.i, o.i);
        if (seen.has(key)) continue; seen.add(key);
        links.push({ a: p, b: o, areaA: toward(p, o), areaB: toward(o, p) });
      }
    }
    return { parts: parts, links: links, t: 0, flown: 0 };
  }

  /** The unified skin temperature of a part (the game's GetUnifiedSkinTemp): the two skins weighted by their share of the area. */
  const unified = (p) => (p.exposed && p.frac < 1 ? p.skinT * p.frac + p.skinU * (1 - p.frac) : p.skinT);

  /**
   * One step of dt seconds (the thermal state is integrated in sub-steps of 0.05 s, the game's own fixed step being 0.02 s, with the game's convergence factor on every
   * conduction and convection flux).
   * env: { rho, V (m/s), mach, T (air temperature, K), vh (flow direction in craft axes), body {shock, convection}, gamma, engines {part index: throttle 0..1}, redo (re-run the
   * occlusion), sun { flux (W/m2, see solarFlux), dir (unit vector from the craft to the sun in craft axes) or avg: true for a craft that rolls (every part sees a quarter of its area) },
   * planet { flux (W/m2 of emitted and reflected light at the craft), dir (towards the planet's middle) } }.
   */
  function step(st, env, dt) {
    const eng = env.engines || {};
    const mach = env.mach, a = air(env.rho, env.V, mach, env.T, env.body);
    if (env.redo !== false) {
      if (mach > 1) occlusion(st.parts, env.vh, mach);
      else for (const p of st.parts) p.mult = { temp: 1, coeff: 1, area: 1 };      // the game only works out shock shading above Mach 1
    }
    const turbT = (cd) => { const re = env.rho * env.V * cd; return re <= K.turbulentConvectionStart ? 1 : re >= K.turbulentConvectionEnd ? K.turbulentConvectionMult : lerpU(1, K.turbulentConvectionMult, (re - K.turbulentConvectionStart) / (K.turbulentConvectionEnd - K.turbulentConvectionStart)); };
    const dtl = densityLerp(env.rho, mach, env.gamma || 1.4);
    // the background the skin radiates to (CalculateBackgroundRadiationTemperature): the air (the shock-heated air on the exposed side) in dense air, space as the air thins
    const bg = lerpU(env.T, K.spaceTemperature, dtl), bgShock = lerpU(a.extT, K.spaceTemperature, dtl);
    const inAir = env.rho > 0, sun = env.sun || null, planet = env.planet || null, nv = unit(env.vh || [0, 0, 1]);
    const conv = K.thermalConvergenceFactor, SC = K.conductionFactor * 10, half = 0.5;
    const fine = (K.skinSkinConductionFactor), skinInt = K.skinInternalConductionFactor, shieldedF = K.shieldedConductionFactor;

    // ---- geometry that holds for the whole step: which part of each skin is in the air, the convective coefficient, the light that falls on it -------------------------
    for (const p of st.parts) {
      const e = p.e;
      p.g = null;
      if (p.skinU < K.spaceTemperature) p.skinU = p.skinT;
      if (!(p.area > 0) || !e.cube) { p.q = 0; p.conv = 0; p.convA = 0; continue; }
      let exposedA = 0, cd = 0, wsum = 0;
      const vl = A.rot(conj(e.q), env.vh);
      const mult = A.curve(P.mult, mach), tail = A.curve(P.tail, mach), surf = A.curve(P.surface, mach), tip = A.curve(P.tip, mach);
      for (let k = 0; k < 6; k++) {
        const d = dot(vl, FACE[k]), tt = (d + 1) / 2;
        const m = (tt <= 0.5 ? tail + (surf - tail) * clamp01(tt * 2) : surf + (tip - surf) * clamp01((tt - 0.5) * 2)) * mult;
        const s = e.area[k] * m;
        exposedA += s;
        let c = e.cube.cd[k]; if (c < 1) c = Math.pow(A.curve(P.cd, c), A.curve(P.cdPower, mach));
        cd += s * c; wsum += s;
        if (k === 3) p.frontal = d;
      }
      cd = wsum > 0 ? cd / wsum : 0.5;
      const radArea = Math.max(p.area, 0.001);
      const convArea = lerp(radArea, exposedA, -K.fullConvectionAreaMin + (mach - K.fullToCrossSectionLerpStart) / (K.fullToCrossSectionLerpEnd - K.fullToCrossSectionLerpStart)) * p.mult.area;
      // SetSkinProperties: the share of the skin in the air; a part that is shaded away entirely, or in a vacuum, keeps one skin
      let fr = 1, hasExp = false;
      if (inAir) {
        const f = convArea / radArea;
        if (f < 0.999 && f === f) { if (f > 0.001) { fr = f; hasExp = true; } else { fr = 0; hasExp = false; } } else { fr = 1; hasExp = true; }
      }
      if (hasExp) {
        if (!p.exposed) { if (fr === 1) p.skinU = p.skinT; p.exposed = true; }
        const old = p.frac;
        if (old !== fr && p.skinU !== p.skinT && old > 0 && old < 1 && fr < 1) {   // the share changed: carry the heat between the skins so that no energy is made or lost
          const unOld = 1 - old, Eexp = p.skinT * old * p.skinMass, Eun = p.skinU * unOld * p.skinMass, dF = fr - old;
          const tr = dF > 0 ? (dF / unOld) * Eun : (dF / old) * Eexp;
          p.skinT = (Eexp + tr) / (fr * p.skinMass); p.skinU = (Eun - tr) / ((1 - fr) * p.skinMass);
        }
        p.frac = fr;
      } else {
        if (p.exposed) { p.skinT = unified(p); p.exposed = false; p.skinU = 0; }
        p.frac = 1;
      }
      const g = { radArea: radArea, hasExp: hasExp, fr: p.frac, convArea: hasExp ? convArea : 0, cd: cd };
      // convection onto the exposed skin: finalCoeff = coefficient * area * 0.001 * constants * shading * turbulence, capped by the exposed skin's thermal mass
      g.extT = lerpU(env.T, a.extT, p.mult.temp);
      g.coeff = g.convArea > 0 ? Math.min(a.coeff * g.convArea * 0.001 * p.convConst * p.mult.coeff * turbT(Math.max(0.05, cd)), p.skinMass * p.frac) : 0;
      g.brtE = lerpU(bg, bgShock, p.mult.temp);
      g.emis = p.emissive * K.radiationFactor * 0.001;
      // light from the sun and from the planet (PrecalcRadiation): the part takes in absorptive constant * flux over the area it shows to the light; on a part in the air the
      // light is split between the skins by how much of it faces the flow
      g.inE = 0; g.inU = 0;
      const absorb = p.absorb * K.radiationFactor * 0.001;
      const faces = (dir) => { const l = A.rot(conj(e.q), dir); let s = 0; for (let k = 0; k < 6; k++) s += e.area[k] * Math.max(0, dot(l, FACE[k])); return s; };
      const light = (flux, dirArea, nvv) => {
        if (!(flux > 0) || !(dirArea > 0)) return;
        const fl = flux * absorb;
        if (g.hasExp) {
          const se = Math.min(dirArea, radArea * g.fr * nvv), su = Math.min(dirArea - se, radArea * (1 - g.fr) * (1 - nvv));
          g.inE += fl * se; g.inU += fl * su;
        } else g.inE += fl * dirArea;
      };
      if (sun && sun.flux > 0) {
        if (sun.avg || !sun.dir) light(sun.flux, p.area / 4, 0.5);
        else light(sun.flux, faces(sun.dir), (dot(unit(sun.dir), nv) + 1) / 2);
      }
      if (planet && planet.flux > 0) {
        const f2 = lerp(0, planet.flux, dtl);                        // in thick air the light of the planet does not reach the part
        if (planet.avg || !planet.dir) light(f2, p.area / 4, 0.5);
        else light(f2, faces(planet.dir), (dot(unit(planet.dir), nv) + 1) / 2);
      }
      p.g = g;
    }

    // ---- integrate in small steps -----------------------------------------------------------------------------------------------------------------------------
    const n = Math.max(1, Math.ceil(dt / 0.05)), ds = dt / n;
    const Fe = new Map(), Fu = new Map(), Fc = new Map(), Fskin = new Map(), Fboth = new Map();
    const add = (m, p, v) => m.set(p, (m.get(p) || 0) + v);
    for (let s = 0; s < n; s++) {
      Fe.clear(); Fu.clear(); Fc.clear(); Fskin.clear(); Fboth.clear();
      for (const p of st.parts) {
        const g = p.g;
        // an engine heats its own core: heatProduction * throttle * 0.025 kelvin per second (ModuleEngines.ThrustUpdate adds that times the part's thermal mass)
        if (eng[p.i] && p.e.fd.th && p.e.fd.th.engine) add(Fc, p, engineHeat(p, eng[p.i], env));
        if (!g) continue;
        const cm = SC * p.cond * half;                                // the part's conductance factor, halved (conductionMult * 0.5 in the game)
        const mE = p.skinMass * p.frac, mU = p.skinMass * (1 - p.frac);
        // convection onto the exposed skin
        let fE = 0, fU = 0;
        if (g.coeff > 0) { const c = (g.extT - p.skinT) * g.coeff; fE += c * conv; p.conv = c; p.convA = g.convArea; } else { p.conv = 0; p.convA = 0; }
        // radiation (not scaled by the convergence factor): the exposed skin to the shock-heated background, the unexposed skin to the plain background; light comes in
        fE += g.inE - (Math.pow(p.skinT, 4) - Math.pow(g.brtE, 4)) * SIGMA * g.emis * g.radArea * p.frac;
        if (p.exposed && p.frac < 1) fU += g.inU - (Math.pow(p.skinU, 4) - Math.pow(bg, 4)) * SIGMA * g.emis * g.radArea * (1 - p.frac);
        // the ablator carries heat out of both skins alike (it adds it as a skin flux)
        let lossRate = 0;
        if (p.ab && p.ab.units > 0 && p.skinT > p.ab.cfg.thresh) {
          const c = p.ab.cfg;
          let loss = c.lossConst * Math.exp(c.lossExp / p.skinT) * p.ab.max;           // units per second
          loss = Math.min(loss, p.ab.units / ds);
          p.ab.units -= loss * ds;
          lossRate = loss * p.ab.density * c.pyro * p.ab.hsp;                              // kW: mass rate (t/s) * pyrolysis factor * specific heat (kJ per tonne and K)
          add(Fboth, p, -lossRate);
        }
        if (p.ab) p.cond = p.mult.area > 0.1 && p.frontal > 0 ? p.ab.cfg.reentryCond : p.ab.orig;
        p.loss = lossRate;
        // skin to skin inside the part, and each skin to the core: heat flows from hot to cold and never past the common temperature
        const flow = (T1, m1, T2, m2, k) => {
          const w = k * (T1 - T2) * conv;                                    // kW from 1 to 2
          const lim = Math.abs(T1 - T2) * (m1 * m2) / (m1 + m2) / ds;
          return Math.abs(w) > lim ? Math.sign(w) * lim : w;
        };
        if (p.exposed && p.frac < 1) {
          const ss = flow(p.skinT, mE, p.skinU, mU, cm * (p.skinSkinMult * fine * Math.min(p.frac, 1 - p.frac) * 2 * Math.sqrt(g.radArea)));
          fE -= ss; fU += ss;
          const uc = flow(p.skinU, mU, p.coreT, p.core, g.radArea * (1 - p.frac) * cm * skinInt * p.skinIntMult);
          fU -= uc; add(Fc, p, uc);
        }
        const ec = flow(p.skinT, mE, p.coreT, p.core, p.frac * g.radArea * cm * skinInt * p.skinIntMult);
        fE -= ec; add(Fc, p, ec);
        add(Fe, p, fE); add(Fu, p, fU);
      }
      // between parts: core to core through the attachment faces, skin to skin through the same faces
      for (const L of st.links) {
        const x = L.a, y = L.b;
        const sh = (!x.g) !== (!y.g);                                           // one of them is shielded from the air and the other not
        const hot = y.coreT > x.coreT ? y : x, cold = hot === y ? x : y, area = hot === y ? L.areaB : L.areaA;
        const dT = hot.coreT - cold.coreT;
        if (dT > 0) {
          let w = area * SC * hot.cond * cold.cond * (sh ? shieldedF : 1) * dT * conv;
          const lim = dT * (hot.core * cold.core) / (hot.core + cold.core) / ds;
          if (w > lim) w = lim;
          add(Fc, hot, -w); add(Fc, cold, w);
        }
        if (x.g && y.g) {
          const ux = unified(x), uy = unified(y), hs = uy > ux ? y : x, cs = hs === y ? x : y, dS = unified(hs) - unified(cs);
          if (dS > 0) {
            const ca = hs === y ? L.areaB : L.areaA;
            let w = SC * cs.cond * half * hs.cond * cs.skinSkinMult * hs.skinSkinMult * fine * Math.sqrt(ca) * 200 * dS * conv;
            const lim = dS * (cs.skinMass * hs.skinMass) / (cs.skinMass + hs.skinMass) / ds;
            if (w > lim) w = lim;
            add(Fskin, hs, -w); add(Fskin, cs, w);
          }
        }
      }
      // new temperatures: a flux in kW over a thermal mass in kJ per kelvin
      for (const p of st.parts) {
        p.coreT = Math.max(K.spaceTemperature, p.coreT + (Fc.get(p) || 0) / p.core * ds);
        if (!p.g) continue;
        const dBoth = (Fboth.get(p) || 0) / p.skinMass * ds, dSkin = (Fskin.get(p) || 0) / p.skinMass * ds;
        const mE = p.skinMass * p.frac, mU = p.skinMass * (1 - p.frac);
        p.skinT = Math.max(K.spaceTemperature, p.skinT + (Fe.get(p) || 0) / Math.max(1e-9, mE) * ds + dBoth + dSkin);
        if (p.exposed && p.frac < 1) p.skinU = Math.max(K.spaceTemperature, p.skinU + (Fu.get(p) || 0) / Math.max(1e-9, mU) * ds + dBoth + dSkin);
        p.q = (Fe.get(p) || 0);
      }
    }
    for (const p of st.parts) {
      const sk = p.exposed && p.frac < 1 ? Math.max(p.skinT, p.skinU) : p.skinT;
      if (sk > p.peakSkin) p.peakSkin = sk;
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
    for (let t = 0; t < seconds; t += dt) step(st, { rho: 0, V: 0, mach: 0, T: K.spaceTemperature, vh: [0, 0, 1], engines: eng, sun: opts.sun > 0 ? { flux: opts.sun, avg: true } : null, redo: t === 0 }, dt);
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

  return { burn: burn, engineHeat: engineHeat, air: air, densityLerp: densityLerp, solarFlux: solarFlux, prepare: prepare, step: step, report: report, occlusion: occlusion, constants: K };
});
