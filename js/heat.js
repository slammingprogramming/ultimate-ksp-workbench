// SPDX-License-Identifier: AGPL-3.0-or-later
/* Core heat of drills, converters and RTGs, and the radiators that cool them (KSPHeat). Pure logic, no DOM access.
 * The rules were read from the game's code (ModuleCoreHeat.FixedUpdate / MoveCoreEnergyToRadiators, ModuleActiveRadiator, BaseConverter): docs/RESEARCH.md section 11.
 *  - the core of a part holds thermal energy E (kJ); its temperature is E divided by the part's thermal mass (mass x 800 kJ/t/K x thermalMassModifier);
 *  - a running converter adds TemperatureModifier(core temperature) kW of heat, less the engineer's bonus once the core is above its goal temperature;
 *  - a core hotter than its part gives up E x CoreEnergyMultiplier x CoreToPartRatio x CoolantTransferMultiplier per second, and above the goal temperature the active radiators
 *    on the vessel carry away their summed maxEnergyTransfer (kW), but never more than the energy above the goal;
 *  - the converter's output is scaled by ThermalEfficiency(core temperature); it shuts down when the part itself passes DefaultShutoffTemp x maxTemp.
 * The radiator part's own radiation into space is modelled with its drag-cube surface (radiatorOwn, radiatorLimit); sunlight, the planet's heat and the atmosphere are not. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./heat-data.js'), require('./flight-data.js'));
  else root.KSPHeat = factory(root.KSPHeatData, root.KSPFlightData);
})(typeof self !== 'undefined' ? self : this, function (HD, FD) {
  'use strict';

  const SPECIFIC = 800;                       // kJ per tonne and kelvin (Physics.cfg standardSpecificHeatCapacity)

  /** A Unity FloatCurve from keys [time, value, inTangent, outTangent] (tangents default to 0), evaluated by cubic Hermite interpolation, clamped outside. */
  function curve(keys) {
    const k = (keys || []).slice().sort((a, b) => a[0] - b[0]);
    return (x) => {
      if (!k.length) return 0;
      if (x <= k[0][0]) return k[0][1];
      if (x >= k[k.length - 1][0]) return k[k.length - 1][1];
      let i = 0; while (k[i + 1][0] < x) i++;
      const a = k[i], b = k[i + 1], dt = b[0] - a[0], t = (x - a[0]) / dt, t2 = t * t, t3 = t2 * t;
      const m0 = (a[3] || 0) * dt, m1 = (b[2] || 0) * dt;
      return (2 * t3 - 3 * t2 + 1) * a[1] + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * b[1] + (t3 - t2) * m1;
    };
  }

  const parts = () => HD.parts;
  const thermalMass = (p) => p.mass * SPECIFIC * (p.tmm || 1);

  /** Engineer level -> bonuses. level: -1 none, 0..5. Heat: min(1, (1 + level) x SpecialistHeatFactor) when used. Efficiency: SpecialistBonusBase + (1 + level) x SpecialistEfficiencyFactor (1 if unused). */
  function crew(conv, level) {
    const L = level === undefined || level === null ? -1 : level;
    return {
      heat: conv.useHeatBonus ? Math.min(1, (1 + L) * (conv.heatFactor || 0)) : 0,
      eff: conv.effFactor !== undefined && conv.effBase !== undefined ? conv.effBase + (1 + L) * conv.effFactor : 1,
    };
  }

  /** Total transfer capacity (kW) and electric draw (charge per second) of a list of radiators [{id, count}]. */
  function radiators(list) {
    let cap = 0, ec = 0, mass = 0, cost = 0;
    for (const r of list || []) { const p = HD.parts[r.id]; if (!p || !p.radiator) continue; cap += capacity(r.id) * r.count; ec += p.radiator.ec * r.count; mass += p.mass * r.count; }
    return { capacity: cap, ec: ec, mass: mass, cost: cost };
  }

  /** Heat in (kW) of a part's heat source at core temperature T. src: a converter index or 'passive' (the RTG's curve). */
  function heatIn(p, src, T, level) {
    if (src === 'passive') return p.core && p.core.passive ? curve(p.core.passive)(T) : 0;
    const c = p.converters[src];
    if (!c || !c.heat) return 0;
    const raw = curve(c.heat)(T), goal = p.core.CoreTempGoal + (p.core.CoreTempGoalAdjustment || 0);
    return T > goal ? raw - raw * crew(c, level).heat : raw;
  }

  /** What leaves the core on its own (kW): the coolant transfer, only while the core is hotter than the part. */
  function passiveLoss(p, T, partT) {
    const k = p.core, E = T * thermalMass(p);
    return T > partT ? E * k.CoreEnergyMultiplier * k.CoreToPartRatio * k.CoolantTransferMultiplier : 0;
  }

  /** The core temperature at which heat in = heat out, for a part running one source with a given radiator capacity (kW), or null if it only ends at the shutdown limit.
   *  opts: { src (converter index, default 0, or 'passive'), level (engineer), capacity (kW of radiators), partTemp (K, default 300) }. */
  function equilibrium(id, opts) {
    const o = opts || {}, p = HD.parts[id];
    if (!p || !p.core) return null;
    const src = o.src === undefined ? (p.converters.length ? 0 : 'passive') : o.src, partT = o.partTemp || 300;
    const goal = p.core.CoreTempGoal + (p.core.CoreTempGoalAdjustment || 0), cap = Math.max(0, o.capacity || 0) * (p.core.radiatorCoolingFactor === undefined ? 1 : p.core.radiatorCoolingFactor);
    const conv = src === 'passive' ? null : p.converters[src], active = src !== 'passive';
    const loss = (T) => {
      let l = passiveLoss(p, T, partT);
      if (active && T > goal) l = Math.min(l, thermalMass(p) * (T - goal));           // with an active converter the coolant leaves only the energy above the goal
      return l + (T > goal ? Math.min(cap, 500000) : 0);
    };
    const net = (T) => heatIn(p, src, T, o.level) - loss(T);
    const hiT = Math.max(p.core.CoreShutdownTemp || 4000, 4000);
    let lo = partT, hi = hiT, T;
    if (net(lo) <= 0) T = lo;                                                       // never warms above the part
    else {
      // heat in falls and heat out rises with temperature: the crossing is where the core settles
      if (net(hi) > 0) T = null;
      else { for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (net(mid) > 0) lo = mid; else hi = mid; } T = (lo + hi) / 2; }
    }
    // with enough radiators the core is held at the goal: the radiators carry the surplus, less than their capacity
    const holdsGoal = T !== null && T <= goal + 1e-6 || (T !== null && T > goal && net(goal) <= 0);
    if (T !== null && T > goal && net(goal) <= 0) T = goal;
    const eff = T === null ? 0 : (conv ? curve(conv.thermal)(T) * crew(conv, o.level).eff : 1);
    const heat = T === null ? null : heatIn(p, src, T, o.level);
    return { temp: T, goal: goal, heldAtGoal: T === goal || (T !== null && Math.abs(T - goal) < 1e-6), efficiency: eff, heat: heat, carried: T === null ? null : (T >= goal ? Math.min(cap, Math.max(0, (heat || 0) - passiveLoss(p, T, partT))) : 0),
      shutdown: T === null || T >= (p.core.CoreShutdownTemp || Infinity), overheat: T === null || T >= p.maxTemp * ((conv && conv.shutoff) || 1), holdsGoal: holdsGoal, capacity: o.capacity || 0, src: src };
  }

  // ---- the radiator part's own radiation into space ---------------------------------------------------------------------------------------
  // Heat the active radiator takes off a core ends up in the radiator part; that part loses it by radiating from its skin (FlightIntegrator.UpdateRadiation:
  // sigma * (T^4 - background^4) * emissiveConstant * 0.001 * area, kW) and passes it from its core to the skin by conduction (PrecalcConduction: area *
  // 120 * 10 * conductivity * 0.5 * 0.005 * skinInternalConductionMult kW per K). Area = the six faces of the part's drag cube; sunlight and planet heat are left out.
  const SIGMA = 5.670373e-8;
  function radiatorBody(id) {
    const fd = FD && FD.parts[id], K = FD && FD.physics.thermal;
    if (!fd || !fd.cubes || !fd.cubes.length || !K) return null;
    const th = fd.th || {};
    let area = 0; for (let k = 0; k < 6; k++) area += fd.cubes[0].f[k * 3];
    const maxT = th.maxTemp === undefined ? 2000 : th.maxTemp;
    return { area: area, emissive: th.emissive === undefined ? 0.4 : th.emissive, maxT: maxT, skinMax: th.skinMaxTemp === undefined || th.skinMaxTemp < 0 ? maxT : th.skinMaxTemp,
      conduct: area * K.conductionFactor * 10 * (th.cond === undefined ? 0.12 : th.cond) * 0.5 * K.skinInternalConductionFactor * (th.skinIntMult === undefined ? 1 : th.skinIntMult), bg: K.spaceTemperature };
  }

  /** Temperatures of one radiator part passing `load` kW to space: { skinT, coreT, area, over } (null when the part has no thermal data). opts.bg: the temperature it radiates to (K, default 4). */
  function radiatorOwn(id, load, opts) {
    const b = radiatorBody(id); if (!b) return null;
    const bg = opts && opts.bg !== undefined ? opts.bg : b.bg;
    const skinT = Math.pow(load / (SIGMA * b.emissive * 0.001 * b.area) + Math.pow(bg, 4), 0.25), coreT = skinT + load / Math.max(1e-9, b.conduct);
    return { skinT: skinT, coreT: coreT, area: b.area, skinMax: b.skinMax, maxT: b.maxT, over: skinT > b.skinMax || coreT > b.maxT };
  }

  /** The most heat (kW) one radiator part can radiate before its skin or core passes its limit; null without data. */
  function radiatorLimit(id, opts) {
    const b = radiatorBody(id); if (!b) return null;
    let lo = 0, hi = 1e9;
    for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2, r = radiatorOwn(id, mid, opts); if (r.over) hi = mid; else lo = mid; }
    return lo;
  }

  /** What one radiator really carries: the game's transfer limit, or less when the part itself cannot radiate that much into space before it overheats. */
  function capacity(id) {
    const p = HD.parts[id]; if (!p || !p.radiator) return 0;
    const own = radiatorLimit(id);
    return own === null ? p.radiator.max : Math.min(p.radiator.max, own);
  }

  /** The fewest radiators of one kind that keep the core at its goal temperature (the best efficiency in these parts' curves), counting up to `max`. */
  function radiatorsNeeded(id, radiatorId, opts) {
    const o = opts || {}, r = HD.parts[radiatorId];
    if (!r || !r.radiator) return null;
    for (let n = 0; n <= (o.max || 60); n++) {
      const e = equilibrium(id, Object.assign({}, o, { capacity: n * capacity(radiatorId) }));
      if (e && e.temp !== null && e.heldAtGoal && !e.overheat) {
        return { count: n, ec: n * r.radiator.ec, mass: n * r.mass, equilibrium: e, kind: radiatorId };
      }
    }
    return { count: null, kind: radiatorId };
  }

  /** Warm-up from the part's temperature: seconds until the core first reaches `target` K (or the equilibrium if lower), stepping the energy balance. Returns {time, reached, temp}. */
  function warmup(id, opts) {
    const o = opts || {}, p = HD.parts[id];
    if (!p || !p.core) return null;
    const src = o.src === undefined ? (p.converters.length ? 0 : 'passive') : o.src, partT = o.partTemp || 300, tm = thermalMass(p);
    const goal = p.core.CoreTempGoal + (p.core.CoreTempGoalAdjustment || 0), cap = Math.max(0, o.capacity || 0);
    const target = o.target || goal, dt = o.dt || 0.1, limit = o.limit || 7200;
    let E = tm * partT, t = 0;
    while (t < limit) {
      const T = E / tm;
      if (T >= target) return { time: t, reached: true, temp: T };
      let dE = heatIn(p, src, T, o.level) - passiveLoss(p, T, partT);
      if (T > goal) dE -= Math.min(cap, 500000);
      E = Math.max(tm * partT * 0.5, E + dE * dt);
      t += dt;
    }
    return { time: t, reached: false, temp: E / tm };
  }

  return { parts: parts, curve: curve, thermalMass: thermalMass, crew: crew, radiators: radiators, equilibrium: equilibrium, radiatorsNeeded: radiatorsNeeded, radiatorOwn: radiatorOwn, capacity: capacity, radiatorLimit: radiatorLimit, warmup: warmup, heatIn: heatIn, passiveLoss: passiveLoss };
});
