// SPDX-License-Identifier: AGPL-3.0-or-later
/* Staging calculator (KSPStaging): how to split a delta-v among stages so the whole rocket is as light as it can be. Pure logic, no DOM access.
 *
 * Each stage has an engine of fixed mass `engine` (t), tanks whose structure is the share `eps` of tank plus propellant (a KSP tank is about 0.11: 1 part dry to 8 of fuel; set it to
 * what your tanks have) and an engine of specific impulse `isp` (s, vacuum for a stage that fires in space, the mean for one that fires in air). Stage i carries everything above it
 * (the payload and the stages that fire later): with M the mass above, k = eps / (1 - eps), R = exp(dv / (g0 isp)):
 *     propellant P = (R - 1)(M + engine) / (1 + k - R k)          (needs R k < 1 + k: a stage cannot give more than its structure allows)
 *     stage mass  = engine + (1 + k) P,   mass above the next stage down = M + stage mass.
 * The delta-v split that makes the lift-off mass least is searched by moving a little delta-v from one stage to another until nothing improves (the mass is smooth and has one
 * minimum). Not modelled: gravity and air drag losses (add them to the delta-v you ask for), thrust to weight (each stage's TWR at ignition is reported), asparagus and side boosters.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./optimize.js'));
  else root.KSPStaging = factory(root.KSPOptimize);
})(typeof self !== 'undefined' ? self : this, function (Opt) {
  'use strict';

  const G0 = 9.80665;

  /** The rocket for given delta-vs. stages: [{ isp, eps, engine, thrust? }] listed from the TOP (fires last) to the BOTTOM (fires first); dvs the same order. Returns null if a stage cannot do its delta-v. */
  function build(stages, dvs, payload, g) {
    let M = payload;
    const rows = [];
    for (let i = 0; i < stages.length; i++) {
      const s = stages[i], k = s.eps / (1 - s.eps), R = Math.exp(dvs[i] / (G0 * s.isp)), den = 1 + k - R * k;
      if (!(den > 1e-9)) return null;
      const eng = s.engine || 0, P = ((R - 1) * (M + eng)) / den, dry = eng + k * P, mass = dry + P;
      rows.push({ index: i, isp: s.isp, dv: dvs[i], ratio: R, propellant: P, dry: dry, structure: k * P, engine: eng, mass: mass, above: M, startMass: M + mass, endMass: M + dry,
        twr: s.thrust ? s.thrust / ((M + mass) * (g || G0)) : null });
      M += mass;
    }
    return { rows: rows, total: M, payload: payload };
  }

  /**
   * The delta-v split that gives the lightest rocket. stages as `build` (top to bottom); dv: the total (m/s); payload (t). Returns { ok, best: { rows, total }, equal: { rows, total } (the
   * same delta-v in equal shares), saving (share of the lift-off mass saved against equal shares), reason? }.
   */
  function optimize(stages, dv, payload, opts) {
    opts = opts || {};
    const n = stages.length;
    const mass = (parts) => { const r = build(stages, parts, payload, opts.g); return r ? r.total : Infinity; };
    const eq = Array.from({ length: n }, () => dv / n);
    const equal = build(stages, eq, payload, opts.g);
    if (!equal) {
      // equal shares may be too much for one stage: start from a feasible point (shares by Isp)
      const wsum = stages.reduce((a, s) => a + s.isp, 0);
      const start = stages.map((s) => (dv * s.isp) / wsum);
      if (!build(stages, start, payload, opts.g)) return { ok: false, reason: 'No split of ' + Math.round(dv) + ' m/s works: a stage cannot give its share with that structure fraction. Add a stage or lower eps.' };
    }
    const sp = Opt.split(dv, n, mass, { floor: Math.max(0.01, dv * 1e-7) });
    if (!isFinite(sp.score)) return { ok: false, reason: 'No split of ' + Math.round(dv) + ' m/s works with these stages.' };
    const best = build(stages, sp.parts, payload, opts.g);
    return { ok: true, best: best, equal: equal, saving: equal ? 1 - best.total / equal.total : null, evals: sp.evals };
  }

  /** The same rocket with 1, 2, ... maxStages identical stages (isp, eps, engine as given in `stage`), each extra stage adding its engine: { rows: [{ n, total, dvs }], bestN }. */
  function count(stage, dv, payload, maxStages, opts) {
    const rows = [];
    for (let n = 1; n <= (maxStages || 5); n++) {
      const r = optimize(Array.from({ length: n }, () => stage), dv, payload, opts);
      rows.push(r.ok ? { n: n, total: r.best.total, dvs: r.best.rows.map((x) => x.dv), propellant: r.best.rows.reduce((a, x) => a + x.propellant, 0) } : { n: n, total: null, reason: r.reason });
    }
    const ok = rows.filter((x) => x.total !== null).sort((a, b) => a.total - b.total);
    return { rows: rows, bestN: ok.length ? ok[0].n : null };
  }

  return { build: build, optimize: optimize, count: count, G0: G0 };
});
