// SPDX-License-Identifier: AGPL-3.0-or-later
/* KSPChute: how hot a parachute gets when it opens, and the fastest speed it can be deployed at (ModuleParachute, read from the game's code with tools/ildump).
 *
 * The game compares a shock temperature with the canopy's limit. shockTemp = the vessel's external temperature (air or shock heating, whichever is hotter) times a Mach
 * multiplier: machHeatMult = (base + mach)^pow, blended toward 1 below Mach 0.8/1.75 and fully applied from 1.5/1.75 (the physics constants FullToCrossSection...), and faded
 * toward 1 as the air thins (density x machHeatDensityFadeoutMult). The verdict is "safe" while shockTemp <= chuteMaxTemp x safeMult (0.95); above that the canopy is "risky" if the
 * temperature it would reach in secondsForRisky (0.35 s) stays under chuteMaxTemp, else "unsafe". The heating rate is 0.001 x convective coefficient x the canopy's area x the
 * multiplier over the thermal mass (area x chuteThermalMassPerArea). Defaults are the ModuleParachute constructor's; the part files override some of them. The reference speed
 * the game prints (maxSafeSpeedAtRef) is the speed where shockTemp = limit x safeMult at the reference density 1.05 and speed of sound 320, with the shock temperature taken as speed.
 * Not modelled: the one-second grace after unpacking, the occlusion of a canopy behind other parts, heat the canopy already has from an earlier entry. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./thermal.js'), require('./reentry.js'), require('./data.js'));
  else root.KSPChute = factory(root.KSPThermal, root.KSPReentry, root.KSPData);
})(typeof self !== 'undefined' ? self : this, function (Th, Re, Data) {
  'use strict';

  const DEF = { maxTemp: 600, tma: 0.06, safeMult: 0.95, secondsRisky: 0.35, base: 1, scalar: 1.75, pow: 1.5, fade: 1, refDensity: 1.05, refSound: 320, startTemp: 200 };
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const lerp = (a, b, t) => a + (b - a) * clamp01(t);       // UtilMath.Lerp clamps

  /** The settings of one parachute from its part record (flight-data `chute`): the game's defaults where the part file sets nothing. */
  function spec(chute) {
    const c = chute || {};
    return { maxTemp: c.maxTemp || DEF.maxTemp, tma: c.tma || DEF.tma, safeMult: c.safe || DEF.safeMult, secondsRisky: c.risky || DEF.secondsRisky, base: DEF.base, scalar: DEF.scalar, pow: DEF.pow,
      fade: DEF.fade, refDensity: DEF.refDensity, refSound: DEF.refSound, startTemp: DEF.startTemp };
  }

  /** The Mach multiplier on the shock temperature (SetConvectiveStats). */
  function heatMult(s, density, mach) {
    const K = Th.constants;
    let m = Math.pow(s.base + mach, s.pow);
    m = lerp(1, m, (mach * s.scalar - K.fullToCrossSectionLerpStart) / (K.fullToCrossSectionLerpEnd - K.fullToCrossSectionLerpStart));
    return lerp(1, m, density * s.fade);
  }

  /** The verdict for a canopy of `area` m2 in air at `alt` on a body, at `speed`: { status 'safe'|'risky'|'unsafe', shockTemp, limit, finalTemp }. */
  function safety(chute, area, body, alt, speed, chuteTemp) {
    const s = spec(chute), a = Re.air(body.id, alt);
    const at = (Data.ATMOSPHERES && Data.ATMOSPHERES[body.id]) || {};
    const mach = a.sound > 0 ? speed / a.sound : 0;
    const th = Th.air(a.density, speed, mach, a.temperature, { shock: at.shock, convection: at.convection });
    const hm = heatMult(s, a.density, mach);
    const shockTemp = th.extT * hm, limit = s.maxTemp * s.safeMult;
    const t0 = chuteTemp === undefined ? s.startTemp : chuteTemp;
    if (shockTemp <= limit) return { status: 'safe', shockTemp: shockTemp, limit: limit, finalTemp: t0 };
    const kW = 0.001 * th.coeff * area * hm, inv = 1 / (area * s.tma);
    const finalTemp = t0 + clamp01(kW * inv * s.secondsRisky) * (shockTemp - t0);
    return { status: finalTemp <= s.maxTemp ? 'risky' : 'unsafe', shockTemp: shockTemp, limit: limit, finalTemp: finalTemp };
  }

  /** The fastest speed (m/s) at an altitude with the given verdict at best ('safe' or 'risky'), by bisection; null when even a standstill is not that. */
  function maxSpeed(chute, area, body, alt, grade) {
    const ok = (v) => { const r = safety(chute, area, body, alt, v).status; return grade === 'risky' ? r !== 'unsafe' : r === 'safe'; };
    if (!ok(0)) return null;
    let lo = 0, hi = 20000;
    if (ok(hi)) return hi;
    for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (ok(mid)) lo = mid; else hi = mid; }
    return lo;
  }

  /** The speed the game stores as maxSafeSpeedAtRef: where the shock temperature (speed, times the Mach multiplier at the reference density and speed of sound) reaches limit x safeMult. */
  function refSpeed(chute) {
    const s = spec(chute), limit = s.maxTemp * s.safeMult;
    const f = (v) => v * heatMult(s, s.refDensity, v / s.refSound);
    let lo = 0, hi = 100000;
    for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (f(mid) < limit) lo = mid; else hi = mid; }
    return Math.round((lo + hi) / 2);
  }

  return { spec: spec, heatMult: heatMult, safety: safety, maxSpeed: maxSpeed, refSpeed: refSpeed, DEFAULTS: DEF };
});
