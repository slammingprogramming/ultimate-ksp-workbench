#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
/* Builds js/rough-data.js: how rough the ground is INSIDE each cell of the Landing/Rover terrain grid.
 *
 * The coarse grid (terrain-data.js) measures slopes on the game's height map, whose pixels are about a kilometre apart. The game then adds
 * terrain noise on top (hills, ridges, craters). Its modules and numbers are read from the game files:
 *   python tools/unityscan/unityscan.py "<KSP folder>" facts.json --terrain=<folder>      (writes <folder>/noise.json)
 *   node scripts/build-roughness-data.js <folder>
 * The noise functions are the game's (the order of the modules, the height bands, simplex / Perlin / ridged / billow octaves, Voronoi craters,
 * the curves), but their random tables are seeded at run time by UnityEngine.Random, so the bumps are not at the same places as in the game: what is
 * computed is the distribution of slopes over a short baseline (default 10 m) inside each cell, which is what a rover planner needs, not a map of
 * single bumps. Numbers only. */
'use strict';
const fs = require('fs');
const path = require('path');

const dir = process.argv[2];
if (!dir) { console.error('usage: node scripts/build-roughness-data.js <terrain folder with noise.json>'); process.exit(2); }
const noise = JSON.parse(fs.readFileSync(path.join(dir, 'noise.json'), 'utf8'));
const Data = require('../js/data.js');
const Land = require('../js/landing.js');
const GW = Land.GW, GH = Land.GH;
const BASE = Number(process.env.BASELINE || 10);          // metres between the two points of a slope
const K = Number(process.env.SAMPLES || 32);              // sample points per cell
const STEP = 0.25;                                         // degrees per stored unit

// ---- random numbers and the noise functions ------------------------------------------------------------------------------------------
function rng(seed) { let a = (seed >>> 0) || 1; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const G3 = [[1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0], [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1], [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1]];
function perm(seed) { const r = rng(seed), p = new Uint8Array(512), b = new Uint8Array(256); for (let i = 0; i < 256; i++) b[i] = i; for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); const t = b[i]; b[i] = b[j]; b[j] = t; } for (let i = 0; i < 512; i++) p[i] = b[i & 255]; return p; }

