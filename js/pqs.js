// SPDX-License-Identifier: AGPL-3.0-or-later
/* KSPPqs: the terrain generator of KSP 1.12 (the "PQS" modules) ported to JavaScript, so the height of the ground at any latitude and longitude can be computed
 * exactly as the game does, from the module numbers read out of the game files (tools/unityscan --terrain writes them to noise.json, with the height maps).
 *
 * What is ported (read from the game's code with tools/ildump, see docs/RESEARCH.md "Terrain noise (PQS)"):
 *  - UnityEngine.Random.InitState / Range(int, int): xorshift128 (community-documented; checked here against the game's own heights, see test/pqs.test.js)
 *  - Simplex (Gustavson 3D simplex noise whose permutation table is filled with Random.Range(0, 255) after InitState(seed); entry 255 stays 180)
 *  - libnoise Perlin, Billow, RidgedMultifractal and Voronoi (their gradient table is data of the game's code, below), AnimationCurve (cubic Hermite)
 *  - the modules: VertexHeightMap, VertexSimplexHeight(Absolute), VertexHeightNoiseVertHeight, ...Curve2, VertexRidgedAltitudeCurve, VoronoiCraters
 * Also ported: FlattenArea, MapDecal / MapDecalTangent (the space centre, the island airfield, the monoliths), PQSLandControl (Kerbin's polar ice caps), VertexVoronoi,
 * VertexSimplexHeightMap and VertexPlanet (Minmus). Not ported: the game's mesh resolution: the height here is the height of the generator at a point, which is
 * what the game's quads sample at their vertices.
 * No DOM, no network. The height maps are passed in (a Uint8Array per body), they are not part of this repository. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.KSPPqs = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---- data the game's code carries as constants (read from Assembly-CSharp.dll) -------------------------------------------------------
  // libnoise GradientNoiseBasis.RandomVectors: 256 vectors of 4 doubles; Simplex.p initial values (Ken Perlin's table), only entry 255 survives a seeding.
  const RANDOM_VECTORS_B64 = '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';
  const SIMPLEX_P_B64 = 'lwAAAKAAAACJAAAAWwAAAFoAAAAPAAAAgwAAAA0AAADJAAAAXwAAAGAAAAA1AAAAwgAAAOkAAAAHAAAA4QAAAIwAAAAkAAAAZwAAAB4AAABFAAAAjgAAAAgAAABjAAAAJQAAAPAAAAAVAAAACgAAABcAAAC+AAAABgAAAJQAAAD3AAAAeAAAAOoAAABLAAAAAAAAABoAAADFAAAAPgAAAF4AAAD8AAAA2wAAAMsAAAB1AAAAIwAAAAsAAAAgAAAAOQAAALEAAAAhAAAAWAAAAO0AAACVAAAAOAAAAFcAAACuAAAAFAAAAH0AAACIAAAAqwAAAKgAAABEAAAArwAAAEoAAAClAAAARwAAAIYAAACLAAAAMAAAABsAAACmAAAATQAAAJIAAACeAAAA5wAAAFMAAABvAAAA5QAAAHoAAAA8AAAA0wAAAIUAAADmAAAA3AAAAGkAAABcAAAAKQAAADcAAAAuAAAA9QAAACgAAAD0AAAAZgAAAI8AAAA2AAAAQQAAABkAAAA/AAAAoQAAAAEAAADYAAAAUAAAAEkAAADRAAAATAAAAIQAAAC7AAAA0AAAAFkAAAASAAAAqQAAAMgAAADEAAAAhwAAAIIAAAB0AAAAvAAAAJ8AAABWAAAApAAAAGQAAABtAAAAxgAAAK0AAAC6AAAAAwAAAEAAAAA0AAAA2QAAAOIAAAD6AAAAfAAAAHsAAAAFAAAAygAAACYAAACTAAAAdgAAAH4AAAD/AAAAUgAAAFUAAADUAAAAzwAAAM4AAAA7AAAA4wAAAC8AAAAQAAAAOgAAABEAAAC2AAAAvQAAABwAAAAqAAAA3wAAALcAAACqAAAA1QAAAHcAAAD4AAAAmAAAAAIAAAAsAAAAmgAAAKMAAABGAAAA3QAAAJkAAABlAAAAmwAAAKcAAAArAAAArAAAAAkAAACBAAAAFgAAACcAAAD9AAAAEwAAAGIAAABsAAAAbgAAAE8AAABxAAAA4AAAAOgAAACyAAAAuQAAAHAAAABoAAAA2gAAAPYAAABhAAAA5AAAAPsAAAAiAAAA8gAAAMEAAADuAAAA0gAAAJAAAAAMAAAAvwAAALMAAACiAAAA8QAAAFEAAAAzAAAAkQAAAOsAAAD5AAAADgAAAO8AAABrAAAAMQAAAMAAAADWAAAAHwAAALUAAADHAAAAagAAAJ0AAAC4AAAAVAAAAMwAAACwAAAAcwAAAHkAAAAyAAAALQAAAH8AAAAEAAAAlgAAAP4AAACKAAAA7AAAAM0AAABdAAAA3gAAAHIAAABDAAAAHQAAABgAAABIAAAA8wAAAI0AAACAAAAAwwAAAE4AAABCAAAA1wAAAD0AAACcAAAAtAAAAA==';
  function b64(s) {
    if (typeof Buffer !== 'undefined') { const b = Buffer.from(s, 'base64'); return new Uint8Array(b.buffer, b.byteOffset, b.length); }
    const t = atob(s), a = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) a[i] = t.charCodeAt(i); return a;
  }
  let RV = null, P0 = null;
  function tables() {
    if (RV) return;
    const bytes = b64(RANDOM_VECTORS_B64);
    RV = new Float64Array(1024); const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i < 1024; i++) RV[i] = dv.getFloat64(i * 8, true);
    const pb = b64(SIMPLEX_P_B64), dp = new DataView(pb.buffer, pb.byteOffset, pb.byteLength);
    P0 = new Int32Array(256); for (let i = 0; i < 256; i++) P0[i] = dp.getInt32(i * 4, true);
  }
  const f32 = Math.fround;

  // ---- UnityEngine.Random ----------------------------------------------------------------------------------------------------------------
  /** Unity's generator: xorshift128 seeded as s0 = seed, s(n+1) = s(n) * 1812433253 + 1; Range(min, max) = min + next % (max - min). */
  function unityRandom(seed) {
    let x = seed >>> 0, y, z, w;
    y = (Math.imul(x, 1812433253) + 1) >>> 0; z = (Math.imul(y, 1812433253) + 1) >>> 0; w = (Math.imul(z, 1812433253) + 1) >>> 0;
    function next() { const t = (x ^ (x << 11)) >>> 0; x = y; y = z; z = w; w = ((w ^ (w >>> 19)) ^ (t ^ (t >>> 8))) >>> 0; return w; }
    return { next: next, range: (lo, hi) => lo + (next() % (hi - lo)) };
  }

  // ---- Simplex (the game's class of that name) ------------------------------------------------------------------------------------------
  const G3 = [[1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0], [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1], [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1]];
  const ffloor = (v) => (v > 0 ? Math.trunc(v) : Math.trunc(v) - 1);            // the game's fastfloor, also -1 for exactly 0
  /** perm table of a seed: Random.InitState(seed); p[i] = Random.Range(0, 255) for i < 255; p[255] stays 180; doubled to 512. */
  function simplexPerm(seed) {
    tables();
    const r = unityRandom(seed), p = new Int32Array(256), perm = new Int32Array(512);
    for (let i = 0; i < 255; i++) p[i] = r.range(0, 255);
    p[255] = P0[255];
    for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
    return perm;
  }
  function simplexValue(perm, xin, yin, zin) {
    const F3 = 1 / 3, G = 1 / 6, s = (xin + yin + zin) * F3;
    const i = ffloor(xin + s), j = ffloor(yin + s), k = ffloor(zin + s), t = (i + j + k) * G;
    const x0 = xin - (i - t), y0 = yin - (j - t), z0 = zin - (k - t);
    let i1, j1, k1, i2, j2, k2;
    if (x0 >= y0) {
      if (y0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 1; k2 = 0; }
      else if (x0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 0; k2 = 1; }
      else { i1 = 0; j1 = 0; k1 = 1; i2 = 1; j2 = 0; k2 = 1; }
    } else if (y0 < z0) { i1 = 0; j1 = 0; k1 = 1; i2 = 0; j2 = 1; k2 = 1; }
    else if (x0 < z0) { i1 = 0; j1 = 1; k1 = 0; i2 = 0; j2 = 1; k2 = 1; }
    else { i1 = 0; j1 = 1; k1 = 0; i2 = 1; j2 = 1; k2 = 0; }
    const x1 = x0 - i1 + G, y1 = y0 - j1 + G, z1 = z0 - k1 + G;
    const x2 = x0 - i2 + 2 * G, y2 = y0 - j2 + 2 * G, z2 = z0 - k2 + 2 * G;
    const x3 = x0 - 1 + 3 * G, y3 = y0 - 1 + 3 * G, z3 = z0 - 1 + 3 * G;
    const ii = i & 255, jj = j & 255, kk = k & 255;
    const corner = (a, b, c, xx, yy, zz) => {
      let tt = 0.6 - xx * xx - yy * yy - zz * zz;
      if (tt < 0) return 0;
      const g = G3[perm[ii + a + perm[jj + b + perm[kk + c]]] % 12];
      tt *= tt;
      return tt * tt * (g[0] * xx + g[1] * yy + g[2] * zz);
    };
    return 32 * (corner(0, 0, 0, x0, y0, z0) + corner(i1, j1, k1, x1, y1, z1) + corner(i2, j2, k2, x2, y2, z2) + corner(1, 1, 1, x3, y3, z3));
  }
  /** Simplex(seed, octaves, persistence, frequency).noise(x, y, z): octaves summed with frequency doubling, divided by the sum of the amplitudes. */
  function simplex(seed, octaves, persistence, frequency) {
    const sp = simplexP(seed, octaves, frequency);
    return (x, y, z) => sp(x, y, z, persistence);
  }
  /** The same with the persistence passed at each call (the game sets Simplex.persistence before a call in PQSMod_VertexPlanet). */
  function simplexP(seed, octaves, frequency) {
    const perm = simplexPerm(seed | 0);
    return (x, y, z, persistence) => {
      let total = 0, amp = 1, f = frequency, maxAmp = 0;
      for (let it = 0; it < octaves; it++) {
        total += simplexValue(perm, x * f, y * f, z * f) * amp;
        f *= 2; maxAmp += amp; amp *= persistence;
      }
      return total / maxAmp;
    };
  }

  // ---- libnoise ---------------------------------------------------------------------------------------------------------------------------
  const scurve3 = (a) => a * a * (3 - 2 * a);
  const scurve5 = (a) => { const a3 = a * a * a, a4 = a3 * a, a5 = a4 * a; return 6 * a5 - 15 * a4 + 10 * a3; };
  const lerp = (a, b, t) => (1 - t) * a + t * b;
  const ifloor = (v) => (v > 0 ? Math.trunc(v) : Math.trunc(v) - 1);
  function gradientNoise(fx, fy, fz, ix, iy, iz, seed) {
    const vi = (Math.imul(1619, ix) + Math.imul(31337, iy) + Math.imul(6971, iz)) | 0;         // int arithmetic, then with the seed modulo 2^32 (exact in a double)
    let v = (vi + 1013 * seed) >>> 0;
    v = (v ^ (v >>> 8)) & 0xff;
    const idx = v << 2;
    const xv = RV[idx], yv = RV[idx + 1], zv = RV[idx + 2];
    return (xv * (fx - ix) + yv * (fy - iy) + zv * (fz - iz)) * 2.12;
  }
  /** GradientCoherentNoise(x, y, z, seed, quality): quality 0 low (no smoothing), 1 standard (s-curve 3), 2 high (s-curve 5). */
  function coherent(x, y, z, seed, q) {
    tables();
    const x0 = ifloor(x), x1 = x0 + 1, y0 = ifloor(y), y1 = y0 + 1, z0 = ifloor(z), z1 = z0 + 1;
    let xs, ys, zs;
    if (q === 0) { xs = x - x0; ys = y - y0; zs = z - z0; }
    else if (q === 1) { xs = scurve3(x - x0); ys = scurve3(y - y0); zs = scurve3(z - z0); }
    else { xs = scurve5(x - x0); ys = scurve5(y - y0); zs = scurve5(z - z0); }
    const g = (a, b, c) => gradientNoise(x, y, z, a, b, c, seed);
    const n0 = g(x0, y0, z0), n1 = g(x1, y0, z0), ix0 = lerp(n0, n1, xs);
    const n2 = g(x0, y1, z0), n3 = g(x1, y1, z0), ix1 = lerp(n2, n3, xs), iy0 = lerp(ix0, ix1, ys);
    const n4 = g(x0, y0, z1), n5 = g(x1, y0, z1), ix2 = lerp(n4, n5, xs);
    const n6 = g(x0, y1, z1), n7 = g(x1, y1, z1), ix3 = lerp(n6, n7, xs), iy1 = lerp(ix2, ix3, ys);
    return lerp(iy0, iy1, zs);
  }
  function perlin(freq, lac, pers, oct, seed, q) {
    return (x, y, z) => {
      let v = 0, cp = 1; x *= freq; y *= freq; z *= freq;
      for (let o = 0; o < oct; o++) { const s = (seed + o) | 0; v += coherent(x, y, z, s, q) * cp; x *= lac; y *= lac; z *= lac; cp *= pers; }
      return v;
    };
  }
  function billow(freq, lac, pers, oct, seed, q) {
    return (x, y, z) => {
      let v = 0, cp = 1; x *= freq; y *= freq; z *= freq;
      for (let o = 0; o < oct; o++) { const s = (seed + o) | 0; const n = coherent(x, y, z, s, q); v += (2 * Math.abs(n) - 1) * cp; x *= lac; y *= lac; z *= lac; cp *= pers; }
      return v + 0.5;
    };
  }
  function ridged(freq, lac, oct, seed, q) {
    const w = []; let f = 1; for (let i = 0; i < 30; i++) { w.push(Math.pow(f, -1)); f *= lac; }
    return (x, y, z) => {
      x *= freq; y *= freq; z *= freq;
      let value = 0, weight = 1, off = 1, gain = 2;
      for (let o = 0; o < oct; o++) {
        const s = ((seed + o) & 0x7fffffff) | 0;
        let sg = Math.abs(coherent(x, y, z, s, q));
        sg = off - sg; sg *= sg; sg *= weight;
        weight = sg * gain; if (weight > 1) weight = 1; if (weight < 0) weight = 0;
        value += sg * w[o];
        x *= lac; y *= lac; z *= lac;
      }
      return value * 1.25 - 1;
    };
  }
  function intValueNoise(x, y, z, seed) {
    let n = (Math.imul(1619, x) + Math.imul(31337, y) + Math.imul(6971, z) + Math.imul(1013, seed)) | 0;
    n &= 0x7fffffff; n = (n >> 13) ^ n;
    const m = (Math.imul(n, (Math.imul(Math.imul(n, n), 60493) + 19990303) | 0) + 1376312589) | 0;
    return m & 0x7fffffff;
  }
  const valueNoise = (x, y, z, seed) => 1 - intValueNoise(x, y, z, seed) / 1073741824;
  /** LibNoise.Voronoi(frequency, displacement, seed, distance = true).GetValue */
  function voronoi(freq, disp, seed) {
    return (x, y, z) => {
      x *= freq; y *= freq; z *= freq;
      const xi = ifloor(x), yi = ifloor(y), zi = ifloor(z);
      let best = 2147483647, bx = 0, by = 0, bz = 0;
      for (let zc = zi - 2; zc <= zi + 2; zc++) for (let yc = yi - 2; yc <= yi + 2; yc++) for (let xc = xi - 2; xc <= xi + 2; xc++) {
        const xp = xc + valueNoise(xc, yc, zc, seed), yp = yc + valueNoise(xc, yc, zc, seed + 1), zp = zc + valueNoise(xc, yc, zc, seed + 2);
        const xd = xp - x, yd = yp - y, zd = zp - z, d = xd * xd + yd * yd + zd * zd;
        if (d < best) { best = d; bx = xp; by = yp; bz = zp; }
      }
      const v = Math.sqrt(best) * Math.sqrt(3) - 1;
      return v + disp * valueNoise(ifloor(bx), ifloor(by), ifloor(bz), 0);
    };
  }

  /** Unity AnimationCurve.Evaluate for keys [time, value, inTangent, outTangent]: cubic Hermite, clamped outside the keys. */
  function curve(c) {
    const K = c.keys;
    return (t) => {
      if (!K.length) return 0;
      if (t <= K[0][0]) return K[0][1];
      const n = K.length - 1;
      if (t >= K[n][0]) return K[n][1];
      let k = 0; while (k < n - 1 && t > K[k + 1][0]) k++;
      const a = K[k], b = K[k + 1], dt = b[0] - a[0], s = (t - a[0]) / dt, m0 = a[3] * dt, m1 = b[2] * dt;
      if (!isFinite(m0) || !isFinite(m1)) return a[1];
      const s2 = s * s, s3 = s2 * s;
      return (2 * s3 - 3 * s2 + 1) * a[1] + (s3 - 2 * s2 + s) * m0 + (-2 * s3 + 3 * s2) * b[1] + (s3 - s2) * m1;
    };
  }

  // ---- the height maps (MapSO) --------------------------------------------------------------------------------------------------------
  /** The four neighbouring pixels MapSO.ConstructBilinearCoords picks for x, y in 0..1 (wrapping at the far edge) and the blend fractions. */
  function bilinear(map, x, y) {
    const w = map.w, h = map.h;
    x = f32(Math.abs(x - Math.floor(x))); y = f32(Math.abs(y - Math.floor(y)));
    const cx = f32(x * w), cy = f32(y * h);
    const minX = Math.floor(cx), maxX0 = Math.ceil(cx), minY = Math.floor(cy), maxY0 = Math.ceil(cy);
    return { minX: minX, minY: minY, maxX: maxX0 === w ? 0 : maxX0, maxY: maxY0 === h ? 0 : maxY0, midX: f32(cx - minX), midY: f32(cy - minY) };
  }
  const clamp01 = (t) => (t < 0 ? 0 : t > 1 ? 1 : t);
  const L = (a, b, t) => a + (b - a) * clamp01(t);
  /** MapSO.GetPixelFloat(x, y) with x, y in 0..1 as the game does it: the fractional part of each is scaled by the size, the four neighbouring pixels (wrapping)
   *  are blended; a pixel is a byte times 1/255, the pixel at index i is read at x = i / width (no half-pixel offset). Maps with several bytes a pixel use the first. */
  function sampleMap(map, x, y) {
    const c = bilinear(map, x, y), w = map.w, bpp = map.bpp || 1, px = map.bytes, B = 1 / 255, g = (a, b) => px[(b * w + a) * bpp] * B;
    return L(L(g(c.minX, c.minY), g(c.maxX, c.minY), c.midX), L(g(c.minX, c.maxY), g(c.maxX, c.maxY), c.midX), c.midY);
  }
  /** MapSO.GetPixelHeightAlpha(x, y): { h, a } blended like sampleMap. One byte a pixel: height only (alpha 1); two: height, alpha; three: height (red), alpha 1; four: red, alpha. */
  function sampleHA(map, x, y) {
    const c = bilinear(map, x, y), w = map.w, bpp = map.bpp || 1, px = map.bytes, B = f32(1 / 255);
    const g = (a, b) => { const i = (b * w + a) * bpp; return [f32(B * px[i]), bpp === 2 ? f32(B * px[i + 1]) : bpp === 4 ? f32(B * px[i + 3]) : 1]; };
    const p00 = g(c.minX, c.minY), p10 = g(c.maxX, c.minY), p01 = g(c.minX, c.maxY), p11 = g(c.maxX, c.maxY);
    const a0 = [L(p00[0], p10[0], c.midX), L(p00[1], p10[1], c.midX)], a1 = [L(p01[0], p11[0], c.midX), L(p01[1], p11[1], c.midX)];
    return { h: L(a0[0], a1[0], c.midY), a: L(a0[1], a1[1], c.midY) };
  }

  // ---- small vector and quaternion helpers for the decals (Unity: q1 * q2 applies q2 first) ----------------------------------------------------
  const vnorm = (v) => { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; };
  const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const vcross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  function qmul(a, b) {      // [x, y, z, w]
    return [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
      a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
  }
  const qaxis = (deg, ax) => { const h = deg * Math.PI / 360, s = Math.sin(h); return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(h)]; };
  function qfromto(a, b) {   // shortest rotation taking unit vector a to unit vector b
    const d = vdot(a, b);
    if (d > 0.999999) return [0, 0, 0, 1];
    if (d < -0.999999) { const ax = Math.abs(a[0]) < 0.9 ? vnorm(vcross(a, [1, 0, 0])) : vnorm(vcross(a, [0, 1, 0])); return [ax[0], ax[1], ax[2], 0]; }
    const c = vcross(a, b), w = 1 + d, l = Math.hypot(c[0], c[1], c[2], w);
    return [c[0] / l, c[1] / l, c[2] / l, w / l];
  }
  function qrot(q, v) {
    const qv = [q[0], q[1], q[2]], t = vcross(qv, v).map((e) => 2 * e), u = vcross(qv, t);
    return [v[0] + q[3] * t[0] + u[0], v[1] + q[3] * t[1] + u[1], v[2] + q[3] * t[2] + u[2]];
  }
  /** CubicHermite(p0, p1, m0, m1, t) of the flatten and land-class code. */
  const hermite = (p0, p1, m0, m1, t) => { const t2 = t * t, t3 = t2 * t; return p0 * (2 * t3 - 3 * t2 + 1) + m0 * (t3 - 2 * t2 + t) + p1 * (-2 * t3 + 3 * t2) + m1 * (t3 - t2); };
  /** LerpRange.Lerp for a range [startStart, startEnd, endStart, endEnd]. */
  function lerpRange(a) {
    const sd = 1 / (a[1] - a[0]), ed = 1 / (a[3] - a[2]);
    return (v) => (v <= a[0] ? 0 : v >= a[3] ? 0 : v < a[1] ? (v - a[0]) * sd : v <= a[2] ? 1 : 1 - (v - a[2]) * ed);
  }
  const mix = (a, b, t) => b * t + a * (1 - t);

  // ---- a body ------------------------------------------------------------------------------------------------------------------------------
  /** The part of PQS.GetVertexMax/MinHeight each module contributes (their sum sets radiusMin and radiusDelta, which some modules scale by). */
  function minMax(m) {
    switch (m.cls) {
      case 'VertexHeightMap': return [m.offset, m.offset + m.deformity];
      case 'VertexSimplexHeight': case 'VertexSimplexHeightAbsolute': case 'VertexSimplexHeightMap': return [-m.deformity, m.deformity];
      case 'VertexHeightNoise': case 'VertexHeightNoiseVertHeight': case 'VertexHeightNoiseVertHeightCurve2': case 'VertexRidgedAltitudeCurve': return [0, m.deformity];
      case 'VertexPlanet': return [0, m.deformity * 1.2];
      default: return [0, 0];
    }
  }
  /** Build the height function of a body from its module list (noise.json), a lookup for the maps the modules point to (getMap(key) -> { w, h, bpp, bytes },
   *  getMap() with no key gives the body's own height map in packs of the first format) and the body's radius R (the decals and flat areas are sized in metres).
   *  Returns {height(latDeg, lonDeg), heightDir(x, y, z, u, v)}. Heights are metres above the body's sea-level radius. */
  function body(mods, getMap, R) {
    if (typeof getMap !== 'function') { const legacy = getMap; getMap = () => legacy; }       // old calling form: body(mods, map)
    mods = mods.filter((m) => m.enabled !== 0).slice().sort((a, b) => a.order - b.order);
    let min = 0, max = 0;
    for (const m of mods) { const r = minMax(m); min += r[0]; max += r[1]; }
    const delta = max - min;
    const parts = mods.map((m) => {
      switch (m.cls) {
        case 'VertexHeightMap': { const map = getMap(m.map); return (s) => { s.acc += m.offset + m.deformity * sampleMap(map, s.u, s.v); }; }
        case 'VertexSimplexHeight': { const sx = simplex(m.seed, m.octaves, m.persistence, m.frequency); return (s, x, y, z) => { s.acc += sx(x, y, z) * m.deformity; }; }
        case 'VertexSimplexHeightAbsolute': { const sx = simplex(m.seed, m.octaves, m.persistence, m.frequency); return (s, x, y, z) => { s.acc += (sx(x, y, z) + 1) * 0.5 * m.deformity; }; }
        case 'VertexSimplexHeightMap': {
          const sx = simplex(m.seed, m.octaves, m.persistence, m.frequency), map = getMap(m.map), dr = 1 / f32(f32(m.hEnd) - f32(m.hStart)), hs = f32(m.hStart), he = f32(m.hEnd);
          return (s, x, y, z) => {
            let h = sampleMap(map, s.u, s.v);
            if (h < hs || h > he) return;
            h = (h - hs) * dr;
            s.acc += (sx(x, y, z) + 1) * 0.5 * m.deformity * h;
          };
        }
        case 'VertexVoronoi': { const vo = voronoi(m.voronoiFrequency, m.voronoiDisplacement, m.voronoiSeed); return (s, x, y, z) => { s.acc += vo(x, y, z) * m.deformation; }; }
        case 'VertexHeightNoiseVertHeight': {
          const f = m.noiseType === 1 ? ridged(m.frequency, m.lacunarity, m.octaves, m.seed, m.mode)
            : m.noiseType === 2 ? billow(m.frequency, m.lacunarity, m.persistance, m.octaves, m.seed, m.mode)
              : perlin(m.frequency, m.lacunarity, m.persistance, m.octaves, m.seed, m.mode);
          const dr = 1 / (m.hEnd - m.hStart);
          return (s, x, y, z) => {
            const h = (s.acc - min) / delta;
            if (h < m.hStart || h > m.hEnd) return;
            const n = Math.max(-1, Math.min(1, f(x, y, z)));
            s.acc += (n + 1) * 0.5 * m.deformity * (h - m.hStart) * dr;
          };
        }
        case 'VertexHeightNoiseVertHeightCurve2': {
          const add = ridged(m.addFreq, m.addLac, m.addOct, m.addSeed, m.mode), sub = ridged(m.subFreq, m.subLac, m.subOct, m.subSeed, m.mode);
          const sx = simplex(m.sSeed, m.sOct, m.sPers, m.sFreq), cv = curve(m.curve), dr = 1 / (m.hEnd - m.hStart);
          return (s, x, y, z) => {
            const h = s.acc - min, t = h <= m.hStart ? 0 : h >= m.hEnd ? 1 : (h - m.hStart) * dr;
            const sv = (sx(x, y, z) + 1) * 0.5 * cv(t);
            if (sv === 0) return;
            const r = Math.max(-1, Math.min(1, add(x, y, z) - sub(x, y, z)));
            s.acc += (r + 1) * 0.5 * m.deformity * sv;
          };
        }
        case 'VertexRidgedAltitudeCurve': {
          const add = ridged(m.addFreq, m.addLac, m.addOct, m.addSeed, m.mode), sx = simplex(m.sSeed, m.sOct, m.sPers, m.sFreq), cv = curve(m.curve), dr = 1 / (m.hEnd - m.hStart);
          return (s, x, y, z) => {
            const h = s.acc - min, t = h <= m.hStart ? 0 : h >= m.hEnd ? 1 : (h - m.hStart) * dr;
            const sv = (sx(x, y, z) + 1) * 0.5;
            if (sv === 0) return;
            const r = Math.max(-1, Math.min(1, Math.max(m.minimum, add(x, y, z)) * Math.max(sv, 0)));
            s.acc += r * m.deformity * cv(t);
          };
        }
        case 'VoronoiCraters': {
          const vo = voronoi(m.vFreq, m.vDisp || 0, m.vSeed), sx = simplex(m.sSeed, m.sOct, m.sPers, m.sFreq), cr = curve(m.crater), jc = curve(m.jitterCurve);
          return (s, x, y, z) => {
            const vh = f32(vo(x, y, z)), spx = f32(sx(x, y, z)), jtt = f32(f32(spx * m.jitter) * f32(jc(vh))), h = f32(cr(f32(vh + jtt)));
            s.acc += (h + m.jitterHeight * jtt * h) * m.deformation;
          };
        }
        // Read from the game's IL: offset adds, the ocean floor is raised to the ocean radius, and the plain noise module adds its value times the deformity.
        case 'VertexHeightOffset': return (s) => { s.acc += m.offset; };
        case 'FlattenOcean': return (s) => { if (s.acc < m.oceanRadius) s.acc = m.oceanRadius; };
        case 'VertexHeightNoise': {
          const f = m.noiseType === 1 ? ridged(m.frequency, m.lacunarity, m.octaves, m.seed, m.mode)
            : m.noiseType === 2 ? billow(m.frequency, m.lacunarity, m.persistance, m.octaves, m.seed, m.mode)
              : perlin(m.frequency, m.lacunarity, m.persistance, m.octaves, m.seed, m.mode);
          return (s, x, y, z) => { s.acc += f(x, y, z) * m.deformity; };
        }
        // A flat disc: the height is set to flattenTo inside the inner angle and eased back to the ground out to the outer angle (PQSMod_FlattenArea).
        case 'FlattenArea': {
          const pn = vnorm(m.position), ai = Math.atan(m.innerRadius / R), ao = Math.atan(m.outerRadius / R), ad = ao - ai;
          return (s, x, y, z) => {
            const a = Math.acos(Math.max(-1, Math.min(1, x * pn[0] + y * pn[1] + z * pn[2])));
            if (a >= ao) return;
            if (a < ai) { s.acc = m.flattenTo; return; }
            s.acc = hermite(m.flattenTo, s.acc, m.smoothStart, m.smoothEnd, (a - ai) / ad);
          };
        }
        // A height-map stamp (the space centre, the island airfield, the pyramids ...): the map is laid on the ground around `position`, turned by `angle`.
        // MapDecal adds the stamp's height along the radial; MapDecalTangent sets a plane (the radial height divided by the cosine to the centre).
        case 'MapDecal': case 'MapDecalTangent': {
          const map = getMap(m.map); if (!map) return () => {};
          const pn = vnorm(m.position), q = qmul(qaxis(m.angle, [0, 1, 0]), qfromto(pn, [0, 1, 0])), sh = f32(m.smoothHeight), sh1 = f32(1 - sh), shr = f32(1 / sh), tan = m.cls === 'MapDecalTangent';
          return (s, x, y, z) => {
            const d = qrot(q, [f32(x), f32(y), f32(z)]), u = f32((f32(d[0]) * R / m.radius + 1) * 0.5), v = f32((f32(d[2]) * R / m.radius + 1) * 0.5);
            if (u < 0 || u > 1 || v < 0 || v > 1) return;
            const ha = sampleHA(map, u, v);
            const su = u < sh ? f32(u * shr) : u > sh1 ? f32(f32(1 - u) * shr) : 1, sv = v < sh ? f32(v * shr) : v > sh1 ? f32(f32(1 - v) * shr) : 1;
            let sm = Math.min(su, sv);
            if (m.useAlphaSmoothing) sm *= ha.a;
            if (sm <= 0) return;
            if (m.cullBlack && ha.h <= 0) return;
            if (tan) s.acc = mix(s.acc, m.deformity * ha.h / (x * pn[0] + y * pn[1] + z * pn[2]) + (m.absolute ? m.absoluteOffset : 0), sm);
            else s.acc = mix(s.acc, (m.absolute ? m.absoluteOffset : s.acc) + m.deformity * ha.h, sm);
          };
        }
        // The land classes: each class has a weight from the height, latitude, longitude and a coverage noise; where its minimum height or alteration is set it
        // lifts the ground (Kerbin's polar ice caps: at least 20 m, plus 10 m) (PQSLandControl).
        case 'PQSLandControl': {
          const cl = m.classes || [];
          if (!cl.some((c) => c.minimumRealHeight || c.alterRealHeight)) return null;
          const sA = simplex(m.altitude.seed, m.altitude.octaves, m.altitude.persistence, m.altitude.frequency), sL = simplex(m.latitude.seed, m.latitude.octaves, m.latitude.persistence, m.latitude.frequency),
            sO = simplex(m.longitude.seed, m.longitude.octaves, m.longitude.persistence, m.longitude.frequency);
          const cs = cl.map((c) => ({
            c: c, alt: lerpRange(c.alt), lat: lerpRange(c.lat), lon: lerpRange(c.lon), latD: lerpRange([1 - c.lat[3], 1 - c.lat[2], 1 - c.lat[1], 1 - c.lat[0]]),
            cov: simplex(c.coverage.seed, c.coverage.octaves, c.coverage.persistence, c.coverage.frequency)
          }));
          return (s, x, y, z) => {
            let vh = s.acc / m.vHeightMax + m.altitude.blend * sA(x, y, z);
            if (vh > 1) vh = 1;
            let vlat = s.v + m.latitude.blend * sL(x, y, z); vlat = vlat > 1 ? 1 : vlat < 0 ? 0 : vlat;
            let vlon = s.u + m.longitude.blend * sO(x, y, z); vlon = vlon > 1 ? 1 : vlon < 0 ? 0 : vlon;
            let total = 0; const act = [];
            for (const k of cs) {
              let lat = k.lat(vlat);
              if (k.c.latDouble) lat = Math.max(k.latD(vlat), lat);
              let d = k.alt(vh) * lat * k.lon(vlon);
              const b = k.c.coverage.blend;
              d = mix(d, d * (k.cov(x, y, z) + 1) * 0.5, b);
              if (d !== 0) { total += d; act.push([k.c, d]); }
            }
            for (const a of act) {
              const d = a[1] / total, c = a[0];
              if (d > 0) {
                if (c.minimumRealHeight !== 0 && s.acc < c.minimumRealHeight) s.acc = d * c.minimumRealHeight;
                s.acc += d * c.alterRealHeight;
              }
            }
          };
        }
        // Minmus' whole terrain: a continental simplex with a smoothing copy of itself, a ridged sharpness layer and a map of where it applies, a ruggedness layer on land,
        // an ocean level, then a Hermite shaping curve (PQSMod_VertexPlanet).
        case 'VertexPlanet': {
          const sw = (w, seed) => simplexP(seed, w.octaves, w.frequency);
          const cont = sw(m.continental, m.seed), rug = sw(m.continentalRuggedness, m.seed + 1), smooth = sw(m.continental, m.seed), terrain = sw(m.terrainType, m.seed + 2);
          const sharp = ridged(m.continentalSharpness.frequency, m.continentalSharpness.persistence, m.continentalSharpness.octaves, m.seed + 3, 2), smap = sw(m.continentalSharpnessMap, m.seed + 4);
          void terrain;
          const smoothPers = m.continental.persistence * m.terrainSmoothing, balance = m.ridgeBalance, sd = m.continentalSharpness.deformity, md = m.continentalSharpnessMap.deformity;
          const clampv = (v, a, b) => (v < a ? a : v > b ? b : v);
          return (s, x, y, z) => {
            const c2h = (smooth(x, y, z, m.continental.persistence) + 1) * 0.5;
            let ch = (cont(x, y, z, m.continental.persistence - smoothPers * c2h) + 1) * 0.5;
            let sv = (sharp(x, y, z) + 1) * 0.5;
            sv = sv * mix(sd, sd * balance, (c2h + sv) * 0.5);
            let mv = clampv((smap(x, y, z, m.continentalSharpnessMap.persistence) + 1) * 0.5, m.terrainRidgesMin, m.terrainRidgesMax);
            mv = (mv - m.terrainRidgesMin) / (m.terrainRidgesMax - m.terrainRidgesMin) * md;
            sv = sv + mix(0, sv, mv);
            ch = (ch + sv) / (1 + sd * md);
            const cd = (ch - m.oceanLevel) / (1 - m.oceanLevel);
            let vh;
            if (ch < m.oceanLevel) vh = m.oceanSnap ? -m.oceanStep : cd * m.oceanDepth - m.oceanStep;
            else {
              const rh = (rug(x, y, z, m.continentalRuggedness.persistence * cd) + 1) * 0.5 * cd * cd;
              ch = (cd * m.continental.deformity + rh * m.continentalRuggedness.deformity) / (m.continental.deformity + m.continentalRuggedness.deformity);
              vh = hermite(0, 1, m.terrainShapeStart, m.terrainShapeEnd, ch);
            }
            s.acc += Math.round(vh * 1e5) / 1e5 * m.deformity;
          };
        }
        default: return () => {};
      }
    }).filter((p) => p);
    function heightDir(x, y, z, u, v) {
      const s = { acc: 0, u: u, v: v };
      for (const p of parts) p(s, x, y, z);
      return s.acc;
    }
    /** direction of (lat, lon) in the generator's frame (y up) and the map coordinates the game derives from it (PQS.BuildVertexMapCoords) */
    function coords(latDeg, lonDeg) {
      const la = latDeg * Math.PI / 180, lo = lonDeg * Math.PI / 180;
      const x = Math.cos(la) * Math.cos(lo), y = Math.sin(la), z = Math.cos(la) * Math.sin(lo);
      const lat = Math.asin(y), xz = Math.hypot(x, z);
      let lon = 0;
      if (xz > 0) lon = z >= 0 ? Math.asin(x / xz) : Math.PI - Math.asin(x / xz);
      return { x: x, y: y, z: z, u: lon / Math.PI * 0.5, v: lat / Math.PI + 0.5 };
    }
    return { height: (latDeg, lonDeg) => { const c = coords(latDeg, lonDeg); return heightDir(c.x, c.y, c.z, c.u, c.v); }, heightDir: heightDir, coords: coords, radiusMin: min, radiusMax: max };
  }

  // ---- a terrain pack: the noise modules and the height maps of the bodies, made locally from the game files by scripts/build-terrain-pack.js ------------------
  /** Read a pack (an ArrayBuffer of: uint32 header length, the header as JSON, then the bytes of the height maps; the file itself is gzip-compressed, the caller unzips).
   *  Returns { header, names(), has(name), body(name) } where body(name) builds (once) the height function of that body. */
  function loadPack(buf) {
    const u8 = new Uint8Array(buf), dv = new DataView(buf), hl = dv.getUint32(0, true);
    const header = JSON.parse(new TextDecoder().decode(u8.subarray(4, 4 + hl))), base = 4 + hl, built = {};
    return {
      header: header,
      names: () => Object.keys(header.bodies),
      has: (n) => !!header.bodies[n],
      /** the biome name at a point (the game's biome map, nearest pixel), or null when the pack has no biome map for the body */
      biomeAt: (n, lat, lon) => {
        const b = header.bodies[n]; if (!b || !b.blen) return null;
        let u = (0.25 - lon / 360) % 1; if (u < 0) u += 1;
        const v = (lat + 90) / 180, x = Math.round(u * b.bw) % b.bw, y = Math.max(0, Math.min(b.bh - 1, Math.round(v * b.bh) - (v * b.bh >= b.bh ? 1 : 0)));
        return b.biomes[u8[base + b.boff + y * b.bw + x]] || null;
      },
      body: (n) => {
        const b = header.bodies[n]; if (!b) return null;
        if (!built[n]) {
          const maps = header.maps || {}, legacy = b.len ? { w: b.w, h: b.h, bpp: 1, bytes: u8.subarray(base + b.off, base + b.off + b.len) } : null;
          const get = (key) => { if (!key) return legacy; const e = maps[key]; return e ? { w: e.w, h: e.h, bpp: e.bpp || 1, bytes: u8.subarray(base + e.off, base + e.off + e.len) } : null; };
          built[n] = body(b.mods, get, b.radius || 0);
        }
        return built[n];
      }
    };
  }
  const D2R = Math.PI / 180;
  /** The point that lies `east` and `north` metres from (lat, lon) on a body of radius R: the offset is taken in the tangent plane and carried onto the sphere,
   *  so it also works at a pole, where a step in longitude means nothing. Returns { lat, lon } in degrees. */
  function offset(R, lat, lon, east, north) {
    const la = lat * D2R, lo = lon * D2R, sl = Math.sin(la), cl = Math.cos(la), so = Math.sin(lo), co = Math.cos(lo);
    const up = [cl * co, cl * so, sl], e = [-so, co, 0], n = [-sl * co, -sl * so, cl];
    const x = east / R, y = north / R, r = Math.hypot(x, y);
    if (r < 1e-15) return { lat: lat, lon: lon };
    const c = Math.cos(r), sn = Math.sin(r) / r;
    const v = [0, 1, 2].map((k) => c * up[k] + sn * (x * e[k] + y * n[k]));
    return { lat: Math.asin(Math.max(-1, Math.min(1, v[2]))) / D2R, lon: Math.atan2(v[1], v[0]) / D2R };
  }
  /** The slope of the ground at a point over `baseline` metres (central differences east-west and north-south), in degrees. R is the body's radius. */
  function slopeAt(fn, R, lat, lon, baseline) {
    const d = (baseline || 10) / 2;
    const e1 = offset(R, lat, lon, d, 0), e0 = offset(R, lat, lon, -d, 0), n1 = offset(R, lat, lon, 0, d), n0 = offset(R, lat, lon, 0, -d);
    const dx = (fn.height(e1.lat, e1.lon) - fn.height(e0.lat, e0.lon)) / (2 * d), dy = (fn.height(n1.lat, n1.lon) - fn.height(n0.lat, n0.lon)) / (2 * d);
    return Math.atan(Math.hypot(dx, dy)) / D2R;
  }
  /**
   * What a vessel standing at a point sees under it: the ground is sampled on a ring (and the centre) of its footprint and a plane is fitted through the points.
   * opts: radius (m, the footprint's radius: the legs' or the wheels' reach from the middle; 3), points (on the ring; 12), heading (deg: the side the vessel faces; gives the pitch and
   * roll of the plane against it), R (the body's radius, needed). Returns { tilt (deg, of the fitted plane), downhill (compass bearing the ground falls towards, deg),
   * relief (m, highest to lowest sample), reach (m, how far the highest leg must be longer than the lowest on a vessel that sits level: the spread of the heights above the fitted plane),
   * rms (m), centre (m, the height in the middle), pitch, roll (deg, when a heading is given) }.
   * It models a rigid body on a few points; the game's collider is a mesh, which sits within about half a metre of the true height (docs/terrain.md).
   */
  function footprint(fn, R, lat, lon, opts) {
    opts = opts || {};
    const r = opts.radius === undefined ? 3 : opts.radius, n = opts.points || 12, pts = [[0, 0, fn.height(lat, lon)]];
    for (let k = 0; k < n; k++) { const t = (k / n) * 2 * Math.PI, e = r * Math.sin(t), no = r * Math.cos(t), q = offset(R, lat, lon, e, no); pts.push([e, no, fn.height(q.lat, q.lon)]); }
    // least squares plane z = a e + b n + c over the points (normal equations of a 3-parameter fit)
    let se = 0, sn = 0, sz = 0, see = 0, snn = 0, sen = 0, sez = 0, snz = 0;
    for (const p of pts) { se += p[0]; sn += p[1]; sz += p[2]; see += p[0] * p[0]; snn += p[1] * p[1]; sen += p[0] * p[1]; sez += p[0] * p[2]; snz += p[1] * p[2]; }
    const m = pts.length, M = [[see, sen, se, sez], [sen, snn, sn, snz], [se, sn, m, sz]];
    for (let i = 0; i < 3; i++) {                                   // Gaussian elimination
      let p = i; for (let j = i + 1; j < 3; j++) if (Math.abs(M[j][i]) > Math.abs(M[p][i])) p = j;
      [M[i], M[p]] = [M[p], M[i]];
      if (Math.abs(M[i][i]) < 1e-12) return { tilt: 0, downhill: 0, relief: 0, reach: 0, rms: 0, centre: pts[0][2] };
      for (let j = i + 1; j < 3; j++) { const f = M[j][i] / M[i][i]; for (let c = i; c < 4; c++) M[j][c] -= f * M[i][c]; }
    }
    const c = M[2][3] / M[2][2], b = (M[1][3] - M[1][2] * c) / M[1][1], a = (M[0][3] - M[0][1] * b - M[0][2] * c) / M[0][0];
    let lo = Infinity, hi = -Infinity, rlo = Infinity, rhi = -Infinity, ss = 0;
    for (const p of pts) { const res = p[2] - (a * p[0] + b * p[1] + c); lo = Math.min(lo, p[2]); hi = Math.max(hi, p[2]); rlo = Math.min(rlo, res); rhi = Math.max(rhi, res); ss += res * res; }
    const out = { tilt: Math.atan(Math.hypot(a, b)) / D2R, downhill: ((Math.atan2(-a, -b) / D2R) + 360) % 360, relief: hi - lo, reach: rhi - rlo, rms: Math.sqrt(ss / m), centre: pts[0][2] };
    if (opts.heading !== undefined) {
      const h = opts.heading * D2R, fe = Math.sin(h), fnn = Math.cos(h);                 // the facing direction in east, north
      out.pitch = Math.atan(a * fe + b * fnn) / D2R;                                       // positive: the nose points uphill
      out.roll = Math.atan(a * fnn - b * fe) / D2R;                                        // positive: the right side is uphill (right = facing rotated clockwise)
    }
    return out;
  }
  /** Height profile along the great circle from A to B, a sample every `step` metres: { dist[], height[], lat[], lon[], slope[] (between neighbouring samples, deg; slope[i] is between sample i and i + 1), maxSlope, length }. */
  function profile(fn, R, a, b, step) {
    step = step || 10;
    const v = (p) => [Math.cos(p[0] * D2R) * Math.cos(p[1] * D2R), Math.cos(p[0] * D2R) * Math.sin(p[1] * D2R), Math.sin(p[0] * D2R)];
    const A = v(a), B = v(b), ang = Math.acos(Math.max(-1, Math.min(1, A[0] * B[0] + A[1] * B[1] + A[2] * B[2]))), L = ang * R;
    const n = Math.max(1, Math.ceil(L / step)), out = { dist: [], height: [], slope: [], lat: [], lon: [], maxSlope: 0, length: L };
    for (let i = 0; i <= n; i++) {
      const t = i / n, sa = ang > 1e-12 ? Math.sin((1 - t) * ang) / Math.sin(ang) : 1 - t, sb = ang > 1e-12 ? Math.sin(t * ang) / Math.sin(ang) : t;
      const x = sa * A[0] + sb * B[0], y = sa * A[1] + sb * B[1], z = sa * A[2] + sb * B[2];
      const lat = Math.asin(Math.max(-1, Math.min(1, z))) / D2R, lon = Math.atan2(y, x) / D2R;
      out.dist.push(t * L); out.lat.push(lat); out.lon.push(lon); out.height.push(fn.height(lat, lon));
      if (i > 0) { const s = Math.atan(Math.abs(out.height[i] - out.height[i - 1]) / ((L / n) || 1)) / D2R; out.slope.push(s); if (s > out.maxSlope) out.maxSlope = s; }
    }
    return out;
  }

  return { loadPack: loadPack, slopeAt: slopeAt, offset: offset, footprint: footprint, profile: profile, unityRandom: unityRandom, simplex: simplex, simplexP: simplexP, simplexPerm: simplexPerm, sampleHA: sampleHA, coherent: coherent, perlin: perlin, billow: billow, ridged: ridged, voronoi: voronoi, curve: curve, sampleMap: sampleMap, body: body };
});
