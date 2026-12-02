// SPDX-License-Identifier: AGPL-3.0-or-later
/* Rover route planner. Pure logic, no DOM.
 *
 * Finds a way across a body from one point to another over the terrain grid of terrain-data.js (128 x 64 cells; about 29 km east-west at the Kerbin equator,
 * 15 km at the Mun): which cells a rover can cross for a steepest slope you set, the fastest, the safest and the shortest chain of cells, the time it takes,
 * the climb along the way, and whether any route exists at all (and if not, the steepest slope a rover would have to be able to take to connect the two points).
 *
 * What the numbers are: each cell knows its mean height and the 25th, 50th and 90th percentile of the slope inside it, measured on the game's own height map
 * (see landing.js). So a cell with a median slope of 8 degrees and a 90th percentile of 20 has about one tenth of its ground steeper than 20 degrees. A route
 * through the cell is "safe" for a slope limit when little of it is steeper than the limit. The grid is regional: it cannot see where a crater wall, a boulder field
 * or a gully is. The percentiles are the slope of the game's exact ground over 10 m (js/rough-data.js, made from the terrain generator with scripts/build-slope-data.js), so
 * craters, hills and flat areas are in them; older data held only the slope of the noise on top of the height map (Land.noiseSlopes) and is still added when found.
 * The positions of single bumps are not in the cells, so this plans corridors; Rover.refine plans on the exact ground with the terrain pack, and the last kilometres still need eyes.
 * The speed model (slower on steeper ground) is an assumption of this tool, not a game rule, unless a vehicle is given: then the speed and the steepest slope
 * come from the craft's own wheels (the motor's torque curve over the speed of the rim, the wheel radius, the traction the wheel's friction curve allows, the
 * weight) and the charge from the motors' rates.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./landing.js'), require('./data.js'), require('./flight-data.js'), require('./craft.js'), require('./aero.js'));
  else root.KSPRover = factory(root.KSPLanding, root.KSPData, root.KSPFlightData, root.KSPCraft, root.KSPAero);
})(typeof self !== 'undefined' ? self : this, function (Land, Data, FD, Craft, Aero) {
  'use strict';

  const GW = Land.GW, GH = Land.GH, N = GW * GH;
  const DEG = Math.PI / 180;
  const MODES = { fast: 'Fastest', safe: 'Safest', short: 'Shortest', balanced: 'Balanced' };

  /** A small binary min-heap of [key, node]. */
  class Heap {
    constructor() { this.a = []; }
    push(k, v) { const a = this.a; a.push([k, v]); let i = a.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
    pop() {
      const a = this.a, top = a[0], last = a.pop();
      if (a.length) { a[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } }
      return top;
    }
    get size() { return this.a.length; }
  }

  const neighbours = (i) => {
    const cx = i % GW, cy = (i / GW) | 0, out = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const y = cy + dy; if (y < 0 || y >= GH) continue;
      out.push(y * GW + ((cx + dx + GW) % GW));
    }
    return out;
  };

  /** Per-cell facts for one body and one slope limit: risk (share of the ground steeper than the limit, 0..1), height, whether it is open water. */
  function field(name, maxSlope, opts) {
    const b = Land.body(name);
    if (!b) return { error: 'No terrain data for ' + name };
    if (!b.hasSlope) return { error: name + ' has no slope data here (its terrain is made of noise and the exact slopes are not in js/rough-data.js yet). Use the Landing tab for its biomes.' };
    const ocean = Land.OCEAN.indexOf(name) >= 0 && !(opts && opts.water);
    const risk = new Float32Array(N), alt = new Float32Array(N), water = new Uint8Array(N), q50 = new Float32Array(N), q90 = new Float32Array(N);
    const rough = !(opts && opts.rough === false) && !!b.n50 && !b.exactSlope;           // (older data only) add the slope of the game's terrain noise inside the cell to the regional slope
    const comb = (x, y) => Math.atan(Math.hypot(Math.tan(x * DEG), Math.tan(y * DEG))) / DEG;
    for (let i = 0; i < N; i++) {
      const sl = Land.slopes(b, i), ns = rough ? Land.noiseSlopes(b, i) : null;
      risk[i] = 1 - Land.combinedShare(sl, ns, maxSlope);
      alt[i] = b.hMean ? b.hMean[i] : 0;
      q50[i] = ns ? comb(sl.q50, ns.q50) : sl.q50; q90[i] = ns ? comb(sl.q90, ns.q90) : sl.q90;
      water[i] = ocean && b.hMean && b.hMean[i] <= 0 ? 1 : 0;
    }
    return { body: b, risk: risk, alt: alt, water: water, q50: q50, q90: q90, rough: rough };
  }

  /** Time (s) to cross one step of dKm between cells a and b at the top speed vmax (m/s), and the speed factor: slower on steeper ground, with the macro grade between the
   *  two cell heights added to the roughness inside them. */
  function step(f, a, b, dKm, vmax, maxSlope, veh) {
    const grade = Math.atan2(f.alt[b] - f.alt[a], dKm * 1000) / DEG;                 // the lie of the land between the cell centres, degrees (up is positive)
    const rough = (f.q50[a] + f.q50[b]) / 2;
    const eff = rough + Math.max(0, grade) * 1 + Math.max(0, -grade) * 0.3;
    if (veh) {                                                                       // the craft's own wheels decide the speed on that slope
      const v = veh.speed(Math.min(eff, 80));
      const factor = Math.max(0.02, Math.min(1, v / vmax));
      return { time: (dKm * 1000) / (vmax * factor), factor: factor, grade: grade, ec: veh.ec(Math.min(eff, 80)) };
    }
    const factor = Math.max(0.1, Math.min(1, 1 - (0.9 * eff) / Math.max(1, maxSlope)));
    return { time: (dKm * 1000) / (vmax * factor), factor: factor, grade: grade };
  }

  /**
   * A rover from a craft: the wheels with a motor push with the torque the motor's curve gives at the speed of the rim (kN m over the wheel radius), up to what the
   * wheel's friction can hold (the friction peak times its share of the weight); the craft is held back by the weight along the slope and a rolling resistance of
   * 2% of the weight (my assumption: the game has no rolling-resistance number). Returns { ok, top (m/s on the flat), maxSlope (deg the motors can climb at a crawl),
   * speed(slopeDeg) (m/s), ec(slopeDeg) (charge a second at that speed), wheels, driven, mass, warnings } or { ok: false, reason }.
   * craft = Craft.parseCraft(...); body = { gm, radius } or a gravity as opts.g (m/s2). opts: rolling (default 0.02), wheelMass (counts the craft as saved).
   */
  /**
   * Static tipping angles from the wheels: the ground-contact points (wheel centres less one radius along the craft's up) make a support polygon; the centre of mass
   * projected on the ground has to stay inside it. For each edge the craft tips when the slope under it tilts the centre of mass past that edge: tan(angle) = distance
   * to the edge / height of the centre of mass above the contact plane. Returns { ok, climb (nose up), descend (nose down), side (across the slope), height (m), track (m),
   * wheelbase (m) } in degrees, or { ok: false, reason }. Static only: speed, bumps and braking make it worse.
   */
  function tipping(craft, opts) {
    opts = opts || {};
    const model = Aero.build(craft, { forward: opts.forward, up: opts.up });
    const f = model.f, u = model.u;
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const r = [f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0]];
    const pts = [];
    for (const p of craft.parts) {
      const fd = p.db && FD.parts[p.db.id];
      if (!fd || !fd.wheel) continue;
      const base = fd.wheel.find((w) => w.kind === 'base');
      if (!base || !base.radius || (/LEG/i.test(String(base.type || '')) && !fd.wheel.find((w) => w.kind === 'motor'))) continue;
      pts.push({ x: dot(p.pos, f), y: dot(p.pos, r), z: dot(p.pos, u) - base.radius });
    }
    if (pts.length < 3) return { ok: false, reason: 'Fewer than three wheels.' };
    const cm = Aero.ready(model, model.fuel).cm, cx = dot(cm, f), cy = dot(cm, r), cz = dot(cm, u);
    // the contact plane: the mean height of the wheels (a rover with sprung wheels sits level)
    const z0 = pts.reduce((a, p) => a + p.z, 0) / pts.length, h = cz - z0;
    if (h <= 0.01) return { ok: false, reason: 'The centre of mass is not above the wheels (check the orientation of the craft).' };
    // convex hull (monotone chain)
    const P = pts.map((p) => [p.x, p.y]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const p of P) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
    for (const p of P.slice().reverse()) { while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
    const hull = lo.slice(0, -1).concat(up.slice(0, -1));
    if (hull.length < 3) return { ok: false, reason: 'The wheels are in a line: the craft would fall over sideways.' };
    let climb = 90, descend = 90, side = 90;
    for (let i = 0; i < hull.length; i++) {
      const a = hull[i], b = hull[(i + 1) % hull.length];
      let nx = b[1] - a[1], ny = -(b[0] - a[0]);                                   // outward normal for a counter-clockwise hull
      const L = Math.hypot(nx, ny); if (L < 1e-9) continue; nx /= L; ny /= L;
      const d = -((cx - a[0]) * nx + (cy - a[1]) * ny);                           // distance of the centre of mass inside the edge
      const ang = Math.atan2(Math.max(0, d), h) / DEG;
      if (Math.abs(nx) >= Math.abs(ny)) { if (nx < 0) climb = Math.min(climb, ang); else descend = Math.min(descend, ang); } else side = Math.min(side, ang);
    }
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    return { ok: true, climb: climb, descend: descend, side: side, height: h, wheelbase: Math.max(...xs) - Math.min(...xs), track: Math.max(...ys) - Math.min(...ys) };
  }

  /** The wheels that carry a craft, in the order `wheelLoads` reports them: { i (part index), p, fd, base, motor, x, y, z (the ground contact, x forward, y right, z up, craft axes), hub }, plus the frame. */
  function wheelPoints(craft, opts) {
    opts = opts || {};
    const model = Aero.build(craft, { forward: opts.forward, up: opts.up });
    const f = model.f, u = model.u;
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const r = [f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0]];
    const pts = [];
    craft.parts.forEach((p, i) => {
      const fd = p.db && FD.parts[p.db.id];
      if (!fd || !fd.wheel) return;
      const base = fd.wheel.find((w) => w.kind === 'base'), motor = fd.wheel.find((w) => w.kind === 'motor');
      if (!base || !base.radius) return;
      if (!motor && /LEG/i.test(String(base.type || ''))) return;
      pts.push({ i: i, p: p, fd: fd, base: base, motor: motor || null, x: dot(p.pos, f), y: dot(p.pos, r), z: dot(p.pos, u) - base.radius, hub: dot(p.pos, u) });
    });
    return { model: model, f: f, u: u, r: r, pts: pts };
  }

  /** How the weight is carried by the wheels, from the positions of the wheels and the centre of mass (statics on the contact plane; the springs of the suspension are not
   *  followed, so this is the load of wheels that sit level). Returns a function loads(deg) -> the normal force on each wheel (kN, in the order of `wheels`) for a craft of weight
   *  W (kN) climbing a slope of deg degrees: the weight across the slope is W cos(deg) and the pull down the slope at the height of the centre of mass moves load to the rear wheels.
   *  The distribution is the smallest set of loads that balances (a lone wheel under the centre of mass takes everything; wheels outside the centre of mass's side lift off). */
  function wheelLoads(craft, W, opts) {
    const model = Aero.build(craft, { forward: opts.forward, up: opts.up });
    const f = model.f, u = model.u;
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const r = [f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0]];
    const pts = [];
    for (const p of craft.parts) {
      const fd = p.db && FD.parts[p.db.id];
      if (!fd || !fd.wheel) continue;
      const base = fd.wheel.find((w) => w.kind === 'base'), motor = fd.wheel.find((w) => w.kind === 'motor');
      if (!base || !base.radius) continue;
      if (!motor && /LEG/i.test(String(base.type || ''))) continue;
      pts.push({ x: dot(p.pos, f), y: dot(p.pos, r), z: dot(p.pos, u) - base.radius });
    }
    if (pts.length < 3) return null;
    const cm = Aero.ready(model, model.fuel).cm, cx = dot(cm, f), cy = dot(cm, r), cz = dot(cm, u);
    const z0 = pts.reduce((a, p) => a + p.z, 0) / pts.length, h = Math.max(0.01, cz - z0);
    const solve3 = (M, b) => {                                                         // Cramer's rule
      const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
      const D = det(M); if (Math.abs(D) < 1e-12) return null;
      return [0, 1, 2].map((k) => { const m = M.map((row, i) => row.map((v, j) => (j === k ? b[i] : v))); return det(m) / D; });
    };
    return (deg) => {
      const t = Math.tan(deg * DEG), Wn = W * Math.cos(deg * DEG), xc = cx - h * t;
      let act = pts.map((_, i) => i);
      const N = pts.map(() => 0);
      for (let guard = 0; guard < pts.length; guard++) {
        const rows = act.map((i) => [1, pts[i].x, pts[i].y]);
        const G = [0, 1, 2].map((a) => [0, 1, 2].map((b) => rows.reduce((s, row) => s + row[a] * row[b], 0)));
        const lam = act.length >= 3 ? solve3(G, [Wn, Wn * xc, Wn * cy]) : null;
        if (!lam) { act.forEach((i) => { N[i] = Wn / act.length; }); break; }
        let neg = -1, worst = 0;
        act.forEach((i, k) => { const n = rows[k][0] * lam[0] + rows[k][1] * lam[1] + rows[k][2] * lam[2]; N[i] = n; if (n < worst) { worst = n; neg = i; } });
        if (neg < 0) break;
        N[neg] = 0; act = act.filter((i) => i !== neg);
        if (act.length < 3) { act.forEach((i) => { N[i] = Wn / act.length; }); break; }
      }
      return N.map((n) => Math.max(0, n));
    };
  }

  function vehicle(craft, body, opts) {
    opts = opts || {};
    const g = opts.g || (body.gm / (body.radius * body.radius));
    const rolling = opts.rolling === undefined ? 0.02 : opts.rolling;
    const wheels = [];
    for (const p of craft.parts) {
      const fd = p.db && FD.parts[p.db.id];
      if (!fd || !fd.wheel) continue;
      const base = fd.wheel.find((w) => w.kind === 'base'), motor = fd.wheel.find((w) => w.kind === 'motor');
      if (!base || !base.radius) continue;
      if (!motor && /LEG/i.test(String(base.type || ''))) continue;
      wheels.push({ name: p.name, r: base.radius, mu: base.peak || 1.5, motor: motor && motor.torque ? motor : null });
    }
    const driven = wheels.filter((w) => w.motor);
    if (!driven.length) return { ok: false, reason: wheels.length ? 'None of the ' + wheels.length + ' wheel(s) has a motor.' : 'No wheels in this craft.' };
    const mass = Craft.summarize(craft).mass;                                       // tonnes, as saved (propellant and charge included)
    const W = mass * g;                                                              // kN
    let loadsFn = null;
    try { loadsFn = wheelLoads(craft, W, opts); } catch (e) { loadsFn = null; }
    if (loadsFn && loadsFn(0).length !== wheels.length) loadsFn = null;
    const loadOf = (deg) => (loadsFn ? loadsFn(deg || 0) : wheels.map(() => (W * Math.cos((deg || 0) * DEG)) / wheels.length));       // weight on each wheel, kN
    const curveAt = (k, x) => { if (x <= k[0][0]) return k[0][1]; for (let i = 1; i < k.length; i++) if (x <= k[i][0]) return k[i - 1][1] + ((k[i][1] - k[i - 1][1]) * (x - k[i - 1][0])) / (k[i][0] - k[i - 1][0] || 1); return 0; };
    const vcap = Math.min(...driven.map((w) => w.motor.drive || Infinity));
    const force = (v, deg) => { const L = loadOf(deg); return wheels.reduce((a, w, i) => a + (w.motor ? Math.min(curveAt(w.motor.torque, v) / w.r, w.mu * L[i]) : 0), 0); };   // kN; every wheel presses on the ground with its share of the weight across the slope
    const need = (deg) => W * (Math.sin(deg * DEG) + rolling * Math.cos(deg * DEG));
    const speed = (deg) => {
      const R = need(deg);
      if (force(0, deg) < R) return 0;
      let lo = 0, hi = vcap;
      if (force(hi, deg) >= R) return hi;
      for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (force(mid, deg) >= R) lo = mid; else hi = mid; }
      return lo;
    };
    const ec = (deg) => { const v = speed(deg); if (v <= 0) return 0; const F = force(v, deg), R = need(deg); const use = Math.max(0, Math.min(1, R / Math.max(1e-9, F))); return driven.reduce((a, w) => a + (w.motor.ec || 0) * use, 0); };
    let maxSlope = 0;
    for (let d = 0; d <= 80; d += 0.5) { if (force(0, d) >= need(d)) maxSlope = d; else break; }
    const warnings = [];
    if (wheels.length < 3) warnings.push('Fewer than three wheels: the craft would tip over.');
    if (driven.length < wheels.length) warnings.push((wheels.length - driven.length) + ' wheel(s) carry weight but have no motor.');
    let tip = null;
    try { tip = tipping(craft, opts); } catch (e) { tip = { ok: false, reason: e.message }; }
    if (tip && tip.ok) {
      if (tip.climb < maxSlope) { warnings.push('It would tip over backwards on a slope above about ' + tip.climb.toFixed(0) + '° (the traction would allow ' + maxSlope.toFixed(0) + '°): the slope limit is lowered to that.'); maxSlope = tip.climb; }
      if (tip.side < 20) warnings.push('It tips over sideways on a cross slope of about ' + tip.side.toFixed(0) + '°: keep to ground that is flat across the route.');
    }
    const L0 = loadOf(0), driveShare = W > 0 ? wheels.reduce((a, w, i) => a + (w.motor ? L0[i] : 0), 0) / W : 0;
    return { ok: true, loads: L0, loadsAt: loadOf, driveShare: driveShare, loadsStatic: !!loadsFn, tip: tip, top: speed(0), maxSlope: maxSlope, speed: speed, ec: ec, wheels: wheels.length, driven: driven.length, mass: mass, g: g, force0: force(0, 0), cap: vcap, warnings: warnings };
  }

  /**
   * Plan a route. name = body; from / to = { lat, lon }; opts:
   *   maxSlope (deg, the steepest ground the rover can take; default 20), maxRisk (largest share of a cell allowed to be steeper than that, default 0.5; "safe" mode keeps it lower),
   *   mode ('fast' | 'safe' | 'short' | 'balanced'), speed (m/s top speed on flat ground, default 8), water (true = a rover that can cross water), ecPerSecond (charge a second while driving, optional).
   * Returns { ok, error?, path: [{lat, lon, cx, cy, alt, biome, q50, q90, risk}], legs, distanceKm, straightKm, timeS, climbM, descentM, maxQ90, maxRisk, share (of the route within the slope limit),
   *           biomes, notes } or { ok: false, reason, minSlope } when no chain of cells joins the two points.
   */
  function plan(name, from, to, opts) {
    opts = opts || {};
    const maxSlope = opts.maxSlope === undefined ? 20 : opts.maxSlope;
    const veh = opts.vehicle && opts.vehicle.ok ? opts.vehicle : null;
    const vmax = veh ? Math.max(0.1, veh.top) : opts.speed || 8;
    const mode = opts.mode || 'fast';
    const maxRisk = opts.maxRisk === undefined ? (mode === 'safe' ? 0.25 : 0.5) : opts.maxRisk;
    const f = field(name, maxSlope, opts);
    if (f.error) return { ok: false, error: f.error };
    const A = Land.cellAt(from.lat, from.lon), B = Land.cellAt(to.lat, to.lon);
    const s = A.cy * GW + A.cx, g = B.cy * GW + B.cx;
    const notes = [];
    if (f.water[s]) notes.push('The start is on open water.');
    if (f.water[g]) notes.push('The goal is on open water.');
    const open = (i) => i === s || i === g || (!f.water[i] && f.risk[i] <= maxRisk);
    const cellDist = new Map();
    const dist = (a, b) => { const k = a * N + b; let d = cellDist.get(k); if (d === undefined) { d = Land.distanceKm(name, Land.cellPos(a % GW, (a / GW) | 0), Land.cellPos(b % GW, (b / GW) | 0)); cellDist.set(k, d); } return d; };
    const cost = (a, b) => {
      const d = dist(a, b), st = step(f, a, b, d, vmax, maxSlope, veh);
      const rk = (f.risk[a] + f.risk[b]) / 2;
      if (mode === 'short') return d;
      if (mode === 'safe') return d * (1 + 12 * rk * rk + 4 * rk) / st.factor;
      if (mode === 'balanced') return st.time * (1 + 3 * rk);
      return st.time;
    };
    const best = new Float64Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1);
    const heap = new Heap();
    best[s] = 0; heap.push(0, s);
    while (heap.size) {
      const [c, u] = heap.pop();
      if (c > best[u]) continue;
      if (u === g) break;
      for (const v of neighbours(u)) {
        if (!open(v)) continue;
        const nc = c + cost(u, v);
        if (nc < best[v]) { best[v] = nc; prev[v] = u; heap.push(nc, v); }
      }
    }
    if (!isFinite(best[g])) return { ok: false, reason: 'No chain of cells joins the two points for a slope limit of ' + maxSlope + '° (at most ' + Math.round(maxRisk * 100) + '% of a cell steeper than that).', minSlope: minSlope(name, A, B, maxRisk, opts) };
    const cells = [];
    for (let u = g; u !== -1; u = prev[u]) cells.push(u);
    cells.reverse();
    const b = f.body;
    const path = cells.map((i) => { const p = Land.cellPos(i % GW, (i / GW) | 0); return { cx: i % GW, cy: (i / GW) | 0, lat: p.lat, lon: p.lon, alt: f.alt[i], biome: b.biomes[b.bio[i]], q50: f.q50[i], q90: f.q90[i], risk: f.risk[i] }; });
    let distanceKm = 0, timeS = 0, climb = 0, descent = 0, ecSum = 0;
    const legs = [];
    for (let k = 1; k < cells.length; k++) {
      const d = dist(cells[k - 1], cells[k]), st = step(f, cells[k - 1], cells[k], d, vmax, maxSlope, veh);
      distanceKm += d; timeS += st.time; if (veh) ecSum += st.ec * st.time;
      const dh = f.alt[cells[k]] - f.alt[cells[k - 1]];
      if (dh > 0) climb += dh; else descent -= dh;
      legs.push({ km: d, timeS: st.time, grade: st.grade, speed: vmax * st.factor });
    }
    const straight = Land.distanceKm(name, from, to);
    const seen = [];
    for (const p of path) if (seen.indexOf(p.biome) < 0) seen.push(p.biome);
    const withinLimit = path.filter((p) => p.risk <= 0.1).length / path.length;
    if (path.some((p) => p.risk > 0.25)) notes.push('Part of the route crosses cells where more than a quarter of the ground is steeper than ' + maxSlope + '°: drive that stretch by eye.');
    if (path.length < 4) notes.push('The two points are within a few cells of each other; the grid cannot say much about so short a drive.');
    return {
      ok: true, mode: mode, path: path, legs: legs, distanceKm: distanceKm, straightKm: straight, timeS: timeS, climbM: climb, descentM: descent,
      maxQ90: Math.max(...path.map((p) => p.q90)), maxRisk: Math.max(...path.map((p) => p.risk)), share: withinLimit, biomes: seen,
      ecTotal: veh ? ecSum : opts.ecPerSecond ? opts.ecPerSecond * timeS : null, vehicle: !!veh, notes: notes, cellKm: b.cellKm,
    };
  }

  /**
   * The route searched again on the exact ground: a corridor around the coarse route is laid out as a grid of `spacing` metres, every node gets its exact height from
   * fn.height(lat, lon) (js/pqs.js, the game's own terrain), and the cheapest chain of 8-neighbour moves is found where no move is steeper than the slope limit over the
   * spacing. fn = { height(lat, lon) }, R = radius (m). path = [{lat, lon}] the coarse route (at least 2 points). opts: maxSlope (deg, 20), mode, speed (8 m/s), vehicle,
   * spacing (m; default so that the corridor has about 40,000 nodes), halfWidth (m; default 15% of the route's length but at least 3 spacings), maxNodes (40000).
   * Returns { ok, path: [{lat, lon, alt}], distanceKm, timeS, climbM, descentM, maxSlope (steepest move, deg), spacing, nodes } or { ok: false, reason }.
   * The grid is a plane laid over the route (azimuthal equidistant about the route's centre), so poles and the antimeridian need no special case.
   * The slope is the slope over `spacing` metres: bumps smaller than that are not seen (walk the result with the 10 m check afterwards).
   */
  function refine(fn, R, path, opts) {
    opts = opts || {};
    if (!fn || !path || path.length < 2) return { ok: false, reason: 'The exact ground and a route are needed.' };
    const D2R = Math.PI / 180, maxSlope = opts.maxSlope === undefined ? 20 : opts.maxSlope, mode = opts.mode || 'fast';
    const veh = opts.vehicle && opts.vehicle.ok ? opts.vehicle : null, vmax = veh ? Math.max(0.1, veh.top) : opts.speed || 8;
    // The grid lives in a plane laid over the route (azimuthal equidistant projection about the route's centre), not in latitude and longitude: degrees of longitude shrink to
    // nothing at a pole and wrap at the antimeridian, a plane does neither. A route is regional, so the plane stays true to a few per cent out to 0.6 rad (the stretch is x/sin x).
    const unit = (p) => { const c = Math.cos(p.lat * D2R); return [c * Math.cos(p.lon * D2R), c * Math.sin(p.lon * D2R), Math.sin(p.lat * D2R)]; };
    const U = path.map(unit), cen = [0, 0, 0];
    for (const u of U) { cen[0] += u[0]; cen[1] += u[1]; cen[2] += u[2]; }
    const cl = Math.hypot(cen[0], cen[1], cen[2]);
    if (cl < 1e-6) return { ok: false, reason: 'The route spans opposite sides of the world; plan it in legs.' };
    for (let k = 0; k < 3; k++) cen[k] /= cl;
    let east = [-cen[1], cen[0], 0]; const el = Math.hypot(east[0], east[1]);
    east = el > 1e-9 ? [east[0] / el, east[1] / el, 0] : [1, 0, 0];                    // exactly at a pole any east will do
    const north = [cen[1] * east[2] - cen[2] * east[1], cen[2] * east[0] - cen[0] * east[2], cen[0] * east[1] - cen[1] * east[0]];
    const dot = (a2, b2) => a2[0] * b2[0] + a2[1] * b2[1] + a2[2] * b2[2];
    const toPlane = (u) => { const c = Math.max(-1, Math.min(1, dot(cen, u))), th = Math.acos(c); const px = dot(east, u), py = dot(north, u), r = Math.hypot(px, py); return r < 1e-12 ? [0, 0] : [(px / r) * th * R, (py / r) * th * R]; };
    const fromPlane = (x, y) => { const rho = Math.hypot(x, y), th = rho / R; if (rho < 1e-9) return { lat: Math.asin(cen[2]) / D2R, lon: Math.atan2(cen[1], cen[0]) / D2R };
      const dx = x / rho, dy = y / rho, st = Math.sin(th), ct = Math.cos(th); const v = [0, 1, 2].map((k) => ct * cen[k] + st * (dx * east[k] + dy * north[k]));
      return { lat: Math.asin(Math.max(-1, Math.min(1, v[2]))) / D2R, lon: Math.atan2(v[1], v[0]) / D2R }; };
    const pts = U.map(toPlane);
    let len = 0; for (let k = 1; k < pts.length; k++) len += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]);
    const maxNodes = opts.maxNodes || 40000;
    let half = opts.halfWidth || Math.max(0.15 * len, 3 * (opts.spacing || 100));
    let h = opts.spacing || Math.max(25, Math.sqrt((len * 2 * half) / maxNodes));
    half = Math.max(half, 3 * h);
    const segDist = (x, y) => {
      let best = Infinity;
      for (let k = 1; k < pts.length; k++) {
        const ax = pts[k - 1][0], ay = pts[k - 1][1], bx = pts[k][0] - ax, by = pts[k][1] - ay, l2 = bx * bx + by * by;
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * bx + (y - ay) * by) / l2)) : 0;
        best = Math.min(best, Math.hypot(x - ax - t * bx, y - ay - t * by));
      }
      return best;
    };
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of pts) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
    x0 -= half; x1 += half; y0 -= half; y1 += half;
    if (Math.max(Math.abs(x0), Math.abs(x1), Math.abs(y0), Math.abs(y1)) > 0.6 * R) return { ok: false, reason: 'The corridor reaches more than 0.6 radians from the middle of the route; plan it in shorter legs.' };
    const W0 = Math.ceil((x1 - x0) / h) + 1, H0 = Math.ceil((y1 - y0) / h) + 1;
    if (W0 * H0 > 4 * maxNodes + 100) h *= Math.sqrt((W0 * H0) / (4 * maxNodes));
    const w = Math.ceil((x1 - x0) / h) + 1, hh = Math.ceil((y1 - y0) / h) + 1, N2 = w * hh;
    const inside = new Uint8Array(N2), alt = new Float32Array(N2).fill(NaN);
    let nodes = 0;
    for (let j = 0; j < hh; j++) for (let i = 0; i < w; i++) if (segDist(x0 + i * h, y0 + j * h) <= half) { inside[j * w + i] = 1; nodes++; }
    const at = (u) => fromPlane(x0 + (u % w) * h, y0 + ((u / w) | 0) * h);
    const height = (u) => { let v = alt[u]; if (v !== v) { const q = at(u); v = fn.height(q.lat, q.lon); alt[u] = v; } return v; };
    const nearest = (p) => { const i = Math.round((p[0] - x0) / h), j = Math.round((p[1] - y0) / h); return Math.max(0, Math.min(hh - 1, j)) * w + Math.max(0, Math.min(w - 1, i)); };
    const s = nearest(pts[0]), g = nearest(pts[pts.length - 1]);
    inside[s] = 1; inside[g] = 1;
    const MOVES = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    const speedFactor = (dh, dm) => {
      const grade = Math.atan2(dh, dm) / DEG, eff = Math.max(0, grade) + Math.max(0, -grade) * 0.3;
      return veh ? Math.max(0.02, Math.min(1, veh.speed(Math.min(eff, 80)) / vmax)) : Math.max(0.1, Math.min(1, 1 - (0.9 * eff) / Math.max(1, maxSlope)));
    };
    const cost = (a, b, dm) => {
      const dh = height(b) - height(a), slope = Math.atan(Math.abs(dh) / dm) / DEG;
      if (slope > maxSlope) return null;
      const factor = speedFactor(dh, dm), time = dm / (vmax * factor), r = slope / Math.max(1, maxSlope);
      return mode === 'short' ? dm : mode === 'safe' ? dm * (1 + 6 * r * r + 2 * r) / factor : mode === 'balanced' ? time * (1 + 2 * r) : time;
    };
    const best = new Float64Array(N2).fill(Infinity), prev = new Int32Array(N2).fill(-1), heap = new Heap();
    best[s] = 0; heap.push(0, s);
    while (heap.size) {
      const [c, u] = heap.pop();
      if (c > best[u]) continue;
      if (u === g) break;
      const ui = u % w, uj = (u / w) | 0;
      for (const [di, dj] of MOVES) {
        const vi = ui + di, vj = uj + dj; if (vi < 0 || vj < 0 || vi >= w || vj >= hh) continue;
        const v = vj * w + vi; if (!inside[v]) continue;
        const cc = cost(u, v, h * (di && dj ? Math.SQRT2 : 1));
        if (cc === null) continue;
        const nc = c + cc;
        if (nc < best[v]) { best[v] = nc; prev[v] = u; heap.push(nc, v); }
      }
    }
    if (!isFinite(best[g])) return { ok: false, reason: 'No chain of moves inside the corridor joins the two points for a slope limit of ' + maxSlope + '° over ' + Math.round(h) + ' m.', spacing: h, nodes: nodes };
    const cells = []; for (let u = g; u !== -1; u = prev[u]) cells.push(u);
    cells.reverse();
    const out = cells.map((u) => { const q = at(u); return { lat: q.lat, lon: q.lon, alt: height(u) }; });
    let dist = 0, timeS = 0, climb = 0, descent = 0, top = 0;
    for (let k = 1; k < cells.length; k++) {
      const a = cells[k - 1], b = cells[k], di = (b % w) - (a % w), dj = ((b / w) | 0) - ((a / w) | 0), dm = h * (di && dj ? Math.SQRT2 : 1), dh = height(b) - height(a);
      dist += dm; timeS += dm / (vmax * speedFactor(dh, dm)); top = Math.max(top, Math.atan(Math.abs(dh) / dm) / DEG);
      if (dh > 0) climb += dh; else descent -= dh;
    }
    return { ok: true, mode: mode, path: out, distanceKm: dist / 1000, timeS: timeS, climbM: climb, descentM: descent, maxSlope: top, spacing: h, nodes: nodes, halfWidthKm: half / 1000 };
  }

  /** The smallest slope limit (degrees, to a degree) for which the two points are joined by open cells, or null if even 70 degrees does not do it (water, or no height map). */
  function minSlope(name, A, B, maxRisk, opts) {
    const s = A.cy * GW + A.cx, g = B.cy * GW + B.cx;
    const connected = (lim) => {
      const f = field(name, lim, opts);
      if (f.error) return false;
      const open = (i) => i === s || i === g || (!f.water[i] && f.risk[i] <= maxRisk);
      const seen = new Uint8Array(N), q = [s]; seen[s] = 1;
      while (q.length) { const u = q.pop(); if (u === g) return true; for (const v of neighbours(u)) if (!seen[v] && open(v)) { seen[v] = 1; q.push(v); } }
      return false;
    };
    if (!connected(70)) return null;
    let lo = 0, hi = 70;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (connected(mid)) hi = mid; else lo = mid; }
    return hi;
  }

  /** The cells reachable from a point for a slope limit (a flood fill), as a Uint8Array of N flags and a count; shows how far a rover can roam from where it lands. */
  function reachable(name, from, opts) {
    opts = opts || {};
    const maxSlope = opts.maxSlope === undefined ? 20 : opts.maxSlope, maxRisk = opts.maxRisk === undefined ? 0.5 : opts.maxRisk;
    const f = field(name, maxSlope, opts);
    if (f.error) return { error: f.error };
    const A = Land.cellAt(from.lat, from.lon), s = A.cy * GW + A.cx;
    const seen = new Uint8Array(N), q = [s]; seen[s] = 1;
    let count = 1;
    while (q.length) { const u = q.pop(); for (const v of neighbours(u)) if (!seen[v] && !f.water[v] && f.risk[v] <= maxRisk) { seen[v] = 1; count++; q.push(v); } }
    let area = 0; for (let i = 0; i < N; i++) if (seen[i]) { const cy = (i / GW) | 0; area += f.body.cellKm[0] * f.body.cellKm[1] * Math.cos(((cy + 0.5) / GH) * Math.PI - Math.PI / 2); }
    return { cells: seen, count: count, areaKm2: area, share: area / (4 * Math.PI * Math.pow(f.body.radius / 1000, 2)) };
  }

  const bodies = () => Land.bodies().filter((n) => { const b = Land.body(n); return b && b.hasSlope; });

  return { wheelPoints: wheelPoints, wheelLoads: wheelLoads, refine: refine, tipping: tipping, plan: plan, vehicle: vehicle, minSlope: minSlope, reachable: reachable, field: field, bodies: bodies, MODES: MODES };
});
