# CommNet research notes (KSP 1.12.5)

Findings the workbench is built on. "Verified" means read from primary files (the game's own configs, or a mod's
current GitHub configs); "wiki" means the KSP Wiki. This project was inspired by Poodmund's *CommNet Signal
Strength Calculator & Antenna Selector* spreadsheet; no data or formulas were copied from it (section 6 explains
how each table was obtained independently).

## 1. The link maths

| Step | Formula | Source |
|---|---|---|
| Vessel power (combining) | `P = strongest × (Σpower / strongest) ^ e` | wiki |
| Average exponent `e` | power-weighted mean of each antenna's `antennaCombinableExponent` | wiki |
| Default exponent | 0.75 when the part has none. Communotron 16 = 1.0 (verified). Communotron 16-S: `antennaCombinable = False` (verified); modelled as exponent 0 | verified |
| Link range | `R = sqrt(P_a × P_b)` | wiki |
| Relative distance | `x = clamp(1 − d / R, 0, 1)` | wiki |
| Signal strength | `S = 3x² − 2x³` | wiki |
| Multi-hop path | product of every link's signal | wiki |
| Difficulty | *Range Modifier* scales every vessel; *DSN Modifier* scales the DSN | wiki, save file |

A vessel's **own** link uses all its antennas; when relaying for someone else only its relay-type antennas count.
The game prefers a direct link to the DSN whenever one exists. The maths reproduces the wiki's worked example (two
88-88 at Jool distance, DSN level 3, 73.4 Gm → 71%).

DSN: Tracking Station level 1 / 2 / 3 = 2 G / 50 G / 250 G. Extra ground stations, with the difficulty option off,
are ~36 k antennas (wiki, "circumstantial evidence").

Difficulty presets (wiki): Normal range ×1 / occlusion 0.9 vacuum, 0.75 atmosphere; Moderate ×0.8 / 1.0, 0.85; Hard
×0.65 / 1.0, 1.0. Easy has CommNet off.

## 2. How CommNet really works (read from the game's code)

The rules below were read from the 1.12.5 `Assembly-CSharp.dll` with `tools/ildump` (an IL disassembler built on
`System.Reflection.Metadata`), not guessed. Class and method names are the game's.

