// SPDX-License-Identifier: AGPL-3.0-or-later
/* Rendezvous and docking planning about one body (KSPRendezvous). Pure logic, no DOM access.
 *  - relative(): phase angle, relative inclination, the nodes of the relative plane and the plane-change burn there, synodic period
 *  - phasing(): for two near-circular orbits, the burn to a phasing orbit that closes the phase gap in k laps
 *  - intercept(): the cheapest chaser burn plus matching burn over a search of waiting time and flight time (Lambert arcs), any orbits about the same body
 *  - approach(): the terminal phase from a stand-off distance to docking: speeds, RCS delta-v, time (a rule of thumb, see the notes in docs/rendezvous.md)
 * Two-body, impulsive burns. Orbits are the app's elements {a, e, i, lan, w, m0, epoch}. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./orbits.js'), require('./transfer.js'));
  else root.KSPRendezvous = factory(root.KSPOrbits, root.KSPTransfer);
})(typeof self !== 'undefined' ? self : this, function (Orb, Tr) {
  'use strict';

  const DEG = Math.PI / 180, TAU = 2 * Math.PI;
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => Math.hypot(a[0], a[1], a[2]);
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const unit = (a) => { const n = norm(a); return n > 0 ? [a[0] / n, a[1] / n, a[2] / n] : [0, 0, 0]; };

  function state(p, t) { return { r: Orb.position(p, t, [0, 0, 0]), v: Orb.velocity(p, t, [0, 0, 0]) }; }
  const normal = (s) => unit(cross(s.r, s.v));

  /** Where the two orbit planes cross, as angles from the chaser's position, and the plane-change burn there.
   *  chaser, target: elements; gm: the body's GM; t: time. */
  function relative(chaser, target, gm, t) {
    const pc = Orb.prepare(chaser, gm), pt = Orb.prepare(target, gm);
    const sc = state(pc, t), st = state(pt, t);
    const nc = normal(sc), nt = normal(st);
    const inc = Math.acos(Math.max(-1, Math.min(1, dot(nc, nt))));
    // phase angle: from the chaser's position to the target's, in the chaser's direction of travel (0..2pi); target ahead = positive
    const rc = unit(sc.r), rt = unit(st.r);
    let phase = Math.atan2(dot(cross(rc, rt), nc), dot(rc, rt));
    if (phase < 0) phase += TAU;
    const synodic = Math.abs(1 / (1 / pc.period - 1 / pt.period));
    // the line where the planes cross is along nc x nt; the chaser reaches it at the ascending node of the target's plane
    let line = cross(nc, nt);
    let nodes = null;
    if (norm(line) > 1e-9) {
      line = unit(line);
      let ang = Math.atan2(dot(cross(rc, line), nc), dot(rc, line));
      if (ang < 0) ang += TAU;
      // time to get there for the chaser: use its own mean motion for a near-circular orbit; the exact time is found by stepping the orbit
      const step = pc.period / 720;
      const reach = (target1) => {
        let prev = 0;
        for (let k = 1; k <= 720; k++) {
          const s2 = state(pc, t + k * step), r2 = unit(s2.r);
          let a2 = Math.atan2(dot(cross(rc, r2), nc), dot(rc, r2)); if (a2 < 0) a2 += TAU;
          if (a2 < prev) break;                                   // wrapped past a full turn
          if (a2 >= target1) {
            // refine by bisection inside the step
            let lo = t + (k - 1) * step, hi = t + k * step;
            for (let j = 0; j < 40; j++) {
              const mid = (lo + hi) / 2, s3 = state(pc, mid), r3 = unit(s3.r);
              let a3 = Math.atan2(dot(cross(rc, r3), nc), dot(rc, r3)); if (a3 < 0) a3 += TAU;
              if (a3 >= target1) hi = mid; else lo = mid;
            }
            return hi;
          }
          prev = a2;
        }
        return t + pc.period;
      };
      const other = ang + Math.PI >= TAU ? ang - Math.PI : ang + Math.PI;
      const tA = reach(ang), tB = reach(other);
      const burnAt = (tt) => {
        const s = state(pc, tt), sp = norm(s.v);
        // the burn that turns the velocity into the target's plane: 2 v sin(i/2) for a plane change at constant speed (any orbit shape: use the in-plane speed there)
        return 2 * sp * Math.sin(inc / 2);
      };
      nodes = [{ t: tA, dv: burnAt(tA) }, { t: tB, dv: burnAt(tB) }].sort((a, b) => a.t - b.t);
      // cheaper node: the one where the speed is lower (higher up on an eccentric orbit)
      nodes.forEach((n) => { const s = state(pc, n.t); n.radius = norm(s.r); n.speed = norm(s.v); });
    }
    return { phase: phase, phaseDeg: phase / DEG, inclination: inc, inclinationDeg: inc / DEG, nodes: nodes, synodic: synodic, distance: norm(sub(sc.r, st.r)), periodChaser: pc.period, periodTarget: pt.period,
      relSpeed: norm(sub(sc.v, st.v)) };
  }

  /** Phasing orbit for two near-circular orbits in the same plane about a body: the chaser changes its period for k laps so that it arrives where the target is.
   *  chaser, target: circular radii and the phase angle (rad, target ahead positive) {r, phase}; gm; minRadius: lowest radius allowed (atmosphere + margin);
   *  returns one row per number of laps with the burn, the phasing orbit and the time. */
  function phasing(o, gm, minRadius, maxLaps) {
    const r = o.r, T = TAU * Math.sqrt(r * r * r / gm), vc = Math.sqrt(gm / r);
    const rows = [];
    // the chaser must gain `phase` radians on the target's circular motion over k laps of its own phasing orbit (target ahead: be faster; negative gain: slower)
    for (let k = 1; k <= (maxLaps || 6); k++) {
      const Tp = T * (1 - o.phase / (TAU * k));
      if (!(Tp > 0)) continue;
      const a = Orb.smaForPeriod(Tp, gm);
      const faster = Tp < T;
      const other = 2 * a - r;                                       // the opposite apsis of the phasing orbit
      const pe = faster ? other : r, ap = faster ? r : other;
      const ok = other >= minRadius && isFinite(other) && other > 0;
      const vAt = Math.sqrt(gm * (2 / r - 1 / a));
      const dv = Math.abs(vAt - vc);
      rows.push({ laps: k, period: Tp, sma: a, dv: dv, total: 2 * dv, time: k * Tp, periapsis: Math.min(pe, ap), apoapsis: Math.max(pe, ap), direction: faster ? 'retrograde' : 'prograde', ok: ok });
    }
    return rows;
  }

  /** Cheapest chaser arc to the target over a search. chaser, target: elements; gm; t0; opts { horizon (s, default one synodic period, max 2 chaser periods...),
   *  tofMin, tofMax (s), n (grid per axis), top (rows to return) }. Returns rows { depart, arrive, tof, dv1, dv2, total } (the best local minima, cheapest first). */
  function intercept(chaser, target, gm, t0, opts) {
    const o = opts || {};
    const pc = Orb.prepare(chaser, gm), pt = Orb.prepare(target, gm);
    const synodic = Math.abs(1 / (1 / pc.period - 1 / pt.period));
    const horizon = o.horizon || Math.min(synodic, 20 * pc.period);
    const tofMin = o.tofMin || 0.15 * pc.period, tofMax = o.tofMax || 1.6 * Math.max(pc.period, pt.period) / 2 + 0.5 * pc.period;
    const n = o.n || 70, nt = o.nt || 36;
    const retro = (() => { const s = state(pc, t0); return cross(s.r, s.v)[2] < 0; })();
    const rows = [];
    const cache = {};
    const sc = (t) => { const k = 'c' + t; return cache[k] || (cache[k] = state(pc, t)); };
    const eval1 = (tw, tof) => {
      const a = sc(tw), b = state(pt, tw + tof);
      if (norm(sub(a.r, b.r)) < 1) return null;
      const l = Tr.lambert(gm, a.r, b.r, tof, retro);
      if (!l) return null;
      const dv1 = norm(sub(l.v1, a.v)), dv2 = norm(sub(l.v2, b.v));
      const total = dv1 + dv2;
      return isFinite(total) ? { depart: tw, arrive: tw + tof, tof: tof, dv1: dv1, dv2: dv2, total: total } : null;
    };
    // coarse grid, best flight time at every waiting time, then local minima over the waiting time
    const best = [];
    for (let i = 0; i <= n; i++) {
      const tw = t0 + horizon * i / n;
      let b = null;
      for (let j = 0; j <= nt; j++) {
        const tof = tofMin + (tofMax - tofMin) * j / nt;
        const r = eval1(tw, tof);
        if (r && (!b || r.total < b.total)) b = r;
      }
      best.push(b);
    }
    for (let i = 0; i <= n; i++) {
      const b = best[i]; if (!b) continue;
      const pv = best[i - 1], nx = best[i + 1];
      if ((pv && pv.total < b.total) || (nx && nx.total < b.total)) continue;
      // refine around the minimum: shrink a box over (wait, tof)
      let c = b, dw = horizon / n, dt = (tofMax - tofMin) / nt;
      for (let it = 0; it < 14; it++) {
        let imp = c;
        for (const a of [-1, 0, 1]) for (const bb of [-1, 0, 1]) {
          if (!a && !bb) continue;
          const tw = Math.max(t0, c.depart + a * dw), tof = Math.max(60, c.tof + bb * dt);
          const r = eval1(tw, tof);
          if (r && r.total < imp.total) imp = r;
        }
        if (imp === c) { dw /= 2; dt /= 2; } else c = imp;
      }
      rows.push(c);
    }
    rows.sort((a, b) => a.total - b.total);
    return rows.slice(0, o.top || 6);
  }

  /** Terminal approach from rest at a stand-off distance to the docking port. Rule of thumb, not a game rule: close at distance/80 s (at most maxSpeed), slow to a tenth
   *  of that at a fifth of the distance, stop at the hold point, then drift in at the port speed. RCS speed spent: up to v1, down to v2, down to 0, up to the port speed. */
  function approach(d0, opts) {
    const o = opts || {};
    const maxSpeed = o.maxSpeed || 5, portSpeed = o.portSpeed || 0.3, hold = Math.min(o.hold || 20, d0);
    const v1 = Math.min(maxSpeed, Math.max(0.5, d0 / 80));
    const v2 = Math.max(portSpeed, v1 / 10), d1 = d0 / 5;
    const legs = [
      { label: 'Close in', from: d0, to: d1, speed: v1, time: (d0 - d1) / v1 },
      { label: 'Slow down', from: d1, to: hold, speed: v2, time: Math.max(0, (d1 - hold) / v2) },
      { label: 'Final approach', from: hold, to: 0, speed: portSpeed, time: hold / portSpeed },
    ];
    const dv = v1 + (v1 - v2) + v2 + portSpeed;
    return { legs: legs, time: legs.reduce((s, l) => s + l.time, 0), dv: dv };
  }

  return { relative: relative, phasing: phasing, intercept: intercept, approach: approach, state: state };
});
