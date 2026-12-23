// SPDX-License-Identifier: AGPL-3.0-or-later
/* Builds js/flight-data.js (what the flight planner needs to fly a craft on paper) from a copy of KSP 1.12.5 that you own.
 *
 *   node scripts/build-flight-data.js "<KSP folder>"
 *
 * Numbers only, for the parts already listed in js/career-data.js:
 *   - Physics.cfg: the global lift and drag multipliers, the drag-cube curves (tip, surface, tail, Mach multiplier, Cd and its power,
 *     pseudo-Reynolds) and the lifting-surface curve sets (Default, BodyLift, ...);
 *   - PartDatabase.cfg (the game's own cache): each part's drag cubes (area, drag coefficient and depth of the six faces, centre, size);
 *   - the part files: lifting and control surfaces, air intakes, the velocity and density curves of engines, propeller blades and
 *     rotors (Breaking Ground), wheels, and the attachment node directions the drag occlusion needs.
 * How the game combines them was read from Assembly-CSharp.dll with tools/ildump (docs/RESEARCH.md, section 10). */
'use strict';
const fs = require('fs');
const path = require('path');
const { parseConfig } = require('../js/parsers.js');
const CD = require('../js/career-data.js');

const ksp = process.argv[2] || process.env.KSP_DIR;
if (!ksp || !fs.existsSync(path.join(ksp, 'Physics.cfg'))) {
  console.error('usage: node scripts/build-flight-data.js "<KSP folder>"');
  process.exit(2);
}
const known = new Set(CD.parts.map((p) => p.id));
const kv = (n, k) => { const v = n.vals.find((x) => x[0] === k); return v ? v[1] : undefined; };
const kids = (n, name) => n.children.filter((c) => c.name === name);
const kid = (n, name) => n.children.find((c) => c.name === name);
const num = (v, d) => { const x = parseFloat(v); return isFinite(x) ? x : d; };
const r6 = (x) => Math.round(x * 1e6) / 1e6;
const keysOf = (n) => (n ? n.vals.filter((v) => v[0] === 'key').map((v) => v[1].trim().split(/\s+/).map((x) => r6(+x))) : undefined);
const curve = (n, name) => keysOf(kid(n, name));

// ---- Physics.cfg --------------------------------------------------------------------------------------------------
const pt = parseConfig(fs.readFileSync(path.join(ksp, 'Physics.cfg'), 'utf8'));
const root = pt.children.length === 1 && pt.vals.length === 0 && pt.children[0].name !== 'LIFTING_SURFACE_CURVES' ? pt.children[0] : pt;
const physics = {
  dragMult: num(kv(root, 'dragMultiplier')), cubeMult: num(kv(root, 'dragCubeMultiplier')), liftMult: num(kv(root, 'liftMultiplier')),
  liftDragMult: num(kv(root, 'liftDragMultiplier')), bodyLiftMult: num(kv(root, 'bodyLiftMultiplier')),
  tip: curve(root, 'DRAG_TIP'), surface: curve(root, 'DRAG_SURFACE'), tail: curve(root, 'DRAG_TAIL'), mult: curve(root, 'DRAG_MULTIPLIER'),
  cd: curve(root, 'DRAG_CD'), cdPower: curve(root, 'DRAG_CD_POWER'), pseudoRe: curve(root, 'DRAG_PSEUDOREYNOLDS'), surfaces: {},
};
for (const s of kids(kid(root, 'LIFTING_SURFACE_CURVES'), 'LIFTING_SURFACE')) {
  physics.surfaces[kv(s, 'name')] = { lift: curve(s, 'lift'), liftMach: curve(s, 'liftMach'), drag: curve(s, 'drag'), dragMach: curve(s, 'dragMach') };
}

