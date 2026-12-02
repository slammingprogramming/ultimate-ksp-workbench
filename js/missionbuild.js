// SPDX-License-Identifier: AGPL-3.0-or-later
/* Mission builder (KSPMissionBuild): writes a Making History `persistent.mission` from a list of steps. Pure logic, no DOM access.
 *
 * The file is a ConfigNode tree: a MISSION with a SITUATION (start type, crew), a NODES list of NODEs joined by TONODEIDS / FROMNODES, and FLOW, the table of every path from a node
 * to the end of the graph. This writes the same shape the 16 stock missions use (the node fields, the TESTGROUPS / ACTIONS blocks and the NODEBODY_PARAMETERS list were read off them),
 * so the file can be copied into `GameData/.../Missions/<name>/persistent.mission` or opened in the game's Mission Builder. There is NO checksum in the file; ids are plain GUIDs.
 *
 * What it can write: a chain Start -> step -> step -> ... -> End, each step one of: a dialog message, orbit (a circular orbit about a body at an altitude), reach an altitude,
 * land on a body, splash down, reach a body's sphere of influence, crew count, plant a flag, wait a time after the previous step, and a score award. Each step can also award score.
 * Not written: branching graphs (use the Mission Builder), vessels that spawn with the mission (the player builds in the VAB: `vesselID = 0` means any vessel, as the builder's
 * default), part restrictions, science and docking tests. NOT tested in the game: the format was copied from the stock files, but I could not run the game here, so load the result in
 * the Mission Builder and check it before you publish it.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./parsers.js'), require('./missionfile.js'));
  else root.KSPMissionBuild = factory(root.KSPParsers, root.KSPMissionFile);
})(typeof self !== 'undefined' ? self : this, function (Parsers, MF) {
  'use strict';

  /** Body numbers of the game (the `REF` of an orbit test): the order of the stock bodies. */
  const BODY_INDEX = { Kerbol: 0, Kerbin: 1, Mun: 2, Minmus: 3, Moho: 4, Eve: 5, Duna: 6, Ike: 7, Jool: 8, Laythe: 9, Vall: 10, Bop: 11, Tylo: 12, Gilly: 13, Pol: 14, Dres: 15, Eeloo: 16 };
  const RADII = { Kerbin: 600000, Mun: 200000, Minmus: 60000, Moho: 250000, Eve: 700000, Duna: 320000, Ike: 130000, Jool: 6000000, Laythe: 500000, Vall: 300000, Bop: 65000, Tylo: 600000, Gilly: 13000, Pol: 44000, Dres: 138000, Eeloo: 210000 };

  let counter = 0;
  /** A GUID. `rng` (a function returning 0..1) makes it reproducible, otherwise the browser's or Node's random source. */
  function guid(rng) {
    const r = rng || (() => { try { const c = (typeof crypto !== 'undefined' && crypto.getRandomValues) ? crypto : require('crypto').webcrypto; return c.getRandomValues(new Uint32Array(1))[0] / 4294967296; } catch (e) { return Math.random(); } });
    const hex = (n) => { let s = ''; for (let i = 0; i < n; i++) s += Math.floor(r() * 16).toString(16); return s; };
    counter++;
    return hex(8) + '-' + hex(4) + '-4' + hex(3) + '-' + '89ab'[Math.floor(r() * 4)] + hex(3) + '-' + hex(12);
  }

  const N = (name, vals, children) => ({ name: name, vals: (vals || []).map((v) => [v[0], String(v[1]), v[2] || '']), children: children || [] });
  const V = (k, v) => [k, v];

  /** ConfigNode text of a node tree (tab indented, like the game writes it). `root` is a node from parseConfig or from this module. */
  function serialize(n, ind) {
    ind = ind || 0;
    const t = '\t'.repeat(ind);
    let s = t + n.name + '\n' + t + '{\n';
    for (const v of n.vals) s += t + '\t' + v[0] + ' = ' + v[1] + (v[2] ? ' //' + v[2] : '') + '\n';
    for (const c of n.children) s += serialize(c, ind + 1);
    return s + t + '}\n';
  }

  // ---- steps ---------------------------------------------------------------------------------------------------------------------
  const mods = {
    dialog: (p) => ({ kind: 'action', node: { source: 'DialogMessage', icon: 'dialog-message', color: '#E19D31', desc: 'Display an on-screen message' },
      mod: N('ACTIONMODULE', [V('name', 'ActionDialogMessage'), V('title', 'Display Dialog Action'), V('parametersDisplayedInSAP', 'messageHeading'), V('parametersDisplayedInSAP', 'message'), V('parametersDisplayedInSAP', 'instructorName'),
        V('restartOnSceneLoad', 'False'), V('isRunning', 'False'), V('messageHeading', p.heading || 'Message'), V('message', (p.message || '').replace(/\n/g, '\\n')), V('instructorName', p.instructor || 'Instructor_Gene'), V('textAreaSize', 150), V('pauseMission', p.pause === true ? 'True' : 'False'),
        V('screenArea', 'Center'), V('autoClose', 'False'), V('autoCloseTimeOut', 20), V('isBriefingMessage', 'False'), V('autoGrowDialogHeight', 'False')]), params: ['messageHeading', 'message', 'instructorName'] }),
    orbit: (p) => {
      const R = RADII[p.body || 'Kerbin'] || 600000, a = R + (p.altitude === undefined ? 100000 : p.altitude), ecc = p.eccentricity || 0;
      return { kind: 'test', node: { source: 'Orbit', icon: 'orbit', color: '#3475F0', desc: 'Check selected parameters of a vessel orbit' },
        mod: N('TESTMODULE', [V('name', 'TestOrbit'), V('title', 'Orbit'), V('parametersDisplayedInSAP', 'testComparison'), V('parametersDisplayedInSAP', 'missionOrbit'), V('vesselID', 0), V('orbitAccuracy', p.accuracy || 90), V('stabilizationTime', 5), V('underThrust', 'False')],
          [N('ORBIT', [V('SMA', a), V('ECC', ecc), V('INC', p.inclination === undefined ? 0.0001 : p.inclination), V('LPE', 0), V('LAN', 0), V('MNA', 0), V('EPH', 0), V('REF', BODY_INDEX[p.body || 'Kerbin'] === undefined ? 1 : BODY_INDEX[p.body || 'Kerbin']), V('editorRotation', 0)])]), params: ['testComparison', 'missionOrbit'] };
    },
    altitude: (p) => ({ kind: 'test', node: { source: 'VesselAltitudeGoal', icon: 'altitude', color: '#3475F0', desc: 'Check the altitude of a vessel' },
      mod: N('TESTMODULE', [V('name', 'TestVesselAltitude'), V('title', 'Test Altitude'), V('parametersDisplayedInSAP', 'altitude'), V('parametersDisplayedInSAP', 'useRadarAltimiter'), V('parametersDisplayedInSAP', 'vesselID'), V('vesselID', 0), V('altitude', p.altitude === undefined ? 10000 : p.altitude), V('useRadarAltimiter', p.radar ? 'True' : 'False'), V('comparisonOperator', p.below ? 'LessThan' : 'GreaterThan')]), params: ['altitude', 'useRadarAltimiter', 'vesselID'] }),
    landed: (p) => ({ kind: 'test', node: { source: 'Landed', icon: 'vessel-landed', color: '#3475F0', desc: 'Check that a vessel has landed' }, mod: situation('TestVesselSituationLanded', 'Landed Vessel', p), params: ['locationSituation', 'vesselID'] }),
    splashed: (p) => ({ kind: 'test', node: { source: 'SplashDown', icon: 'vessel-splashed', color: '#3475F0', desc: 'Check that a vessel has splashed down' }, mod: situation('TestVesselSituationSplashed', 'Splashed Vessel', p), params: ['locationSituation', 'vesselID'] }),
    soi: (p) => ({ kind: 'test', node: { source: 'ReachSOI', icon: 'soi-reached', color: '#3475F0', desc: 'Check that a vessel has reached the sphere of influence of a body' },
      mod: N('TESTMODULE', [V('name', 'TestSOIReached'), V('title', 'SOI Reached'), V('parametersDisplayedInSAP', 'vesselID'), V('parametersDisplayedInSAP', 'body'), V('vesselID', 0), V('bodyName', p.body || 'Mun')]), params: ['vesselID', 'body'] }),
    crew: (p) => ({ kind: 'test', node: { source: 'VeselCrewCount', icon: 'crew', color: '#3475F0', desc: 'Check the number of crew aboard' },
      mod: N('TESTMODULE', [V('name', 'TestVesselCrewCount'), V('title', 'Crew Count'), V('parametersDisplayedInSAP', 'crewAmount'), V('parametersDisplayedInSAP', 'crewType'), V('parametersDisplayedInSAP', 'comparisonOperator'), V('parametersDisplayedInSAP', 'vesselID'),
        V('vesselID', 0), V('crewAmount', p.count === undefined ? 1 : p.count), V('traitName', 'Any Role'), V('comparisonOperator', p.op || 'GreaterThan')]), params: ['crewAmount', 'crewType', 'comparisonOperator', 'vesselID'] }),
    flag: (p) => ({ kind: 'test', node: { source: 'PlantFlag', icon: 'flag', color: '#3475F0', desc: 'Check that a flag has been planted' },
      mod: N('TESTMODULE', [V('name', 'TestPlantFlag'), V('title', 'Plant Flag'), V('parametersDisplayedInSAP', 'situation'), V('locationChoice', 'bodyData'), V('eventFound', 'False')], bodyData(p.body || 'Mun')), params: ['situation'] }),
    wait: (p, prevId) => ({ kind: 'test', node: { source: 'TestTimeSinceNode', icon: 'time', color: '#B9B9B9', desc: 'Wait a time after another node' },
      mod: N('TESTMODULE', [V('name', 'TestTimeSinceNode'), V('title', 'Time Since Node'), V('parametersDisplayedInSAP', 'time'), V('parametersDisplayedInSAP', 'nodeID'), V('nodeID', prevId || ''), V('time', p.seconds === undefined ? 10 : p.seconds), V('comparisonOperator', 'GreaterThan')]), params: ['time', 'nodeID'] }),
    score: (p) => ({ kind: 'action', node: { source: 'MissionScore', icon: 'score', color: '#E19D31', desc: 'Change the mission score' },
      mod: N('ACTIONMODULE', [V('name', 'ActionMissionScore'), V('title', 'Change Score'), V('parametersDisplayedInSAP', 'score'), V('restartOnSceneLoad', 'False'), V('isRunning', 'False')],
        [N('SCOREMODULES', [], [N('SCOREMODULE', [V('name', 'ScoreModule_Completion'), V('id', Math.floor(1000 + Math.random() * 8000)), V('bonusScore', p.points === undefined ? 1000 : p.points)])])]), params: ['score'] }),
  };
  function bodyData(b) { return [N('BODYDATA', [V('bodyName', b)]), N('BIOMEDATA', [V('bodyName', 'Kerbin')]), N('GROUNDAREA', [V('bodyName', 'Kerbin'), V('lat', 0), V('lon', 0), V('alt', 0), V('radius', 150000)])]; }
  function situation(name, title, p) {
    return N('TESTMODULE', [V('name', name), V('title', title), V('parametersDisplayedInSAP', 'locationSituation'), V('parametersDisplayedInSAP', 'vesselID'), V('vesselID', 0), V('stabilizationTime', 1), V('locationChoice', 'bodyData'), V('surfaceVelocity', 0.10000000149011612), V('ignoreSurfaceVelocity', 'False')], bodyData(p.body || 'Mun'));
  }

  /** The step kinds with the parameters each takes (for a form): { kind: { label, params: [{ key, label, type, default }] } }. */
  const KINDS = {
    dialog: { label: 'Dialog message', params: [{ key: 'heading', label: 'Heading', type: 'text', def: 'Mission update' }, { key: 'message', label: 'Message', type: 'text', def: '' }, { key: 'pause', label: 'Pause the mission', type: 'bool', def: false }] },
    orbit: { label: 'Reach an orbit', params: [{ key: 'body', label: 'Body', type: 'body', def: 'Kerbin' }, { key: 'altitude', label: 'Altitude m', type: 'number', def: 100000 }, { key: 'eccentricity', label: 'Eccentricity', type: 'number', def: 0 }, { key: 'accuracy', label: 'Match %', type: 'number', def: 90 }] },
    altitude: { label: 'Reach an altitude', params: [{ key: 'altitude', label: 'Altitude m', type: 'number', def: 10000 }, { key: 'radar', label: 'Above the ground (radar)', type: 'bool', def: false }, { key: 'below', label: 'Stay below it instead', type: 'bool', def: false }] },
    landed: { label: 'Land on a body', params: [{ key: 'body', label: 'Body', type: 'body', def: 'Mun' }] },
    splashed: { label: 'Splash down', params: [{ key: 'body', label: 'Body', type: 'body', def: 'Kerbin' }] },
    soi: { label: 'Reach a body\'s sphere of influence', params: [{ key: 'body', label: 'Body', type: 'body', def: 'Mun' }] },
    crew: { label: 'Crew aboard', params: [{ key: 'count', label: 'Crew', type: 'number', def: 1 }, { key: 'op', label: 'Test', type: 'op', def: 'GreaterThan' }] },
    flag: { label: 'Plant a flag', params: [{ key: 'body', label: 'Body', type: 'body', def: 'Mun' }] },
    wait: { label: 'Wait after the previous step', params: [{ key: 'seconds', label: 'Seconds', type: 'number', def: 10 }] },
    score: { label: 'Award score', params: [{ key: 'points', label: 'Points', type: 'number', def: 1000 }] },
  };

  const nodeFields = (id, title, desc, o) => [V('title', title), V('id', id), V('description', desc || ''), ...(o.category ? [V('category', o.category)] : []), V('showScreenMessage', 'False'), V('msgTime', 5), V('editorPosition', o.x + ',' + o.y),
    V('isStartNode', o.start ? 'True' : 'False'), V('isEndNode', o.end ? 'True' : 'False'), V('message', o.message || ''), V('isObjective', o.objective ? 'True' : 'False'), V('isCatchAll', 'False'), V('isEvent', 'False'), V('activateOnceOnly', 'True'),
    V('activatedUT', 0), V('isLogicNode', 'False'), V('basicNodeSource', o.source || ''), V('basicNodeIconURL', o.icon || ''), V('nodeColor', o.color || '#37CA37'), V('missionEndOptions', o.fail ? 'Fail' : 'Success')];

  /**
   * Build the mission file. spec: { name (the folder and idName), title, briefing, author, difficulty ('Beginner' | 'Intermediate' | 'Advanced'), seed, startType ('VAB' | 'SPH'),
   * crew: [{ name, trait }], bronze, silver, gold (score thresholds), steps: [{ kind, title, description, ...params, points (score awarded when this step passes) }] }.
   * Returns { text, ids: [node ids in order], mission (the node tree), flow }. `rng` (opt) makes the GUIDs reproducible.
   */
  function build(spec, rng) {
    const id = () => guid(rng);
    const steps = (spec.steps || []).slice();
    const nodes = [], order = [];
    const mkNode = (title, desc, o, extra) => {
      const nid = id();
      const n = N('NODE', nodeFields(nid, title, desc, o), []);
      nodes.push({ id: nid, node: n, to: [], from: [] });
      return nodes[nodes.length - 1];
    };
    let x = -1900;
    const start = mkNode('Start', '', { start: true, category: 'Start', x: x, y: 0 }, null);
    let prev = start;
    const link = (a, b) => { a.to.push(b.id); b.from.push(a.id); };
    let prevObjectiveId = start.id;
    for (const s of steps) {
      const def = mods[s.kind];
      if (!def) throw new Error('Unknown step kind: ' + s.kind);
      const built = def(s, prevObjectiveId);
      x += 300;
      const n = mkNode(s.title || KINDS[s.kind].label, s.description || built.node.desc, { x: x, y: -100, objective: built.kind === 'test' && s.kind !== 'wait', source: built.node.source, icon: built.node.icon, color: built.node.color }, null);
      const grp = N('TESTGROUPS', [], [N('TESTGROUP', [V('title', '')], built.kind === 'test' ? [built.mod] : [])]);
      n.node.children.push(grp);
      if (built.kind === 'action') n.node.children.push(N('ACTIONS', [], [built.mod]));
      n.node.children.push(N('NODEBODY_PARAMETERS', [], built.params.map((p) => N('MODULE_PARAMETER', [V('module', built.mod.vals[0][1]), V('parameter', p)]))));
      link(prev, n); prev = n; prevObjectiveId = n.id;
      if (s.points && s.kind !== 'score') {
        const sc = mods.score({ points: s.points });
        x += 300;
        const sn = mkNode('Score for ' + (s.title || KINDS[s.kind].label), sc.node.desc, { x: x, y: -100, source: sc.node.source, icon: sc.node.icon, color: sc.node.color }, null);
        sn.node.children.push(N('TESTGROUPS', [], [N('TESTGROUP', [V('title', '')])]), N('ACTIONS', [], [sc.mod]), N('NODEBODY_PARAMETERS', [], [N('MODULE_PARAMETER', [V('module', 'ActionMissionScore'), V('parameter', 'score')])]));
        link(prev, sn); prev = sn;
      }
    }
    x += 300;
    const end = mkNode('Mission complete', 'Ends the mission with success', { end: true, x: x, y: 0, source: 'EmptyTrue', icon: 'empty-true', color: '#37CA37', category: 'Utility' }, null);
    end.node.children.push(N('TESTGROUPS', [], [N('TESTGROUP', [V('title', '')], [N('TESTMODULE', [V('name', 'TestEmptyTrue'), V('title', 'Always True')])])]));
    link(prev, end);
    // each node's FROMNODES / TONODEIDS go in after its fields; the tests, actions and parameters were appended in step order, so splice the links in front of them
    for (const nd of nodes) {
      const extra = [];
      if (nd.from.length) extra.push(N('FROMNODES', [], nd.from.map((f) => N('FROMNODE', [V('nodeID', f), V('connectorColor', '#FFFFFF')]))));
      if (nd.to.length) extra.push(N('TONODEIDS', nd.to.map((t) => V('nodeID', t))));
      nd.node.children = extra.concat(nd.node.children);
      order.push(nd.id);
    }
    // the flow table: for each node every path onward to a node with nothing after it
    const byId = new Map(nodes.map((q) => [q.id, q]));
    const pathsFrom = (nd) => { if (!nd.to.length) return []; const out = []; const walk = (cur, acc) => { if (!cur.to.length) { out.push(acc.slice()); return; } for (const t of cur.to) { acc.push(t); walk(byId.get(t), acc); acc.pop(); } }; walk(nd, []); return out; };
    const flow = N('FLOW', [], [N('FORWARDPATHS', [], nodes.map((nd) => N('PATHINFO', [V('startNodeId', nd.id)], pathsFrom(nd).map((p) => N('PATH', p.map((q) => V('nodeId', q)))))))]);
    const nm = spec.name || 'My mission';
    const crew = (spec.crew && spec.crew.length ? spec.crew : [{ name: 'Jebediah Kerman', trait: 'Pilot' }]).map((k) => N('KERBAL', [V('name', k.name), V('gender', 'Male'), V('type', 'Crew'), V('trait', k.trait || 'Pilot'), V('brave', 0.5), V('dumb', 0.5), V('badS', 'False'), V('veteran', 'False'), V('tour', 'False'), V('state', 'Available'),
      V('inactive', 'False'), V('inactiveTimeEnd', 0), V('gExperienced', 0), V('outDueToG', 'False'), V('ToD', 0), V('idx', -1), V('extraXP', 0), V('suit', 'Default'), V('hero', 'False')], [N('CAREER_LOG', [V('flight', 0)]), N('FLIGHT_LOG', [V('flight', 0)])]));
    const seed = spec.seed !== undefined ? spec.seed : Math.floor((rng ? rng() : Math.random()) * 2147483647);
    const score = (aw, idn, pts) => N('AWARDMODULE', [V('name', 'AwardModule_Score'), V('id', idn), V('awardID', aw), V('enabled', 'True'), V('score', pts)]);
    const mission = N('MISSION', [V('id', id()), V('idName', nm), V('title', spec.title || nm), V('briefing', (spec.briefing || '').replace(/\n/g, '\\n')), V('author', spec.author || ''), V('modsBriefing', ''), V('packName', ''), V('order', 1000), V('hardIcon', 'False'), V('difficulty', spec.difficulty || 'Beginner'),
      V('isBriefingSet', 'True'), V('seed', seed), V('flag', 'Squad/Flags/default'), V('bannerMenu', 'default.png'), V('bannerSuccess', 'success01.png'), V('bannerFail', 'fail01.png'), V('isScoreEnabled', 'True'), V('maxScore', 0), V('historyId', id()), V('activeNodeID', start.id),
      V('currentScore', 0), V('exportName', nm), V('isStarted', 'False'), V('isEnded', 'False'), V('isSuccesful', 'False'), V('briefingNodeActive', 'False'), V('cameraLockMode', 'NoChange'), V('cameraLockOptions', 'NoChange')], [
      N('SITUATION', [V('version', '1.3.1'), V('startType', spec.startType || 'VAB'), V('startVessel', 0), V('autoGenerateCrew', 'False'), V('startUT', 0), V('resourceSeed', Math.floor((rng ? rng() : Math.random()) * 2147483647)), V('showBriefing', 'False'), V('instructorName', 'Instructor_Gene')],
        [N('ROSTER', [], crew), N('PARAMETERS'), N('SAP_PARAMETERS')]),
      N('SCOREMODULES'),
      N('AWARDMODULES', [], [score('BronzeAward', 1, spec.bronze === undefined ? 1000 : spec.bronze), score('SilverAward', 2, spec.silver === undefined ? 5000 : spec.silver), score('GoldAward', 3, spec.gold === undefined ? 10000 : spec.gold)]),
      N('NODES', [], nodes.map((q) => q.node)), N('TAGS'), flow]);
    return { text: serialize(mission), ids: order, mission: mission, parsed: null };
  }

  /** Check a built file the way the Mission files tab reads it: it parses, every node can be reached from the start, and a walk-through with every test ticked reaches a success end.
   *  Returns { ok, problems, nodes, walked (titles in order) }. */
  function check(text) {
    const problems = [];
    const m = MF.parse(text);
    if (!m) return { ok: false, problems: ['Cannot be read as a mission.'], nodes: 0, walked: [] };
    const list = m.nodes, byId = m.byId;
    const start = list.find((n) => n.start);
    if (!start) problems.push('No start node.');
    const seen = new Set();
    const go = (id) => { if (!id || seen.has(id)) return; seen.add(id); const n = byId[id]; if (!n) { problems.push('A link points at a node that is not in the file: ' + id); return; } (n.next || []).forEach(go); };
    if (start) go(start.id);
    if (seen.size !== list.length) problems.push((list.length - seen.size) + ' node(s) cannot be reached from the start.');
    if (!list.some((n) => n.end)) problems.push('No end node.');
    const met = new Set();
    for (const n of list) n.groups.forEach((g, gi) => g.forEach((t, ti) => met.add(MF.key(n.id, gi, ti))));
    const st = MF.settle(m, MF.start(m), met);
    if (!st.done) problems.push('Walking through the mission with every test met does not reach an end.');
    else if (!st.done.success) problems.push('The walk-through ends in a failure node.');
    return { ok: !problems.length, problems: problems, nodes: list.length, walked: st.log.map((l) => l.title), score: st.score };
  }

  return { build: build, serialize: serialize, check: check, KINDS: KINDS, BODY_INDEX: BODY_INDEX, guid: guid };
});