/** The game's Simplex: Gustavson 3D simplex noise times 32, summed over octaves and divided by the sum of the amplitudes. */
function simplex(seed, octaves, persistence, frequency) {
  const p = perm(seed), F3 = 1 / 3, G = 1 / 6;
  function raw(x, y, z) {
    const s = (x + y + z) * F3, i = Math.floor(x + s), j = Math.floor(y + s), k = Math.floor(z + s), t = (i + j + k) * G;
    const x0 = x - (i - t), y0 = y - (j - t), z0 = z - (k - t);
    let i1, j1, k1, i2, j2, k2;
    if (x0 >= y0) { if (y0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 1; k2 = 0; } else if (x0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 0; k2 = 1; } else { i1 = 0; j1 = 0; k1 = 1; i2 = 1; j2 = 0; k2 = 1; } }
    else if (y0 < z0) { i1 = 0; j1 = 0; k1 = 1; i2 = 0; j2 = 1; k2 = 1; } else if (x0 < z0) { i1 = 0; j1 = 1; k1 = 0; i2 = 0; j2 = 1; k2 = 1; } else { i1 = 0; j1 = 1; k1 = 0; i2 = 1; j2 = 1; k2 = 0; }
    const x1 = x0 - i1 + G, y1 = y0 - j1 + G, z1 = z0 - k1 + G, x2 = x0 - i2 + 2 * G, y2 = y0 - j2 + 2 * G, z2 = z0 - k2 + 2 * G, x3 = x0 - 1 + 3 * G, y3 = y0 - 1 + 3 * G, z3 = z0 - 1 + 3 * G;
    const ii = i & 255, jj = j & 255, kk = k & 255;
    const c = (xx, yy, zz, a, b, d) => { let tt = 0.6 - xx * xx - yy * yy - zz * zz; if (tt < 0) return 0; const g = G3[p[ii + a + p[jj + b + p[kk + d]]] % 12]; tt *= tt; return tt * tt * (g[0] * xx + g[1] * yy + g[2] * zz); };
    return 32 * (c(x0, y0, z0, 0, 0, 0) + c(x1, y1, z1, i1, j1, k1) + c(x2, y2, z2, i2, j2, k2) + c(x3, y3, z3, 1, 1, 1));
  }
  return (d) => { let f = frequency, a = 1, sum = 0, tot = 0; for (let o = 0; o < octaves; o++) { sum += raw(d[0] * f, d[1] * f, d[2] * f) * a; tot += a; f *= 2; a *= persistence; } return tot > 0 ? sum / tot : 0; };
}
/** Gradient noise with a random table (libnoise's coherent noise, range about -1..1). */
function gradient(seed) {
  const p = perm(seed), fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  return (x, y, z) => {
    const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), fx = x - X, fy = y - Y, fz = z - Z, u = fade(fx), v = fade(fy), w = fade(fz);
    const xi = X & 255, yi = Y & 255, zi = Z & 255;
    const gd = (hx, hy, hz, dx, dy, dz) => { const g = G3[p[hx + p[hy + p[hz]]] % 12]; return g[0] * dx + g[1] * dy + g[2] * dz; };
    const l = (a, b, t) => a + t * (b - a);
    return 0.9 * l(l(l(gd(xi, yi, zi, fx, fy, fz), gd(xi + 1, yi, zi, fx - 1, fy, fz), u), l(gd(xi, yi + 1, zi, fx, fy - 1, fz), gd(xi + 1, yi + 1, zi, fx - 1, fy - 1, fz), u), v),
      l(l(gd(xi, yi, zi + 1, fx, fy, fz - 1), gd(xi + 1, yi, zi + 1, fx - 1, fy, fz - 1), u), l(gd(xi, yi + 1, zi + 1, fx, fy - 1, fz - 1), gd(xi + 1, yi + 1, zi + 1, fx - 1, fy - 1, fz - 1), u), v), w);
  };
}
/** libnoise modules as the game's PQS builds them (frequency, lacunarity, persistence, octaves, seed). */
function perlin(freq, lac, pers, oct, seed) { const n = gradient(seed); return (d) => { let x = d[0] * freq, y = d[1] * freq, z = d[2] * freq, v = 0, cp = 1; for (let o = 0; o < oct; o++) { v += n(x, y, z) * cp; x *= lac; y *= lac; z *= lac; cp *= pers; } return v; }; }
function billow(freq, lac, pers, oct, seed) { const n = gradient(seed); return (d) => { let x = d[0] * freq, y = d[1] * freq, z = d[2] * freq, v = 0, cp = 1; for (let o = 0; o < oct; o++) { v += (2 * Math.abs(n(x, y, z)) - 1) * cp; x *= lac; y *= lac; z *= lac; cp *= pers; } return v + 0.5; }; }
function ridged(freq, lac, oct, seed) {
  const ns = []; for (let o = 0; o < oct; o++) ns.push(gradient((seed + o) & 0x7fffffff));
  const w = []; let f = 1; for (let o = 0; o < 30; o++) { w.push(Math.pow(f, -1)); f *= lac; }
  return (d) => { let x = d[0] * freq, y = d[1] * freq, z = d[2] * freq, v = 0, weight = 1; for (let o = 0; o < oct; o++) { let s = 1 - Math.abs(ns[o](x, y, z)); s *= s; s *= weight; weight = Math.max(0, Math.min(1, s * 2)); v += s * w[o]; x *= lac; y *= lac; z *= lac; } return v * 1.25 - 1; };
}
/** LibNoise.Voronoi with distance on and no displacement: sqrt(3) * distance to the nearest feature point - 1, in cells. */
function voronoi(freq, seed) {
  const cell = new Map();
  const pt = (i, j, k) => { const key = i + ',' + j + ',' + k; let c = cell.get(key); if (!c) { const r = rng((i * 73856093) ^ (j * 19349663) ^ (k * 83492791) ^ seed); c = [i + r(), j + r(), k + r()]; if (cell.size > 200000) cell.clear(); cell.set(key, c); } return c; };
  return (d) => {
    const x = d[0] * freq, y = d[1] * freq, z = d[2] * freq, ci = Math.floor(x), cj = Math.floor(y), ck = Math.floor(z);
    let best = Infinity;
    for (let k = ck - 2; k <= ck + 2; k++) for (let j = cj - 2; j <= cj + 2; j++) for (let i = ci - 2; i <= ci + 2; i++) { const c = pt(i, j, k), dd = (c[0] - x) ** 2 + (c[1] - y) ** 2 + (c[2] - z) ** 2; if (dd < best) best = dd; }
    return Math.sqrt(best) * Math.sqrt(3) - 1;
  };
}
/** Unity's AnimationCurve.Evaluate for cubic Hermite keys [time, value, inTangent, outTangent] (clamped outside). */
function curve(c) {
  const K_ = c.keys;
  return (t) => {
    if (!K_.length) return 0;
    if (t <= K_[0][0]) return K_[0][1];
    const n = K_.length - 1;
    if (t >= K_[n][0]) return K_[n][1];
    let k = 0; while (k < n - 1 && t > K_[k + 1][0]) k++;
    const a = K_[k], b = K_[k + 1], dt = b[0] - a[0], s = (t - a[0]) / dt, m0 = a[3] * dt, m1 = b[2] * dt;
    if (!isFinite(m0) || !isFinite(m1)) return a[1];
    const s2 = s * s, s3 = s2 * s;
    return (2 * s3 - 3 * s2 + 1) * a[1] + (s3 - 2 * s2 + s) * m0 + (-2 * s3 + 3 * s2) * b[1] + (s3 - s2) * m1;
  };
}

