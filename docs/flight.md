# Aircraft: flight performance

The **Aircraft** tab takes a `.craft` file and works out how it flies: the angle of attack and thrust for level flight, the speed range and ceiling,
the take-off run, the range, how a rotor craft hovers, and how all of it changes on other worlds with air (Kerbin, Laythe, Duna, Eve).

Most cards are **steady-state calculators** (can this fly, how fast, how high, how far). Three are simulated in time: the **ascent to orbit** (with staging), the **entry from orbit** and the **approach and landing**. None of it is a flight model you could hand-fly: no roll or yaw in the simulated flights, and nothing has been compared with flights in the game.

## Using it

1. Open **Aircraft**, press **Import .craft…** and choose one or more files (up to eight are kept).
2. Pick the **body**, how much **propellant** is carried, the **engine mode** (air-breathing, or closed cycle for multi-mode engines such as the R.A.P.I.E.R.) and the **landing gear** position.
3. If the wings come out upside down ("lift" is negative), set **Wing normal points** to "the other way". The tab detects the up direction from the wing normals and the gear; it can be wrong for craft with no wings or odd layouts.

Cards:

| Card | What it gives |
|---|---|
| Level flight | angle of attack and pitch-surface deflection that hold the altitude and speed you enter, lift and drag, the thrust needed against what is available, throttle, best climb, pitch stability, air supply, rotor motor charge, propellant flow |
| Hover | for craft with vertical rotors: the weight, the most the rotors can lift and at what blade pitch, the blade pitch that hovers, the motor torque needed against what the motor gives, the charge per second |
| Pitch stability (static margin) | where the neutral point lies behind the centre of mass (cm and share of the craft length) with the tanks as set and nearly empty, the moment per degree of angle of attack, and how far the centre of mass moves as the tanks drain (`Aero.stability`) |
| Best speeds and cruising altitude | a button: at each altitude the stall, top speed, best glide (ratio and sink rate), the speed for the longest range (km per tonne of propellant) and the longest endurance, and the altitude that gives the longest range (`Aero.speeds`, `Aero.cruiseAltitudes`) |
| Servos | for every hinge, piston and rotation servo: whether it holds the weight on its moving side (weight times lever, or the weight for a piston, against the motor output of the part file), its range and top rate, the time for a full sweep and the charge it draws moving (`Robotics.check`) |
| Sideways stability and control | weathercock (yaw) stability and the dihedral effect from the part forces with a 2° slip, the control power of the surfaces about each axis, the moments of inertia, the turning rate that gives at full deflection, and the sideslip (and so the crosswind) the rudders can hold |
| Forward flight on rotors | for craft with vertical rotors: for each speed the blade pitch and the forward tilt of the craft that carry the weight and balance the drag, the motor torque used and the charge a second |
| Ascent to orbit | a time-domain flight from the runway or the launch pad to orbit **with staging**: the climb, the stages firing in the order of the craft file, the engine switch of a multi-mode engine (R.A.P.I.E.R.) from air to its own oxidiser, the coast to the top and the circularising burn; apoapsis and periapsis reached, the stages fired and dropped, the highest dynamic pressure, propellant burned, a chart of altitude and speed against time, and a button that tries five dynamic-pressure limits and keeps the best |
| Entry from orbit | an unpowered glide from an orbit whose periapsis you set, at a set or scheduled nose-up angle: peak g, dynamic pressure, a heating comparison figure, speed and height at the end, and the ground distance covered |
| Approach and landing | the stall speed with the gear down, the approach and touchdown speeds, the glide angle and sink rate with the engines idle, the distance to clear an obstacle, and the roll-out with and without brakes |
| Envelope | for each altitude the slowest and fastest level-flight speed with the engines at full throttle and the best climb; the service ceiling (best climb still 0.5 m/s) |
| Take-off and range | the ground roll (distance, time, speed at lift-off) at a fixed nose angle and rolling friction, and the range and endurance at a cruise altitude and speed (a 24-step burn with the mass falling and the craft re-trimmed each step) |
| Other worlds | the same craft's slowest and fastest speeds, climb and ceiling on every body with an atmosphere |