**Occlusion** (`CommNetBody.CreateOccluder`, `OccluderHorizonCulling.Raycast`)
* Each body's blocking radius is `Radius × scaledRadiusHorizonMultiplier (default 1.0) × (body.atmosphere ?
  occlusionMultiplierAtm : occlusionMultiplierVac)`. The atmosphere's *height* is not added.
* The test works in units of that radius with the nearer endpoint first (`A = |p1|² − 1`, `d = p2 − p1`,
  `L = −d·p1`): if the nearer endpoint is outside it is blocked when `L > A` and `L²/|d|² > A`, which is the
  ordinary segment-vs-sphere test; if it is *inside* the sphere it is blocked only when `L > 0` (looking toward the
  centre), so a node inside a (modifier > 1) sphere can still see outward. The simulator ports this exactly.
* **Kerbol blocks.** The Sun's GameObject carries a `CommNetBody` like the other 16 stock bodies. That is scene data, not
  IL, so it was read with `tools/unityscan` from the game's serialized scene files (`sharedassets*.assets`). The
  "Kerbol blocks" switch in the app is therefore only a what-if.

**Ground stations** (`CommNetHome.CreateNode`)
* With the difficulty option *Enable Extra Groundstations* **off**, only KSC exists, plus nodes flagged
  `isPermanent` (launch-site relays) when *Allow Other Launch Sites* is on. The five anomaly stations (Crater Rim,
  Nye Island, Harvester Massif, North Station One, Mesa South) are removed entirely. With the option **on**, all exist.
* A non-permanent station's rating is the DSN level (`GetDSNRange`: 2G / 50G / 250G, the wiki values); a permanent
  one uses its own fixed `antennaPower`. Read with `tools/unityscan` from the scene data and the Making History asset
  bundle: the **permanent** stations are the two Making History launch sites, *Desert* (-6.56, -143.95, altitude
  820 m) and *Larkes* (44.72, 137.03), each with `antennaPower` **40000**. **Baikerbanur is not permanent**: it is a
  normal DSN-rated station that exists only with extra ground stations (the earlier assumption was wrong).

**Links and paths** (`CommNetwork.TryConnect`, `CommLink.GetSignalStrength`, `CommRangeModel`)
* Range `= sqrt(Pa·Pb)`; normalized range `= 1 − d/sqrt(Pa·Pb)`; signal = the Bezier curve (0,0)-(1,1), i.e. 3x²−2x³;
  each antenna set has its own curve and the link uses `sqrt(curveA·curveB)` (identical here).
* A link stores three strengths: relay×relay, relay(A)×transmit(B), transmit(A)×relay(B). For a path, a link that
  touches the path's **source** may use that end's `transmit`; **every other link uses relay×relay only**. This is
  exactly the workbench's rule (own power for the source's links, relay power elsewhere).
* Paths go to the best home node by maximizing the product of the link strengths (read from the shortest-path
  search in `CommNetwork`, `UpdateShortestPath` and the cost it uses).

**A vessel's antenna powers** (`CommNetVessel.UpdateComm`)
* Antennas are split into direct+internal (D) and relay (R); only *combinable* antennas add. `relay` = max(best R,
  combined combinable R). `transmit` = if any D antenna exists: the combination of all combinable antennas (D and R)
  provided a combinable D antenna exists and it beats the best D antenna, else the best D antenna. Both are then
  multiplied by the Range Modifier. A link at the source uses the better of transmit and relay.
* `antennaCombinableExponent` defaults to 0.75, `antennaPower` to 500000 (`ModuleDataTransmitter` constructor);
  weighted exponent and `strongest × (Σ/strongest)^e` are as the wiki says. `core.antennaPowers` ports this.
* `antennaCombinable` is **not** initialised in that constructor, so it defaults to `false`: a part config that does
  not mention it is non-combinable (the importer in `js/parsers.js` follows this).

**Bodies from the game's data** (`tools/unityscan`, the `CelestialBody` prefabs)
* The gravity constant behind `geeASL` is **9.80665** (not 9.81); all 17 stock radii and orbits agree with the data.
* Each body's `initialRotation` fixes its spin phase. Kerbin's prefab period 21600 s is the *solar* day (sidereal
  21549.425 s). Tidally locked moons spin once per orbit and `initialRotation` says which side faces the parent
  (Mun 230 gives sub-Kerbin longitude 47.4°E). The table is in `js/data.js` (`rot0`) and `test/gamedata.test.js`.

**Things that turned out not to matter, or to be absent** (read from `Assembly-CSharp.dll` with `tools/ildump`)
* **Plasma blackout** (`CommNetParams.plasmaBlackout`) is a re-entry transient: `CommNetVessel.CalculatePlasmaMult`
  looks at a loaded vessel's external temperature, atmospheric density, dynamic pressure × surface speed and the angle
  to the flow, and `GetSignalStrengthModifier` scales the vessel's signal by the result. It is the only signal
  multiplier, and it is zero for orbiting and landed vessels, so it has no place in orbit or relay planning. It is
  modelled on the Reentry tab (`js/reentry.js`) with the rules as read: shock temperature = speed, blended from Mach 2 to
  Mach 5 into 21 × speed^0.75, times `ReentryHeatScale` (Easy 0.5, else 1) and the body's `shockTemperatureMultiplier`;
  plasma only above 1100 K and 5×10⁻⁵ kg/m³ with `q × v` (q = 0.0005 ρ v², kPa) between 500 and 2500; per link the angle
  term `InverseLerp(−0.866, −0.5, dot)`; and the signal factor is zero below 0.5. Air density is
  P·M / (R·T) from the temperature and pressure `FloatCurve`s of each `CelestialBody` prefab, which
  `tools/unityscan` reads (`atmospheres()`) into `Data.ATMOSPHERES` (Kerbin, Eve, Duna, Jool, Laythe). Kerbin sea level
  comes out at 1.2250 kg/m³, the textbook value. The entry itself is a point mass with a constant ballistic coefficient.
* **Perturbations:** stock KSP propagates vessels on patched conics (one two-body orbit per sphere of influence), so a
  two-body model *is* the game's model. Only the SOI hand-over needed adding (`js/trajectory.js`).
* **Extended antennas:** `ModuleDataTransmitter.CanComm` returns false for a deployable antenna that is not fully
  extended. The app has an *extended* switch per antenna entry.
* **Near Future reflectors:** `ModuleAntennaFeed.ApplyReflectorBonus` adds `AddedRange × FeedScale` to the
  antenna's power when its feed points at a deployed `ModuleDeployableReflector`. Feed scales are in `Data.FEED_SCALE`
  and reflector bonuses in `Data.REFLECTORS` (checked by `scripts/check-mod-data.js` against the mod's configs).

## 3. Bodies and orbits

Stock: elements, radius, GM, rotation and atmosphere heights from the wiki infoboxes (each body's page). Notably the
game's mean anomalies at epoch are `3.14` rad, not π. Outer Planets Mod: read from its Kopernicus configs
(`Poodmund/Outer-Planets-Mod`, `GameData/OPM/KopernicusConfigs`); GM from `geeASL × 9.81 × r²` (this reproduces the
stock GMs exactly). With OPM installed, **Eeloo is moved to orbit Sarnus** (an override, not an addition). Plock and
Karen form a SigmaBinary pair; the world models them circling their common centre.

All orbits are two-body Kepler orbits in one inertial frame (KSP has no axial tilts). Validation:

* orbital periods (Kerbin 9,203,545 s, Mun 138,984 s, Duna 17,315,400 s) and spheres of influence match the wiki;
* the closest/farthest distance between two bodies is computed from the orbit geometry and reproduces the community
  sheet's figures independently (Kerbin-Duna 6.07 / 35.38 Gm, Kerbin-Jool 51.74 / 85.81 Gm, Kerbin-Eeloo 53.18 /
  127.08 Gm);
* the Mun's spin phase is calibrated so its sub-Kerbin point is at 47°26′10″ E (community-measured), and stays there.
  Other tidally locked moons have an unknown spin phase and are flagged approximate.

The calendar is 6-hour days and 426-day years. Save vessels use body index `REF` = Kerbol 0, Kerbin 1, Mun 2, Minmus 3,
Moho 4, Eve 5, Duna 6, Ike 7, Jool 8, Laythe 9, Vall 10, Bop 11, Tylo 12, Gilly 13, Pol 14, Dres 15, Eeloo 16
(0-2 confirmed in a real save; the rest from KSP's `flightGlobalsIndex`).

Ground stations (wiki "List of bases on Kerbin"): KSC (−0.097, −74.558) and Baikerbanur, Crater Rim, Nye Island,
Harvester Massif, North Station One, Mesa South, plus Making History's Larkes (position approximate, ~10 km south of
Woomerang).

## 4. Stock antennas, verified from the game files

| Part | Type | Power | Exp. | Mass t | Cost | Tech node |
|---|---|---|---|---|---|---|
| Built-in (pods, probe cores) | Internal | 5 k | – | – | – | – |
| MPO Probe (built-in) | **Relay** | 2 G | 0.75 | – | – | – |
| Communotron 16 | Direct | 500 k | **1.0** | 0.005 | 300 | Engineering 101 |
| Communotron 16-S | Direct | 500 k | **no** | 0.015 | 300 | Engineering 101 |
| HG-5 High Gain | **Relay** | 5 M | 0.75 | 0.07 | 600 | Basic Science |
| Communotron DTS-M1 | Direct | 2 G | 0.75 | 0.05 | 900 | Precision Engineering |
| RA-2 Relay | Relay | 2 G | 0.75 | 0.15 | 1800 | Precision Engineering |
| Communotron HG-55 | Direct | 15 G | 0.75 | 0.075 | 1200 | Electronics |
| RA-15 Relay | Relay | 15 G | 0.75 | 0.3 | 2400 | Electronics |
| Communotron 88-88 | Direct | 100 G | 0.75 | 0.1 | 1500 | Automation |
| RA-100 Relay | Relay | 100 G | 0.75 | 0.65 | 3000 | Automation |

Breaking Ground (deployed science only): Experiment Control Station 500 k (exp 1); Communotron Ground HG-48 10 G.
Making History adds no comm parts. (The Reflectron KR-7 / KR-14 / GX-128 / DP-10 in some search results are
RemoteTech parts.)

## 5. Mod antennas: checked against the mods' current configs (2026-11-21)

Each mod's part configs were read from its GitHub repository and compared with the community listing that inspired
this project. Since 2026-11-21 the check is a script, `node scripts/check-mod-data.js` (also run monthly by a GitHub
workflow): it shallow-clones the repositories, parses every part with the app's own parser and compares power, type,
exponent, mass and cost. The 2026-11-21 run matched ReStock+ (4), Near Future Exploration (18), DMagic (5),
JX2Antenna (3), ProbesPlus (28 parts) and CommNet Antennas Extension (6) after adding what it found: DMagic's **Soil
Moisture Sensor is a 100G relay** (its Universal Storage twin is unresearchable and left out) and three new ProbesPlus
parts (the Landvermesser antennas). CommNet Antennas Extension patches other mods' parts through ModuleManager
(`@PART[x]:NEEDS[...]{ @MODULE[...] { @key = value } }`); the script flattens those patches into plain part configs
(`flattenPatches`) so the same parser and comparison apply.

| Mod | Result |
|---|---|
| ReStock+ | Powers, masses, costs and packet data match. Tech nodes filled in. |
| Near Future Exploration | All 18 antennas match. Tech nodes filled in. |
| JX2Antenna | All 3 match. |
| CommNet Antennas Extension | Powers match, but several packet values were stale (e.g. EXP-VR-2T interval 0.3 s / 16 EC, RA-25 3 Mit / 30 EC, "Tigger" 28 EC). It patches RemoteTech's part names. |
| **DMagic Orbital Science** | **The listing was wrong by 10×:** Oversize SIGINT is a **10 T relay** (was 1 T direct), Undersize SIGINT a **1 T relay** (was 10 G direct); exponent default 0.75 (not 0). |
| ProbesPlus | Values match, but the current pack has ~10 more antennas (Argo dishes/masts, Vorona dish, Meridiani dish, integrated antennas) and the Landvermesser (`landv`) parts, which were added to the data on 2026-11-21. |
| Vens' Stock Revamp | Obsolete: it no longer defines antennas (its HG-20 model became CAE's HG-32). Removed. |

Parts with no `antennaCombinable` key default to non-combinable (e.g. Probes Plus integrated antennas).

## 6. Independence from the spreadsheet

The spreadsheet's formulas were the same as the wiki's, which is where they are taken from here. Stock and mod antenna
values are read from the games' and mods' configs (sections 4-5). Body distances are computed from orbital geometry
(section 3) rather than copied. The remaining overlap is ideas: the antenna selector, the mod pack toggles, the
reachability matrix and the difficulty modifiers; the implementation and data are independent.

## 7. Known gaps

* Whether the game's path-finder ever prefers a relayed path over a working direct one (wiki says no).
* Spin phase and station positions for bodies and sites added by mods (the stock ones are read from the game).
* Not modelled, with reasons in section 2: plasma blackout inside the orbit/relay simulation (re-entry transient only;
  the Reentry tab models it for landings), orbital perturbations (the game has none), mods' own signal multipliers (not
  looked for in other mods' code). The entry model ignores lift and the sun/latitude temperature bias of the air.
* Planet packs: the importer was run against the real Real Solar System configs (all bodies import; Earth-sized
  keostationary height 35 793 km; planner, tracker and network work). JNSQ was run later (2026-11-23, `node scripts/check-planet-pack.js`):
  31 bodies and one patch import with no warnings, the calendar follows its 12-hour home day (43 320 s, 364-day year), two gas giants are recognised
  (Jool, Lindor), and the planner brings a far-side lander on the home world's first moon from 64% to 100% with two relays. It needed a `displayName`
  reader (the internal name differs from the shown one), a gas-giant flag from the Jool/Sarnus/Urlum/Neidon templates and a gap filler for
  template-defined bodies. The monthly workflow repeats the run; no pack file is stored in this repository. JNSQ's `AntennaRange.cfg` patch multiplies every part's
  `antennaPower` by 4 (and its upgrades) and recommends DSN modifier 4 and range modifier 1; this is not applied automatically (see settings-and-mods).
* Vessels opted in to *patched conics* follow SOI exits and encounters on a fixed conic (`js/trajectory.js`, at most
  16 legs over 25 years by default, both settings; planned burns are applied, as pulses when given a duration). Others stay on one conic about their body.
  OPM's Plock and Karen carry a `SigmaBinary` block (`primaryLocked = true`): the app treats the moon's orbit as the separation and the pair as circling its centre of mass
  (assumed from the mod's documentation, not checked in the game).
* The Finder and the Link & relay chain remain range calculators; they report the line-of-sight windows between the two
  bodies' centres but not a vessel hiding behind its own planet (use the Tracker for that).

## 8. Career and finance (read from the game, session of 2026-11-22)

Used by the Career and Missions tabs. Everything here was read from the user's own KSP 1.12.5 install: configs under
`GameData`, scene and prefab files with `tools/unityscan`, and the code of `Assembly-CSharp.dll` with `tools/ildump`.

**Facility prices** (the `UpgradeableFacility` objects in the space-centre scene files; each has three level records and the
first float of a record is its `levelCost`; record 0 is the level-1 base cost, not an upgrade). Level 2 and 3 prices:
Launch Pad, Runway, Mission Control, Astronaut Complex 75,000 and 282,000; Tracking Station, Administration 150,000 and
563,000; Vehicle Assembly Building, Spaceplane Hangar 225,000 and 845,000; Research & Development 451,000 and 1,690,000.
The Launch Pad has a second copy in a shared prefab file with 50,000 for level 2; the scene copy (75,000) is used because it is
the one the space-centre scene loads and it matches the pattern of the other buildings (flag as less certain).

**Facility effects** are methods of `GameVariables`; each compares the normalised level (0, 0.5, 1 for levels 1 to 3) with
thresholds. Results for levels 1, 2, 3: part count 30 / 255 / unlimited (`GetPartCountLimit`), craft mass 18 t / 140 t /
unlimited (`GetCraftMassLimit`), active contracts 2 / 7 / unlimited, active strategies 1 / 3 / 5 with a commitment of 25% / 60% /
100% (`GetStrategyCommitRange`), active crew 5 / 12 / unlimited, tracked objects 0 / 8 / unlimited, patches ahead 0 / 2 / all,
research node cost limit 100 / 500 / unlimited science, data-to-science ratio 0.4 / 0.8 / 1.0. `UnlockedFlightPlanning` is
true above 0.4 (read on Mission Control, facility enum value 3), `ManeuverToolAvailable` above 0.75 (Tracking Station, value 6).
The facility enum order is Administration 0, Astronaut Complex 1, Launch Pad 2, Mission Control 3, R&D 4, Runway 5, Tracking
Station 6, Spaceplane Hangar 7, VAB 8.

**Recovery** (`VesselRecovery.OnVesselRecovered`): the funds share is `lerp(0.98, 0.1, d / (pi R))` with `d` the great-circle
distance of the landing to the space centre and `R` Kerbin's radius; a vessel whose `landedAt` contains "KSC" gets 0.98, and one
whose `landedAt` contains "Runway" or "LaunchPad" gets 1.0. (Strategy effects can shift the two ends through
`RecoveryMinimumDelta` and `RecoveryMaximumDelta`; they are not modelled.) `GameVariables.partRecoveryValueFactor` (0.9) and
`resourceRecoveryValueFactor` (0.95) exist but no method calls them: they have no effect in 1.12.5.

**Difficulty presets** (`GameParameters.SetDifficultyPresets`): Easy 250,000 funds, gains ×2, funds and reputation losses ×0.5,
reputation penalty for declined contracts 0; Normal 25,000, all ×1, declined ×1; Moderate 15,000, gains ×0.9, losses ×1.5,
declined ×2; Hard 10,000, gains ×0.6, losses ×2, declined ×3.

**Contracts:** the saved `values` string is, in order, expiry time, deadline time, funds advance, funds completion, funds failure,
science, reputation completion, reputation failure, then four dates (`Contract.Save`). Base values per contract type come from
`Contracts/Contracts.cfg`; the prestige factors (1, 1.25, 1.5) and the other multipliers are the constructor defaults of `GameVariables`.

**Science:** per-body multipliers are nine consecutive floats in each `CelestialBody` prefab (landed, splashed, flying low,
flying high, in space low, in space high, recovery, flying altitude threshold, space altitude threshold), read by `tools/unityscan`.
Experiment base values and caps are in `Resources/ScienceDefs.cfg`; transmit efficiency is each part module's `xmitDataScalar`
(default 0.5). The number of biomes per body is not read.

**Parts and rockets:** `cost` in a part's cfg is the price with a full set of resources, so the dry price subtracts
`maxAmount x unitCost` per resource (verified: 22 of 28 of the user's saved rockets match the game's stored `totalCost` to the
unit; the others had stale saved totals or a renamed legacy part). The game's stored `totalMass` is lower than the sum of
part masses by 0.094 t per crew seat; the app applies the same rule. `ModuleDecouple` / `ModuleAnchoredDecoupler` name the
attachment that separates in `explosiveNodeID` (`srf` = the part leaves with its subtree).

**Milestones ("World First")** (`ProgressNode.AwardProgressStandard` calls `ProgressUtilities.WorldFirstStandardReward(passive = true, currency, type, body)`):
reward = `Progression.BaseReward` (80,000 funds, 8 science, 16 reputation in `Contracts.cfg`) × `PassiveBaseRatio` (0.2) ×
`ScoreProgressType(type, body)` × `OutlierMilestoneMultiplier` (1.5) when `OutlierWorldFirstContract` is true × (for the three
currencies) the contract factor of the tier from `ProgressTypePrestige(type, null)` × the difficulty gain, and for funds with a body
× (1 + (`GetContractDestinationWeight(body)` − 1) × `PassiveBodyRatio` (0.3)), where the weight is the body's science `RecoveryValue`
(× `contractDestinationWeight` = 1); the result goes through `Mathf.Round`. The score per type, at the home planet / elsewhere
(from the jump table of `ScoreProgressType`): orbit 1 / 0.8, flyby 0.8 / 1, landing 0.1 / 1.5, escape 1.1 / 0.6, splashdown 0.3 / 1.5,
suborbit 0.8 / 1, flight 0.5 / 1.2, science, flag and surface EVA 0.2 / 0.6, spacewalk 0.6, orbit return 1 / 0.8, flyby return 0.8 / 1,
landing return 0.1 / 1.5, rendezvous 1 / 0.8, docking, crew transfer, base construction, point of interest and tower buzz 0.3 / 0.8,
station construction and reach space 0.8, first launch and crew recovery 0.1, and the four records 2 (they pay by interval, not
here). Outliers: base and station construction, and a landing return on a body with an atmosphere. The tier (`ProgressTypePrestige`)
scores the type as at home (it passes no body): at or below the home flight score (0.5) trivial, below the home orbit score (1)
significant, else exceptional; the outliers are exceptional. The factors are `contractPrestigeTrivial/Significant/Exceptional`
(1, 1.25, 1.5). The achievement classes that award each type were mapped from the 25 callers of `AwardProgressStandard`. Not
compared with a played save.

**Strategies** (`Strategies.cfg`, `Strategies.Effects.*`): the slider value `Factor` (0..1) interpolates every `min`/`max` pair
(`ParentLerp`). `CurrencyConverter` takes `share` of the input amount of each query whose reason is in `AffectReasons` and pays
`share × amount × rate` in the output currency; `CurrencyOperation` multiplies (or adds to) the currency for the listed reasons;
`ValueModifier` changes `RecoveryMinimumDelta`/`RecoveryMaximumDelta`. Effects work on the original amounts of the query.

**Fuel ducts** (`CompoundParts.CModuleFuelLine`, `Part.RequestFuel`): a duct is a surface-attached compound part; when its target is set it
adds itself to the target part's `fuelLookupTargets`, and the target's fuel request is also sent to the duct, which reaches its own
parent: the part the duct sits on feeds the part at its far end. In a `.craft` the target is `PARTDATA.tpersID` (a persistent id).
Tank drain order: `Part.GetResourcePriority` = (inverse stage of the part, or of its parent) × 10 + `resourcePriorityOffset`; the app uses
the saved `sepI` (the stage a part separates in) for the first. `SolidFuel` has `flowMode = NO_FLOW` (its own part only).

**Terrain and biomes**: every body's map data are `MapSO` (height, `PQSMod_VertexHeightMap`: height = `heightMapOffset` +
`heightMapDeformity` × pixel/255) and `CBAttributeMapSO` (biomes: pixel colours matched to the attribute table that follows the
pixels; names and the number of biomes per body: Bop 5, Dres 8, Duna 14, Eeloo 11, Eve 15, Gilly 3, Ike 8, Kerbin 11, Laythe 10,
Minmus 9, Moho 12, Mun 17, Pol 4, Tylo 9, Vall 9) in `sharedassets9.assets`. Mapping from a direction to a pixel
(`PQS` vertex build): u = longitude / (2π) in the generator's frame, v = latitude / π + 0.5; the geographic longitude of the game relates
to it by u = 0.25 − lon / 360 (found by matching ground stations: ten sites, all on the right biomes). Bodies with a height map: Kerbin,
Mun, Duna, Eve, Laythe, Moho, Dres, Eeloo, Tylo, Vall; the others are made by noise modifiers only. The generator adds noise on top of
the maps, which is not read.

**Breaking Ground** (`GameData/SquadExpansion/Serenity`): four deployed instruments with `baseValue` (per hour, except the seismometer which pays by
impact energy) and `scienceCap`, `dataScale` 1, `applyScienceScale = false`, `situationMask` 1 (landed), `biomeMask` 0; `ScienceTimeDelay` 60 s; a
`DIMINSHINGRETURNS` table (1, 0.2, 0.35, 0.45, 0.5 by the number of the same instrument on a body); `rocsdef.cfg` lists each rock, its bodies and
biomes and its frequency. How it is paid (read from `Expansions.Serenity.DeployedScience.*`, `ModuleGroundExperiment`, `ModuleInventoryPart`,
`ScienceSubject`, `ResearchAndDevelopment`):

* Subject = `GetExperimentSubject(exp, Landed, body, "", "")`: one per instrument kind and body. `ScienceSubject` sets `subjectValue` = the body's
  `LandedDataValue`, `scienceCap = exp.scienceCap × subjectValue`, `dataScale = exp.dataScale`.
* Per hour: `scienceValue = baseValue × dataScale × subjectValue × ScienceModifierRate / 100`; each frame adds `scienceValue / 3600 × dt ×
  ScienceDiminishingModifierRate × power`, clamped to the subject's room left. R&D credits `data / dataScale × subjectValue` up to the cap, times
  `ScienceGainMultiplier` (difficulty). Sending happens at 10% of the cap or at the cap, over CommNet, with no transmission penalty.
* `ScienceModifierRate`: the module's constructor sets 5; placing from an EVA kerbal's inventory sets `DeployedScienceExpSkill × 100` if the kerbal
  has it (Scientist trait, modifiers 0.35, 0.45, 0.60, 0.80, 1 in `Serenity/Experience/Traits.cfg`, index `min(level, 4)` by
  `ExperienceTrait.CrewMemberExperienceLevel`).
* Diminishing returns (`SetDiminishingScienceRate`): n = instruments of that kind on that body in powered clusters; the one with the highest
  `ScienceModifierRate` (first found on ties) gets 1, every other one `GetDiminishingReturnsMultiplier(n)` = the exact table entry for n, else the
  last entry below n, else 1.
* Power: every part has `powerUnitsRequired`/`powerUnitsProduced` (station, instruments, dish need 1; solar panel and RTG make 1). An engineer
  placing a power part adds `DeployedSciencePowerSkill` (0 at level 0, else modifiers 0, 1, 1, 2, 2 by `min(level, 4)`). Loaded: rate ×1 if the
  cluster's power covers the need, else 0. Unloaded: 0 if short, 1 if non-solar parts cover it, else 0.5.
* The control station collects parts within `controlUnitRange` = 20 m (constructor default) and has no count limit.
* Seismometer (`DeployedScienceExperiment.ProcessSeismicEvent` and the impact handlers): an impact on the cluster's body gives
  `totalJoules = Σ ½ × mass(t) × 1000 × v²` over the parts that hit (part mass plus resources; `v` = the part's rigidbody speed, or the vessel's
  `srfSpeed` when it has none; a whole-vessel event uses `GetTotalMass` / `totalMass` and `srfSpeed`). Under `MinimumEnergyRequired`
  (3000 J, `DeployedScience.cfg` `SEISMICENERGY`) nothing happens. `impactRate` = the body's `Energy` entry in that node (Mun 7.82e8 J, Minmus
  2.12e7, Duna 3.62e9, ...); a body without an entry gets `float.MaxValue`, so no science. Science of one sensor =
  `ScienceDiminishingModifierRate × solarMultiplier × dataScale × scienceLimit × totalJoules / impactRate × ScienceModifierRate / 100 ×
  distanceMultiplier`, with `scienceLimit = subject.scienceCap`; it is clamped so the sensor's total never passes `scienceLimit`, and stored as
  `science / subjectValue` like the hourly instruments. `distanceMultiplier = Clamp01(distanceCurve.Evaluate(d / body.Radius))`, where
  `d` = `FinePrint.Utilities.CelestialUtilities.GreatCircleDistance` (= radius × acos of the dot product of the two surface normals) between the
  impact and the station, and one radius if there is no controlling vessel. `distanceCurve` (seismicSensor.cfg, Unity Hermite keys): `0 0 50 50`,
  `0.02 1 -0.0453 -0.0453`, `0.3 0.5 0.0247 0.0247`, `1 0.5 0 0`: nothing at the sensor, 100% at 0.02 rad (4 km on the Mun), 50% from 0.3 rad on.
  When several parts hit at once the multiplier of the last one in the list is used. A mod hook (`seismicDataCalcOverride`) can replace the
  result; stock does not set it.

* ISRU (`Squad/Parts/Resources/ISRU/ISRU.cfg`, Convert-O-Tron 250 liquid fuel + oxidizer converter): input `Ore` ratio 0.5 and `ElectricCharge` 30,
  output `LiquidFuel` 0.45 and `Oxidizer` 0.55 per converter cycle (per second at full rate). `ResourcesGeneric.cfg` densities: Ore 0.01 t/unit,
  liquid fuel and oxidizer 0.005 t/unit: one ore unit becomes 0.9 + 1.1 units of propellant, so a tonne of ore is a tonne of propellant. Drill rates
  depend on the ore concentration (the drill `Efficiency` is: 0.3 for the small drill, 1.5 for the radial one). `ModuleResourceHarvester.PrepareRecipe` computes the ore flow as `Efficiency x abundance` (abundance as a fraction from `ResourceMap.GetAbundance`), and every converter and drill is then multiplied by `BaseConverter.GetCrewEfficiencyBonus` = `SpecialistBonusBase + (1 + level) x SpecialistEfficiencyFactor` for the vessel's best engineer (`HasSpecialist` returns -1 with none, so 0.05; drills and Convert-O-Trons both use 0.05 and 0.2). The per-body range is `GameData/Squad/Resources/Ore.cfg` (global: 1 to 15 percent, presence 100; the Sun and Jool 0). The abundance at a place is noise seeded from the save's `GameSeed` times the body index and the resource name (`ResourceMap.GenerateAbundanceSeed`); the noise function was not ported, so the app uses the range.
* Terrain and CommNet: the occluder test (section 2) takes the celestial bodies only, so cliffs and crater rims never block a link in stock.
  The Network plan tab's terrain setting is an elevation mask the simulator applies to a landed site (`sim.js`, `node.mask`): it is a margin for
  modded games, off by default.
* `Career.techPlan` used to cost the same goals differently depending on their order when one goal was another's alternative parent; goals now count
  as parents that will be researched. The part-name normaliser in `Career.craftNeeds` (`mk1pod.v2` against `mk1pod_v2`) used a pattern that matched
  every character; both are fixed and tested.

**Not read:** kerbal hiring cost curve details, the interval records, the Space Center biomes, and the noise the terrain generator adds.

## 9. Energy (read from the game, 2026-11-23)

* **Solar panels** (`ModuleDeployableSolarPanel`, IL of `ModuleDeployableSolarPanel.PostCalculateTracking` and the flux code): output =
  `chargeRate × (solarFlux / SolarLuminosityAtHome) × sunAOA × temperature/time efficiency × efficiencyMult`. `solarFlux` is the star's luminosity over
  4π d², so against the home flux it is `(a_home / d)²`. Tracking panels use an angle factor of 1 while lit; fixed panels use the cosine of the angle
  between the panel and the sun. The atmosphere's factor is `CelestialBody.GetSolarAtmosphericEffects`: with `raf = radius / atmosphereDepth x ln(1e6)` and `x = raf x sunDot`
  (sine of the sun's elevation), the air mass is `sqrt(2 raf + 1)` when the sun is below the horizon and `sqrt(x^2 + 2 raf + 1) - x` above it; the factor is
  `GetSolarPowerFactor(density x airMass)` = `k / (k + d x S)` with `S = solarInsolationAtHome = 0.15` and `k = (1 - S) x` the home world's sea-level density
  (so 0.85 overhead at sea level). It scales `Vessel.solarFlux` (`FlightIntegrator.CalculateConstantsAtmosphere`). A panel's output also multiplies by
  `temperatureEfficCurve(skinTemperature)` (default keys (4, 1.2), (300, 1), (1200, 0.134), (1900, 0.02), (2500, 0.01), Hermite tangents as in the code) and
  `timeEfficCurve` (default constant 1), and by `sunAOA`: a flat panel the cosine to its normal, a spherical one 0.25, a cylindrical one `(1 - |dot|)/pi`.
  The skin temperature is the whole vessel's thermal state (`CalculateAnalyticTemperature` sums areas, emissivity and body fluxes); the Energy tab uses a
  plate estimate instead and says so. The sun is hidden when a body's sphere is between the vessel and the star.
* **Part numbers** come from the part configs (`node scripts/build-energy-data.js`): 11 solar panels (charge rate and whether they track), the RTG
  (0.75 charge per second, no fuel), the fuel cells (the Fuel Cell: 1.5 charge per second from liquid fuel 0.0016875 and oxidizer 0.0020625 per second; the
  Fuel Cell Array: 18 from 0.02025 and 0.02475), 7 batteries (capacity in charge units), probe cores and reaction wheels (the `ElectricCharge` rate), 2 drills (3 and 15 per
  second), 2 converters (the Convert-O-Tron and the mini ISRU each draw 30), radiators and rover wheel motors. Titles, prices, masses and tech nodes are read from the career data.
* Antennas draw `packetCost / packetInterval` only while they transmit; relaying draws nothing.
* **Eclipses and night** are computed, not assumed: the module samples real positions over the planet's year (8 epochs) and two cycles of the orbit
  or solar day. The share in sunlight in a 100 km Kerbin orbit is about 2/3, and the longest darkness about 650 s, as the geometry says.
* **Electric engines** draw `ec = mass flow x ratio(ElectricCharge) / sum(ratio x density)` at full thrust, with `mass flow = thrust / (Isp x g0)`: 8.74 charge/s for the
  ion engine, which matches the game's own 8.7 in its part info.
* **Mod power parts** are read by `parsePowerCfg` (`js/parsers.js`): `ModuleDeployableSolarPanel` (`chargeRate`, `isTracking`/`sunTracking`, `panelType`), `ModuleGenerator`
  and `ModuleRadioisotopeGenerator` (`BasePower`), `FissionGenerator` (`PowerGeneration`), `ModuleSystemHeatFissionReactor` (`ElectricalGeneration` at 100%),
  converters that output charge (fuel cells), `RESOURCE ElectricCharge` for batteries and stored charge, electric engines. Checked against the stock configs (every
  number matches the bundled data) and against Near Future Solar (29 panels) and Near Future Electrical (RTGs, reactors, batteries).
* **Not read:** engine alternators, the whole-vessel thermal model behind a panel's temperature, and mods' own non-standard power modules.

## 10. Aerodynamics and aircraft (read from the game, 2026-11-23)

Sources: IL of `ModuleLiftingSurface`, `ModuleControlSurface`, `ModuleEngines`, `ModuleResourceIntake`, `ModuleRoboticRotationServo`/`ModuleRoboticServoRotor`, `DragCubeList` and `Part.DragCubes`;
`Physics.cfg` (lift and drag multipliers, the body-lift and Mach curves); `PartDatabase.cfg` (the game's cache of each part's drag cubes). The builder is `scripts/build-flight-data.js` (output `js/flight-data.js`, 483 parts: 472 with drag cubes, 74 lifting, 12 intakes, 48 engines with curves, 8 rotors, 14 wheels).

* **Lift** per surface: `q x liftMultiplier x liftCurve(|dot(velocityDir, normal)|) x machCurve(M) x coefficient`, signed by the side the air meets; drag from lift (`liftDragMultiplier x dragCurve`); control surfaces deflect the normal by `ctrlSurfaceRange x deflection`.
* **Drag cubes**: six face areas, per-face drag coefficients with their Mach curves, blended by the airflow direction; faces covered by attach nodes are occluded (node-based, as the game does).
* **Body lift** is the cube's lift term on parts with `bodyLiftMultiplier`.
* **Blades**: displaced-velocity surfaces; dynamic pressure and Mach number come from the speed at the offset point (flight speed plus the rotation `omega x r`); the torque is the blades' moment about the rotor axis.
* **Jet thrust**: `maxThrust x (Isp(p)/Isp(vac)) x velCurve(M) x throttle`, the intake supply against `IntakeAir` per unit of fuel; flameout below the engine's flow limit; oxygen only on Kerbin and Laythe.
* **Servo electric draw**: `baseEC x (motor output %) x (rpm / reference rpm)`.
* **Not read / assumed:** the exact intake facing, engine thrust transform direction, blade normal after pitch, rotor rpm under throttle, and the part-tree rule for which blades belong to a rotor (assumed from the craft's tree). **No comparison with an actual flight in the game has been made**; results are formula-faithful but unvalidated.

### Wheels and staging (session 6, later)

* `ModuleWheelMotor.FixedUpdate` (IL): the drive torque is `torqueCurve.Evaluate(|angularVelocity x radius|)` (kN m, by rim speed); `OnWheelSetup` takes the maximum of the curve as `maxDriveTorque` and sets `maxRpm` from `wheelSpeedMax` (m/s) and the radius. Force at the ground = torque / radius. `ModuleWheelMotorSteering` (the XL3 wheel) is the same plus steering torque. The EC rate is the `RESOURCE` rate at full drive input.
* The wheel friction numbers (`frictionAdherent` 0.3, `frictionPeak` 1.5 at slip `peakStart` 3, `frictionLimit` 1.3) are read from `ModuleWheelBase`; the model uses the peak. Rolling resistance is my assumption (2%).
* Staging in the flight simulation reuses the rules of `Craft.stages` (decoupler node, tank priority `sepI*10+resPri`, no-crossfeed parts, fuel ducts, solid fuel in its own part).

### Rotors DO have a cyclic (session 6, corrected 2026-12-01)

An earlier note here said the game has no cyclic because the word does not occur in the disassembly. That was wrong: the strings are in the localisation file (`#autoLOC_8003402 = cyclic`, `8003403 = collective`, `8003404 = none`, shown per axis as the blade's control state), and the logic is in `ModuleControlSurface.RotatingCtrlSurfaceUpdate` (read with ildump, `ModuleControlSurface` fields `rotatingControlInput`, `potentialBladeControlTorque`, `precessionControl`, `bladeUpdateInterval`). Per blade and axis: v7 = (blade centre of lift relative to the rotor axis, turned on by the angular velocity x dt) x lift direction; v8 = (rotor hub - centre of mass) x lift direction; about an axis within 5 degrees of the rotor axis the state is none; if |v7| > |v8 component| the share is v7's normalised component (cyclic) else ActionSign(v8 component, 0.01) (collective); deflection = range x (smoothed input . share) x authorityLimiter x 0.01, plus deployAngle if deploy is on, clamped to +-1.5 x range. `precessionControl` is never assigned in the code, so it is always false (the 90-degree phase branch is dead). Part configs: helicopter blades (small/medium/large) range 15, authority 20, no ignore flags; propeller and fan blades range 60, authority 5, pitch/yaw/roll all ignored. Lesson: grep the localisation `.cfg` files too, not only the dll.