// ---- a body's modules --------------------------------------------------------------------------------------------------------------------
/** Prepare the height function of one body: returns f(direction, heightMapMetres) = height above the radius in metres. */
function surface(mods) {
  let min = 0, max = 0;
  for (const m of mods) {                                  // GetVertexMinHeight / GetVertexMaxHeight of each module
    if (m.cls === 'VertexHeightMap') { min += m.offset; max += m.offset + m.deformity; }
    else if (m.cls === 'VertexSimplexHeight' || m.cls === 'VertexSimplexHeightAbsolute') { min -= m.deformity; max += m.deformity; }
    else if (m.cls === 'VertexHeightNoiseVertHeightCurve2') max += m.deformity;
  }
  const delta = max - min;
  const parts = mods.map((m) => {
    switch (m.cls) {
      case 'VertexHeightMap': return { run: (s) => { s.acc += s.hm; } };
      case 'VertexSimplexHeight': { const sx = simplex(m.seed, m.octaves, m.persistence, m.frequency); return { run: (s, d) => { s.acc += sx(d) * m.deformity; } }; }
      case 'VertexSimplexHeightAbsolute': { const sx = simplex(m.seed, m.octaves, m.persistence, m.frequency); return { run: (s, d) => { s.acc += (sx(d) + 1) * 0.5 * m.deformity; } }; }
      case 'VertexHeightNoiseVertHeight': {
        const f = m.noiseType === 1 ? ridged(m.frequency, m.lacunarity, m.octaves, m.seed) : m.noiseType === 2 ? billow(m.frequency, m.lacunarity, m.persistance, m.octaves, m.seed) : perlin(m.frequency, m.lacunarity, m.persistance, m.octaves, m.seed);
        const dr = 1 / (m.hEnd - m.hStart);
        return { run: (s, d) => { const h = (s.acc - min) / delta; if (h < m.hStart || h > m.hEnd) return; const n = Math.max(-1, Math.min(1, f(d))); s.acc += (n + 1) * 0.5 * m.deformity * (h - m.hStart) * dr; } };
      }
      case 'VertexHeightNoiseVertHeightCurve2': {
        const add = ridged(m.addFreq, m.addLac, m.addOct, m.addSeed), sub = ridged(m.subFreq, m.subLac, m.subOct, m.subSeed), sx = simplex(m.sSeed, m.sOct, m.sPers, m.sFreq), cv = curve(m.curve), dr = 1 / (m.hEnd - m.hStart);
        return { run: (s, d) => {
          const h = s.acc - min, t = h <= m.hStart ? 0 : h >= m.hEnd ? 1 : (h - m.hStart) * dr;
          const sv = (sx(d) + 1) * 0.5 * cv(t); if (sv === 0) return;
          const r = Math.max(-1, Math.min(1, add(d) - sub(d)));
          s.acc += (r + 1) * 0.5 * m.deformity * sv;
        } };
      }
      case 'VertexRidgedAltitudeCurve': {
        const add = ridged(m.addFreq, m.addLac, m.addOct, m.addSeed), sx = simplex(m.sSeed, m.sOct, m.sPers, m.sFreq), cv = curve(m.curve), dr = 1 / (m.hEnd - m.hStart);
        return { run: (s, d) => {
          const h = s.acc - min, t = h <= m.hStart ? 0 : h >= m.hEnd ? 1 : (h - m.hStart) * dr;
          const sv = (sx(d) + 1) * 0.5; if (sv === 0) return;
          const r = Math.max(-1, Math.min(1, Math.max(m.minimum, add(d)) * Math.max(sv, 0)));
          s.acc += r * m.deformity * cv(t);
        } };
      }
      case 'VoronoiCraters': {
        const vo = voronoi(m.vFreq, m.vSeed), sx = simplex(m.sSeed, m.sOct, m.sPers, m.sFreq), cr = curve(m.crater), jc = curve(m.jitterCurve);
        return { run: (s, d) => {
          const vh = vo(d), spx = sx(d), jtt = spx * m.jitter * jc(vh), h = cr(vh + jtt);
          s.acc += (h + m.jitterHeight * jtt * h) * m.deformation;
        } };
      }
      default: return { run: () => {} };
    }
  });
  return (d, hm) => { const s = { acc: 0, hm: hm }; for (const p of parts) p.run(s, d); return s.acc; };
}