## What is calculated, and from what

Numbers come from the game's own files and code, read with the same tools as the rest of the app (`tools/ildump`, `Physics.cfg`, `PartDatabase.cfg`; see RESEARCH section 10):

* **Lift and drag of wings and control surfaces** from the part's lift curves, the global lift multiplier and the dynamic pressure; the internal drag that lift causes.
* **Drag of every part** from the game's own drag cubes (the six face areas, drag coefficients and their Mach curves), with the faces that are covered by an attached part removed.
* **Body lift** for the parts that have it (fuselages, nacelles).
* **Jet thrust** from each engine's velocity curve and Isp curves, the throttle, the air density and the oxygen; **intake air** supply against the air each air-breathing engine needs, with a flame-out when the supply or the Mach range is lost.
* **Blades**: each blade's lift and drag at the speed of its offset point (rotation included), at the rotor's rpm and blade pitch; the torque the motor must supply; the servo's electric draw.
* **Atmosphere** from the game's curves (`KSPReentry.air`): density, pressure, sound speed; oxygen exists only on Kerbin and Laythe.
* **Trim**: angle of attack found so that lift plus the engines' upward share equals the weight, with pitch surfaces deflected until the pitching moment about the centre of mass is zero.

## What is not modelled (be honest with yourself about this)