### Ascent guidance: what pilots do (session 6, later)

Community rules gathered by search (forum threads, wiki, guides; none tested in the game here): a gravity turn starts at about 100-150 m/s or 1-2 km with a kick of about 5 degrees from vertical, then the nose follows the prograde marker; two burns, the first to put the apoapsis at about the target height, the second centred on the apoapsis (it starts about half its duration before it); a weak upper stage burns before the apoapsis; a spaceplane rotates at 55-100 m/s, climbs at 5 / 10 / 20 degrees at 5 / 10 / 20 km, switches to closed cycle at about 25-29 km and holds about 30 degrees until the apoapsis is 80-95 km.
Result: the kick-and-prograde profile reaches orbit for the stock Kerbal X, Ariane 5 and others, but a low-thrust first stage (the Slim Shuttle) bends over too early under it, so the altitude schedule stays the default and the search picks per craft. Shipped stock craft that reach orbit: 10 with the default, 11 with the search (ComSat Lx only with a kick). Data note: the decouplers' configs say `fuelCrossFeed = True` for the stack decouplers and separators and `False` for the radial ones (TT-38K, TT-70, hydraulic manifold); the delta-v tool and the ascent treat every decoupler as blocking crossfeed (tried: letting stack decouplers pass propellant makes a lower-stage engine keep burning the upper stage's tanks after its own are empty, so "every lit engine has run dry" never happens and 4 of the 11 stock rockets that reach orbit stop doing so, because the simulated pilot never stages; the blocking rule stands in for a pilot who stages when the stage's own tanks are empty, and it is kept).

