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
| Engines, tanks, staging | `ModuleEngines(FX)`, `ModuleGimbal`, `ModuleDecouple`, `ModuleToggleCrossfeed`, fuel flow | done for delta-v and ascent | craft.js, flightsim.js | stock KSP 1.12 has no ignition counts or ullage (read from `ModuleEngines`: only `allowRestart`, `allowShutdown`, `throttleLocked`, `minThrust`, `ignitionThreshold`); throttle spool-up, RCS and monopropellant use |
| Aerodynamics | `ModuleLiftingSurface`, `ModuleControlSurface`, `ModuleAeroSurface`, drag cubes | done for forces; stability derivatives and modes | aero.js | no tested comparison with real flights (see [calibration](calibration.md)); aero heating |
| Jet engines and intakes | `ModuleEngines`, `ModuleResourceIntake` | done | aero.js | afterburner and mode switching beyond RAPIER, flameout margins |
| Rotors and propellers | `ModuleRoboticServoRotor`, `ModuleControlSurface` blade path | partial | aero.js | cyclic and collective are counted for control only, not for trim; flapping and blade stall; hinges, pistons and rotation servos only as a static load check (robotics.js), not simulated (`ModuleRoboticServoHinge/Piston`, `ModuleRoboticRotationServo`, `ModuleRoboticController`) |
| Landing gear, wheels | `ModuleWheelBase`, `ModuleWheelSuspension`, `ModuleWheelSteering`, `ModuleWheelBrakes`, `ModuleAnimatorLandingGear` | partial | aero.js, rover.js, chassis.js, airroute.js | the weight on each wheel from statics (wheel positions and centre of mass, with the load transfer on a slope) sets each wheel's traction; spring rate, damping, sag, steering against speed and brake torque come from the part values (chassis.js); the wheel collider's own response beyond the static sag, tyre slip and gear speed limits are not simulated |
| Rover travel | wheel motors, terrain | partial | rover.js | the route search on the exact ground (it is only checked on it, see [terrain](terrain.md)); traction on the real surface |
| Terrain | `PQS` modules | yes | pqs.js, landing.js, rough-data.js | height maps, simplex, libnoise, Voronoi craters, land classes, flat areas, decals, planet modules: heights equal the game's to a few millimetres where the game places objects on the surface; the collision mesh (a lattice about half a metre off the true ground) is not modelled |
| Power | `ModuleDeployableSolarPanel`, `ModuleGenerator`, `ModuleAlternator`, RTG, fuel cells | done | energy.js, handling.js | alternator output is rate x throttle (Maneuvers tab charge line); rotor alternators are not counted |
| Heat management | `ModuleCoreHeat`, `ModuleActiveRadiator`, `ModuleDeployableRadiator`, `ModuleHeatEffects` | partial | heat.js | core heat of drills, converters and RTGs and the radiators that cool them are done (see [heat](heat.md)); the radiator's own radiation to space, engine and exhaust heat, `ModuleHeatEffects` |
| Life support | none in stock | not applicable | | |
| Crew | `ModuleCommand`, `ModuleExperienceManagement`, `ModuleSAS`, `ModuleReactionWheel`, `ModuleTripLogger` | partial | craft.js (crew mass), career.js (hire cost), handling.js (reaction-wheel torque, turn times, RCS delta-v) | RCS thruster torque and thrust per direction (positions inside the model files), SAS turning-rate limits, experience effects beyond science |
| Science | `ModuleScienceExperiment`, `ModuleScienceContainer`, `ModuleScienceLab`, `ModuleScienceConverter`, `ModuleEnviroSensor`, `ModuleGPS` | done for science values | career.js, landing.js, lab.js | the lab's research rate is done (Career tab); the lab bonus on transmitted science, data transfer rates between containers, instrument ec use |
| Breaking Ground | `ModuleGroundExperiment`, `ModuleGroundSciencePart`, `ModuleGroundExpControl`, ROCs | done for deployed science; rocks placed to the quad | career.js, landing.js, resources.js, rocs.js | which ground quad holds how many rocks of which type is computed (Resources tab); the spot inside a quad is not (see below) |
| Resources and mining | `ModuleResourceHarvester`, `ModuleResourceConverter`, `ModuleResourceScanner`, `ModuleOrbitalSurveyor`, asteroids, comets | partial | netplan.js, career.js | the seeded ore map (`GameSeed`, see below), drill heating, asteroid and comet drilling |
| Contracts, career, finance | `ProgressTracking`, contracts, strategies, facilities | partial | career.js, contracts.js | the contract TYPE pick is replayed from a seed and the weights (verified on the offers of one save) and the weights are shown with their drift; the details a type then draws (body, parameters, reward) depend on the whole game state in dozens of classes and are not reproduced; future offers cannot be predicted at all, because the game seeds each refresh from the clock of the computer (see below); the offers in a save are read |
| Docking and grappling | `ModuleDockingNode`, `ModuleGrappleNode` | partial | rendezvous.js, docking.js | rendezvous and the final approach are planned (see [rendezvous](rendezvous.md)); the port rules (mating, acquire and capture limits, magnet force) are read from the code; the magnet strength slider and the alignment torque are simulated in a plane (docking.js); contact between the faces and grappling are not |
| Rendezvous and manoeuvres | burns, nodes, gravity assists, aerobraking | partial | trajectory.js, transfer.js, rendezvous.js, maneuver.js | the flyby is one patched-conic hyperbola on a circular world orbit; aerobraking uses one constant ballistic coefficient; burns are impulsive; node targeting across a sphere-of-influence change |
| Fairings, cargo, inventory | `ModuleProceduralFairing`, `ModuleCargoBay`, `ModuleInventoryPart`, `ModuleCargoPart` | partial | flightsim.js (fairing mass and shielding), craft.js (mass and price of stored items, stacks and stored tanks' contents) | cargo bay shielding, inventory volume and slot limits, items on a kerbal |
| Parachutes | `ModuleParachute`, `ModuleEvaChute` | done for the opening sequence | aero.js, flightsim.js | opening pressure and height, semi-deployed stage, opening load and touchdown speed are flown; a chute torn off above its safe deploy speed (heat limit) and the rest of the craft's drag are not |
| Lights, animation, variants | many | not needed | | |
| Mission builder | `Expansions.Missions` | reader and checker | missionfile.js | the missions' own logic (AND/OR/THEN, restarts, events) is not run; building a mission inside the app |

## Seeds that live in a save

A `persistent.sfs` carries several seeds, and they matter for different things:

* **Terrain.** The terrain noise seeds are fixed in the planet definitions inside the game (for example `453453435` for Kerbin's simplex layer), so every save of the same game version
  has the same terrain. There is nothing to import for it. The noise tables are filled by Unity's random generator right after it is seeded, so they are the same every run; `js/pqs.js` ports the generator (see [terrain](terrain.md)).
* **`GameSeed`** in the `ResourceScenario`, and `Seed` in the `GAME` node: the game's resource maps (ore, rock, etc.) are noise seeded from `GameSeed`, a body and a resource name, so ore
  distribution differs from save to save. The ore map is ported (Resources tab, see [resources](resources.md)); it follows the game's code but has not been compared with a scan in the game. The ground quads that hold rocks are computed; the spot inside a quad is not.
* **`ROCSeed`**, `ROCMissionSeed`: where Breaking Ground rocks are placed. Ported down to the ground quad (js/rocs.js, RESEARCH "Rock placement"): quad names, the cube-sphere geometry, the area the game measures, the biome rule, the count and the roll with the seeded random generator. Not ported: the lattice vertex each rock stands on, because it is drawn after `Random.rotation`, whose draw count is in Unity's native code. No rock position exists in a save to check against (ROCScenario is empty), so the whole thing is unverified against the game.
* contract seeds: each refresh starts from the computer's clock, and the details of a contract are drawn from a seed mixed with a random GUID made at that moment (RESEARCH, "Contract generation"), so neither the next offers nor their details can be predicted; the seed of an existing contract is saved with it and replays its type. Porting the per-class details would only reproduce what the save already holds. Waypoint seeds: not useful for planning.

## Next, in order of what the aim needs

1. Reference flights from the real game (see [calibration](calibration.md)).
2. Heat of engines and re-entry (skin, ablators).
3. Docking: the contact between the port faces and the alignment torque (the rules for mating, capture and the magnets are in); Making History missions are walked through by the game's rule but not built in the app.
4. The rest of the seeded maps: the terrain modules not ported yet (space-centre flattening, Kerbin's land classes, the small worlds' offset and noise modules, Minmus) and the quad tree for the exact spots of Breaking Ground rocks.
5. Mod support: read part configs and Module Manager patches for the popular packs; the antenna and planet-pack importers are the template.
