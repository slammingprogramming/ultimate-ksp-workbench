# Coverage: what of the game the workbench models, and what is next

The aim is to calculate, simulate and plan every part of Kerbal Space Program 1: first the stock game with its two expansions (Making History, Breaking Ground), later popular mods.
This page is the map. It was made by listing the game's part modules (`PartModule` classes in `Assembly-CSharp.dll`, 117 of them, read with `tools/ildump`) and the game's
systems, and checking each against the code in this repository. **Done** means the game's own numbers or rules are used and tested; **partial** says what is missing.

## Systems

| System | Game classes | State | Where | Missing |
|---|---|---|---|---|
| Communications | CommNet, `ModuleDataTransmitter`, `ModuleDeployableAntenna` | done | Link, Finder, Reach, Scenario, Tracker, Planner, Network, Network plan | mod antenna multipliers beyond the packs listed |
| Orbits and patched conics | `Orbit`, `OrbitDriver` | done (no perturbations, as in the game) | orbits.js, trajectory.js | none |
| Transfers and windows | none (maths) | done between sibling bodies | transfer.js, Missions | non-sibling Lambert chains, gravity assists, aerobraking plans |
| Re-entry and plasma | `FlightIntegrator` (convection, radiation, conduction, occlusion cones), `ModuleAblator`, atmosphere curves | done for the equations; simplified shading | reentry.js, thermal.js, flightsim.js `descend` | core, exposed skin and unexposed skin per part with the game's convergence factor, part-to-part conduction, sunlight, engine heat; the shock cones are worked out from bounding boxes and the planet's own light is a number you give; not compared with a flight |
| Engines, tanks, staging | `ModuleEngines(FX)`, `ModuleGimbal`, `ModuleDecouple`, `ModuleToggleCrossfeed`, fuel flow | done for delta-v and ascent | craft.js, flightsim.js | engine failure and ignition limits (`ModuleEnginesFX` ignitions, `ullage`), throttle limits per engine, RCS and monopropellant use |
| Aerodynamics | `ModuleLiftingSurface`, `ModuleControlSurface`, `ModuleAeroSurface`, drag cubes | done for forces; stability derivatives and modes | aero.js | no tested comparison with real flights (see [calibration](calibration.md)); aero heating |
| Jet engines and intakes | `ModuleEngines`, `ModuleResourceIntake` | done | aero.js | afterburner and mode switching beyond RAPIER, flameout margins |
| Rotors and propellers | `ModuleRoboticServoRotor`, `ModuleControlSurface` blade path | partial | aero.js | cyclic and collective are counted for control only, not for trim; flapping and blade stall; hinges, pistons and rotation servos only as a static load check (robotics.js), not simulated (`ModuleRoboticServoHinge/Piston`, `ModuleRoboticRotationServo`, `ModuleRoboticController`) |
| Landing gear, wheels | `ModuleWheelBase`, `ModuleWheelSuspension`, `ModuleWheelSteering`, `ModuleWheelBrakes`, `ModuleAnimatorLandingGear` | partial | aero.js, rover.js, chassis.js, airroute.js | the weight on each wheel from statics (wheel positions and centre of mass, with the load transfer on a slope) sets each wheel's traction; spring rate, damping, sag, steering against speed and brake torque come from the part values (chassis.js); the wheel collider's own response beyond the static sag, tyre slip and gear speed limits are not simulated |
| Rover travel | wheel motors, terrain | partial | rover.js | the route search on the exact ground (it is only checked on it, see [terrain](terrain.md)); traction on the real surface |
| Terrain | `PQS` modules | yes | pqs.js, landing.js, rough-data.js | height maps, simplex, libnoise, Voronoi craters, land classes, flat areas, decals, planet modules: heights equal the game's to a few millimetres where the game places objects on the surface; the collision mesh (a lattice about half a metre off the true ground) is not modelled |
| Power | `ModuleDeployableSolarPanel`, `ModuleGenerator`, `ModuleAlternator`, RTG, fuel cells | done | energy.js | alternators |
| Heat management | `ModuleCoreHeat`, `ModuleActiveRadiator`, `ModuleDeployableRadiator`, `ModuleHeatEffects` | partial | heat.js | core heat of drills, converters and RTGs and the radiators that cool them are done (see [heat](heat.md)); the radiator's own radiation to space, engine and exhaust heat, `ModuleHeatEffects` |
| Life support | none in stock | not applicable | | |
| Crew | `ModuleCommand`, `ModuleExperienceManagement`, `ModuleSAS`, `ModuleReactionWheel`, `ModuleTripLogger` | partial | craft.js (crew mass), career.js (hire cost) | torque of reaction wheels and SAS holds as control power, experience effects beyond science |
| Science | `ModuleScienceExperiment`, `ModuleScienceContainer`, `ModuleScienceLab`, `ModuleScienceConverter`, `ModuleEnviroSensor`, `ModuleGPS` | done for science values | career.js, landing.js | lab data transfer rates, converter scheduling, instrument ec use |
| Breaking Ground | `ModuleGroundExperiment`, `ModuleGroundSciencePart`, `ModuleGroundExpControl`, ROCs | done for deployed science | career.js, landing.js | ROC placement from the save's `ROCSeed` (see below) |
| Resources and mining | `ModuleResourceHarvester`, `ModuleResourceConverter`, `ModuleResourceScanner`, `ModuleOrbitalSurveyor`, asteroids, comets | partial | netplan.js, career.js | the seeded ore map (`GameSeed`, see below), drill heating, asteroid and comet drilling |
| Contracts, career, finance | `ProgressTracking`, contracts, strategies, facilities | partial | career.js | contract generation is not reproduced: `ContractSystem.GenerateContract` advances a seed per attempt, and each contract type's `Generate` picks bodies, parameters and rewards from the career state at that moment (dozens of classes, each with its own random draws); the offers in a save are read, future offers are not predicted |
| Docking and grappling | `ModuleDockingNode`, `ModuleGrappleNode` | partial | rendezvous.js, docking.js | rendezvous and the final approach are planned (see [rendezvous](rendezvous.md)); the port rules (mating, acquire and capture limits, magnet force) are read from the code; the magnet strength slider and the alignment torque are simulated in a plane (docking.js); contact between the faces and grappling are not |
| Rendezvous and manoeuvres | burns, nodes | partial | trajectory.js, transfer.js, rendezvous.js | non-impulsive burns, node targeting across a sphere-of-influence change |
| Fairings, cargo, inventory | `ModuleProceduralFairing`, `ModuleCargoBay`, `ModuleInventoryPart`, `ModuleCargoPart` | partial | flightsim.js (fairing mass and shielding) | cargo bay shielding, inventory mass |
| Parachutes | `ModuleParachute`, `ModuleEvaChute` | partial | aero.js, flightsim.js | opening heights, semi-deployed stage, failures at speed |
| Lights, animation, variants | many | not needed | | |
| Mission builder | `Expansions.Missions` | reader and checker | missionfile.js | the missions' own logic (AND/OR/THEN, restarts, events) is not run; building a mission inside the app |