* The ascent, entry and landing are two-dimensional point-mass flights in the pitch plane: no roll or yaw, no turning, no gusts, no gear or leg physics, no structural limits. The pitch surfaces are assumed to hold the trim at every angle of attack the guidance asks for; the share of the flight where they could not is reported, a rocket steers with gimbals which are not modelled.
* **Staging** follows the stage numbers in the craft file: the first stage lights at the start; the next fires when every lit engine has run dry (or at once when it only drops spent parts); a decoupler lets go of what hangs on its far side and the craft is rebuilt without it. Engines draw from the tanks they can reach (not through a decoupler or a no-crossfeed part; fuel ducts as in the Missions tab; solid fuel only from its own part), highest priority first. **Hot staging**: the next stage is lit when the engines have less than 0.6 s of propellant left (option `hot`), and on the pad a rocket whose lit engines cannot lift it fires the next stage at once (a pilot presses space again); a craft that still cannot rise is told the thrust and the weight. **Fairings** weigh their panels (the part's `modMass`) until their stage fires, the parts inside them are out of the air meanwhile, and the panels are modelled as a body of revolution with my own drag figures. Not modelled: boosters that separate while the core still burns by design (they separate when they are dry), and anything that depends on the pilot choosing when to stage. A stage whose thrust is under its weight above the air burns along the velocity and lets its height go down to 20 km under the top of the atmosphere; a stage with a thrust-to-weight of 0.1 (an upper stage built to coast) still needs a high apoapsis and a long burn, and the guidance does not plan that.
* **Entry** is an unpowered glide at a set nose-up angle. Heating uses the game's own per-part thermal model (`js/thermal.js`, RESEARCH section 13): shock temperature and convective coefficient from the speed and the air, a skin and a core temperature for every part, radiation, ablative shields and the shock cones that shade the parts behind a blunt one. The table lists each part's peak skin and core temperature against its limits and how much ablator is left. Every part has a core, an exposed skin and an unexposed skin like the game's, with its convergence factor, conduction between attached parts, sunlight and engine heat. Simplified: the cones are worked out from the parts' bounding boxes and the planet's own light is left out of an entry; nothing is compared with a real flight, so read a verdict that is close to a limit as "close".
* **Landing** gives speeds and distances from the lift and drag at the approach speed with the gear down; flare technique and gear limits are the pilot's, and not modelled.
* **Sideways figures** come from the same part forces at a 2° slip, with the parts as point masses for the inertia. They say whether the craft is stable and how strongly it can be turned, not how it feels.
* The ascent guidance is a plain heuristic (hold a dynamic pressure on the way up, switch engine mode when the craft stops gaining energy, coast, burn level at the top). A good pilot can do better, so a craft that fails here may still reach orbit by hand. The body's rotation is included and the launch goes east.
* Plasma blackout is on the Reentry tab, not in the entry card.
* Take-off assumes full throttle and a fixed nose angle.
* Fuel flows are for the engines at the throttle needed; fuel lines and tank draining order are not simulated in the range calculation (the propellant is one pool, burned by whichever engines use it).
* Electric endurance is the charge on board divided by the motors' draw at the speed asked for (nothing recharges in that estimate: solar panels are not counted).
* Rotor craft: hover (in still air), forward flight (collective and tilt) and propellers are solved; there is no flapping and no retreating-blade stall (the cyclic and the tail rotor are counted for control only), so the top speed of a helicopter in the forward-flight card is an upper bound. The motor's torque limit is applied by slowing the rotor (the table says so).
* A craft built upright but saved as an SPH (some community craft) is flagged with a warning and the axes are guessed; use "Wing normal points: the other way" if lift comes out negative.

## Propellers and rotor limits

A propeller's blades have a fixed pitch unless the pilot moves it. The tab offers **Best for the speed** (the pitch a pilot would choose at each speed, the default) and **As saved in the file**; a craft saved with a cruise pitch of 70 degrees cannot take off in the second mode, and the first shows what the same craft can do with the pitch worked. The rotor's `rpmLimit` caps its speed and `servoMotorLimit` its torque; a 0 in the file (common when an action group sets them in flight) is read as unset, full.

## Checked against community craft

The model was run over about 30 public craft files (aircraft and rockets, downloaded from public GitHub repositories of craft files, stock parts only for the ones used) to look for failures. This found and fixed: an old craft-file format whose attachment ids were not read (stacked parts then counted their covered end faces, which made fuselages look three times as draggy), and rotor limits read as the wrong quantity. It does **not** prove the absolute numbers: the authors rarely state performance, and no reference flights were available to compare. Results are of the right size (a light jet fighter at 250 to 750 m/s depending on its engines, L/D of 3 to 6 at cruise, a single-stage rocket needing about 4,500 m/s to reach a low Kerbin orbit), which is what the game's own rules would give, but they are not calibrated numbers.

## Assumptions that are mine, not the game's

Marked so you know where an answer may be off:

* An intake faces along the part's +Y, an engine pushes along the part's +Y, a blade's normal is the rotor axis with the pitch applied about the blade's span.
* A rotor spins at its limit times the throttle; a rotor's blades are the parts below it in the part tree.
* The servo's motor output is treated as a percentage of its maximum torque for the electric draw.
* Take-off friction 0.03 and a nose angle of 8° (both editable).
* A blade part's "up" and the craft's "forward/up" axes are read from the craft file (SPH: forward +Z, up +Y; VAB: forward +Y).

## Guidance: what a good pilot does, and the search

The ascent guidance can follow the community's usual rules: straight up to about 80 m/s, a small **kick over** (a few degrees; the box "Kick-over °"), then hold the nose on the velocity (no angle of attack) and let gravity bend the path; keep the dynamic pressure down by throttling; coast to a high apoapsis and burn level there, starting early enough that a long burn is centred on the apoapsis (half of it before, half after; option `early`); a weak upper stage burns along the velocity. The default is the older altitude schedule (45° at about 10 km, flat by 40 km), which is steadier for a low-thrust first stage. **Search the best guidance** flies up to 15 combinations (kick 0, 3, 6, 10° against 15, 25 and 40 kPa, and three acceleration limits) and keeps the one that reaches orbit with the least propellant, or else the highest periapsis. Of the rockets, spaceplane rockets and landers that ship with the game, 13 reach orbit with the plain default guidance (Slim Shuttle and Dynawing among them) and ComSat Lx needs the search; the others are sounding rockets, landers, probes and planes, which are not meant to reach orbit. None of this has been compared with a real flight.

## Turning, rotor control and parachutes

*Parachute heat:* the card *Heat on the parachutes when they open* applies the game's deployment check (`ModuleParachute`): a canopy is safe while its shock temperature stays under 95% of its limit (650 K for the Mk16 family, 1,100 K and 1,600 K for the drogues), risky if it would stay under the limit for 0.35 s more, else unsafe. It lists the fastest safe and risky speed at the height of the first opening and the game's reference speed at 1.05 kg/m3.

* **Turning** (Aircraft tab, after the sideways card): the load factor the wings can give at the angle-of-attack limit, the load the engines can hold at the same speed, the turn rate, radius and bank angle for each, and the time to roll to 60 degrees of bank from the control power.
* **Rotor control** (craft with vertical rotors): the torque the rotors put on the airframe and how much is left over when counter-rotating rotors cancel it, and the roll, pitch and yaw acceleration that a few degrees of differential blade pitch would give.
* **Parachutes**: the speed under the deployed chutes at several heights, with the whole craft's mass as saved (and the fuel setting); the rest of the craft's drag is ignored, so the speed is a little high. A second card flies the **opening sequence** the game uses (read from `ModuleParachute`): every chute is armed at the start of the fall, goes semi-deployed once the air pressure passes its opening pressure (0.04 atm for the Mk16 and Mk2-R, 0.02 for the drogues) and the craft is moving, then fully deployed below its deploy height (1000 m for the Mk16, 2500 m for the drogues; above sea level, or with the ground that close below). The drag moves between the packed, semi-deployed and deployed shapes over the animation times (2 s and 8.3 s for the Mk16) with the game's opening curve, so you see where each chute opens, the load while it opens and the touchdown speed. Failure above a safe deploy speed (the chute's heat limit) is not modelled.