// the heating and cooling rules' constants (the keys the game's FlightIntegrator reads; numbers only)
physics.thermal = {};
for (const k of ['standardSpecificHeatCapacity', 'internalHeatProductionFactor', 'spaceTemperature', 'solarLuminosityAtHome', 'solarInsolationAtHome', 'radiationFactor', 'convectionFactorSplashed',
  'fullConvectionAreaMin', 'fullToCrossSectionLerpStart', 'fullToCrossSectionLerpEnd', 'newtonianTemperatureFactor', 'newtonianConvectionFactorBase', 'newtonianConvectionFactorTotal',
  'newtonianDensityExponent', 'newtonianVelocityExponent', 'newtonianMachTempLerpStartMach', 'newtonianMachTempLerpEndMach', 'newtonianMachTempLerpExponent', 'machConvectionFactor',
  'machConvectionDensityExponent', 'machConvectionVelocityExponent', 'machTemperatureScalar', 'machTemperatureVelocityExponent', 'turbulentConvectionStart', 'turbulentConvectionEnd',
  'turbulentConvectionMult', 'conductionFactor', 'skinSkinConductionFactor', 'skinInternalConductionFactor', 'shieldedConductionFactor', 'thermalConvergenceFactor']) {
  const v = num(kv(root, k)); if (v !== undefined) physics.thermal[k] = v;
}
// specific heat capacity of every resource (kJ per tonne and kelvin): what an ablator's pyrolysis carries away
const hsp = {};
(function walkRes(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walkRes(p);
    else if (/\.cfg$/.test(e.name)) {
      let t; try { t = parseConfig(fs.readFileSync(p, 'utf8')); } catch (err) { return; }
      for (const n of t.children) if (n.name === 'RESOURCE_DEFINITION' && kv(n, 'hsp') !== undefined) hsp[kv(n, 'name')] = num(kv(n, 'hsp'));
    }
  }
})(path.join(ksp, 'GameData'));
physics.thermal.hsp = hsp;

// ---- drag cubes ---------------------------------------------------------------------------------------------------
const cubes = {};
const db = parseConfig(fs.readFileSync(path.join(ksp, 'PartDatabase.cfg'), 'utf8'));
for (const p of db.children) {
  if (p.name !== 'PART') continue;
  const id = String(kv(p, 'url') || '').split('/').pop();
  const dc = kid(p, 'DRAG_CUBE');
  if (!known.has(id) || !dc) continue;
  cubes[id] = dc.vals.filter((v) => v[0] === 'cube').map((v) => {
    const parts = v[1].split(',').map((x) => x.trim());
    const name = parts[0], n = parts.slice(1).map(Number);
    return n.length === 24 ? { name: name, f: n.slice(0, 18).map(r6), c: n.slice(18, 21).map(r6), s: n.slice(21, 24).map(r6) } : null;
  }).filter(Boolean);
}

// ---- part files ---------------------------------------------------------------------------------------------------
const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p); else if (/\.cfg$/.test(e.name)) files.push(p);
  }
})(path.join(ksp, 'GameData'));


// The direction an air intake faces, in the part's own frame: the +Z of the model's `intakeTransformName` transform, turned by the rotations of the transforms
// before it in the part's .mu model file (colliders left out; the model files list a transform's ancestors before it). Stack intakes come out as +Y (the axis of the
// part), the radial ones (the air scoop, the radial ram intake) as +Z, so a side-mounted scoop is NOT pointing along the part's Y. Null when the model is not beside the cfg.
function muTransforms(buf) {
  const out = [];
  for (let i = 0; i + 60 < buf.length; i++) {
    const L = buf[i];
    if (L < 1 || L >= 48 || i + 1 + L + 40 > buf.length) continue;
    let ok = true;
    for (let k = 0; k < L; k++) { const c = buf[i + 1 + k]; if (c < 32 || c > 126) { ok = false; break; } }
    if (!ok) continue;
    const name = buf.toString('latin1', i + 1, i + 1 + L);
    if (!/^[A-Za-z_][\w .\-]*$/.test(name)) continue;
    const f = []; for (let k = 0; k < 10; k++) f.push(buf.readFloatLE(i + 1 + L + 4 * k));
    const n = Math.hypot(f[3], f[4], f[5], f[6]);
    if (!(Math.abs(n - 1) < 2e-3) || f.some((x) => !isFinite(x) || Math.abs(x) >= 1e4) || f.slice(7).some((x) => Math.abs(x) < 0.001 || Math.abs(x) > 1000)) continue;
    out.push({ name: name, q: f.slice(3, 7) });
  }
  return out;
}
const qmul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
function qrot(q, v) {
  const [x, y, z, w] = q, t = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])];
  return [v[0] + w * t[0] + (y * t[2] - z * t[1]), v[1] + w * t[1] + (z * t[0] - x * t[2]), v[2] + w * t[2] + (x * t[1] - y * t[0])];
}
function intakeAxis(cfgFile, transformName) {
  const dir = path.dirname(cfgFile);
  let mus; try { mus = fs.readdirSync(dir).filter((x) => /\.mu$/i.test(x)); } catch (e) { return null; }
  for (const m of mus) {
    const tr = muTransforms(fs.readFileSync(path.join(dir, m)));
    const k = tr.findIndex((t) => t.name === transformName);
    if (k < 0) continue;
    let q = [0, 0, 0, 1];
    for (const t of tr.slice(0, k + 1)) { if (/col/i.test(t.name)) continue; q = qmul(q, t.q); }
    const a = qrot(q, [0, 0, 1]).map((x) => Math.round(x * 1000) / 1000 + 0);
    return a;
  }
  return null;
}


