# Changelog

All notable changes to Ultimate KSP Workbench (called KSP CommNet Workbench up to 1.7.0). Versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed
- **Builder loader check follows the game's template loader** (`ShipTemplate.LoadShip`): the root is the one part nobody lists as a child, names are cut at the first underscore, no root is an error.
- **Astronaut Complex**: the active crew count (available, assigned, missing) is shown against the limit; the "Max Level" figure is documented as display-only (no enforcement found in 17 game classes).

## [1.9.0] - 2026-12-31

### Added
- **Parachute heat** (Aircraft tab, `js/chute.js`): the game's safe / risky / unsafe deployment verdict from the canopy's shock temperature, with the fastest safe and risky speeds.
- **Contracts in a save** now keep what they ask for (subject, rock type, body, orbit numbers...) and the state of each parameter; hover a contract in the Career tab.
- **Builder: loader check** on Download (`validateFile`): the rules a craft file must meet to load, checked on the text; all stock craft pass.
- **Builder: fuel margin slider** (0 to 50% extra delta-v) for trim fuel and the best fuel split.
- **Code of conduct** replaced by the Contributor Covenant 2.1 (reports go over the existing SimpleX channel).
- **Builder: best fuel split** (lightest or cheapest) between the stages for a target delta-v, with a lift-off thrust-to-weight floor.
- **Science storage rules** (Maneuvers tab): capacity, repeats, reach and in-flight transfer rules of every data container on a craft. SAS: documented that it is torque-limited (no separate turn-rate cap).
- **Model files of versions 0 to 3** are read by `scripts/mu.js` (older material block, version-0 renderer, the extra transform float): all stock models of versions 0 to 5 read to the last byte except 21 particle-effect files.
- **Module Manager path selectors**: `@PART[x]/MODULE[y] { ... }` and `@MODULE[x]/key = v`.

### Fixed
- **Browser-only bug**: `js/craft.js` and `js/builder-check.js` read `root.KSPFlightData` inside their factory, where `root` is not in scope; a try/catch hid the error in the page, so engine Isp curves and inventory data were missing there (Node was fine). Sea-level / "here" delta-v and the inventory check now work in the browser.

## [1.8.0] - 2026-12-23

The project is now called **Ultimate KSP Workbench** (it was KSP CommNet Workbench). The GitHub Pages address changed to `https://slammingprogramming.github.io/ultimate-ksp-workbench/`; saved settings and old share links keep working. Releases and the Pages site are now published from version tags only.

### Added (RCS lever arms, lab bonuses)
- **RCS thruster layout** (Maneuvers tab turning card, `Handling.handling().rcs.layout`): where every thruster sits and points (read from the part model files by a new reader of the game's `.mu` format, `scripts/mu.js`: it consumes the stock version 4 and 5 models to the last byte, except the particle-flame ones), the torque it makes about the centre of mass, the capacity per axis in each sense, the turning acceleration and turn times with RCS, the net push left over when the helping thrusters fire (thrusters on one side make the craft drift), and the push and residual torque per translation axis. Part variants respected (RCS block horns).
- **Research lab: what a result is worth** (Career tab): the lab's own value of a result with the surface, same-body and home-world factors from the game (`UpdatePageLabValue`), the data it stores and the science it pays; transmitting gets no lab bonus (its bonus is the signal-strength one).
- Retired parts that old crafts use now count in mass and price (tanks and passive parts; engines and decouplers are still reported missing).

### Added (craft builder)
- **Builder tab** (`js/ui-builder.js`, `js/builder.js`, `js/builder-check.js`, `js/parts-data.js`, docs/builder.md): build a rocket (VAB) or plane (SPH) from the stock parts, see it in side, front and top views with the centres of mass, lift and thrust, and download a `.craft` for the game. Open a craft from the game, change it, save it. Live analysis (mass, price, delta-v by stage, thrust-to-weight, pitch and yaw stability, the turning moment of one-sided drag, thrust off the centre of mass, and for planes the stall speed, top speed, take-off run, glide and wheel position) with plain-language problems and automatic fixes: staging that reproduces the game's own for Kerbal X and Orbiter One, thrust limiters that balance the engines, tail fins. Mirror symmetry for planes. The part catalogue (516 parts including the game's retired ones) is generated from the game's configs; placement is checked on 465 real joints, and all 1.10+ crafts in the game's saves survive a read-and-write round trip. Not loaded in the game itself: say so if the game rejects a craft. Undo and redo (buttons, Ctrl+Z, Ctrl+Y). Inventory check: items carried in a part's inventory against its slots and litres. Undo and redo (buttons, Ctrl+Z, Ctrl+Y). Inventory check: items carried in a part's inventory against its slots and litres. Kerbal experience rules in the Career tab (best entry per body over the whole career log, training entries, Astronaut Complex limits, a kerbal's real log from a save). Claw capture check in the Rendezvous tab.
- **Delta-v where you are** (Builder): the Analysis shows vacuum, sea-level and "here" figures for a chosen world and altitude, and the stage table has vacuum, sea level and here columns with Isp and thrust-to-weight at that pressure, as the game's own readout does (engine Isp read from each part's curve).
- **From a save**: kerbals with their flight logs, asteroids and comets (the real mass once the object was loaded in the game, otherwise flagged unknown), science collected per world. Optimisers: trim the fuel to a target delta-v (bisection on the tank fill) and slide the main wings until a plane is stable with a healthy margin.