## Flight dynamics

The **Flight dynamics** card linearises the craft about its level trim. The part forces are evaluated again with every part meeting the air at the velocity of the craft plus the turning rate times its arm, which gives the damping (roll, pitch and yaw rate) terms; sideslip and angle-of-attack steps give the weathercock, dihedral and pitch stiffness. The motion equations built from them have the usual natural modes: the **short period** and the **phugoid** (by the lift-to-drag approximation) in pitch, and **roll subsidence**, **spiral** and **Dutch roll** sideways, each with a frequency, a damping ratio and the time to halve (or double). The card also gives the roll, pitch and yaw rate that full control reaches. Limits: parts are point masses with no products of inertia, control surfaces are at neutral, and small-angle theory says nothing about big manoeuvres.

The game has a cyclic, though it never calls it that in the code: in `ModuleControlSurface.RotatingCtrlSurfaceUpdate` every blade of a rotor turns by its control range x its authority limiter x 0.01 x the stick x a share worked out from where the blade is. About an axis along the rotor's own axis the share is none; otherwise the torque of the blade's lift about the hub (its arm from the hub crossed with the lift) is compared with the torque that the hub's distance from the centre of mass gives about that axis. If the blade's own torque is bigger the share is the component of that torque (cyclic: the blade's pitch follows its position in the turn); if the hub offset wins the share is plus or minus one by the side of the centre of mass the hub is on (collective, which is how a quadcopter changes whole rotors). The game's own words for the three states are in its localisation file: cyclic, collective, none. The helicopter blades are set up for it (15 degrees of range, 20% authority: 3 degrees at full stick); the propeller and fan blades have pitch, roll and yaw switched off, so planes and quadcopters built from them are flown with the rotor speed and the blade pitch set by hand or by action group. The "blade control" row of the Rotor control card works the three states out for your craft. Not modelled: flapping and blade stall; the stick is taken as a step, not through the actuator speed.

## Craft that did not work in the ascent

Fuel lines in older craft files (the target is named by the id after the part name) are read now, which let the Slim Shuttle's engines draw from its external tank. Of the downloaded craft, a two-stage rocket and the R3X1 spaceplane-rocket reach orbit in the simulation; "Iris" does not (its upper stages have a thrust-to-weight under one and it needs about 4,800 m/s of vacuum delta-v, which is marginal). Check a craft's delta-v on the Missions tab first.

## Not yet checked against flights in the game

The formulas reproduce the game's code, but **absolute numbers have not been compared with flights in the game.** Treat top speeds, ranges and take-off runs as estimates until you have compared a craft you know. If a figure is far off, please open an issue with the craft file (or its numbers: top speed, take-off speed and ceiling in the game) so the model can be calibrated. A web search for published stock figures to calibrate against (terminal velocities, plane top speeds) found only anecdotes for older game versions, so none were used.

**Why the Slim Shuttle failed, and the rule that fixed it.** After its solid boosters burn out the shuttle has two engines and a thrust-to-weight of 0.9. The older rule chased the target altitude with the engines: it wanted a climb rate of up to 300 m/s, found the thrust too weak for that and pointed the engines straight up, so the speed fell from 1,015 to 904 m/s while it climbed, and it ran out of propellant at 78 km, 1.2 km/s short of orbit. A search over a free flight-path programme showed the craft can reach orbit (a periapsis of 70 km and an apoapsis of 870 km with propellant to spare), so the fault was the guidance. The rule now is what a pilot does: once the craft has a third of the circular speed in thin air (under 8 kPa), the engines are never pointed more than 25 degrees above the velocity (option `lead`); the speed comes first and the path bends up by itself. Result: 83 x 75 km, with the other stock rockets unchanged.

## Route planner

The card **Route planner: take-off, flight and landing** plans a flight between two strips on a world with air. Give the start and the destination (coordinates and height; the KSC runway is built in), what to aim for (shortest time, least propellant, or the quickest within a quarter of the least propellant), the reserve to hold back and the height where the final approach starts.

It flies the great circle and reports, phase by phase, the distance, time, propellant and height: the ground roll at full throttle, the climb at the best rate at every height, the cruise (the trim solved again as the propellant burns), the power-off descent, the 3 degree approach and the landing roll with the wheel brakes. It tries 12 cruise heights and 8 speeds and keeps the best; the table of the others shows what it gave up. Beside the legs you get the **runway length needed** at both ends (the field length to clear the obstacle, with a 30 % margin for take-off and 50 % for landing) compared with the strip lengths you entered, the speeds to fly (lift-off, climb-out, best climb, cruise, approach, touchdown, stall with the gear down), the turn radius and time for a U-turn at the cruise speed, and waypoints (top of climb, start of descent, final approach) along the route.

**There and back** adds the time on the ground and flies the return, refuelled or on what is left. A route longer than the tanks reach says so, with the longest hop and the number of stops.

**Find a flat strip**: with the terrain pack loaded (Rover or Landing tab), the card searches the exact ground round the start or the destination for strips of the length you ask, in four directions through a grid of points, within the steepest step, relief and end-to-end grade you set; dry land only. "Use as destination" fills in the position and height.

What it is not: no wind or weather, no turns on the way, a pilot who flies the plan exactly, and none of it compared with flights in the game. Cruise settings at which the model cannot trim the craft (the elevators at their stops) are left out and the plan warns if the climb or the only options are like that.

## Take-off in detail

The ground run is flown as a pilot flies it: nose level until the **rotation speed** (by default the speed at which the lift at the take-off pitch would carry the weight), then the nose is raised at 4 degrees per second to the pitch, and the craft lifts off when the lift reaches the weight. The Best settings tab searches the rotation speed and pitch for the shortest run (see [optimisers](optimization.md)). The route planner uses the same run.
