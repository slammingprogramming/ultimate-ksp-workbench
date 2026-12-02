// SPDX-License-Identifier: AGPL-3.0-or-later
/* Small search engine shared by the "best settings" calculators (KSPOptimize). Pure logic, no DOM access.
 *
 * The settings of the game are sliders with a range and a step (spring strength 0.05 to 3 in steps of 0.05, brake 0 to 200 % in steps of 5, magnet strength 0 to 200 %, ...), so every
 * search works on a grid of those steps: a coarse grid over the whole range, then a pattern search that moves by whole steps from the best points until no neighbour is better.
 * The score is a number to MINIMISE; a candidate that breaks a rule returns Infinity (or a large penalty that keeps the search pointed the right way).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.KSPOptimize = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const snap = (d, v) => {
    const s = d.step || 0;
    let x = s > 0 ? Math.round((v - d.lo) / s) * s + d.lo : v;
    x = Math.min(d.hi, Math.max(d.lo, x));
    return Math.round(x * 1e6) / 1e6;
  };
  const key = (dims, x) => dims.map((d) => x[d.name]).join('|');

  /**
   * Search for the settings that minimise f.
   *   f(x) -> number | { score, ...anything } where x = { name: value }; lower is better, Infinity = not allowed.
   *   dims: [{ name, lo, hi, step }] (step 0 or missing = continuous, searched to 1/64 of the range).
   *   opts: grid (points per dimension in the first pass, default chosen from `budget`), budget (evaluations of the grid pass, 400), keep (rows to return, 8), maxEval (6000).
   * Returns { best: { x, score, info }, top: [...up to `keep`, best first, distinct], evals, found }, or { best: null } when nothing was allowed.
   */
  function search(f, dims, opts) {
    opts = opts || {};
    const keep = opts.keep || 8, maxEval = opts.maxEval || 6000, budget = opts.budget || 400;
    const dm = dims.map((d) => Object.assign({ step: 0 }, d, { step: d.step || (d.hi - d.lo) / 64 }));
    const seen = new Map();
    let evals = 0;
    const ev = (x) => {
      const k = key(dm, x);
      if (seen.has(k)) return seen.get(k);
      evals++;
      const r = f(x);
      const row = typeof r === 'number' ? { x: Object.assign({}, x), score: r, info: null } : { x: Object.assign({}, x), score: r.score, info: r };
      if (!(row.score === row.score)) row.score = Infinity;
      seen.set(k, row);
      return row;
    };
    const perDim = opts.grid || Math.max(3, Math.min(33, Math.floor(Math.pow(budget, 1 / dm.length))));
    const axes = dm.map((d) => {
      const n = Math.min(perDim, Math.floor((d.hi - d.lo) / d.step) + 1), out = [];
      for (let i = 0; i < n; i++) out.push(snap(d, d.lo + ((d.hi - d.lo) * i) / Math.max(1, n - 1)));
      return Array.from(new Set(out));
    });
    // first pass: the whole grid
    const idx = dm.map(() => 0);
    for (;;) {
      const x = {}; dm.forEach((d, i) => { x[d.name] = axes[i][idx[i]]; });
      ev(x);
      let k = 0;
      while (k < dm.length) { idx[k]++; if (idx[k] < axes[k].length) break; idx[k] = 0; k++; }
      if (k === dm.length || evals >= maxEval) break;
    }
    // second pass: pattern search from the best few, one slider step (then smaller) at a time
    const starts = Array.from(seen.values()).filter((r) => isFinite(r.score)).sort((a, b) => a.score - b.score).slice(0, 4);
    for (const s0 of starts) {
      let cur = s0;
      const steps = dm.map((d) => Math.max(d.step, (d.hi - d.lo) / Math.max(1, perDim - 1) / 2));
      for (let round = 0; round < 40 && evals < maxEval; round++) {
        let improved = false;
        for (let i = 0; i < dm.length; i++) {
          for (const sg of [-1, 1]) {
            const x = Object.assign({}, cur.x); x[dm[i].name] = snap(dm[i], cur.x[dm[i].name] + sg * steps[i]);
            const r = ev(x);
            if (r.score < cur.score - 1e-12) { cur = r; improved = true; }
          }
        }
        if (!improved) {
          let shrunk = false;
          for (let i = 0; i < dm.length; i++) if (steps[i] > dm[i].step * 1.0001) { steps[i] = Math.max(dm[i].step, steps[i] / 2); shrunk = true; }
          if (!shrunk) break;
        }
      }
    }
    const all = Array.from(seen.values()).filter((r) => isFinite(r.score)).sort((a, b) => a.score - b.score);
    return { best: all[0] || null, top: all.slice(0, keep), evals: evals, found: all.length };
  }

  /** The rows of `rows` that no other row beats on every key at once (keys: [{ get(row) -> number, min: true|false }]); a trade-off front, sorted by the first key. */
  function front(rows, keys) {
    const val = (r, k) => (k.min === false ? -k.get(r) : k.get(r));
    const out = rows.filter((a) => !rows.some((b) => b !== a && keys.every((k) => val(b, k) <= val(a, k)) && keys.some((k) => val(b, k) < val(a, k))));
    return out.sort((a, b) => val(a, keys[0]) - val(b, keys[0]));
  }

  /** Split a total (a delta-v, a budget) among n parts to minimise f(parts): a coordinate search that moves a little from one part to another. f(parts: number[]) -> score. */
  function split(total, n, f, opts) {
    opts = opts || {};
    let parts = Array.from({ length: n }, () => total / n), best = f(parts), step = total / n / 2, evals = 1;
    const floor = opts.floor || total * 1e-6;
    while (step > floor && evals < (opts.maxEval || 20000)) {
      let improved = false;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        if (i === j || parts[j] - step < 0) continue;
        const p = parts.slice(); p[i] += step; p[j] -= step;
        const s = f(p); evals++;
        if (s < best - 1e-12) { best = s; parts = p; improved = true; }
      }
      if (!improved) step /= 2;
    }
    return { parts: parts, score: best, evals: evals };
  }

  return { search: search, front: front, split: split, snap: snap };
});
