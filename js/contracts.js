// SPDX-License-Identifier: AGPL-3.0-or-later
/* KSPContracts: how the game chooses which kind of contract to offer next, and how that choice drifts as you accept and decline.
 *
 * Read from the game's code with tools/ildump (Contracts.ContractSystem: RefreshContracts, GenerateContracts, GenerateContract, WeightedContractChoice, AdjustWeight, see docs/RESEARCH.md
 * "Contract generation"):
 *   - every refresh starts from the real-time clock: seed = (ticks & 0x7FFFFFFF) ^ ((ticks & 0x7FFFFFFF00000000) >> 8) of DateTime.Now, and every attempt adds one to it. Nothing about it is stored in the
 *     save, so WHICH contracts will be offered next cannot be predicted from a save (it depends on the minute you press the button); a contract that exists keeps its own seed in the save.
 *   - an attempt does Random.InitState(seed), then picks the contract type: the weights of all types are added, Random.Range(0, total) is drawn and the types are walked in turn until it falls in one.
 *     The weights are in the save (ContractSystem > WEIGHTS), default 30, between 10 and 90. This part IS deterministic and is replayed here: for the 11 offered contracts of one of the author's saves
 *     (all weights still at the default) it names the saved type every time (test/contracts.test.js carries four of them). The weights of the other saves had drifted since their contracts were made,
 *     so those cannot be checked, which is what the weights do over time: accepting a contract of a type adds 12, declining or letting it lapse subtracts 8, a contract withdrawn after it was read
 *     subtracts 2, after it was only seen 1.
 *   - then the class's own Generate(seed, prestige) draws the details (body, parameters, rewards) and may refuse (nothing suitable in the world), in which case the next seed is tried, up to 50 times.
 *     Those draws depend on the whole state of the game (your vessels, progress, tech) and are not ported: the chance of a TYPE here is the first pick only.
 * No DOM, no network. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./parsers.js'), require('./pqs.js'));
  else root.KSPContracts = factory(root.KSPParsers, root.KSPPqs);
})(typeof self !== 'undefined' ? self : this, function (Parsers, Pqs) {
  'use strict';

  const W = { def: 30, min: 10, max: 90, accept: 12, decline: -8, readWithdraw: -2, seenWithdraw: -1, attempts: 50 };
  /** The game's contract classes in the order its save lists them (the draw walks them in this order). Breaking Ground (Serenity) adds the ROC ones; a save lists only what it has. */
  const TYPES = ['ROCScienceRetrievalContract', 'ROCScienceArmContract', 'DeployedScienceContract', 'SentinelContract', 'CometDetectionContract', 'VesselRepairContract', 'RoverConstructionContract',
    'OrbitalConstructionContract', 'RecoverAsset', 'PlantFlag', 'PartTest', 'GrandTour', 'CollectScience', 'TourismContract', 'SurveyContract', 'StationContract', 'SatelliteContract', 'ISRUContract',
    'ExplorationContract', 'CometSampleContract', 'BaseContract', 'ARMContract'];
  const BODIES = ['Sun', 'Kerbin', 'Mun', 'Minmus', 'Moho', 'Eve', 'Duna', 'Ike', 'Jool', 'Laythe', 'Vall', 'Bop', 'Tylo', 'Gilly', 'Pol', 'Dres', 'Eeloo'];

  const clamp = (w) => Math.min(W.max, Math.max(W.min, w));
  const weightOf = (weights, name) => (weights && Number.isFinite(weights[name]) ? weights[name] : W.def);

  /** The type the game picks for a contract seed: Random.InitState(seed); r = Random.Range(0, total weight); walk the types. `types` is the list in game order. */
  function pick(seed, weights, types) {
    types = types || TYPES;
    let total = 0;
    for (const t of types) total += weightOf(weights, t);
    if (!(total > 0)) return null;
    let x = Pqs.unityRandom(seed | 0).range(0, total);
    for (const t of types) { const w = weightOf(weights, t); if (x < w) return t; x -= w; }
    return null;
  }

  /** The chance of each type on one attempt: [{ type, weight, chance }], most likely first. */
  function mix(weights, types) {
    types = types || TYPES;
    const total = types.reduce((a, t) => a + weightOf(weights, t), 0) || 1;
    return types.map((t) => ({ type: t, weight: weightOf(weights, t), chance: weightOf(weights, t) / total })).sort((a, b) => b.weight - a.weight);
  }

  /** The new weight after an event: 'accept', 'decline' (also a lapse), 'withdrawnRead', 'withdrawnSeen'. */
  function adjust(weight, event) {
    const d = { accept: W.accept, decline: W.decline, withdrawnRead: W.readWithdraw, withdrawnSeen: W.seenWithdraw }[event];
    return d === undefined ? weight : clamp(weight + d);
  }
  /** How many accepts (or declines) it takes a type to reach the cap or the floor from a weight. */
  function stepsTo(weight, event) {
    let n = 0, w = weight;
    for (; n < 100; n++) { const v = adjust(w, event); if (v === w) break; w = v; }
    return { steps: n, weight: w };
  }

  /** The game's seed from a clock reading in .NET ticks (a BigInt or a number): the folding of RefreshContracts. */
  function clockSeed(ticks) {
    const t = BigInt(ticks), lo = Number(t & 0x7FFFFFFFn), hi = Number((t & 0x7FFFFFFF00000000n) >> 8n);
    return (lo ^ hi) | 0;
  }

  /** What a persistent.sfs says: { weights (map), types (in the save's order, bodies left out), contracts: [{ type, seed, state, prestige, body }], update }, or null. */
  function fromSave(text) {
    const tree = Parsers.parseConfig(text), game = tree.children.find((c) => c.name === 'GAME');
    if (!game) return null;
    const get = (n, k) => { const v = n && n.vals.find((x) => x[0] === k); return v ? v[1] : undefined; };
    const sc = game.children.filter((c) => c.name === 'SCENARIO').find((c) => get(c, 'name') === 'ContractSystem');
    if (!sc) return null;
    const wn = sc.children.find((c) => c.name === 'WEIGHTS'), weights = {}, types = [];
    if (wn) for (const v of wn.vals) { const n = Number(v[1]); if (!Number.isFinite(n)) continue; weights[v[0]] = n; if (BODIES.indexOf(v[0]) < 0) types.push(v[0]); }
    const contracts = [];
    for (const grp of sc.children) {
      if (grp.name !== 'CONTRACTS' && grp.name !== 'CONTRACTS_FINISHED') continue;
      for (const c of grp.children) if (c.name === 'CONTRACT') contracts.push({ type: get(c, 'type'), seed: Number(get(c, 'seed')), state: get(c, 'state'), prestige: get(c, 'prestige'), body: get(c, 'targetBody'), finished: grp.name === 'CONTRACTS_FINISHED' });
    }
    return { weights: weights, types: types.length ? types : TYPES.slice(), contracts: contracts, update: Number(get(sc, 'update')) };
  }

  /** For each contract of a save: the type the weights of the save give for its seed, and whether that is the saved type (it is when the weights have not moved since). */
  function replay(save) {
    return save.contracts.map((c) => { const p = pick(c.seed, save.weights, save.types); return Object.assign({ predicted: p, same: p === c.type }, c); });
  }

  /** The contracts made in one refresh share their weights (nothing changes the weights while a refresh runs) and have seeds a few apart (each failed attempt adds one). This groups the
   *  contracts of a save into such batches and, for each, says whether the CURRENT weights give the saved types and which total weights could have: the draw is value mod total, so a batch
   *  pins the total (and the order of the cumulative weights) down to a short list even when the single weights are unknown. Returns [{ contracts, seeds, same, totals: [..] }]; totals
   *  holds up to 12 totals, within the limits of 22 types at 10 to 90, that are consistent (empty when none is: the batch was not made by this rule, e.g. another list of types). */
  function batches(save, gap) {
    gap = gap || 100;
    const types = save.types && save.types.length ? save.types : TYPES, n = types.length;
    const items = save.contracts.filter((c) => Number.isFinite(c.seed)).map((c) => Object.assign({ raw: Pqs.unityRandom(c.seed | 0).next() }, c)).sort((a, b) => a.seed - b.seed);
    const groups = [];
    for (const c of items) { const g = groups[groups.length - 1]; if (g && c.seed - g[g.length - 1].seed < gap) g.push(c); else groups.push([c]); }
    const curTotal = types.reduce((a, t) => a + weightOf(save.weights, t), 0);
    return groups.map((g) => {
      const same = g.every((c) => pick(c.seed, save.weights, types) === c.type), totals = [];
      for (let T = n * W.min; T <= n * W.max && totals.length < 12; T++) {
        const span = {};
        for (const c of g) { const x = c.raw % T, sp = span[c.type] || (span[c.type] = [x, x]); sp[0] = Math.min(sp[0], x); sp[1] = Math.max(sp[1], x); }
        let prev = -1, ok = true;
        for (const t of types) {
          const sp = span[t]; if (!sp) continue;
          const i = types.indexOf(t), after = n - i - 1;
          if (sp[0] <= prev || sp[1] - sp[0] >= W.max || sp[0] < W.min * i || sp[0] > W.max * (i + 1) - 1 || T - sp[1] - 1 < W.min * after || T - sp[1] - 1 > W.max * (after + 1) - 1) { ok = false; break; }
          prev = sp[1];
        }
        if (ok) totals.push(T);
      }
      return { contracts: g.map((c) => ({ type: c.type, seed: c.seed, state: c.state })), seeds: [g[0].seed, g[g.length - 1].seed], same: same, totals: totals, currentTotal: curTotal };
    });
  }

  return { W: W, TYPES: TYPES, BODIES: BODIES, pick: pick, mix: mix, adjust: adjust, stepsTo: stepsTo, clockSeed: clockSeed, fromSave: fromSave, replay: replay, batches: batches };
});