### Added (maneuvers, intake fix)
- **Maneuvers tab** (`js/maneuver.js`, `js/ui-maneuver.js`, docs/maneuvers.md): gravity-assist calculator (turn, periapsis for a wanted turn, speed and orbit after the pass seen from the star), aerobraking passes through the world's own atmosphere curves with the periapsis that gives a wanted apoapsis in one pass, orbit lifetime in an atmosphere, burn time and the start before a manoeuvre node from a craft's stages, and a delta-v table of the system from a parking orbit (cheapest windows, simulated climbs).
- **Air intakes face the way their model faces**: the radial air scoop and the radial ram intake open along +Z of the part, not +Y, which the data builder now reads from the `.mu` model files. The shipped Albatross 3 was starved of air at every speed in the model (flat 9 units/s) and now takes off (about 385 m); the earlier explanation in the notes (low-speed starvation) was wrong and is corrected.
- **Parachute opening sequence** (Aircraft tab, `Aero.chuteDescent`): the game's states (armed, semi-deployed above the opening pressure, fully deployed under the deploy height), the animation times and drag blending read from `ModuleParachute`, giving where each chute opens, the opening load and the touchdown speed.
- **Turning in space** (Maneuvers tab, `js/handling.js`): reaction-wheel torque of every part over the craft's moment of inertia gives the turning acceleration and the time to turn 45, 90 and 180 degrees about each axis, and the delta-v the monopropellant holds. RCS thruster torque is not computed.
- **Module Manager patches** (`js/modmanager.js`, docs/settings-and-mods.md): the antenna import and the Missions tab's mod parts apply patch files (`@`, `%`, `+`, `-`, `!` nodes and values, arithmetic and regex, `:HAS`, `:NEEDS`, the pass order, `#$ref$`) to the parts selected with them before reading, and say which patches did nothing.
- **Research lab** (Career tab, `js/lab.js`): the Mobile Processing Lab's science from stored data (the converter's decay rule read from the game: multiplier × scientists × data ÷ 10^researchTime, scientists count 1 + 0.25 × level), days to the 500 cap, half-life and charge.
- **Inventory mass**: items stored in an inventory (`STOREDPARTS` in the craft file: jetpacks, repair kits, chutes, science kits, stored tanks) add their mass and price to the craft, in every mass calculation.
- **Alternators** counted in the charge line of the turning card (rate x throttle, read from the part files).
- A jet craft with no air intake part at all is warned about; take-off tries later rotation speeds when the first leaves too little thrust to swing the nose up.

