// SPDX-License-Identifier: AGPL-3.0-or-later
/* Making History mission files (KSPMissionFile): read a `persistent.mission` (the game's Mission Builder format) and turn it into something a planner can use:
 * the node graph, the objectives in the order they come, what each test asks for (altitude, orbit, landing, resources, science, docking, ...), the vessels the mission
 * spawns with their build rules (part count, mass, cost, stages, crew, resources, allowed parts), and the score on offer. A built craft can be checked against those rules.
 * Pure logic, no DOM access. The format was read from the stock missions and the node definitions in GameData/SquadExpansion/MakingHistory (docs/RESEARCH.md section 12);
 * the game's own mission logic (blocks of AND/OR/THEN, restarts, events) is not run: this is a reader and a checker, not a mission simulator. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./parsers.js'));
  else root.KSPMissionFile = factory(root.KSPParsers);
})(typeof self !== 'undefined' ? self : this, function (Parsers) {
  'use strict';

  const val = (n, k) => { const v = n.vals.find((x) => x[0] === k); return v ? v[1] : undefined; };
  const all = (n, k) => n.vals.filter((x) => x[0] === k).map((x) => x[1]);
  const num = (v) => { const x = parseFloat(v); return isFinite(x) ? x : undefined; };
  const bool = (v) => /^true$/i.test(String(v === undefined ? '' : v).trim());
  const kid = (n, k) => (n.children || []).find((c) => c.name === k);
  const kids = (n, k) => (n.children || []).filter((c) => c.name === k);

  /** The English text of a value that holds a localisation key: the file keeps it in the trailing comment (`#autoLOC_N = text`), the value is the key. */
  function text(n, k) {
    const v = n.vals.find((x) => x[0] === k);
    if (!v) return '';
    const raw = String(v[1] || '').trim();
    if (!/^#autoLOC/.test(raw)) return raw;
    const c = String(v[2] || '');
    const m = /^#autoLOC_\d+\s*=\s*([\s\S]*)$/.exec(c);
    return m ? m[1].trim() : '';
  }

  const OP = { GreaterThan: '>', GreaterThanorEqual: '>=', GreaterOrEqual: '>=', LessThan: '<', LessOrEqual: '<=', Equal: '=', LessThanorEqual: '<=' };
  const op = (v) => OP[v] || v || '';
  const dist = (m) => (Math.abs(m) >= 1000 ? (m / 1000).toFixed(m % 1000 === 0 ? 0 : 1) + ' km' : Math.round(m) + ' m');

  /** What a test asks for, as a sentence. n: the TESTMODULE node. */
  function describeTest(n) {
    const name = val(n, 'name'), v = (k) => val(n, k), body = (k) => { const b = kid(n, k || 'BODYDATA'); return b ? val(b, 'bodyName') : undefined; };
    switch (name) {
      case 'TestVesselAltitude': return 'Altitude ' + op(v('comparisonOperator')) + ' ' + dist(num(v('altitude'))) + (bool(v('useRadarAltimiter')) ? ' (radar)' : ' (above sea level)');
      case 'TestOrbitParams': {
        const bits = [];
        if (bool(v('checkApoapsis'))) bits.push('apoapsis ' + dist(num(v('apMinValue'))) + ' to ' + dist(num(v('apMaxValue'))));
        if (bool(v('checkPeriapsis'))) bits.push('periapsis ' + dist(num(v('peMinValue'))) + ' to ' + dist(num(v('peMaxValue'))));
        if (bool(v('checkInclination'))) bits.push('inclination ' + num(v('inclination')) + '° (accuracy ' + num(v('inclinationAccuracy')) + ' %)');
        if (bool(v('checkLAN'))) bits.push('LAN ' + num(v('LAN')) + '°');
        return 'Orbit of ' + (v('bodyName') || 'a body') + ': ' + (bits.join(', ') || 'any orbit') + ', held ' + num(v('stabilizationTime')) + ' s';
      }
      case 'TestOrbit': { const o = kid(n, 'ORBIT'); return 'Match an orbit' + (o ? ' (semi-major axis ' + dist(num(val(o, 'SMA'))) + ', eccentricity ' + num(val(o, 'ECC')) + ', inclination ' + num(val(o, 'INC')) + '°)' : '') + ', accuracy ' + Math.abs(num(v('orbitAccuracy')) || 0); }
      case 'TestVesselSituationLanded': return 'Landed' + (body() ? ' on ' + body() : '') + (bool(v('ignoreSurfaceVelocity')) ? '' : ', slower than ' + (num(v('surfaceVelocity')) || 0).toFixed(1) + ' m/s');
      case 'TestVesselSituationSplashed': return 'Splashed down' + (body() ? ' on ' + body() : '');
      case 'TestVesselStateCrashed': return 'Vessel crashed';
      case 'TestVesselResource': return (v('resourceName') || 'Resource') + ' ' + op(v('comparisonOperator')) + ' ' + num(v('resourceAmount'));
      case 'TestVesselCrewCount': return 'Crew count ' + op(v('comparisonOperator')) + ' ' + num(v('crewAmount')) + (v('traitName') && v('traitName') !== 'Any Role' ? ' (' + v('traitName') + ')' : '');
      case 'TestScienceExperiment': return 'Science: ' + (v('experimentID') || 'an experiment') + (body('BIOMEDATA') ? ' at ' + body('BIOMEDATA') : '') + ' (' + (v('DeployorReceived') || 'received') + ')';
      case 'TestSOIReached': return 'Reach the sphere of influence of ' + (v('bodyName') || 'a body');
      case 'TestSOILeft': return 'Leave the sphere of influence of ' + (v('bodyName') || 'a body');
      case 'TestFlyThrough': return 'Fly through a ' + (v('shape') || 'cone').toLowerCase() + ' above ' + (v('targetBody') || 'a body') + ' (' + (num(v('lat')) || 0).toFixed(1) + '°, ' + (num(v('lon')) || 0).toFixed(1) + '°, altitude ' + dist(num(v('alt')) || 0) + ')';
      case 'TestPartDocking': return 'Dock (' + (v('dockedUndocked') || 'docked') + ')';
      case 'TestDistance': return 'Distance ' + op(v('comparisonOperator')) + ' ' + dist(num(v('distance')) || 0);
      case 'TestVesselVelocity': return 'Speed ' + op(v('comparisonOperator')) + ' ' + num(v('velocity')) + ' m/s (' + (v('speedType') || 'surface') + ')';
      case 'TestTimeSinceNode': return 'Wait ' + op(v('comparisonOperator')) + ' ' + num(v('time')) + ' s after another step';
      case 'TestMissionTime': return 'Mission time ' + op(v('comparisonOperator')) + ' ' + num(v('time')) + ' s';
      case 'TestAccuracy': return 'Accuracy ' + op(v('comparisonOperator')) + ' ' + num(v('accuracy')) + ' %';
      case 'TestGoTo': return 'Go to a place';
      case 'TestKerbalEVA': return 'A kerbal goes on EVA';
      case 'TestPlantFlag': return 'Plant a flag';
      case 'TestEmptyTrue': return 'Always true';
      default: return name || 'Test';
    }
  }

  /** Vessel build rule, as a sentence and a checker over a craft summary { parts, mass, cost, stages, crew, resources: {name: amount} }. */
  function restriction(n) {
    const name = val(n, 'name'), cmp = val(n, 'comparisonOperator'), o = op(cmp);
    const test = (a, b) => (/^(Equal)$/.test(cmp) ? a === b : /LessThan$/.test(cmp) ? a < b : /LessOrEqual|LessThanorEqual/.test(cmp) ? a <= b : /GreaterThanorEqual|GreaterOrEqual/.test(cmp) ? a >= b : /GreaterThan$/.test(cmp) ? a > b : true);
    switch (name) {
      case 'VesselRestriction_PartCount': { const k = num(val(n, 'numberOfParts')); return { name: name, text: 'Parts ' + o + ' ' + k, check: (c) => (c.parts === undefined ? null : { ok: test(c.parts, k), have: c.parts }) }; }
      case 'VesselRestriction_Mass': { const k = num(val(n, 'mass')); return { name: name, text: 'Mass ' + o + ' ' + k + ' t', check: (c) => (c.mass === undefined ? null : { ok: test(c.mass, k), have: c.mass.toFixed(2) + ' t' }) }; }
      case 'VesselRestriction_Cost': { const k = num(val(n, 'cost')); return { name: name, text: 'Cost ' + o + ' ' + k.toLocaleString('en-US') + ' funds', check: (c) => (c.cost === undefined ? null : { ok: test(c.cost, k), have: Math.round(c.cost).toLocaleString('en-US') }) }; }
      case 'VesselRestriction_Stages': { const k = num(val(n, 'stages')); return { name: name, text: 'Stages ' + o + ' ' + k, check: (c) => (c.stages === undefined ? null : { ok: test(c.stages, k), have: c.stages }) }; }
      case 'VesselRestriction_Crew': { const k = num(val(n, 'crewCount')); return { name: name, text: 'Crew ' + o + ' ' + k, check: (c) => (c.crew === undefined ? null : { ok: test(c.crew, k), have: c.crew }) }; }
      case 'VesselRestriction_Resource': { const k = num(val(n, 'amount')), r = val(n, 'resourceName'); return { name: name, text: r + ' ' + o + ' ' + k, check: (c) => (!c.resources ? null : { ok: test(c.resources[r] || 0, k), have: c.resources[r] || 0 }) }; }
      default: return { name: name, text: name || 'rule', check: () => null };
    }
  }

  const ACTION = { ActionCreateVessel: 'Spawn a vessel', ActionMissionScore: 'Add score', ActionModifierScore: 'Change the score multiplier', ActionDialogMessage: 'Show a message', ActionPartExplode: 'Explode a part', ActionVesselExplode: 'Explode the vessel',
    ActionVesselActionGroup: 'Fire an action group', ActionSetCamera: 'Move the camera', ActionPartRepair: 'Repair a part', ActionPartFailure: 'Fail a part', ActionCreateKerbal: 'Spawn a kerbal' };

  function parseNode(n) {
    const tests = [], actions = [], groups = [];
    for (const g of kids(kid(n, 'TESTGROUPS') || { children: [] }, 'TESTGROUP')) { const grp = []; for (const t of kids(g, 'TESTMODULE')) { const tt = { module: val(t, 'name'), text: describeTest(t) }; tests.push(tt); grp.push(tt); } groups.push(grp); }
    let score = 0, multiplier = null, vessel = null;
    for (const a of kids(kid(n, 'ACTIONS') || { children: [] }, 'ACTIONMODULE')) {
      const nm = val(a, 'name');
      const act = { module: nm, text: ACTION[nm] || nm };
      if (nm === 'ActionMissionScore') for (const s of kids(kid(a, 'SCOREMODULES') || { children: [] }, 'SCOREMODULE')) { const b = num(val(s, 'bonusScore')); if (b) score += b; }
      if (nm === 'ActionModifierScore') for (const s of kids(kid(a, 'SCOREMODULES') || { children: [] }, 'SCOREMODULE')) multiplier = { type: val(s, 'type'), value: num(val(s, 'modifier')) };
      if (nm === 'ActionDialogMessage') act.message = text(a, 'message') || text(n, 'message');
      if (nm === 'ActionCreateVessel') {
        const vs = kid(a, 'VESSELSITUATION');
        if (vs) {
          const rules = kids(kid(vs, 'MODULES') || { children: [] }, 'MODULE').map(restriction).filter((r) => r.name);
          vessel = { name: text(vs, 'ship') || val(vs, 'ship'), description: text(vs, 'vesselDescription'), playerCreated: bool(val(vs, 'playerCreated')), availableParts: all(vs, 'availableParts'), requiredParts: all(vs, 'requiredParts'),
            filter: val(vs, 'filterType'), rules: rules, site: (kid(kid(vs, 'LOCATION') || { children: [] }, 'GROUNDPOINT') || { vals: [] }).vals.length ? val(kid(kid(vs, 'LOCATION'), 'GROUNDPOINT'), 'bodyName') : undefined };
          act.vessel = vessel;
        }
      }
      actions.push(act);
    }
    return { id: val(n, 'id'), title: text(n, 'title'), description: text(n, 'description'), category: val(n, 'category'), source: val(n, 'basicNodeSource'), start: bool(val(n, 'isStartNode')), end: bool(val(n, 'isEndNode')),
      objective: bool(val(n, 'isObjective')), logic: bool(val(n, 'isLogicNode')), next: (kid(n, 'TONODEIDS') || { vals: [] }).vals.filter((x) => x[0] === 'nodeID').map((x) => x[1]),
      outcome: val(n, 'missionEndOptions'), event: bool(val(n, 'isEvent')), groups: groups, docked: (kid(n, 'DOCKEDNODEIDS') || { vals: [] }).vals.filter((x) => x[0] === 'nodeID').map((x) => x[1]), tests: tests, actions: actions, score: score, multiplier: multiplier, vessel: vessel };
  }

  /** Read the text of a persistent.mission. Returns null if it is not a mission. */
  function parse(textIn) {
    let tree;
    try { tree = Parsers.parseConfig(textIn); } catch (e) { return null; }
    const m = (tree.children || []).find((c) => c.name === 'MISSION');
    if (!m) return null;
    const nodesNode = kid(m, 'NODES');
    const list = nodesNode ? kids(nodesNode, 'NODE').map(parseNode) : [];
    const byId = {}; list.forEach((n) => { byId[n.id] = n; });
    // order: breadth first from the start nodes along the connectors; unreachable nodes come last
    const seen = new Set(), order = [], queue = list.filter((n) => n.start).map((n) => n.id);
    while (queue.length) { const id = queue.shift(); if (seen.has(id) || !byId[id]) continue; seen.add(id); order.push(byId[id]); (byId[id].next || []).forEach((x) => queue.push(x)); }
    list.forEach((n) => { if (!seen.has(n.id)) order.push(n); });
    const sit = kid(m, 'SITUATION');
    const roster = sit && kid(sit, 'ROSTER') ? kids(kid(sit, 'ROSTER'), 'KERBAL').map((k) => ({ name: val(k, 'name'), trait: val(k, 'trait') })) : [];
    const vessels = order.filter((n) => n.vessel).map((n) => n.vessel);
    const score = list.reduce((s, n) => s + n.score, 0);
    return { byId: byId, id: val(m, 'id'), name: val(m, 'idName'), title: text(m, 'title') || val(m, 'idName'), briefing: text(m, 'briefing'), author: val(m, 'author'), difficulty: val(m, 'difficulty'), order: num(val(m, 'order')),
      start: sit ? { type: val(sit, 'startType'), ut: num(val(sit, 'startUT')) || 0, instructor: val(sit, 'instructorName') } : null, roster: roster, nodes: order, vessels: vessels, score: score,
      objectives: order.filter((n) => n.objective || n.tests.some((t) => t.module !== 'TestTimeSinceNode' && t.module !== 'TestEmptyTrue') && n.category !== 'Utility'),
      counts: order.reduce((c, n) => { c[n.category] = (c[n.category] || 0) + 1; return c; }, {}) };
  }

  /** Check a craft summary against a vessel's rules and parts list. craft: { parts, mass, cost, stages, crew, resources, partNames: [ids] }. Returns [{rule, ok, have}]. */
  function checkCraft(vessel, craft) {
    const out = [];
    for (const r of vessel.rules) { const c = r.check(craft); if (c) out.push({ rule: r.text, ok: c.ok, have: String(c.have) }); }
    if (craft.partNames) {
      const names = new Set(craft.partNames.map((x) => String(x).replace(/\./g, '_')));
      for (const rp of vessel.requiredParts) out.push({ rule: 'Needs part ' + rp, ok: names.has(String(rp).replace(/\./g, '_')), have: names.has(String(rp).replace(/\./g, '_')) ? 'present' : 'missing' });
      if (vessel.availableParts.length && /availableParts/.test(vessel.filter || '')) {
        const allowed = new Set(vessel.availableParts.map((x) => String(x).replace(/\./g, '_')));
        const bad = Array.from(names).filter((x) => !allowed.has(x));
        out.push({ rule: 'Only the allowed parts (' + vessel.availableParts.length + ' listed)', ok: bad.length === 0, have: bad.length ? 'not allowed: ' + bad.join(', ') : 'all allowed' });
      }
    }
    return out;
  }

  // ---- walking through a mission ------------------------------------------------------------------------------------------------
  // The game's runtime (Expansions.Missions.Mission.UpdateMission, MENode.RunTests, TestGroup.Test; docs/RESEARCH.md section 12): a mission has ONE active node. Each update the
  // connected nodes (TONODEIDS) are tried in order: a node passes when any one of its test groups passes (OR), a group when all its tests pass (AND), and an empty group passes
  // at once; a node with no test group at all never passes. The first that passes becomes the active node (its actions run: score, dialogs, spawning a vessel). The nodes docked
  // on the new active node (DOCKEDNODEIDS) are then looked at: one with tests that pass takes over as the active node, one without tests is simply activated. An end node ends the
  // mission: success when its end option is Success. The tests themselves need the flight, so here YOU say which are met: the set `met` holds keys "<nodeId>|<group>|<test>".
  const key = (id, g, t) => id + '|' + g + '|' + t;
  function passes(node, met) {
    if (!node.groups.length) return false;
    return node.groups.some((g, gi) => g.every((t, ti) => met.has(key(node.id, gi, ti))));
  }
  function activate(m, state, id, why) {
    const n = m.byId[id];
    state.active = id;
    state.visited.push(id);
    let note = '';
    for (const a of n.actions) { if (a.module === 'ActionMissionScore') continue; if (a.message) note += (note ? ' ' : '') + a.message.replace(/<br\s*\/?>/gi, ' '); else if (a.module !== 'ActionModifierScore') note += (note ? '; ' : '') + a.text; }
    state.score += n.score || 0;
    state.log.push({ id: id, title: n.title || '(untitled)', score: n.score || 0, note: note, why: why });
    if (n.end) state.done = { success: /^success$/i.test(n.outcome || ''), node: id };
  }
  // nodes docked on the active node: one with no tests is activated along with it; one with tests takes over as the active node when they pass (the game checks them
  // after a switch; here they are looked at on every update, which is how a "crash ends the mission" watcher has to work. My reading, not verified against a run in the game).
  function dock(m, st, met) {
    let moved = false;
    for (let k = 0; k < 20 && !st.done; k++) {
      const cur = m.byId[st.active];
      let hop = false;
      for (const id of cur.docked || []) {
        const n = m.byId[id];
        if (!n) continue;
        if (n.groups.some((g) => g.length)) { if (passes(n, met)) { activate(m, st, id, 'a docked node whose tests are met'); moved = hop = true; break; } }
        else if (!st.log.some((l) => l.id === id)) st.log.push({ id: id, title: n.title || '(untitled)', score: n.score || 0, note: n.actions.map((x) => x.message || x.text).join('; '), why: 'docked, activated with the node' });
      }
      if (!hop) break;
    }
    return moved;
  }
  /** Begin a walk through a parsed mission: the start node is active. */
  function start(m) {
    const st = { active: null, visited: [], log: [], score: 0, done: null };
    const s = m.nodes.find((n) => n.start) || m.nodes[0];
    if (!s) return st;
    activate(m, st, s.id, 'start');
    dock(m, st, new Set());
    return st;
  }
  /** One update with the tests the player has ticked (met): the first connected node that passes becomes active; docked nodes are looked at after. Returns true if the active node changed. */
  function advance(m, st, met) {
    if (st.done || !st.active) return false;
    const a = m.byId[st.active];
    let moved = false;
    for (const id of a.next || []) {
      const n = m.byId[id];
      if (n && passes(n, met)) { activate(m, st, id, 'its tests are met'); moved = true; break; }
    }
    if (!st.done && dock(m, st, met)) moved = true;
    return moved;
  }
  /** Advance until nothing changes (nodes with empty test groups pass at once, as in the game's next updates); at most 200 moves. */
  function settle(m, st, met) { let k = 0; while (k++ < 200 && advance(m, st, met)); return st; }
  /** What stands in the way: the connected nodes of the active node, each with its test groups and which tests are ticked. */
  function pending(m, st, met) {
    if (!st.active || st.done) return [];
    const a = m.byId[st.active];
    const view = (id, docked) => { const n = m.byId[id]; return n ? { id: id, title: n.title || '(untitled)', docked: docked, groups: n.groups.map((g, gi) => g.map((t, ti) => ({ key: key(id, gi, ti), text: t.text, met: met.has(key(id, gi, ti)) }))), passes: passes(n, met), end: n.end } : null; };
    return (a.next || []).map((id) => view(id, false)).concat((a.docked || []).filter((id) => { const n = m.byId[id]; return n && n.groups.some((g) => g.length); }).map((id) => view(id, true))).filter(Boolean);
  }

  return { parse: parse, describeTest: describeTest, checkCraft: checkCraft, restriction: restriction, start: start, advance: advance, settle: settle, pending: pending, passes: passes, key: key };
});