/** Where a part's RCS thrusters are and which way they push, read from its model file (js/mu.js reads the hierarchy as the game's loader does): every transform named
 *  `thrusterTransformName` (ModuleRCS.FindThrusters), its position in the part frame (model units x scale x rescaleFactor) and the direction the thrust acts on the vessel,
 *  which is minus the transform's up (minus its forward with `useZaxis`: ModuleRCS.GetPotentialTorque). Returns [{ pos, dir }] or null. */
const MU = require('./mu.js');
function rcsThrusters(cfgFile, partNode, name, useZ) {
  const dir = path.dirname(cfgFile);
  let mus; try { mus = fs.readdirSync(dir).filter((x) => /\.mu$/i.test(x)); } catch (e) { return null; }
  const mesh = kv(partNode, 'mesh');
  const order = mesh ? mus.filter((x) => x.toLowerCase() === String(mesh).toLowerCase()).concat(mus.filter((x) => x.toLowerCase() !== String(mesh).toLowerCase())) : mus;
  const fac = (num(kv(partNode, 'rescaleFactor'), 1.25)) * num(kv(partNode, 'scale'), 1);
  for (const m of order) {
    let model; try { model = MU.parseMu(fs.readFileSync(path.join(dir, m))); } catch (e) { continue; }
    const hits = MU.flatten(model).filter((t) => t.name === name);
    if (!hits.length) continue;
    return hits.map((t) => {
      const up = MU.qrot(t.rot, useZ ? [0, 0, 1] : [0, 1, 0]);
      const r3 = (v, k) => v.map((x) => Math.round(x * k) / k + 0);
      return { pos: r3(t.pos.map((x) => x * fac), 10000), dir: r3(up.map((x) => -x), 1000), path: t.path };
    });
  }
  return null;
}
const parts = {};
const vec = (s) => String(s).split(',').map(Number);
const bool = (v, d) => (v === undefined ? d : /^true$/i.test(v));
for (const f of files) {
  const text = fs.readFileSync(f, 'utf8');
  if (!/^\s*PART\b/m.test(text)) continue;
  let tree;
  try { tree = parseConfig(text); } catch (e) { continue; }
  for (const n of tree.children) {
    if (n.name !== 'PART') continue;
    const id = kv(n, 'name');
    if (!known.has(id) || parts[id]) continue;
    const rec = {};
    const model = (kv(n, 'dragModelType') || 'default').toLowerCase();
    if (model !== 'default') rec.model = model;
    const maxDrag = num(kv(n, 'maximum_drag'));
    if (!cubes[id] && model !== 'none' && maxDrag) rec.maxDrag = maxDrag;
    const nodes = {};
    for (const [k, v] of n.vals) if (/^node_stack_/.test(k)) { const a = vec(v); if (a.length >= 6) nodes[k.slice(11)] = [a[3], a[4], a[5]]; }
    if (Object.keys(nodes).length) rec.nodes = nodes;
    for (const [k, key] of [['col', 'CoLOffset'], ['cop', 'CoPOffset'], ['com', 'CoMOffset']]) {
      const v = kv(n, key);
      if (v) { const a = vec(v); if (a.some((x) => x)) rec[k] = a; }
    }
    const bl = num(kv(n, 'bodyLiftMultiplier'));
    if (bl !== undefined) rec.bodyLift = bl;
    let chute = null, rw = null, lab = null, cargo = null, inv = null, sci = null; const alts = [], rcsGeo = [];
    const lifts = [], intakes = [], jets = [], rotors = [], wheels = [], docks = [], servos = [], susp = [], steer = [], brakes = [];
    for (const m of kids(n, 'MODULE')) {
      const mn = kv(m, 'name');
      if (mn === 'ModuleLiftingSurface' || mn === 'ModuleControlSurface' || mn === 'ModuleAeroSurface') {
        const l = { kind: mn === 'ModuleLiftingSurface' ? 'wing' : mn === 'ModuleControlSurface' ? 'ctrl' : 'aero', coef: num(kv(m, 'deflectionLiftCoeff'), 1.5) };
        const set = kv(m, 'liftingSurfaceCurve') || 'Default';
        if (set === 'Custom' || kid(m, 'liftCurve')) {
          l.curves = { lift: curve(m, 'liftCurve'), liftMach: curve(m, 'liftMachCurve'), drag: curve(m, 'dragCurve'), dragMach: curve(m, 'dragMachCurve') };
        } else l.set = set;
        if (bool(kv(m, 'useInternalDragModel'), false)) l.drag = 1;
        if (bool(kv(m, 'perpendicularOnly'), false)) l.perp = 1;
        if (!bool(kv(m, 'omnidirectional'), true)) l.omni = 0;
        if (!bool(kv(m, 'disableBodyLift'), true)) l.body = 1;
        if (kv(m, 'transformDir')) l.dir = kv(m, 'transformDir');
        if (kv(m, 'transformSign')) l.sign = num(kv(m, 'transformSign'), 1);
        if (kv(m, 'transformName')) l.tf = kv(m, 'transformName');
        if (bool(kv(m, 'displaceVelocity'), false)) { l.disp = 1; l.off = vec(kv(m, 'velocityOffset') || '0,0,0'); }
        if (mn === 'ModuleControlSurface') {
          l.range = num(kv(m, 'ctrlSurfaceRange'), 20); l.area = num(kv(m, 'ctrlSurfaceArea'), 1); l.auth = num(kv(m, 'authorityLimiter'), 100);
          if (bool(kv(m, 'ignorePitch'), false)) l.noPitch = 1;
          if (bool(kv(m, 'ignoreYaw'), false)) l.noYaw = 1;
          if (bool(kv(m, 'ignoreRoll'), false)) l.noRoll = 1;
        }
        lifts.push(l);
      } else if (mn === 'ModuleCargoPart') {
        // what the part weighs and costs as an item in somebody's inventory (the file says the stored name only); volume in litres
        cargo = { mass: num(kv(n, 'mass'), 0), cost: num(kv(n, 'cost'), 0), vol: num(kv(m, 'packedVolume'), 0) };
      } else if (mn === 'ModuleInventoryPart') {
        inv = { slots: num(kv(m, 'InventorySlots'), 0), vol: num(kv(m, 'packedVolumeLimit'), 0) };
      } else if (mn === 'ModuleScienceContainer') {
        // a place data can be stored (ModuleScienceContainer; defaults are its constructor's): capacity counts data entries, 0 = unlimited; the rest are rules for moving data in and out
        sci = { cap: num(kv(m, 'capacity'), 0), rep: bool(kv(m, 'allowRepeatedSubjects'), false) ? 1 : 0, eva: bool(kv(m, 'evaOnlyStorage'), true) ? 1 : 0, range: num(kv(m, 'storageRange'), 1),
          tin: bool(kv(m, 'canBeTransferredToInVessel'), false) ? 1 : 0, tout: bool(kv(m, 'canTransferInVessel'), false) ? 1 : 0, own: bool(kv(m, 'CollectOnlyOwnData'), false) ? 1 : 0 };
      } else if (mn === 'ModuleScienceLab') {
        lab = Object.assign(lab || {}, { storage: num(kv(m, 'dataStorage'), 0), crews: num(kv(m, 'crewsRequired'), 1), surface: num(kv(m, 'SurfaceBonus'), 0), context: num(kv(m, 'ContextBonus'), 0), home: num(kv(m, 'homeworldMultiplier'), 0),
          ec: num(kv(kids(m, 'RESOURCE_PROCESS').find((x) => kv(x, 'name') === 'ElectricCharge') || { vals: [] }, 'amount'), 0) });
      } else if (mn === 'ModuleScienceConverter') {
        lab = Object.assign(lab || {}, { rate: num(kv(m, 'dataProcessingMultiplier'), 1), scientist: num(kv(m, 'scientistBonus'), 0), time: num(kv(m, 'researchTime'), 0), mult: num(kv(m, 'scienceMultiplier'), 1), cap: num(kv(m, 'scienceCap'), 0), power: num(kv(m, 'powerRequirement'), 0) });
      } else if (mn === 'ModuleAlternator') {
        // charge per second at full output of the engine mode (or rotor) it is tied to; the game scales it by the engine's normalised output (throttle)
        const r = kids(m, 'RESOURCE').find((x) => kv(x, 'name') === 'ElectricCharge');
        if (r) alts.push({ mode: kv(m, 'engineName') || '', rate: num(kv(r, 'rate'), 0), rotor: bool(kv(m, 'roboticRotorMode'), false) ? 1 : undefined });
      } else if (mn === 'ModuleRCS' || mn === 'ModuleRCSFX') {
        const flag = (k) => (bool(kv(m, k), true) ? 1 : 0);
        const th = rcsThrusters(f, n, kv(m, 'thrusterTransformName') || 'RCSthruster', bool(kv(m, 'useZaxis'), false));
        if (th) {
          // part variants switch game objects on and off (the RCS block's angled and orthogonal horns): a thruster counts when no object on its path is switched off; the first variant is the default
          const pv = kids(n, 'MODULE').find((q) => kv(q, 'name') === 'ModulePartVariants'), vs = pv ? kids(pv, 'VARIANT') : [], variants = {};
          for (const v of vs) {
            const go = kid(v, 'GAMEOBJECTS'), off = new Set(go ? go.vals.filter((e) => /^false$/i.test(e[1])).map((e) => e[0]) : []);
            variants[kv(v, 'name')] = th.map((t, k) => (t.path.split('/').some((seg) => off.has(seg)) ? -1 : k)).filter((k) => k >= 0);
          }
          const first = pv ? (kv(pv, 'baseVariant') || (vs.length ? kv(vs[0], 'name') : null)) : null;
          const g = { power: num(kv(m, 'thrusterPower'), 1), thrusters: th.map((t) => ({ pos: t.pos, dir: t.dir })), pitch: flag('enablePitch'), yaw: flag('enableYaw'), roll: flag('enableRoll'), x: flag('enableX'), y: flag('enableY'), z: flag('enableZ'), shielded: bool(kv(m, 'shieldedCanThrust'), false) ? 1 : undefined };
          if (first && Object.keys(variants).length) { g.base = first; g.variants = variants; }
          rcsGeo.push(g);
        }
      } else if (mn === 'ModuleReactionWheel') {
        // torque in kN m about each axis and the charge it draws at full use; a part with several wheels adds them
        const ec = kids(m, 'RESOURCE').filter((r) => kv(r, 'name') === 'ElectricCharge').map((r) => num(kv(r, 'rate'), 0))[0] || 0;
        rw = rw || { pitch: 0, yaw: 0, roll: 0, ec: 0 };
        rw.pitch += num(kv(m, 'PitchTorque'), 0); rw.yaw += num(kv(m, 'YawTorque'), 0); rw.roll += num(kv(m, 'RollTorque'), 0); rw.ec += ec;
      } else if (mn === 'ModuleParachute') {
        // the opening sequence (ModuleParachute.FixedUpdate): armed -> semi-deployed once the static pressure (atm) passes minAirPressureToOpen, -> fully deployed below deployAltitude
        // (above sea level, or ground within that distance below); the animations last 1 / speed seconds and the drag follows (progress ^ deploymentCurve) between the drag cubes
        chute = { open: num(kv(m, 'minAirPressureToOpen'), 0.01), alt: num(kv(m, 'deployAltitude'), 500), semi: num(kv(m, 'semiDeploymentSpeed'), 1), full: num(kv(m, 'deploymentSpeed'), 1), curve: num(kv(m, 'deploymentCurve'), 2.5),
          maxTemp: num(kv(m, 'chuteMaxTemp'), 600), cut: num(kv(m, 'autoCutSpeed'), 0.5) };
        for (const [k, f] of [['tma', 'chuteThermalMassPerArea'], ['safe', 'safeMult'], ['risky', 'secondsForRisky']]) if (kv(m, f) !== undefined) chute[k] = num(kv(m, f));
      } else if (mn === 'ModuleResourceIntake') {
        intakes.push({ res: kv(m, 'resourceName') || 'IntakeAir', area: num(kv(m, 'area'), 0.01), speed: num(kv(m, 'intakeSpeed'), 30), scalar: num(kv(m, 'unitScalar'), 0.4),
          mach: curve(m, 'machCurve'), oxygen: bool(kv(m, 'checkForOxygen'), true), water: bool(kv(m, 'underwaterOnly'), false) ? 1 : undefined });
        const ax = intakeAxis(f, kv(m, 'intakeTransformName') || 'Intake');
        if (ax && !(Math.abs(ax[1] - 1) < 0.01)) intakes[intakes.length - 1].axis = ax;      // only stored when it is not the part's +Y
      } else if (mn === 'ModuleEngines' || mn === 'ModuleEnginesFX') {
        jets.push({ id: kv(m, 'engineID') || 'Default', vel: bool(kv(m, 'useVelCurve'), false) ? curve(m, 'velCurve') : undefined, atm: bool(kv(m, 'useAtmCurve'), false) ? curve(m, 'atmCurve') : undefined,
          flow: bool(kv(m, 'atmChangeFlow'), false) ? 1 : 0, isp: curve(m, 'atmosphereCurve'), flameout: num(kv(m, 'flameoutBar'), 0.1), machLimit: num(kv(m, 'machLimit')),
          ignore: kids(m, 'PROPELLANT').filter((q) => bool(kv(q, 'ignoreForIsp'), false)).map((q) => kv(q, 'name')), spool: num(kv(m, 'engineAccelerationSpeed')) });
      } else if (mn === 'ModuleRoboticServoRotor') {
        const input = (c) => ({ res: kv(c, 'name'), rate: num(kv(c, 'rate'), 0) });
        rotors.push({ motor: num(kv(m, 'maxMotorOutput')), rpm: num(kv(m, 'rpmLimit')), eff: num(kv(m, 'efficiency')), base: num(kv(m, 'baseResourceConsumptionRate')), axis: kv(m, 'mainAxis') || 'Y',
          ref: num(kv(m, 'referenceConsumptionVelocity')), use: kids(m, 'RESOURCE').map(input), tv: (kv(m, 'traverseVelocityLimits') || '').split(',').map(Number).filter((x) => isFinite(x)), spool: num(kv(m, 'rotorSpoolTime')), top: kv(m, 'servoTransformName') });
      } else if (mn === 'ModuleWheelMotor' || mn === 'ModuleWheelMotorSteering') {
        // torqueCurve: motor torque (kN m) against the speed of the rim (m/s); lines can carry a trailing "//" alternative that the game ignores
        const tq = kid(m, 'torqueCurve');
        const tcurve = tq ? tq.vals.filter((v) => v[0] === 'key').map((v) => v[1].split('//')[0].trim().split(/\s+/).map((x) => r6(+x)).slice(0, 2)).filter((k) => k.length === 2 && k.every(isFinite)) : undefined;
        wheels.push({ kind: 'motor', drive: num(kv(m, 'wheelSpeedMax')), torque: tcurve && tcurve.length ? tcurve : undefined, resp: num(kv(m, 'driveResponse')), ec: (kids(m, 'INPUT_RESOURCE').concat(kids(m, 'RESOURCE')).map((c) => num(kv(c, 'rate') !== undefined ? kv(c, 'rate') : kv(c, 'Ratio'), 0))[0]) });
      } else if (mn === 'ModuleDockingNode') {
        // only what the file sets; the game's defaults (ModuleDockingNode constructor) live in js/docking.js
        const d = { type: kv(m, 'nodeType') || 'size1', ref: kv(m, 'referenceAttachNode') || undefined, ctl: kv(m, 'controlTransformName') || undefined };
        for (const k of ['acquireRange', 'acquireMinFwdDot', 'acquireMinRollDot', 'acquireForce', 'acquireTorque', 'acquireTorqueRoll', 'acquireForceTweak', 'captureRange', 'captureMinFwdDot', 'captureMinRollDot', 'captureMaxRvel', 'undockEjectionForce', 'minDistanceToReEngage']) if (kv(m, k) !== undefined) d[k] = num(kv(m, k));
        if (kv(m, 'gendered') !== undefined) d.gendered = bool(kv(m, 'gendered'), false) ? 1 : 0;
        if (kv(m, 'snapRotation') !== undefined) d.snap = bool(kv(m, 'snapRotation'), false) ? 1 : 0;
        if (kv(m, 'canRotate') !== undefined) d.rotate = bool(kv(m, 'canRotate'), false) ? 1 : 0;
        if (kv(m, 'maxMotorOutput') !== undefined) d.motor = num(kv(m, 'maxMotorOutput'));
        docks.push(d);
      } else if (mn === 'ModuleGrappleNode') {
        // the claw: it captures anything inside captureRange (m) that it faces within captureMinFwdDot and that moves slower than captureMaxRvel (m/s); the node type is only a label here
        const d = { type: kv(m, 'nodeType') || 'size1', grapple: 1 };
        for (const k of ['captureRange', 'captureMinFwdDot', 'captureMaxRvel']) if (kv(m, k) !== undefined) d[k] = num(kv(m, k));
        docks.push(d);
      } else if (mn === 'ModuleRoboticServoHinge' || mn === 'ModuleRoboticServoPiston' || mn === 'ModuleRoboticRotationServo') {
        const two = (k) => (kv(m, k) || '').split(',').map(Number).filter((x) => isFinite(x));
        servos.push({ kind: mn === 'ModuleRoboticServoHinge' ? 'hinge' : mn === 'ModuleRoboticServoPiston' ? 'piston' : 'rotation', motor: num(kv(m, 'maxMotorOutput')), tv: two('traverseVelocityLimits'),
          hard: two('hardMinMaxLimits'), soft: two('softMinMaxAngles').length ? two('softMinMaxAngles') : two('softMinMaxExtension'), eff: num(kv(m, 'efficiency'), 0.75), base: num(kv(m, 'baseResourceConsumptionRate')),
          ref: num(kv(m, 'referenceConsumptionVelocity')), perKN: num(kv(m, 'motorizedMassPerKN')), servoMass: num(kv(m, 'servoMass')), cmScale: num(kv(m, 'connectedMassScale')), axis: kv(m, 'mainAxis') || undefined, top: kv(m, 'servoAttachNodes') || undefined });
      } else if (mn === 'ModuleWheelSuspension') {
        susp.push({ dist: num(kv(m, 'suspensionDistance')), offset: num(kv(m, 'suspensionOffset')), spring: num(kv(m, 'springRatio')), damper: num(kv(m, 'damperRatio')), target: num(kv(m, 'targetPosition')), maxTravel: num(kv(m, 'suspensionDistance')),
          maxLoad: num(kv(m, 'maximumLoad')), boost: num(kv(m, 'boostRatio')), distributed: /true/i.test(kv(m, 'useDistributedMass') || '') || undefined });
      } else if (mn === 'ModuleWheelSteering') {
        // steeringRange: the most the wheel turns (deg); steeringMaxAngleCurve: the share of that allowed at a speed (m/s) when autoSteeringAdjust is on; the key lines can carry tangents
        const curveOf = (name) => { const c = kid(m, name); return c ? c.vals.filter((v) => v[0] === 'key').map((v) => v[1].split('//')[0].trim().split(/\s+/).map((x) => r6(+x)).slice(0, 2)).filter((k) => k.length === 2 && k.every(isFinite)) : undefined; };
        steer.push({ range: num(kv(m, 'steeringRange')), response: num(kv(m, 'steeringResponse')), auto: !/false/i.test(kv(m, 'autoSteeringAdjust') || 'true'), maxAngle: curveOf('steeringMaxAngleCurve'), curve: curveOf('steeringCurve') });
      } else if (mn === 'ModuleWheelBrakes') {
        brakes.push({ torque: num(kv(m, 'maxBrakeTorque')), response: num(kv(m, 'brakeResponse')) });
      } else if (mn === 'ModuleWheelBase') {
        wheels.push({ kind: 'base', radius: num(kv(m, 'radius')), mass: num(kv(m, 'mass')), friction: num(kv(m, 'frictionModel')), grip: num(kv(m, 'gripMult')), peak: num(kv(m, 'frictionPeak')), limit: num(kv(m, 'frictionLimit')), adherent: num(kv(m, 'frictionAdherent')), peakStart: num(kv(m, 'peakStart')), limitStart: num(kv(m, 'limitStart')), type: kv(m, 'wheelType') });
      }
    }
    // heating: the part's own temperature limits and thermal constants (only what the file sets; the module applies the game's defaults) and its ablator
    const th = {};
    for (const [k, key] of [['maxTemp', 'maxTemp'], ['skinMaxTemp', 'skinMaxTemp'], ['emissive', 'emissiveConstant'], ['absorptive', 'absorptiveConstant'], ['tmm', 'thermalMassModifier'],
      ['skinMass', 'skinMassPerArea'], ['skinTmm', 'skinThermalMassModifier'], ['cond', 'heatConductivity'], ['convConst', 'heatConvectiveConstant'], ['skinIntMult', 'skinInternalConductionMult'], ['skinSkinMult', 'skinSkinConductionMult']]) {
      const v = num(kv(n, key)); if (v !== undefined) th[k] = v;
    }
    const ab = kids(n, 'MODULE').find((m) => kv(m, 'name') === 'ModuleAblator');
    if (ab) {
      th.ablator = { res: kv(ab, 'ablativeResource'), lossExp: num(kv(ab, 'lossExp')), lossConst: num(kv(ab, 'lossConst')), pyro: num(kv(ab, 'pyrolysisLossFactor')), thresh: num(kv(ab, 'ablationTempThresh')),
        reentryCond: num(kv(ab, 'reentryConductivity')) };
      if (bool(kv(ab, 'useNode'), false)) { th.ablator.node = kv(ab, 'nodeName'); }
    }
    // engines: the heat they push into their own core (ModuleEngines.ThrustUpdate): heatProduction (370 when the file does not say), the Mach above which it grows and by how much
    const eng = kids(n, 'MODULE').filter((m) => kv(m, 'name') === 'ModuleEngines' || kv(m, 'name') === 'ModuleEnginesFX').map((m) => ({ id: kv(m, 'engineID') || 'Default', prod: num(kv(m, 'heatProduction'), 370), machLimit: num(kv(m, 'machLimit'), 9999), machMult: num(kv(m, 'machHeatMult'), 0), norm: bool(kv(m, 'normalizeHeatForFlow'), false) ? 1 : 0, flow: num(kv(m, 'flowMultiplier'), 1) }));
    if (eng.length) th.engine = eng;
    if (Object.keys(th).length) rec.th = th;
    if (lifts.length) rec.lift = lifts;
    if (intakes.length) rec.intake = intakes;
    if (chute) rec.chute = chute;
    if (rw) rec.rw = rw;
    if (rcsGeo.length) rec.rcsG = rcsGeo;
    if (cargo) rec.cargo = cargo;
    if (inv) rec.inv = inv;
    if (lab) rec.lab = lab;
    if (sci) rec.sci = sci;
    if (alts.length) rec.alt = alts;
    if (jets.some((j) => j.vel || j.atm || j.flow || j.isp)) rec.eng = jets;
    if (rotors.length) rec.rotor = rotors;
    if (wheels.length) rec.wheel = wheels;
    if (docks.length) rec.dock = docks;
    if (servos.length) rec.servo = servos;
    if (susp.length) rec.susp = susp;
    if (steer.length) rec.steer = steer;
    if (brakes.length) rec.brake = brakes;
    parts[id] = rec;
  }
}
for (const id of Object.keys(cubes)) (parts[id] = parts[id] || {}).cubes = cubes[id];