### Terrain noise (PQS), session 6, last round

How the game builds a height (read with `tools/ildump` from `PQS`, `PQSMod_*`, `Simplex` and `LibNoise.*`; the module numbers with `tools/unityscan` `pqs_facts`):

* `vertHeight` starts at the body radius; each enabled module adds its part in order of its `order` field. `radiusMin` = radius + the sum of the modules' `GetVertexMinHeight` (the height map: its offset; simplex modules: minus their deformity; the others 0), `radiusMax` likewise with the maximum (height map: offset + deformity; simplex: plus deformity; `VertexHeightNoiseVertHeightCurve2`: plus its deformity), `radiusDelta` = the difference.
* `VertexSimplexHeight`: noise x deformity (noise -1..1). `VertexSimplexHeightAbsolute`: (noise + 1) / 2 x deformity.
* `Simplex.noise`: Gustavson 3D simplex (x32) summed over `octaves`, frequency doubling and amplitude x persistence each time, divided by the sum of the amplitudes; the table is filled with `UnityEngine.Random` after `InitState(seed)` (`p[i] = Random.Range(0, 255)`, `p[255] = 180`), so the bumps cannot be reproduced here without Unity's generator.
* `VertexHeightNoiseVertHeight`: h = (vertHeight - radiusMin) / radiusDelta; inside `heightStart..heightEnd`, add (clamp(n) + 1) / 2 x deformity x (h - start) / (end - start); the noise is Perlin (type 0), ridged (1) or billow (2) from libnoise.
* `VertexHeightNoiseVertHeightCurve2`: h = vertHeight - radiusMin (metres); t = clamp((h - start) / (end - start)); s = simplex normalised x curve(t); r = clamp(ridgedAdd - ridgedSub); add (r + 1) / 2 x deformity x s.
* `VertexRidgedAltitudeCurve`: same t; s = simplex normalised; r = clamp(max(minimum, ridged) x max(s, 0)); add r x deformity x curve(t).
* `VoronoiCraters`: v = sqrt(3) x (distance to the nearest feature point, in cells of 1/frequency) - 1; j = simplex x jitter x jitterCurve(v); h = craterCurve(v + j); add (h + jitterHeight x j x h) x deformation.
* Ridged multifractal (libnoise, as compiled): weight 1, offset 1, gain 2; per octave signal = (1 - |n|)^2 x weight, weight = clamp(signal x 2), value += signal x lacunarity^-k; result = value x 1.25 - 1.