### Added (rocks and contracts)
- **Rock quads** (`js/rocs.js`, Resources tab "Which ground quads hold rocks"): the game's cube-sphere quads (names, geometry, the deepest level of each body, the area it measures), the biome rule and the seeded count and roll, run for every quad around a point with a save's rock seed. The spot inside a quad is not computed (the draws after `Random.rotation` are in Unity's native code); nothing was compared with a rock in the game. `tools/unityscan` now writes `levels.json` (the quad levels).
- **Contract batches** (Career tab): contracts made in one refresh share their weights, so a batch is checked against the weights of the save and the totals that would have explained it are listed; why contract details cannot be ported (a random GUID is mixed into their seed) is in the docs.
- **Surface rocks to expect** (Resources tab, `Resources.rocQuad`/`rocTable`): the game's rule for how many Breaking Ground rocks of each type a quad gets (frequency x area, with the one-rock roll below one), per body, biome and area. The exact spots are not computed: the quad names and vertex lattice that place them are not ported (docs/resources.md, RESEARCH).
- **Contract weights** (Career tab, `js/contracts.js`): the weights the game uses to pick the type of each new contract, how accepting and declining move them, the chance of each type on one pick, and the replay of the pick from a contract's seed (exact: 11 of 11 offers of a save with default weights). Which contract comes next cannot be predicted: the game seeds each refresh from the computer's clock.

### Added (best settings, fixes)
- **Mission builder** (`js/missionbuild.js`, `js/ui-missionbuild.js`, a card on the Mission files tab): write a Making History `persistent.mission` from a chain of steps; the file has no checksum, and the flow table is computed. Walked with the reader before download. Not tested in the game.
- **Best settings tab** (`js/optimize.js`, `js/ui-optimize.js`, `js/staging.js`; docs/optimization.md): one search engine that works on the game's slider steps, and calculators for the wheel sliders (spring, damper, brake, steering limiter for a speed), take-off rotation (speed and pitch), servo speed/limit/damping, and the staging delta-v split for the lightest rocket, plus a map of every other optimiser in the app. The Rendezvous tab gains "Find the best magnet strength and closing speed".
- **Docking port faces** are solid discs of the port's size: a fast approach bumps before capture (assumed restitution 0.25; collider meshes not read).
### Fixed
- **Pitch controls:** a zero sign for a control surface fell back to +1, so canards deflected the same way as elevators. Craft with canards or elevons on delta wings (Aeris 3A and 4A, Skywinder, Ravenspear Mk3...) could not be trimmed below about 115 m/s and showed a glide ratio of 2.7; they now trim at low speed and the Aeris 3A glides at 8.
- **Take-off** now rolls with the nose level and rotates at a speed (default: the speed at which the lift at the take-off pitch carries the weight), instead of starting the run with the nose up. Runs are longer and more realistic.
### Added (docking, servos, wheels, route planning)
- **Air route planner** (`js/airroute.js`, `js/ui-airroute.js`, a card in the Aircraft tab): the fastest, thriftiest or balanced flight from one strip to another along the great circle: ground roll, climb at the best rate at every height, cruise with the trim solved again as the propellant burns (the planet's spin and the centrifugal relief change the lift needed), power-off descent, 3 degree approach, landing roll, with the speeds to fly, the runway length needed at both ends (with margins) against the strip you give, how the craft turns round, waypoints, the other altitude and speed pairs it tried, and an out-and-back with time on the ground (refuelled or not). Cruise settings at which the elevators run out are left out, and said so. A **strip finder** searches the exact ground (terrain pack) for flat strips of the length the craft needs. See docs/flight.md.
- **Docking: magnet strength** (`acquireForceTweak`, the slider "Docking Acquire Force", 0 to 200 %): `Dk.simulate` flies two ports together in a plane with the magnet force and torque of the game's code and says whether they capture; `Dk.tweakRange` finds the strengths that work. Light vessels need a weaker magnet.
- **Servos: the hinge axis comes from the part file** (`mainAxis`, the part's rotation and the saved `servoTransformRotation` give the axis and the angle, so loads are no longer worst case), the drive spring and damper of the game's joint, and a motion simulation (`Rb.move`): time, overshoot and the sag under load.
- **Wheels: suspension, steering and brakes** (`js/chassis.js`, a Rover tab card): spring rate and damping from the part values, the static sag, a step and a touchdown, steering angle against speed and the turning circle (about the axle line of the wheels that do not steer), brake torque from the saved slider and the stopping distance on a slope.

### Added
- **Exact ground, tighter checks.** The saves hold `hgt` (height above the game's collision mesh) and `nrm` (ground normal) for landed objects. Objects the game places on the surface match the generator to 0.003 m (ten places on Duna and Kerbin); flags, Kerbals, rovers and landers match the collision mesh to 0.02 to 0.9 m, mostly within 0.45 m (was 0.5 to 2.4 m against object altitudes). Ground normals agree to about a degree. See docs/terrain.md.
- **Landing: search on the exact ground** (`Land.findExactGen`, button "Find on the exact ground"): every region sampled on the generator for the slope over the width of your vessel; works on bodies without a height map. `Pqs.footprint` (tilt, fall direction, relief, pitch and roll of a vessel standing on a point; used in the Landing and Rover tabs) and `Pqs.offset` (steps in the tangent plane, safe at the poles).
- **Slopes of the exact ground ship in `js/rough-data.js`** (new `scripts/build-slope-data.js`, replaces the roughness builder that used its own random tables): the Landing finder and the cell routes now see the real 10 m slopes everywhere, and Minmus, Ike, Gilly, Bop and Pol have slopes.
- **Route planned on the exact ground** (`Rover.refine`, Rover tab card "Plan the route on the exact ground"): a corridor around the cell route as a grid of exact heights from the terrain pack, cheapest chain of moves under the slope limit, same modes and rover craft. On the Mun test route it found a faster way than the cell grid because it can go around what the cells call steep.
- **Mission files: walk through a mission** (`MF.start / advance / settle / pending`, a card on the Mission files tab): the game's rule for moving through the node graph (one active node, connected nodes tried in order, any group of tests, all tests in a group, docked nodes), with you ticking the tests you have met; score, messages and spawned vessels are logged.
- **Docking ports** (`js/docking.js`, a card in the Rendezvous tab): which ports mate, the capture and magnet limits and the pull of the magnets from the game's `ModuleDockingNode`; the part files give each port's size.
- **Servos** (`js/robotics.js`, a card in the Aircraft tab): hinge, piston and rotation servo holding load against the motor output, range, rate, sweep time and charge.
- **Rover wheel loads:** the weight on each wheel from the positions of the wheels and the centre of mass, with the load moving to the rear wheels on a climb; each driven wheel's traction now comes from its own load (was an equal share), and the Rover tab shows the weight on the driven wheels.
- **Aircraft: stability, speeds and cruising altitude** (`Aero.stability`, `Aero.speeds`, `Aero.cruiseAltitudes`): the neutral point and static margin at the trimmed angle of attack with full and nearly empty tanks (and the centre-of-mass shift), and per altitude the stall, top speed, best glide ratio and sink rate, best-range and best-endurance speeds, with the altitude for the longest range. Cards on the Aircraft tab.
- **Heating model brought to the game's structure.** Every part now has a core, an exposed skin and an unexposed skin (was one skin), all moved in 0.05 s sub-steps with the game's convergence factor (0.63) on convection and conduction; skin to skin inside the part, skin to core, core to core and skin to skin between attached parts through the attachment faces (contact area from the face that looks at the neighbour, 0.01 for a shielded one); sunlight (flux from the distance to the star's surface, split between the skins) with a Sunlight field on the engine-heat card; the density share of the game's `CalculateDensityThermalLerp`; shock shading only above Mach 1; energy-conserving swap when the exposed share changes. Still approximations: cones from bounding boxes, planet light is a number you give. See docs/RESEARCH.md section 13.
- **Radiator part radiation and engine heat.** A radiator now carries the smaller of its transfer limit and what its own skin can radiate to space before it reaches its temperature limit (`Heat.capacity`, `radiatorOwn`, `radiatorLimit`; surface from the drag cube); engines heat their own core by heatProduction x 0.025 K/s (`Thermal.burn`, an "Engine heat in a long burn" card on the Aircraft tab).
- **Re-entry heating from the game's own thermal code** (`js/thermal.js`, `scripts/build-flight-data.js` now also writes the thermal constants and each part's temperature limits and ablator): shock temperature and convective coefficient in the game's two Mach regimes, per-part skin and core temperature, radiation to the shock layer or to space, skin-to-core and part-to-part conduction, ablative shields (loss law, carried-away heat, conduction while facing the air) and the shock cones of blunt parts that shade what is behind them. The Aircraft tab's entry card replaces the Sutton-Graves figure with a per-part table (peak skin and core temperature against the limits, ablator left) and a choice of which end leads. Simplified and not compared with a real flight: see docs/RESEARCH.md section 13.
- **Landing tab:** with the terrain pack loaded, the details of a region show the exact slope statistics and the share of ground within your landing and staying tilts.
- **Mission files tab** (`js/missionfile.js`): reads a Making History `persistent.mission` (also the stock ESA ones): the steps in order with every test in words, the vessels with their build rules and allowed parts, the score on offer, and a check of your imported rockets against the rules. The mission's logic is not run. See docs/mission-files.md.
- **Rendezvous tab** (`js/rendezvous.js`): phase angle, plane-change burn at the nodes, phasing orbit for 1 to 6 laps, the cheapest intercept over a Lambert search, and the final approach. See docs/rendezvous.md.
- **Heat tab** (`js/heat.js`, generated `js/heat-data.js`): the game's core-heat rules for drills, converters and RTGs (read from its code), where the core settles with N radiators, the output at that temperature, the fewest radiators that hold the goal, warm-up time. The radiator's own radiation into space is not modelled. See docs/heat.md.
- **Exact terrain**: `js/pqs.js` ports the game's terrain generator (Unity's random generator, the game's simplex noise, libnoise, the height-map sampling and the modules), so the height of the ground at any point can be computed. The game's random tables are seeded from fixed numbers, so the ground is the same in every save. Checked against objects lying on the ground in the game's saves: within about 0.5 to 2.4 m away from the poles and the space centre. The height maps are not shipped: `scripts/build-terrain-pack.js` makes a pack from your own game, loaded in the new **Exact terrain** card. Rover routes gain "Ground at a point" and "The route on the exact ground" (real climb, steepest steps). Not yet applied: space-centre flattening, Kerbin's land classes (poles), Minmus; `FlattenOcean`/`VertexHeightOffset`/`VertexHeightNoise` (used by the small worlds) are applied but unchecked against the game. See docs/terrain.md.
- **Resources tab**: the ore map of a save, computed from its `GameSeed` with the game's own rules (`js/resources.js`): a heat map, ore at a point, the richest places. Not checked against a scan in the game. See docs/resources.md.
- **Aircraft tab:** import a `.craft` and get level flight (angle of attack, pitch-surface trim, lift and drag, thrust needed against available, pitch stability),
  an altitude envelope with the service ceiling, take-off run, range and endurance, hover for craft with vertical rotors (blade pitch, motor torque and charge),
  and a comparison on every world with air. Lift, drag cubes, jet thrust and intake curves, blade forces and the atmosphere are the game's own, read from its code and
  `Physics.cfg` / `PartDatabase.cfg` (new `scripts/build-flight-data.js` writes `js/flight-data.js`). Not yet compared with flights in the game.
- **Ascent to orbit** (Aircraft tab, `js/flightsim.js`): a time-domain two-dimensional flight from the runway or the pad with the same aerodynamics, thrust, intakes and
  fuel pools: dynamic-pressure-held climb, air to closed-cycle switch for multi-mode engines, coast and circularising burn, chart of altitude and speed, and a search over
  five dynamic-pressure limits. No staging, roll or yaw; the trim is assumed.
- **Propellers:** a best-pitch mode (a pilot working the blade pitch) next to the saved pitch; `rpmLimit` caps the rotor speed and `servoMotorLimit` its torque.
- **Slim Shuttle** reaches orbit: after the boosters a stage with too little thrust no longer chases the target altitude (the engines stay within 25 degrees of the velocity once the speed is a third of the circular speed in thin air; option `lead`); an optional `program` of flight-path angles can be given to the ascent. 13 of the stock rockets now reach orbit with the default guidance.
- **Rotor blade control**: the game does have a cyclic (found in `ModuleControlSurface.RotatingCtrlSurfaceUpdate` and the localisation file: cyclic, collective, none); the Rotor control card now shows what a full stick does per axis for the blades that answer to it. An earlier note that the game has no cyclic was wrong.
- Documentation: `docs/coverage.md` (what of the game is modelled) and `docs/calibration.md` (what outside data was found).
- **Rover routes: terrain noise inside each cell.** (Superseded by the exact slopes above: the first version ran the game's noise modules with its own random tables as a statistical stand-in.)
- **Guidance**: the pilot's kick-over and follow-the-velocity profile (box "Kick-over"), "Search the best guidance" over kick, pressure limit and acceleration limit, hot staging, a rocket that cannot lift off lights its next stage at once (or is told thrust and weight), a weak stage burns along the velocity, fairings (panel mass, shielding), parachute descent speeds, turning (load factor, rate, radius, bank, roll time), rotor control (torque balance, differential authority), tipping angles and a relay check along a rover route.
- **Flight dynamics** card (Aircraft tab): damping and stability derivatives from the part forces with every part meeting the air at the velocity of the craft plus its own turning rate, and the natural modes (short period, phugoid, Dutch roll, roll subsidence, spiral) with frequency, damping and time to halve or double; roll, pitch and yaw rates at full control. A rotor that does not point up is read as a tail rotor in the rotor control card.
- Ascent: a rocket flies straight up while it is slow (a heavy shuttle no longer nose-dives into the wind), and the pad staging never fires a separation early; Dynawing and Learstar A1 now reach orbit in the simulation.
- Ascent: a long circularising burn now starts before the apoapsis so that it is centred on it.
- **Staging** in the ascent: stage numbers, decouplers, tanks drained through the reachable parts with the game's priority, engines that run dry, a craft rebuilt after each drop; the stage table and events in the result. A craft with no engine is told so.
- **Entry from orbit** and **approach and landing** cards (peak g, dynamic pressure, heating comparison; stall, approach, glide, roll-out), **sideways stability and control** (weathercock, dihedral, control power, inertia, crosswind), **forward flight on rotors** (collective and tilt per speed), electric endurance, a warning for craft saved upright in the SPH.
- **Rover from a craft** (Rover routes tab): wheel torque curves, radius, friction and weight give the top speed, the steepest climb, the speed on each slope and the charge; the route planner uses them. `scripts/build-flight-data.js` now reads the wheel motors' torque curves and friction.
- **Rover routes** (new tab, `js/rover.js`): fastest, safest, shortest and balanced routes over the terrain grid for a slope limit and speed, reachable share of the surface, time, climb,
  biomes crossed, waypoints to copy, and the smallest slope that connects two points when none does.

### Fixed
- Exact-ground route search no longer refuses to start near a pole or across the 180th meridian: the grid is a flat plane laid over the route (azimuthal equidistant), not a latitude and longitude grid.
- Network plan: candidate base sites and route points were relays for each other, so a far-side site could look connected through its neighbours. They are probes now (own power only).
- Fuel lines in older craft files (`PARTDATA tgt`, an id after the part name) were not linked, so engines fed by a line from another tank never got propellant.
- Deprecated part names (Mainsail, Skipper, toroidal tank, ...) in the stock craft are read as the current parts.
- An engine whose top-priority tank ran dry mid-step was marked starved (the next tank's propellant is taken in the same step now).
- `rover.js` was loaded twice by `index.html` (and before the data it needs); it is now loaded once, after `flight-data.js`.
- Craft files in the older format (attachment ids without trailing fields) were not read as attached, so stacked parts counted their covered faces for drag.

## [1.7.0] - 2026-11-23

### Added
- **Energy:** the game's own rule for sunlight through an atmosphere (read from the code) replaces the fixed factor; panels lose output when hot and gain when cold
  (the game's temperature curve, with a plate estimate of the temperature); the charge that probe cores and pods already carry counts against batteries;
  electric engines (the ion engine's 8.7 charge/s) join the load list; and a mod's power parts (Near Future Solar and Electrical read correctly) can be imported from
  their part files: panels, RTGs, reactors, batteries, fuel cells, electric engines and loads.
- **CommNet:** a planet pack's antenna power multiplier (JNSQ: 4) in the settings, with a JNSQ preset; a relay-enabler flag on a vessel (the game's rule that a
  vessel with an enabled relay-enabler part relays at its transmit power); and science from transmitting counts the signal strength (the game's transmit curve).
  A hop in the Link & relay chain shows how often another body blocks the straight line between its two bodies over the next eight years.
- **Patched conics:** how many years and legs are followed is a setting (25 years and 16 legs by default); a burn can last a number of seconds and is then
  flown as short pulses, each aimed along the velocity at that moment; Plock and Karen (OPM) circle their common centre and share their period.
- **Launch windows:** transfers between different planet systems in missions (Kerbin to Laythe, Mun to Duna) with the moon ends priced from the planet window;
  an **Encounter burn** card finds the single burn from a circular orbit that reaches a moon, as prograde, normal and radial components with the arrival speed.
- **Missions and career:** ascents from thick atmospheres are simulated (a gravity turn with the body's air curves, at a thrust-to-weight you set) instead of
  needing a typed loss figure; multi-mode engines (R.A.P.I.E.R., Panther) are flown in their closed-cycle (or first) mode with the air-breathing delta-v shown
  beside it; mod parts can be imported from their part files so rockets that use them still get a price, a mass and a delta-v; pad and runway size and mass limits
  are checked (the size comes from the craft file); records (altitude, speed, distance, depth) in their five steps with the rewards; hiring cost by the number of
  Kerbals; active strategies apply to launch, recovery and contract money; contract rewards use the destination weight; the funds gain multiplier is applied
  only where the game applies it.
- **Network plan:** ore on a body and the time to refuel a lander from it (the drill and converter numbers from the game, the engineer's crew bonus, the
  abundance you enter or the range of the body), launch cost per relay and expected contract income in the funding check, and a local search that
  nudges each ring's altitude and inclination when the first pick can be bettered.
- **Landing tab:** seismometer crash speeds in an atmosphere come from a drop through the body's air (light probe and dense slug).
- **Relay planner:** the coverage map's probe antenna and window length can be chosen.
- Interface languages: 19 more labels in the five languages.

### Changed
- **Missions:** the Eve and Duna style `ascent` and `launch` legs no longer ask for a loss figure; they use the simulated gravity turn (a typed figure still wins).

## [1.6.0] - 2026-11-23

### Added
- **Energy tab:** the sunlight a vessel or base really gets over the planet's year (distance to the star, eclipses by planets and moons, night on
  the ground, a polar orbit's seasons), and what carries your loads: solar panels, RTGs or fuel cells plus the batteries for the longest darkness and
  any burst, lightest first, with mass, price and what to unlock for your career. The Network plan tab shows the same power line for each planned
  relay group.
- **Interface languages:** Spanish, German, French, Brazilian Portuguese and Japanese for the tab names, settings, buttons, labels and table headers
  (about 260 texts). The translations are machine-made and unreviewed; long explanations stay English. See `docs/translations.md`.
- **JNSQ check:** `scripts/check-planet-pack.js` runs a real planet pack (JNSQ by default) through the importer, the world and the planner; the monthly
  workflow runs it. The importer now reads Kopernicus `displayName`s, recognises gas giants made from the Jool, Sarnus, Urlum and Neidon templates,
  and the Network plan tab no longer plans landers on them. The Reentry tab says it always uses the stock bodies and atmospheres.
  JNSQ's own CommNet patch (antenna power x4, DSN modifier 4 recommended) is documented but not applied automatically.

## [1.5.0] - 2026-11-23

### Added
- **Network plan tab:** list the sites that must stay connected (stations, labs, bases, mining sites, parked landers, rovers and aircraft that roam)
  and get a relay network built to your uptime goal, either all at once or in stages that keep the earlier stages' relays. It uses the relay
  planner's simulation, and with a career loaded it builds only with antennas you have researched and bought, then lists what to unlock
  (the antennas, the research order and its science, the part prices) and whether a Tracking Station upgrade is needed, with the cost of
  each stage against your funds and science.
- **Placement advice:** station and lab orbits (the body's low and high space science multipliers, the period, the delta-v to land and return),
  a reusable lander's propellant and the ore that refills it (the game's ISRU ratios), and base or mine candidates on flat ground with several
  biomes in reach, scored by how well they see the network. A table of where to earn science, ranked by science per delta-v.
- **Terrain margin for surface sites:** an optional elevation mask (5°, 15°, 30°) for landed sites and roaming vehicles. The stock game has
  no terrain occlusion, so this is for mods and caution; a failing site is offered high ground for a relay lander.
- **Seismometer crash planner (Landing tab):** the mass to drop for one crash and for several at your speed and at the speeds from a low
  orbit and from far away, the distance band that pays at least 90%, and the best impact point for two or more sensors.

### Fixed
- Research costs no longer depend on the order of the goals (`Career.techPlan` chose a parent too early when another goal supplied it).
- Parts bought in a save are matched to a craft's parts by name: the old pattern turned every character into an underscore, so any bought
  part of the same name length counted.
- The repository test compares README links with an exact match (CodeQL alert 3 was a false positive on the earlier form).

## [1.4.0] - 2026-11-22

### Added
- **Landing tab, Breaking Ground:** deployed science is now worked out the way the game pays it. Plan how many of each instrument,
  who sets them down (scientist level, or anyone else) and the power; the tab gives science per hour, the total and the time to
  reach it, with the body's landed multiplier, the diminishing-returns share for several of one kind (the best one at 100%, the
  rest at the table's share), half rate for solar-only stations while you are away, and your difficulty's science gain. A power
  budget says how many solar panels or RTGs the station needs (engineers add power).
- **Seismometer impacts:** give the mass, speed and distance of a crash and the Landing tab gives the science it earns and how many
  such impacts fill the subject, by the game's formula (impact energy against the body's energy scale, the sensor's rate, the
  distance curve from the part's config, the cap). It also says how big one impact must be to fill the subject alone.

## [1.3.1] - 2026-11-22

### Security
- Loading saved settings from the browser's storage no longer lets a stored `__proto__`, `constructor` or `prototype` key reach the
  object prototype (a CodeQL prototype-pollution alert). Saved state is still read the same way otherwise.
- The repository test compares whole URLs instead of substrings (a CodeQL alert in a test file, no effect on the app).

## [1.3.0] - 2026-11-22

### Added
- **Career tab:** load a career from `persistent.sfs` (funds, science, reputation, difficulty, researched tech, bought parts, facility
  levels, contracts) or start from a difficulty preset. A money, science and reputation list with the running balance, the lowest
  point and the first day you could not afford a step. **Facility upgrades** with the game's real prices and what each level allows
  (launch mass, part count, contracts, strategies, crew, tracking, research limits). A **tech tree plan** to any goal nodes (research
  order, science, part prices, the Research & Development limit). **Science worth** per experiment, situation and body. Contracts from the save.
- **Missions tab:** import `.craft` files for price, mass, recoverable value and stage-by-stage delta-v (fuel reach, decouplers,
  boosters that burn out first). Build a route from legs (launch, transfer with real Lambert windows or a Hohmann transfer to a
  moon, landing, ascent, return from a moon, plane change, custom burn) with templates for the Mun, Minmus and Duna. A verdict
  with delta-v needed against available, facility and research checks with one-click upgrade planning, recovery value and contract
  rewards, and a button that books the mission on the money list.
- Data read from the game: the tech tree, ~480 part prices, masses, engines and tanks, science tables, contract base values,
  strategies, facility upgrade prices and limits, recovery rules, difficulty presets (`scripts/build-career-data.js`, numbers only).
  `tools/unityscan` now also reads facility prices and per-body science multipliers.
- The config parser keeps the name of a node that has a trailing comment (`ARM // Asteroid Recovery Contracts`).
- Documentation: guides for the Career and Missions tabs; research notes section 8.
- **Milestones ("World First"):** the reward of every first (orbit, landing, flyby, escape, flag, spacewalk, base and the rest) on every
  body, from the game's own formula, with your difficulty gain and strategies, marked off from the milestones already in your save.
- **Strategies:** the eleven strategies with their price at a commitment, what they convert or multiply, the Administration limit,
  and their effect on milestone income.
- **Landing tab:** finds landing sites by how much tilt you can land on and stay on, latitude, height, biome, distance from a point and
  biomes within hopping reach, on 15 bodies; a map of the biomes with the candidates; what a lander can measure there, the Breaking
  Ground deployed instruments (with the game's rates and caps) and the surface rocks that appear in that biome. Built from the game's
  height and biome maps (`tools/unityscan --terrain`, `scripts/build-terrain-data.js`); slopes are regional, not ground level, and the
  tab says so.
- **Biome counts** per body, and the science tables mark which experiments repeat in every biome.
- **Fuel ducts:** delta-v now counts fuel lines (a duct feeds the part at its far end from the part it sits on), drains boosters
  first (by the stage they separate in) and keeps solid fuel in its own part, so asparagus staging comes out right.

### Fixed
- Planet science tables no longer list asteroid and comet samples.

### Notes
- The reward formula, strategy conversion and fuel-duct rules were read from the game's code. They were not compared with a played save.
  Interval records (altitude, speed, distance, depth) are not in the milestone list.

## [1.2.0] - 2026-11-22

### Added
- **Network tab:** who can reach whom over time (a pairwise matrix between vessels and the DSN), the network right now
  (connected, separate groups, vessels with no relay), **redundancy** (each relay removed in turn to find single points of
  failure), a table of every ground station with per-station on/off overrides and custom stations, and **Compare
  station sets** (Kerbal Space Center only, plus the Making History launch-site stations, plus the extra stations, all).
  The Making History stations (Desert, Larkes) are plannable like any other.
- **Reentry tab (plasma blackout):** the game's exact blackout rules (shock temperature, density and dynamic-pressure
  thresholds, link angle), with atmosphere curves read from the game for Kerbin, Eve, Duna, Jool and Laythe. Describe an
  entry by orbit or by speed and angle; see where signal is lost and returns, peak deceleration and shock temperature,
  the highest speed that avoids blackout, and an altitude/speed map.
- **Launch windows tab:** Lambert-based transfer windows between planets or moons (leaving, arrival and total delta-v).
- **Manoeuvre burns** on orbiting vessels (prograde, normal, radial), carried through patched conics, the tracker,
  every simulation and export/share files.
- **Relay planner:** a budget (most relays, mass, cost), an uptime target per vessel, elliptical relay orbits as a new
  fix shape, and a choice of coverage-map resolution.
- **Distance picker:** measure the line-of-sight between two vessels of the scenario.
- **Tracker:** drag to pan, scroll or pinch to zoom, `W` `A` `S` `D` to move; works on touch screens.
- **Works offline:** a service worker and web-app manifest (installable from the Pages site); a Content-Security-Policy
  that forbids network access and inline scripts.
- **Planet packs:** Real Solar System style packs now work: a pack that defines its own Kerbin replaces the stock system,
  degree-valued mean anomalies, relative radius edits and the star are applied, and the calendar follows the home world
  (24-hour days, 365-day years for Earth). Tested against the real RSS configs.
- Documentation: guides for the Network, Reentry and Launch windows tabs, and updated model, planner, scenario, tracker
  and mod guides; light-theme screenshot.

### Fixed
- **Share links did not open** (the Scenario tab was only built after the link had been read): a link now opens the
  Scenario tab and offers to load the scenario. The browser smoke test covers a round trip.
- Imported mod bodies named like a stock body no longer disappear behind the stock one.
- The scenario's burn total updates when a field is left.

### Changed
- The browser smoke test also covers burns, the tracker's mouse and keyboard moves, share-link round trip, save import
  from a made-up save, the planner budget fields and a phone-sized screen.

## [1.1.1] - 2026-11-22

### Documentation
- A full set of guides in `docs/` (getting started, calculators, scenarios, tracker, relay planner, game settings and
  mods, how the model works, FAQ, development) with the screenshots next to the text they illustrate. The README is now a
  short overview that links to them.
- `scripts/screenshots.js` regenerates the screenshots; a test checks that every link and image in the guides resolves
  and that every screenshot is used. The release zip now includes `docs/`.

### Fixed
- The extra ground stations are six (the five anomaly dishes and Baikerbanur); two texts said five.
- The Help tab gives the date of the latest mod-data check.

## [1.1.0] - 2026-11-21

### Corrected (all read from the game's own files)
- **Kerbol blocks signals** (the Sun carries a CommNet body in the game's scene data, like all 17 stock bodies). The
  "Kerbol blocks" switch stays, now labelled as a what-if.
- **Signal paths** take the best product of link strengths (confirmed in `CommNetwork`), not an assumption any more.
- **Ground stations:** only the Kerbal Space Center is always there. The five anomaly stations and Baikerbanur exist
  only with *Enable Extra Groundstations*. The two Making History launch-site stations (Desert, Larkes) are weak
  (40k) fixed antennas, present when other launch sites are allowed. Positions and power are read from the game, and
  Baikerbanur is a normal DSN-rated station (it was wrongly treated as a launch-site station).
- **Gravity constant** 9.80665 m/s² (was 9.81) for converting surface gravity to GM in imported planet packs; Pol's eccentricity.
- **Spin phase** of every stock body is now the game's `initialRotation`, so which side of Mun, Minmus, Ike, Gilly,
  Vall, Tylo, Bop, Pol faces its parent is exact instead of approximate.

- **Mod antenna data re-checked by script** (`scripts/check-mod-data.js`, monthly in CI): added DMagic's Soil Moisture
  Sensor (a 100G relay) and three ProbesPlus (Landvermesser) parts that were missing.
- **Part-config import:** a transmitter that does not say `antennaCombinable` is now non-combinable, as in the game
  (it used to be treated as combinable).
- Light theme: accent and warning colours and the percentage text now meet WCAG AA contrast.

### Added
- **Patched conics (opt-in per vessel).** Escape/hyperbolic orbits are imported from saves and, together with transfer
  orbits, are carried through sphere-of-influence exits and encounters (new `js/trajectory.js`, hyperbolic Kepler
  solver and state-vector conversion in `js/orbits.js`). The Tracker draws each leg; the simulator and planner use them.
- **Near Future reflectors** (pick the reflector an antenna points at) and an **extended** switch per antenna entry
  (retracted antennas do not count). Both are carried by scenario export/share links.
- **Finder and Link & relay chain:** a line-of-sight line under the distance picker (how often the straight line between
  the two bodies is blocked over the next 8 years, and by what).
- CommNet Antennas Extension is now checked by the mod-data script too (its ModuleManager patches are flattened).
- **Reach map: line-of-sight check.** Optional extra columns simulate a year of real geometry for a lander on each body.
- **Scenario export / import** as a JSON file, and a **share link** that carries the whole scenario in the URL
  (compressed in the browser, nothing uploaded). Imports are validated and always ask before replacing anything.
- **Relay planner:** a *What if I add a relay?* test, a *Plan for these vessels* selection, and *How to get them there*
  (phasing orbit, periapsis, delta-v estimates), also in the copied plan text.
- **Tracker:** edge-on projection (shows inclination) and keyboard control (zoom, fit, projection, time step, play) with a
  spoken summary of the connection state.
- Version label in the page footer, a browser smoke test in CI (`test/smoke/smoke.js`), README screenshots.
- `tools/unityscan`: a small stdlib-only Python tool that reads the facts above out of a KSP install.

### Researched, deliberately not modelled
- **Plasma blackout** is a transient for loaded vessels re-entering an atmosphere (the only signal multiplier in the
  game), so it never affects an orbiting or landed vessel. Stock KSP has no orbital perturbations (patched conics).

### Faster
- The relay planner is roughly a third faster on the reference scenarios (cheaper blackout-edge refinement, line-of-sight
  pre-rejection, candidates compared at half resolution) and produces the same designs. It still runs entirely in
  your browser.

## [1.0.0] - 2026-11-19

First public release: calculator, antenna finder, reach map, scenario, tracker, relay planner, antenna and planet-pack
import, persistent.sfs import.