const out = { game: CD.game, physics: physics, parts: parts };
const body = JSON.stringify(out);
const header = "// SPDX-License-Identifier: AGPL-3.0-or-later\n/* GENERATED by scripts/build-flight-data.js from a KSP 1.12.5 install (numbers only). Do not edit by hand. */\n(function (root, factory) {\n  if (typeof module === 'object' && module.exports) module.exports = factory();\n  else root.KSPFlightData = factory();\n})(typeof self !== 'undefined' ? self : this, function () {\n  'use strict';\n  return " + body + ";\n});\n";
fs.writeFileSync(path.join(__dirname, '..', 'js', 'flight-data.js'), header);
const noCube = [...known].filter((id) => !cubes[id] && !(parts[id] && (parts[id].model === 'none' || parts[id].maxDrag)));
console.log('parts with data: ' + Object.keys(parts).length + ', with cubes: ' + Object.keys(cubes).length + ', lifting: ' + Object.values(parts).filter((p) => p.lift).length + ', intakes: ' + Object.values(parts).filter((p) => p.intake).length +
  ', engines with curves: ' + Object.values(parts).filter((p) => p.eng).length + ', rotors: ' + Object.values(parts).filter((p) => p.rotor).length + ', wheels: ' + Object.values(parts).filter((p) => p.wheel).length + ', bytes: ' + header.length);
console.log('parts with no cube and no drag value: ' + noCube.length + (noCube.length ? ' (' + noCube.slice(0, 12).join(', ') + ')' : ''));