js/rough-data.js is now made from the exact generator (`scripts/build-slope-data.js`, which needs the terrain pack): the slope over 10 m at 169 jittered points of each 128 x 64 cell, the 25th, 50th and 90th percentile kept. An earlier version ran these modules with its own random tables; the exact generator replaced that.

## 11. Core heat and radiators (read from the game, 2026-12-02)

Read with `tools/ildump` from `ModuleCoreHeat`, `ModuleActiveRadiator` and `BaseConverter`; the numbers come from the part configs (`scripts/build-heat-data.js` writes `js/heat-data.js`).

* **Core energy.** `CoreTemperature = CoreThermalEnergy / part.thermalMass`; `thermalMass = mass x 800 kJ/t/K (Physics.cfg standardSpecificHeatCapacity) x thermalMassModifier` (the game adds the resource mass; not counted here).
  Constructor defaults: goal 500 K, shutdown 1000 K, CoreEnergyMultiplier, CoreToPartRatio, HeatRadiantMultiplier, CoolingRadiantMultiplier, HeatTransferMultiplier and CoolantTransferMultiplier 0.1 each, radiatorCoolingFactor 1, radiatorHeatingFactor 0.1, MaxCoolant 10000.
* **Each physics step (dt).** A core hotter than the part: `partXfer = (E - Epart) x CEM x CTPR`, flux into the part `partXfer x HRM`, and the core loses `E x CEM x CTPR x CTM` (with an active converter no more than the energy above the goal). A core colder than the part gains `E x CEM x CTPR x HTM`, and the part loses `(Epart - E) x CEM x CTPR x CRM`.
  Passive sources (RTG): `PassiveEnergy.Evaluate(coreTemp) x dt`. Converters that generate heat: `TemperatureModifier.Evaluate(coreTemp) x dt`, divided by `lastTimeFactor` if above 1, and above the goal reduced by `GetCrewHeatBonus = min(1, (1 + engineer level) x SpecialistHeatFactor)`.