// ---- sample every cell -----------------------------------------------------------------------------------------------------------------
const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; };
const dirOf = (lat, lon) => { const a = lat * Math.PI / 180, o = lon * Math.PI / 180; return [Math.cos(a) * Math.cos(o), Math.cos(a) * Math.sin(o), Math.sin(a)]; };
const out = { grid: [GW, GH], baseline: BASE, step: STEP, bodies: {} };
const summary = [];
const only = process.env.BODIES ? process.env.BODIES.split(',') : null;
for (const name of Land.bodies()) {
  const b = Land.body(name);
  if (!b.hasHeight || !noise[name] || (only && !only.includes(name))) continue;
  const mods = noise[name].filter((m) => m.enabled !== 0 && (!process.env.MODCLS || m.cls === 'VertexHeightMap' || process.env.MODCLS.split(',').includes(m.cls)));     // MODCLS: leave modules out to see what each adds
  const f = surface(mods), R = b.radius, delta = BASE / R, r = rng(1234 + name.length * 977);
  const q25 = new Uint8Array(GW * GH), q50 = new Uint8Array(GW * GH), q90 = new Uint8Array(GW * GH);
  const t0 = Date.now(); const all = [];
  for (let cy = 0; cy < GH; cy++) for (let cx = 0; cx < GW; cx++) {
    const i = cy * GW + cx;
    const lat0 = cy / GH * 180 - 90, u0 = cx / GW;
    const hMean = b.hMean[i], relief = b.relief[i] * 32;
    const sl = [];
    for (let k = 0; k < K; k++) {
      const lat = lat0 + r() * 180 / GH, lon = ((0.25 - (u0 + r() / GW)) * 360 + 540) % 360 - 180;
      const d = dirOf(lat, lon);
      const east = norm([-d[1], d[0], 0]), north = [-d[2] * d[0] / Math.hypot(d[0], d[1]), -d[2] * d[1] / Math.hypot(d[0], d[1]), Math.hypot(d[0], d[1])];
      const hm = hMean + (r() - 0.5) * relief;
      const h0 = f(d, hm), h1 = f(norm([d[0] + east[0] * delta, d[1] + east[1] * delta, d[2] + east[2] * delta]), hm), h2 = f(norm([d[0] + north[0] * delta, d[1] + north[1] * delta, d[2] + north[2] * delta]), hm);
      sl.push(Math.atan(Math.hypot((h1 - h0) / BASE, (h2 - h0) / BASE)) * 180 / Math.PI);
    }
    sl.sort((a, c) => a - c);
    const q = (p) => Math.min(255, Math.round(sl[Math.min(K - 1, Math.floor(p * K))] / STEP));
    q25[i] = q(0.25); q50[i] = q(0.5); q90[i] = q(0.9);
    all.push(q(0.5) * STEP);
  }
  all.sort((a, c) => a - c);
  summary.push([name, all[all.length >> 1], all[Math.floor(all.length * 0.9)], Date.now() - t0]);
  console.log('%s: median of the cell medians %s deg, 90th %s deg (%d s)', name, summary[summary.length - 1][1].toFixed(2), summary[summary.length - 1][2].toFixed(2), (Date.now() - t0) / 1000);
  const pack = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64');
  out.bodies[name] = { q25: pack(q25), q50: pack(q50), q90: pack(q90) };
}
const header = '// SPDX-License-Identifier: AGPL-3.0-or-later\n/* GENERATED by scripts/build-roughness-data.js from the terrain-noise modules of KSP 1.12.5 (tools/unityscan --terrain): the slope over a short\n * baseline inside each cell of the terrain grid, as three percentiles. Numbers only. Do not edit by hand. */\n';
const text = header + '(function (root, factory) {\n  if (typeof module === \'object\' && module.exports) module.exports = factory();\n  else root.KSPRoughData = factory();\n})(typeof self !== \'undefined\' ? self : this, function () {\n  \'use strict\';\n  return ' + JSON.stringify(out) + ';\n});\n';
if (!only) fs.writeFileSync(path.join(__dirname, '..', 'js', 'rough-data.js'), text);
else console.log('(BODIES set: js/rough-data.js not written)');
console.log('file %d KB', Math.round(text.length / 1024));
