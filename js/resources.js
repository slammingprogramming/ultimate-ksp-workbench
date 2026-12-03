// SPDX-License-Identifier: AGPL-3.0-or-later
/* KSPResources: the game's resource maps (ore) computed from the seed of a save.
 *
 * Read from the game's code with tools/ildump (ResourceMap.GetAbundance, GenerateAbundanceSeed, GetBestResourceData, KSPRandom, NoiseGenerator, see docs/RESEARCH.md
 * "Resource maps"): the abundance of a resource at a point is not stored anywhere, it is computed from
 *   - the save's GameSeed (SCENARIO ResourceScenario > RESOURCE_SETTINGS), the body's index, the resource name, the body name and the biome name (all go into one integer seed),
 *   - a .NET-style random generator (KSPRandom, the Knuth subtractive generator of System.Random) seeded with that integer: it gives the chance of the resource being present,
 *     its base abundance and the seeds and offset of the noise,
 *   - a simplex noise (the game's NoiseGenerator) over latitude and longitude, scaled by the config's Dispersal and Variance.
 * So the same save always gives the same map, and a different save gives a different one. Stock KSP has one resource that works this way: Ore (Squad/Resources/Ore.cfg:
 * everywhere 1 to 15 %, variance 50, dispersal 3; none on the Sun and Jool). Other resources, and mods, come from the same kind of config (parseConfig below).
 * Not checked against the game: nothing stored in a save holds an abundance to compare with, so this is a faithful port of the code, not a measured match. Biome locks
 * (scanning) are ignored: everything is shown as if the biome were scanned. No DOM, no network. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./parsers.js'));
  else root.KSPResources = factory(root.KSPParsers);
})(typeof self !== 'undefined' ? self : this, function (Parsers) {
  'use strict';

  const f32 = Math.fround;
  const BODY_ID = { Sun: 0, Kerbin: 1, Mun: 2, Minmus: 3, Moho: 4, Eve: 5, Duna: 6, Ike: 7, Jool: 8, Laythe: 9, Vall: 10, Bop: 11, Tylo: 12, Gilly: 13, Pol: 14, Dres: 15, Eeloo: 16 };
  const TYPES = ['Planetary (ground)', 'Oceanic', 'Atmospheric', 'Exospheric'];

  // ---- KSPRandom: System.Random's subtractive generator (Knuth) ------------------------------------------------------------------------
  function kspRandom(seed) {
    const MBIG = 2147483647, MSEED = 161803398, sa = new Int32Array(56);
    let mj = (MSEED - Math.abs(seed | 0)) | 0, mk = 1, ia = 0, ib = 31;
    sa[55] = mj;
    for (let i = 1; i < 55; i++) {
      const ii = (21 * i) % 55;
      sa[ii] = mk; mk = (mj - mk) | 0; if (mk < 0) mk = (mk + MBIG) | 0; mj = sa[ii];
    }
    for (let k = 1; k < 5; k++) for (let i = 1; i < 56; i++) { sa[i] = (sa[i] - sa[1 + (i + 30) % 55]) | 0; if (sa[i] < 0) sa[i] = (sa[i] + MBIG) | 0; }
    function sample() {
      if (++ia >= 56) ia = 1;
      if (++ib >= 56) ib = 1;
      let r = (sa[ia] - sa[ib]) | 0;
      if (r < 0) r = (r + MBIG) | 0;
      sa[ia] = r;
      return r * 4.6566128752458e-10;
    }
    return { nextDouble: sample, next: (max) => (max === undefined ? Math.trunc(sample() * 2147483647) : Math.trunc(sample() * max)) };
  }

  // ---- NoiseGenerator: simplex noise with a table of 8 numbers (float arithmetic as in the game) --------------------------------------------
  function noiseGen(T) {
    const A = [0, 0, 0], sixth = f32(0.16666667), third = f32(0.33333334);
    let i, j, k, u, v, w;
    const ffl = (x) => (x > 0 ? Math.trunc(x) : Math.trunc(x) - 1);
    const bit = (n, b) => (n >> (b & 31)) & 1;
    const bb = (a, b, c, B) => T[(bit(a, B) << 2) | (bit(b, B) << 1) | bit(c, B)];
    const shuffle = (a, b, c) => bb(a, b, c, 0) + bb(b, c, a, 1) + bb(c, a, b, 2) + bb(a, b, c, 3) + bb(b, c, a, 4) + bb(c, a, b, 5) + bb(a, b, c, 6) + bb(b, c, a, 7);
    function kay(a) {
      const s = f32(f32(A[0] + A[1] + A[2]) * sixth);
      const x = f32(f32(u - A[0]) + s), y = f32(f32(v - A[1]) + s), z = f32(f32(w - A[2]) + s);
      let t = f32(f32(f32(0.6 - f32(x * x)) - f32(y * y)) - f32(z * z));
      const h = shuffle(i + A[0], j + A[1], k + A[2]);
      A[a]++;
      if (t < 0) return 0;
      const b5 = (h >> 5) & 1, b4 = (h >> 4) & 1, b3 = (h >> 3) & 1, b2 = (h >> 2) & 1, b = h & 3;
      let p = b === 1 ? x : b === 2 ? y : z, q = b === 1 ? y : b === 2 ? z : x, r = b === 1 ? z : b === 2 ? x : y;
      p = b5 === b3 ? -p : p; q = b5 === b4 ? -q : q; r = b5 !== (b4 ^ b3) ? -r : r;
      t = f32(t * t);
      return f32(f32(f32(8 * t) * t) * f32(p + (b === 0 ? f32(q + r) : b2 === 0 ? q : r)));
    }
    return {
      setSeed: (s) => { for (let n = 0; n < 8; n++) T[n] = s[n]; },
      noise: (x, y, z) => {
        x = f32(x); y = f32(y); z = f32(z);
        let s = f32(f32(f32(x + y) + z) * third);
        i = ffl(f32(x + s)); j = ffl(f32(y + s)); k = ffl(f32(z + s));
        s = f32(f32(i + j + k) * sixth);
        u = f32(f32(x - i) + s); v = f32(f32(y - j) + s); w = f32(f32(z - k) + s);
        A[0] = A[1] = A[2] = 0;
        const hi = u >= w ? (u >= v ? 0 : 1) : (v >= w ? 1 : 2), lo = u < w ? (u < v ? 0 : 1) : (v < w ? 1 : 2);
        return f32(f32(f32(kay(hi) + kay(3 - hi - lo)) + kay(lo)) + kay(0));
      },
    };
  }

  // ---- the config of a resource (Squad/Resources/Ore.cfg and the like) ----------------------------------------------------------------------
  const D0 = { PresenceChance: 0, MinAbundance: 0, MaxAbundance: 0, Variance: 0, Dispersal: 0, MinAltitude: 0, MaxAltitude: 0, MinRange: 0, MaxRange: 0 };
  /** The stock config, as in Squad/Resources/Ore.cfg (KSP 1.12.5). */
  const STOCK = {
    global: [{ name: 'Ore', type: 0, d: { PresenceChance: 100, MinAbundance: 1, MaxAbundance: 15, Variance: 50, Dispersal: 3, MinAltitude: 0, MaxAltitude: 0, MinRange: 0, MaxRange: 0 } }],
    planet: [{ name: 'Ore', type: 0, body: 'Sun', d: Object.assign({}, D0) }, { name: 'Ore', type: 0, body: 'Jool', d: Object.assign({}, D0) }],
    biome: [],
  };
  /** Read the resource nodes (GLOBAL_RESOURCE, PLANETARY_RESOURCE, BIOME_RESOURCE) of a config file's text. */
  function parseConfig(text) {
    const tree = Parsers.parseConfig(text), out = { global: [], planet: [], biome: [] };
    const get = (n, k) => { const v = n.vals.find((x) => x[0] === k); return v ? v[1] : undefined; };
    const kinds = { GLOBAL_RESOURCE: 'global', PLANETARY_RESOURCE: 'planet', BIOME_RESOURCE: 'biome' };
    const walk = (n) => {
      if (kinds[n.name]) {
        const dist = n.children.find((c) => c.name === 'Distribution') || { vals: [] }, d = Object.assign({}, D0);
        for (const k of Object.keys(D0)) { const v = parseFloat(get(dist, k)); if (isFinite(v)) d[k] = v; }
        out[kinds[n.name]].push({ name: get(n, 'ResourceName'), type: parseInt(get(n, 'ResourceType'), 10) || 0, body: get(n, 'PlanetName'), biome: get(n, 'BiomeName'), d: d });
      }
      n.children.forEach(walk);
    };
    walk(tree);
    return out;
  }
  /** GetBestResourceData: several configs for the same place are merged (largest chance, smallest minimum, largest maximum, variance and dispersal). */
  function best(list) {
    const b = Object.assign({}, list[0].d);
    for (const c of list) {
      const d = c.d;
      if (d.PresenceChance > 0 && d.PresenceChance > b.PresenceChance) b.PresenceChance = d.PresenceChance;
      if (d.MinAbundance > 0 && d.MinAbundance < b.MinAbundance) b.MinAbundance = d.MinAbundance;
      if (d.MaxAbundance > 0 && d.MaxAbundance > b.MaxAbundance) b.MaxAbundance = d.MaxAbundance;
      if (d.Variance > 0 && d.Variance > b.Variance) b.Variance = d.Variance;
      if (d.Dispersal > 0 && d.Dispersal > b.Dispersal) b.Dispersal = d.Dispersal;
      if (d.MinAltitude > 0 && d.MinAltitude < b.MinAltitude) b.MinAltitude = d.MinAltitude;
      if (d.MaxAltitude > 0 && d.MaxAltitude > b.MaxAltitude) b.MaxAltitude = d.MaxAltitude;
      if (d.MinRange > 0 && d.MinRange < b.MinRange) b.MinRange = d.MinRange;
      if (d.MaxRange > 0 && d.MaxRange > b.MaxRange) b.MaxRange = d.MaxRange;
    }
    return b;
  }

  const cache = new Map();            // seed -> the 12 numbers the generator gives for it
  const gen = noiseGen([0, 0, 0, 0, 0, 0, 0, 0]);
  const ch1 = (s) => (s.length > 1 ? s.charCodeAt(1) : 0);
  /** ResourceMap.GenerateAbundanceSeed: all integer arithmetic of the game wraps at 32 bits. */
  function abundanceSeed(gameSeed, bodyId, resName, bodyName, biomeName, type) {
    let a = Math.imul(gameSeed | 0, (bodyId + 1) | 0);
    a = Math.imul(a, Math.imul(resName.length, ch1(resName)));
    a = Math.imul(a, Math.imul(bodyName.length, ch1(bodyName)));
    return (a + Math.imul(Math.imul(biomeName.length, ch1(biomeName)), type + 1)) | 0;
  }
  function numbers(seed) {
    let l = cache.get(seed);
    if (l) return l;
    const r = kspRandom(seed);
    l = [r.nextDouble(), r.nextDouble()];
    for (let n = 0; n < 8; n++) l.push(r.next(100));
    l.push(r.nextDouble(), r.nextDouble());
    if (cache.size > 50000) cache.clear();
    cache.set(seed, l);
    return l;
  }
  const clampLat = (x) => ((x + 180 + 90) % 180) - 90, clampLon = (x) => ((x + 360 + 180) % 360) - 180;
  const rad = (x) => (x * Math.PI) / 180;

  /** ResourceMap.GetAbundance: the fraction (0..1; 0.12 = 12 % ore) of a resource at a point.
   *  q = { gameSeed, body, bodyId (default: the stock index), radius (m, for altitude resources), lat, lon (degrees), biome (name of the biome there), name: 'Ore', type: 0,
   *        altitude (m), difficulty (the game's Resource Abundance setting, default 1), variance (default true), config (default STOCK) } */
  function abundance(q) {
    const cfg = q.config || STOCK, name = q.name || 'Ore', type = q.type || 0, body = q.body, difficulty = q.difficulty === undefined ? 1 : q.difficulty;
    const id = q.bodyId !== undefined ? q.bodyId : BODY_ID[body];
    if (id === undefined) return 0;
    const lat = rad(clampLat(q.lat)), lon = rad(clampLon(q.lon));
    const biome = type === 0 ? (q.biome || '') : (['', 'SPLASHED', 'FLYING', 'ORBITING'][type] === '' ? 'LANDED' : ['', 'SPLASHED', 'FLYING', 'ORBITING'][type]);
    let seed = abundanceSeed(q.gameSeed, id, name, body, biome, type);
    const bio = cfg.biome.filter((c) => c.body === body && c.biome === biome && c.name === name && c.type === type);
    const pl = cfg.planet.filter((c) => c.body === body && c.name === name && c.type === type);
    const gl = cfg.global.filter((c) => c.name === name && c.type === type);
    let d;
    if (bio.length) { d = best(bio); seed = Math.imul(seed, 2); }
    else if (pl.length) { d = best(pl); seed = Math.imul(seed, 3); }
    else if (gl.length) { d = best(gl); seed = Math.imul(seed, 4); }
    else return 0;
    const l = numbers(seed);
    if (Math.trunc(l[0] * 100) > f32(f32(d.PresenceChance) * difficulty)) return 0;
    let mn = Math.trunc(f32(f32(d.MinAbundance) * 1000)), mx = Math.trunc(f32(f32(d.MaxAbundance) * 1000));
    if (mn > mx) mx = mn + 1;
    const span = mx - mn;
    let ab = f32(f32(f32(Math.trunc(l[1] * span) + mn) / 1000) * difficulty);
    if (type === 0 && q.variance !== false && q.biomeUnlocked !== false) {
      gen.setSeed([l[2] | 0, l[3] | 0, l[4] | 0, l[5] | 0, l[6] | 0, l[7] | 0, l[8] | 0, l[9] | 0]);
      const x = f32(f32(lat) * f32(d.Dispersal)), y = f32(f32(lon) * f32(d.Dispersal)), z = f32(f32(l[10] * 100) / 100);
      const nz = gen.noise(x, y, z);
      ab = f32(ab + f32(nz * f32(f32(d.Variance) / 100)));
      if (ab < 0) ab = 0;
    } else if (type === 0) ab = f32(ab / 1.5);
    if (type === 2 || (type === 3 && (d.MinAltitude || d.MaxAltitude))) {
      const R = q.radius || 0;
      const centre = (R * d.MinAltitude + R * d.MaxAltitude) / 2, spread = Math.trunc(R * d.MaxRange) - Math.trunc(R * d.MinRange);
      const width = Math.trunc(l[11] * spread) + Math.trunc(R * d.MinRange);
      ab = f32(ab * f32(1 - Math.abs(centre - (q.altitude || 0)) / width));
      if (ab <= 1e-9) return 0;
    }
    return f32(ab / 100);
  }

  /** The seeds and the abundance setting of a save (persistent.sfs text): { seed, rocSeed, gameSeed, rocMissionSeed, abundance, title } or null. */
  function seedsFromSave(text) {
    const tree = Parsers.parseConfig(text), game = tree.children.find((c) => c.name === 'GAME');
    if (!game) return null;
    const get = (n, k) => { const v = n && n.vals.find((x) => x[0] === k); return v ? v[1] : undefined; }, num = (v) => (v === undefined ? null : Number(v));
    const sc = game.children.filter((c) => c.name === 'SCENARIO').find((c) => get(c, 'name') === 'ResourceScenario');
    const rs = sc && sc.children.find((c) => c.name === 'RESOURCE_SETTINGS');
    const par = game.children.find((c) => c.name === 'PARAMETERS'), dif = par && par.children.find((c) => c.name === 'DIFFICULTY');
    const out = { title: get(game, 'Title') || '', seed: num(get(game, 'Seed')), rocSeed: num(get(game, 'ROCSeed')), gameSeed: num(get(rs, 'GameSeed')), rocMissionSeed: num(get(rs, 'ROCMissionSeed')), abundance: num(get(dif, 'ResourceAbundance')) };
    if (out.abundance === null) out.abundance = 1;
    return out.gameSeed === null && out.seed === null ? null : out;
  }

  /** Breaking Ground rocks per terrain quad, from LandClassROC.AddScatterMeshController (read with tools/ildump): a quad of `areaKm2` square kilometres (its mesh bounds, x by z in km)
   * gets n = frequency x area rocks of one type (the rocks of the types that list the quad's biome, each type on its own). A quad with n >= 1 gets floor(n) of them. A quad with
   * 0 < n < 1 draws Random.Range(1, round(1/n)) (an integer, upper end excluded) and gets exactly one rock when the draw is 1, none otherwise; so the chance of one is 1/(round(1/n) - 1),
   * and certain when round(1/n) is 1 or 2. The draws come from Unity's Random seeded with the save's ROCSeed plus the hashes of the quad's name and the rock's name; the quad names and
   * the vertex lattice that picks the spots are NOT ported, so this gives how many rocks to expect, not where they are. Returns { n, expected, chance, whole }. */
  function rocQuad(frequency, areaKm2) {
    const n = frequency * areaKm2;
    if (!(n > 0)) return { n: 0, expected: 0, chance: 0, whole: 0 };
    if (n >= 1) { const w = Math.floor(n); return { n: n, expected: w, chance: 1, whole: w }; }
    const r = Math.round(1 / n), p = r <= 2 ? 1 : 1 / (r - 1);
    return { n: n, expected: p, chance: p, whole: 0 };
  }
  /** The rocks of a body, from the data's rock list (CD.deployed.rocs), for an optional biome name and a quad area: [{ type, name, frequency, here, perKm2, quad }]. */
  function rocTable(rocs, body, biome, areaKm2) {
    const out = [];
    for (const r of rocs || []) {
      const b = (r.bodies || []).find((x) => x.body === body);
      if (!b) continue;
      const here = !biome || !b.biomes.length || b.biomes.indexOf(biome) >= 0;
      out.push({ type: r.type, name: r.name, frequency: r.freq, here: here, biomes: b.biomes, small: !!r.small, take: !!r.take, quad: here ? rocQuad(r.freq, areaKm2) : rocQuad(0, areaKm2) });
    }
    return out;
  }

  /** A grid of abundances (fractions) over a body: rows from south to north, `step` degrees apart; biomeAt(lat, lon) gives the biome name there (the seed uses its name). */
  function grid(q, step, biomeAt) {
    step = step || 5;
    const rows = [];
    for (let la = -90 + step / 2; la < 90; la += step) {
      const row = [];
      for (let lo = -180 + step / 2; lo < 180; lo += step) row.push(abundance(Object.assign({}, q, { lat: la, lon: lo, biome: biomeAt ? biomeAt(la, lo) : q.biome })));
      rows.push(row);
    }
    return rows;
  }

  return { BODY_ID: BODY_ID, TYPES: TYPES, STOCK: STOCK, kspRandom: kspRandom, noiseGen: noiseGen, parseConfig: parseConfig, abundanceSeed: abundanceSeed, abundance: abundance, seedsFromSave: seedsFromSave, grid: grid, rocQuad: rocQuad, rocTable: rocTable };
});