* **Radiators (`MoveCoreEnergyToRadiators`).** When the core is above its goal (or, with no converter enabled, above the part's energy) the energy above it is moved to radiators. The removable amount is `min(radCap x share x dt, MaxCoolant x 50 x dt, excess)`, where `radCap` is the sum of `maxEnergyTransfer` of deployed, cooling radiators (a panel with `parentCoolingOnly` counts only on its own part) and `share` is this core's part of the cores asking for cooling. The core loses that times `radiatorCoolingFactor`; the radiators are pushed that times `radiatorHeatingFactor`.
  `ModuleActiveRadiator.InternalCooling` then moves heat from hot parts into the radiator part, limited by the radiator's headroom (`maxTemp x radiatorHeadroom`) and `maxEnergyTransfer`. The radiator part radiates into space by the ordinary part thermodynamics (its area comes from the model mesh: NOT in the files, not modelled).
* **Converters.** Output is scaled by `ThermalEfficiency.Evaluate(coreTemp)` (the part's skin temperature when there is no core) and by `GetCrewEfficiencyBonus = SpecialistBonusBase + (1 + level) x SpecialistEfficiencyFactor` (0.05 + (1 + level) x 0.2 for the stock converters and drills: 5 % with no engineer). They shut down automatically when `part.temperature > maxTemp x DefaultShutoffTemp`.
* **Not read / not modelled:** the radiator's own radiation, the part's temperature balance, engine `heatProduction` and exhaust and skin heating, `ModuleHeatEffects`, aerodynamic heating (separate: `reentry.js`, `flightsim.js descend`).

## 12. Mission files (read from the stock missions, 2026-12-02)

Read from the 13 Making History missions and 3 ESA missions in the install, and the node definitions in `GameData/SquadExpansion/MakingHistory/Nodes` (`js/missionfile.js`).

* A mission is a `MISSION` node with `idName`, `title` (a localisation key; the English text is in the trailing comment of the line, which `parseConfig` keeps as the third element of a value), `SITUATION` (start type, `startUT`, `ROSTER`), `SCOREMODULES`, `AWARDMODULES`, `NODES`, `TAGS` and `FLOW` (forward and reverse paths, and the AND/OR/THEN `BLOCKS`).
* A `NODE` has `id`, `category` (Start, Spawnable, Vessel, Location, ResourcesAndScience, CurrencyAndScore, Utility...), `basicNodeSource` (the node template: CreateVessel, MissionScore, TestTimeSinceNode, Landed, SplashDown, Orbit, VesselAltitudeGoal...), `isStartNode`, `isEndNode`, `isObjective`, `isLogicNode`, `TONODEIDS { nodeID = ... }`, `FROMNODES`, `TESTGROUPS > TESTGROUP > TESTMODULE` and `ACTIONS > ACTIONMODULE`.
* Test modules in the stock missions: TestVesselAltitude, TestOrbitParams, TestOrbit, TestVesselSituationLanded / Splashed, TestVesselStateCrashed, TestVesselResource, TestVesselCrewCount, TestScienceExperiment, TestSOIReached / TestSOILeft, TestFlyThrough, TestPartDocking, TestDistance, TestVesselVelocity, TestTimeSinceNode, TestMissionTime, TestAccuracy, TestGoTo, TestKerbalEVA, TestEmptyTrue and a few others. Comparison operators: GreaterThan, GreaterThanorEqual, GreaterOrEqual, LessThan, LessOrEqual, Equal.
* Actions: ActionCreateVessel (a `VESSELSITUATION` with `ship`, `availableParts`, `requiredParts`, `filterType`, `LOCATION` and `MODULES` of `VesselRestriction_PartCount | Mass | Cost | Stages | Crew | Resource`), ActionMissionScore (`SCOREMODULE ScoreModule_Completion bonusScore`), ActionModifierScore (`ScoreModule_Modifier`, type and modifier), ActionDialogMessage, ActionPartExplode and a few more.
* **Runtime** (`Expansions.Missions.Mission.UpdateMission`, `MENode.RunTests`, `TestGroup.Test`, `ActivateNode`): the mission has one `activeNode`. Every update, for each node in the active node's `toNodes` (the TONODEIDS list) in order: `RunTests` is true when any of the node's test groups passes (`TestGroup.Test` is true when every test module passes; an empty group passes; no groups at all is false); the first that passes is switched to (`SwitchActiveNodes`: the old node is deactivated, the new one activated, its action modules fired). After a switch the new active node's `dockedNodes` (DOCKEDNODEIDS) are looked at: one with test modules that pass is switched to, one without is activated. An end node (`isEndNode`) ends the mission: successful when its `missionEndOptions` is Success. I read docked nodes as being watched on every update; the code only shows the check after a switch. Not verified against a run in the game.
* Rewards in these files are score only (no funds, science or reputation node is used by the stock missions).

## 13. Aero-heating (read from the game, 2026-12-02)

Read from `FlightIntegrator` (UpdateThermodynamics, PrecalcConvection/UpdateConvection, PrecalcRadiation/UpdateRadiation, PrecalcConduction/UpdateConduction, SetSkinProperties, CalculateDensityThermalLerp, UpdateOcclusionConvection), `OcclusionData`/`OcclusionCone` and `ModuleAblator` with tools/ildump; constants from the root `Physics.cfg`; the atmosphere's shock/convection/emissivity multipliers from the CelestialBody prefabs (unityscan `atmospheres`; every stock convection multiplier is 1).

* Shock temperature = lerp (unclamped) from `speed * 1` to `21 * speed^0.75` by `clamp01((M - 2) / 3)^3`, times the body's shock multiplier; the air next to a part is max(air temperature, shock).
* Convective coefficient: density term `d^0.5` (d <= 1 kg/m3, else d) times `(8.14 + speed) * 4` blended to `1e-7 * 7 * d^0.5 * speed^3` by the same factor.
* Per part: convection area `Lerp(radiativeArea, exposedArea, -0.2 + (M - 0.8)/0.7)` (radiative = sum of the drag cube's occluded faces, exposed = the same faces weighted by the surface curve of the flow direction) times the occlusion's area multiplier; flux `(Lerp(air T, shock T, temperature multiplier) - skin T) * coefficient * area * 0.001 * heatConvectiveConstant * coefficient multiplier * turbulence`, the coefficient capped by the skin's thermal mass; turbulence goes 1 to 50 as density * speed * Cd goes 100 to 200.
* Skin thermal mass `max(0.1, min(0.001 * skinMassPerArea * skinThermalMassModifier * radiativeArea * 800 * thermalMassModifier, mass * 800 * tmm * 0.5))` kJ/K; core `mass * 800 * tmm` less that.
* Radiation: `sigma * (T^4 - T_bg^4) * emissive * 0.001 * area`; the background is the air (the shock-heated air on the exposed side) in dense air and 4 K as the air thins: the share is `0.0625 / (density behind the shock)`. (My first guess, the shock temperature at any density, heated the skin by megawatts; the density share is what keeps it sane.)
* **Three temperatures per part** (`Part.temperature` = core, `skinTemperature` = the skin in the air, `skinUnexposedTemperature` = the rest of the skin). `SetSkinProperties`: the exposed share is `convectionArea / radiativeArea` (one skin when it is >= 0.999, none above 0.001 less); when the share changes the skins swap heat so the total skin energy stays the same. The unified skin temperature (`GetUnifiedSkinTemp`) weights them by the share.
* **Convergence factor 0.63** (`thermalConvergenceFactor`) multiplies every convection and conduction flux, not radiation, and each conduction flux is limited so that two bodies never pass their common temperature in one step (`dT * m1 m2 / (m1 + m2) / dt`). The game steps at 0.02 s; this port uses 0.05 s sub-steps.
* Skin to core: `delta T * radiativeArea * share * (120 * 10 * conductivity * 0.5) * 0.005 * skinInternalConductionMult` for each skin (the unexposed one with its own share). Skin to skin inside a part: `skinSkinMult * 0.003 * min(share, 1 - share) * 2 * sqrt(area)` times the same conductance. Part to part (`PrecalcConduction`): core to core `contactArea * 120 * 10 * k1 * k2 * delta T` (x 0.01 if only one of the two is in the air, the "shielded" factor), and skin to skin `120 * 10 * k1 * 0.5 * k2 * skinSkinMult1 * skinSkinMult2 * 0.003 * sqrt(contactArea) * 200 * delta T`. The contact area is the area of the drag-cube face that looks at the neighbour (the game takes the attach node's face area).
* Sunlight and planet light (`PrecalcRadiation`): the part takes in `absorptiveConstant * flux * area` (absorptive is the emissive value when the part does not set it, the game's -1 default); the area is the share of the part that looks at the light; for a part in the air the light is split between the exposed and unexposed skin by how much of the light's direction faces the flow. The sun's flux is `1360 * (home orbit / distance from the star's surface)^2` (`CalculateSunBodyFlux`: the game measures from the surface, so 1,414 W/m2 at Kerbin). The planet's own light is given by the caller here: its albedo and thermal-emission model was not ported.
* Engines (`ModuleEngines.ThrustUpdate`) put `heatProduction * throttle * 0.025` kelvin per second times the part's thermal mass into the core.
* Ablator (`ModuleAblator.FixedUpdate`): above `ablationTempThresh` and with ablator left it burns `lossConst * exp(lossExp / skinT) * capacity` units per second, carries away `lossRate * density * pyrolysisLossFactor * specific heat` kW, and the part's conductivity drops to `reentryConductivity` while its bottom face looks into the air.
* Shock cones (`OcclusionCone.Setup`, `OcclusionData.GetShockStats`): a part whose half-angle `asin(radius / length)` exceeds `0.7957 * (1 - M^-1.5)` is blunt: a detached shock (its own temperature multiplier 0.5, parts in its cylinder get area multiplier 0, parts in its cone 0.4); otherwise an oblique shock (0.75 in the cone, 0.55 in the cylinder, area untouched). Shock angle 1.131 to 1.539 rad (blunt) or `max(1.05 * asin(inv), 0.8 * machAngle + 0.25 * asin(inv))`.

What is still an approximation: the occlusion cones are worked from the parts' bounding boxes projected on the flow (the game's cone tests are ported, its area-of-intersection of the part discs is a box overlap here), and the planet's own flux is a number the caller supplies. Checks (not a validation): a Mk1 pod with a 1.25 m shield returns from the Mun using about 15% of the 200 ablator; the bare pod exceeds its 2200 K skin limit; a low-orbit return is milder than a Mun return; a tumbling part in sunlight settles at (flux / 4 sigma)^0.25 (278 K at Kerbin); two attached parts exchange heat and lose energy only to space. These match common player experience but there is no measured data here.

## 14. Docking ports and servos (read from the game, 2026-12-02)

**Docking ports** (`ModuleDockingNode`, ildump). Constructor defaults: acquireRange 0.5, acquireMinFwdDot 0.7, acquireForce 2, acquireTorque 2, acquireForceTweak 100, captureRange 0.06, captureMinFwdDot 0.998, captureMaxRvel 0.3, undockEjectionForce 10, minDistanceToReEngage 1, nodeType "size1"; the stock part files set only the node type (size0: Clamp-O-Tron Jr, size1: Clamp-O-Tron, inline, shielded, Mk2, size2: Sr). `CheckDockContact(a, b, range, minFwdDot, minRollDot)`: the node transforms are closer than range, `dot(a.forward, -b.forward) > minFwdDot`, and (when a roll limit is set; the defaults are float.MinValue, i.e. off) the "up" axes pass the roll test. The Ready state looks for ports of equal node type (and gender, snap rotation and snap offset where those are set) inside the acquire range; Acquire applies, to both parts, a force toward the other node of `acquireForce * 0.5 * (tweak / 100) * d / max(d^2, 0.05)` and a torque `cross(forward, -other forward) * acquireTorque * 0.5 * (tweak / 100) / max(d^2, 0.05)`; the Capture event needs the contact check at the capture values and the relative speed of the two parts' bodies at most captureMaxRvel. Nothing in the acquire code damps the relative motion. I did not verify how the game's physics scales part forces or how the faces collide, which is why docking.js reports the speed the magnets alone would give and does not claim a failure.

**Servos** (`Expansions.Serenity.BaseServo` and `ModuleRoboticServoHinge/Piston`, `ModuleRoboticRotationServo`). Part files give traverseVelocityLimits (min, max in deg/s or m/s), hardMinMaxLimits, softMinMaxAngles or softMinMaxExtension, maxMotorOutput (kN m for hinge and rotation servos, kN for pistons), motorizedMassPerKN, efficiency, baseResourceConsumptionRate, referenceConsumptionVelocity, connectedMassScale. `CalculatePower`: while the motor is engaged and moving, `baseResourceConsumptionRate * motorOutput * (velocity / referenceConsumptionVelocity)` charge per second (the part tooltip quotes `baseRate * (motor size / 100) * maxMotorOutput / efficiency`); module mass `motorizedMassPerKN * driveUnit`. How the joint is driven (spring and damper multipliers) was not decoded, so robotics.js is a static load check, not a motion simulation.

**Update (2026-12-02, later): magnets, servo axis and drive, wheels.** `tools/ildump` now prints the attributes of fields, which showed the player slider `acquireForceTweak` (UI_FloatRange 0 to 200, step 5, default 100, saved in the craft): each port multiplies its own force and torque by `tweak / 100`, so a weak magnet is a setting, not a defect. The relative speed test of the capture only counts when the two nodes belong to different vessels. **Servo axis:** it is in the part file, not the craft file: `mainAxis` (default Z) in the part, turned by the part's rotation in the craft; the craft stores `servoTransformRotation`, the rotation by the target angle about that axis, and the pivot is the part origin (checked on the servos in the user's saves). The joint (`ConfigurableJoint`) drive has spring `motorOutput x 100`, damper `20 x maxMotorOutput x size% x damping%` and `maxForce = motorOutput`; the target moves at the traverse velocity by `MoveTowards`. A drive without an integral term sags under a steady load, which `Rb.move` reports. **Wheels** (`ModuleWheelSuspension`, `ModuleWheelSteering`, `ModuleWheelBrakes`): the spring rate is `springRatio x` the load on the wheel (kN per m, so the static sag is 1 / springRatio m), capped, and tripled (damper x1.2) above 1.5 g; the damper uses a fudge that grows with vessel mass; steering turns about the line of the wheels that do not steer, with an angle that falls with speed along `steeringMaxAngleCurve`; brake torque is `maxBrakeTorque x` the slider (the craft saves `brakeTweakable`, `springTweakable`, `damperTweakable`, `steeringEnabled`, `steeringInvert`). Not modelled: Unity's wheel collider response beyond the static sag, tyre slip past the friction peak.

**Air route planner.** Everything is built from `Aero.level` (steady level flight), `Aero.climb`, `Aero.takeoff`, `Sim.landing` and `Aero.turn`; the rest is this tool's own: the climb at the best rate at each height, cruise in steps with the trim solved again as the mass falls, a power-off glide for the descent, a 3 degree approach, options over 12 heights x 8 speeds, and the lift needed reduced by `1 - (V^2 + 2 V w cos(lat) sin(bearing)) / (g (R + h))` (the speed round the planet and the planet's spin; the atmosphere turns with the planet, so there is no wind). Known weak point: the elevators run out (the model cannot trim) at low speed on some stock craft (Aeris 3A below about 115 m/s at 1000 m), which makes the lift-to-drag ratio there poor; such cruise settings are dropped and the plan warns when the climb or the only options are out of trim. This looks like the model's pitch authority (doubtful since the stability work) rather than the craft, and has not been compared with the game.

**Update (2026-12-02, night): the pitch-sign bug, slider ranges.** The canard problem of the Aeris 3A came from `(model.cmDir(e) || 1)` in `aero()`: `pitchSigns` isolates one surface at a time by returning 0 for the others, and the `|| 1` turned that 0 into 1, so every sign was computed with all the surfaces moving and canards got the elevator's sign (a canard that deflects like an elevator loses lift ahead of the centre of mass: nose down). Fixed; of the 20 stock SPH craft 17 now trim at their stall speed (before: 7). The slider ranges of the game, read with the field attributes: wheel spring 0.05 to 3 (step 0.05), damper 0.05 to 2, brake 0 to 200 % (step 5), steering `angleTweakable` (the largest steering angle; the game sets it to the part's range when unset, and with auto steering adjust the angle is `angleTweakable x steeringMaxAngleCurve(speed x (1 - sidewaysSlip))`) and `responseTweakable` 0.05 to 10, motor `driveLimiter` 0 to 100 and `tractionControlScale` 0 to 5, servo `servoMotorLimit` 0 to 100, `servoMotorSize` 0 to 100, `hingeDamping` 0 to 200, `traverseVelocity` 1 to 180, docking `acquireForceTweak` 0 to 200 (step 5).

## Rock placement (Breaking Ground) and contract generation (2026-12-02)

Both read with tools/ildump (`PQSROCControl`, `LandClassROC`, `PQSMod_ROCScatterQuad`, `Contracts.ContractSystem`).

**Rocks.** `PQSROCControl.OnQuadBuilt` runs for every built terrain quad at or deeper than the shallowest `minLevel` of the rock types: it finds the biome at the quad's centre (`ScienceUtil.GetExperimentBiome`), takes the quad's area as mesh bounds x by z in km (`bounds.size.x / 1000 * size.z / 1000`, or `PQ.quadArea / 1e10` when the mesh is missing), and for each `LandClassROC` whose `ROCDefinition.ContainsCBBiome(body, biome)` holds calls `AddScatterMeshController(quad, index)`. That sets `quadSeed = gameSeed + hash(quad GameObject name) + hash(rocName)` (the hash is `StringExtensions.GetHashCode_Net35`; `gameSeed` is `Game.ROCSeed`, or `ResourceScenario.ROCMissionSeed` in a mission game, else 0), calls `Random.InitState(quadSeed)`, and computes n = `rocFrequency * quadArea`. Draws `Random.Range(1, round(1 / n))`; rocN = (int) n, but a quad with 0 < n < 1 gets one rock when that draw is 1. Then `CreateScatterMesh` seeds again with the same seed and, per rock, draws a depth offset, a yaw (value x 360), a random rotation and picks two vertex indices `vi(Range(1, cacheRes + 1), Range(1, cacheRes + 1))` (offset by Range(-1, 1)) until they differ, then one of them by a coin flip (read as far as the vertex pick; the draws after it were not followed); the rock stands at `quad.verts[index]` with `quad.vertNormals[index]`, skipping positions already used on that quad (`rocPositionsUsed`, keyed by the quad's name hash). So: the count per quad is closed-form (implemented, `Resources.rocQuad`), and the spots need the quad names and the mesh lattice. Not ported. ROCScenario in a save stores nothing (no positions), so nothing could verify a port.

**Contracts.** `RefreshContracts` builds its seed from `DateTime.Now.Ticks`: `(ticks & 0x7FFFFFFF) ^ ((ticks & 0x7FFFFFFF00000000) >> 8)`, then `GenerateContracts` makes `count` attempts; each attempt does `seed + 1` (wrapping at int.MaxValue) and `GenerateContract(seed, prestige, null)` up to `generateContractIterations` = 50 times until one comes back (a class's `Generate` can refuse). `GenerateContract(seed, prestige, type)` calls `Random.InitState(seed)` and, with no type given, `WeightedContractChoice`: the sum of `TryGetWeight(type name)` over `ContractTypes` (walked from the last index down), `r = Random.Range(0, total)`, then the types are walked from the last index down subtracting each weight until r is below one. Weights: default 30, min 10, max 90, accept +12, decline -8, withdrawn after read -2, withdrawn after seen -1 (`.cctor`, `AdjustWeight`). They are saved in `ContractSystem > WEIGHTS` in the order of the type list (reversed relative to the walk). **Check:** replaying the pick for the 11 offered contracts of a save with all weights at 30 names the saved type 11 of 11 (3 distinct types out of 22: chance of that by luck about 1e-9); the other saves had drifted weights, so their old contracts cannot be replayed (they have 1 to 3 of 10 and 12 matches, as expected from drifted weights). The details each class then draws (`Contract.Generate` overrides, ~30 classes) depend on the vessels, progress and tech of the game and are not ported. Consequence for planning: offers are clock-seeded, so they cannot be predicted from a save, only steered through the weights.

**Update (2026-12-02, night): rock quads and the contract seed.**

*Rocks, the geometry.* `PQS.CreateQuads` makes six root quads named `<sphere object name> Xp`, `Xn`, `Yp`, `Yn`, `Zp`, `Zn` (centre = the unit axis, plane scale 1, `PQ.subdivision` 0); `PQ.Subdivide` makes four children, named parent name + corner digit, with corner c at plane offset ((c mod 2) - 0.5, (c div 2) - 0.5) x the parent's `scalePlaneRelative` along the root's two plane axes (the root's `planeRotation` = `Quaternion.FromToRotation(up, face normal)` applied to x and z), halving the scale each level. A quad's `quadMatrix` is `TRS(centre, root rotation, scale 2 / 2^subdivision)`; its vertices are `PQS.cacheVerts` (15 x 15, x = 0.5 - col / 14, z = 0.5 - row / 14, index row x 15 + col, `PQS.cacheSideVertCount` 15, `cacheMeshSize` 1 unless a TERRAIN preset sets `vertCount`) pushed through that matrix, normalised and lifted by the height (BuildQuad). `LandClassROC.Setup` sets `minLevel = PQS.maxLevel` (read from the game's files: Kerbin 10, Mun 8, Minmus 5, Duna and Eve 10, Ike 7, Bop 6, Pol 6, Gilly 5, Laythe 10, Vall 9, Tylo 10, Dres 8, Moho 8, Eeloo 10), so rocks sit on the deepest quads only. The quad area for the rock count is `mesh.bounds.size.x / 1000 * size.z / 1000` of the built mesh; the quad's transform has an identity rotation, so the box is aligned with the planet's axes, not with the ground (a thin box for quads on the faces that look along the equator). `PQSROCControl.OnQuadBuilt` also stops when `allowROCScatter` (the flag of the LAST vertex built, cleared by FlattenArea / MapDecal areas such as the space centre) is false: not modelled. `CreateScatterMesh`, per rock: `Random.value x 360`, `Random.rotation`, `Random.Range(0.1, size)`, then two lattice picks `Range(1, 15)` each, a second vertex `+ Range(-1, 1)` each, repeated while both coincide, a coin `Range(0, 1)` (always 0), the vertex becomes the rock's spot unless that spot is already used on the quad. The rock's id is `gameSeed + hash(object name) + rocLoop + (int)|position|`, and `ROCManager.ROCRemoved` skips ids a save has recorded as removed (ROCScenario was empty in every save here). `Random.rotation` is native Unity code; how many numbers it draws is unknown, so the spots after it are not reproduced. Nothing was checked against the game.

*Contracts, the seed.* `GenerateContract(seed, prestige, type)` seeds Unity's Random for the type pick only. The class's `Generate` uses `new KSPRandom(SystemUtilities.SuperSeed(contract))` = `KSPUtil.GenerateSuperSeed(contract.ContractGuid, contract.MissionSeed)`, which folds the 16 bytes of the GUID (byte i xor byte i+4, i+8, i+12) with the seed; the GUID is `Guid.NewGuid()` at generation, and is saved with the contract (`guid`). So the details of a contract (body choice by `WeightedBodyChoice`, waypoints, rewards) are a function of the save only after the contract exists. The weights of contract types come from `FinePrint.ContractDefs`, read from `Squad/Contracts/Contracts.cfg` (30, 10, 90, +12, -8, -2, -1 in the stock file); the saved WEIGHTS node lists the types in the reverse of the walk order. Checks on three saves: one with default weights replays 11 of 11 (the totals that explain its main batch: 660 alone); the batch of six contracts of another save (seeds 1309303475 to 1309303512) needs a total of 390 or 454 while the weights now total 665; the third save's single contracts fit any total. So weights then differed from now, consistent with accept/decline history, and no log exists to recover them.

*Aircraft take-off, corrected (2026-12-23).* The note that stood here (the Albatross 3 starved of air at low speed) was wrong. The intake rule itself matches the game (`ModuleResourceIntake.FixedUpdate`: speed = clamp01(velocity . intake forward) x surface speed + `intakeSpeed`, units = speed x `unitScalar` x `area` x Mach curve x air density / resource density, so it grows with speed, read from the IL). What was wrong is the direction: every intake was taken to face along the part's +Y, but the model files (`.mu`) show the radial air scoop and the radial ram intake open along +Z (the stack intakes along +Y), so the Albatross 3's two scoops saw no airflow and gave a flat 9 units/s. `scripts/build-flight-data.js` now reads each intake's transform from the part's model file and stores the axis (`axis`, only when not +Y). With it the shipped Albatross 3 (39.4 t against the game's 39.66 t) takes off in the model: about 385 m, 28 s, at 31 m/s, because the take-off now also tries later rotation speeds when the first one leaves too little thrust to swing the nose up. A craft with jets and no intake part at all (old files from before KSP 1.0 relied on built-in intakes) gets a warning, and the game flames those engines out too. Not compared with a real flight. Ignition limits and ullage do not exist in stock KSP 1.12 (`ModuleEngines` has no ignition count; it has `allowRestart`, `allowShutdown`, `throttleLocked`, `minThrust`, `ignitionThreshold`), so the earlier coverage line about them was a guess and is removed.

## Model files (.mu) and RCS thrusters (read from the game, 2026-12-23)

The game's own loader (`PartReader.Read/ReadChild/ReadMesh/ReadMaterial4/...`, read with tools/ildump) defines the format, which `scripts/mu.js` reads: an int 76543, a version (the stock parts use 4 and 5; older files use older material and animation records, not read), a name, then the root transform (name, position, rotation as a quaternion, scale) and entries until an END entry. Entry types: 0 child transform (recursive), 1 end, 2 animation, 3 and 25 mesh collider, 4 and 26 sphere, 5 and 27 capsule, 6 and 28 box, 7 mesh filter, 8 mesh renderer, 9 skinned mesh renderer, 10 materials, 12 textures, 23 light, 24 tag and layer, 29 wheel collider, 30 camera, 31 particles (not read). A mesh is entry 13, a vertex count and a submesh count, then 14 vertices, 15 and 16 uv sets, 17 normals, 18 tangents, 19 one submesh's indices, 20 bone weights, 21 bind poses, 32 vertex colours, 22 end. 284 of the 287 version-5 stock models and 147 of 155 version-4 ones are consumed to the last byte (the rest hold particle emitters). **The root's own position is not applied** (112 of 190 stock models carry an authoring offset; the pod's is -8 m): children are placed relative to the part's origin.

`ModuleRCS.GetPotentialTorque`: for every transform named `thrusterTransformName` (`FindThrusters`), the thrust on the craft is `-transform.up` (`-transform.forward` with `useZaxis`) times `thrusterPower * thrustPercentage / 100`, and its torque is `(position - centre of mass) x force`. The game's per-module estimate keeps only the last helping thruster of each sign per axis; real flight fires all of them, which is what the app sums. Part variants (the RV-105 block: Angled, 2/3/4/5 horn) switch thruster objects through `ModulePartVariants` `GAMEOBJECTS` (`false` hides an object and everything under it); the first variant (`baseVariant`) is the default.

## Asteroids, comets and the claw

Read from the part files and `ModuleAsteroid.OnStart`: the asteroid's mass is `PSpaceObject.volume x density` (density 0.03 in the part file) of a procedural mesh built from `Procedural/PA_<size class>` (a Unity asset) with the radius scaled by `Random.Range(minRadiusMultiplier, maxRadiusMultiplier)`, so it cannot be tabulated from the config files. The comet manager's limits and spawn curves are in `Squad/Resources/CometDefs.cfg` (comets spawn 1.5 to 2.5 home-orbit radii from the Sun; fragments break off above 10 kPa dynamic pressure). `ModuleGrappleNode` capture values are in the claw part files and are read into the part data (`dock` entries with `grapple: 1`); the Rendezvous tab checks them.

### Older model versions (0 to 3)

Stock ships 259 models of versions 0 to 3 (the older deprecated parts, many tanks and aero parts, props and effects). Versions below 4 use `PartReader.ReadMaterial` (a shader number 1 to 16 and that shader's fixed list of textures, colours and floats, decoded from the IL) instead of `ReadMaterial4`; version 0 has no shadow flags in its renderer entry; and files of versions 0 to 2 carry one extra float after the scale of every transform. The game's `ReadChild` has no such read, which suggests the game would not load those files, but skipping it makes all 101 stock files of versions 0 to 2 read to the last byte. With this, every stock model of versions 0 to 5 is consumed exactly except the 21 that contain particle emitters (effects, not part geometry).