## Seeds that live in a save

A `persistent.sfs` carries several seeds, and they matter for different things:

* **Terrain.** The terrain noise seeds are fixed in the planet definitions inside the game (for example `453453435` for Kerbin's simplex layer), so every save of the same game version
  has the same terrain. There is nothing to import for it. The noise tables are filled by Unity's random generator right after it is seeded, so they are the same every run; `js/pqs.js` ports the generator (see [terrain](terrain.md)).
* **`GameSeed`** in the `ResourceScenario`, and `Seed` in the `GAME` node: the game's resource maps (ore, rock, etc.) are noise seeded from `GameSeed`, a body and a resource name, so ore
  distribution differs from save to save. The ore map is ported (Resources tab, see [resources](resources.md)); it follows the game's code but has not been compared with a scan in the game. Rock placement is not ported.
* **`ROCSeed`**, `ROCMissionSeed`: where Breaking Ground rocks are placed. Read so far: the scatter is done per quad of the terrain mesh (`PQSMod_ROCScatterQuad`), seeded from the save's ROC seed plus the string hashes of the body's object name and of the rock type (`LandClassROC`); reproducing it needs the game's quad tree (the vertex lattice and quad names), which is not ported, and there is no ground truth in the saves to check against.
* contract and waypoint seeds: not useful for planning.

## Next, in order of what the aim needs

1. Reference flights from the real game (see [calibration](calibration.md)).
2. Heat of engines and re-entry (skin, ablators).
3. Docking: the contact between the port faces and the alignment torque (the rules for mating, capture and the magnets are in); Making History missions are walked through by the game's rule but not built in the app.
4. The rest of the seeded maps: the terrain modules not ported yet (space-centre flattening, Kerbin's land classes, the small worlds' offset and noise modules, Minmus) and rock placement from `ROCSeed`.
5. Mod support: read part configs and Module Manager patches for the popular packs; the antenna and planet-pack importers are the template.
