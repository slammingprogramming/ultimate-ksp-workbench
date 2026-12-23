# Maneuvers

The Maneuvers tab holds the manoeuvres a flight needs between launch and landing that have a calculator of their own: a gravity assist, aerobraking, how long an orbit lasts in an
atmosphere, when to start a burn, and the delta-v table of the whole system. It uses [`js/maneuver.js`](../js/maneuver.js).

## Gravity assist

Give the world, the speed you arrive at relative to it (speed at infinity), how close you pass (periapsis altitude) and the angle between your relative velocity and the world's own motion
(180° = you meet it head on, 0° = you come up behind it). The page gives:

* the turn of the pass, `2 asin(1 / e)` with `e = 1 + rp v∞² / μ`, and the most this world can give at this speed (the lowest safe pass keeps ten kilometres above its air or its ground);
* the periapsis a wanted turn needs (the inverse of the same rule);
* the speed and orbit seen from the star after a pass on either side. The relative speed is kept; the turn changes the direction, so the star-frame speed changes.

The world is taken to move on a circle of its orbit's size, which is the game's own picture for all but Moho, Dres and Eeloo (eccentric). The hyperbola is the game's patched-conic one
(a pass inside the sphere of influence, no other body's pull), so the numbers match what the game's manoeuvre nodes show for the same pass.

## Aerobraking and orbit lifetime

An orbit that dips into the air is flown through it with the world's own atmosphere curves (the Reentry tab's) and the game's drag law, deceleration = density × speed² / (2 β), where
β = mass / (drag coefficient × area) in kg/m². The page gives, for each pass, the lowest point, the peak load (g) and dynamic pressure, the speed lost, the orbit left behind and the
period; the periapsis at which **one** pass gives the wanted apoapsis; and how long the orbit lasts (an orbit that never reaches the air lasts for ever; one inside it is flown step by
step down to the ground).

What it leaves out: the game's drag cubes change with Mach number and with the way the craft points, so one constant β stands in for them. Use it to choose how deep to aim and how
many passes it takes; the Aircraft tab's entry card flies a real craft (heat included). Each pass also lowers the periapsis a little, as it does in the game, so a series of shallow
passes ends with a deeper one: the table shows it.

## When to start a burn

Pick a rocket (shared with the Aircraft, Rover and Missions tabs) and the delta-v. The page uses the stage list of the craft (each stage's thrust and mass flow) to give the burn time,
the start before the manoeuvre node (the burn centred on it: half the delta-v is delivered before the node), and the acceleration at the start and at the end. If the rocket
has less delta-v than asked, it says how much is missing.

Stock KSP 1.12 has no engine ignition limits and no ullage (read from `ModuleEngines`: it has `allowRestart`, `allowShutdown`, `throttleLocked`, `minThrust` and
`ignitionThreshold` only), so every stage lights when you stage.

## Turning in space

For the same rocket: the reaction wheels of every part (command pods, probe cores, SAS modules; `ModuleReactionWheel` torque about each axis in kN m, read from the part files)
over the moment of inertia of the craft (each part as a point mass plus its own box, the size of its drag cube) give the turning acceleration; a turn from rest to rest takes
`2 sqrt(angle / acceleration)`. The propellant setting changes the inertia. RCS is given two ways: the delta-v its monopropellant holds (the rocket equation at the thrusters' Isp), and the **lever arms**: every thruster's place and direction in the craft (read from the part's model file: each transform named by `thrusterTransformName`, positions scaled by the part's `scale` and `rescaleFactor`, the part variant respected: the RCS block's angled and orthogonal horns) give its force (thrust times the limiter, along minus the transform's up, as the game's `ModuleRCS.GetPotentialTorque` does) and its torque about the centre of mass. The table lists, per axis, the torque in each sense, the turning acceleration, and **the net push left over when exactly the thrusters that help a turn fire** (thrusters all on one side of the craft make it drift as it turns; a pod's thrusters far from the centre of mass can only turn the craft by also pushing it sideways). The translation rows give the force along each axis and the torque that firing for it leaves. Not computed: the game's own SAS turning-rate limits, gimbal and control-surface torque, the thrusters' propellant flow in the time estimates, and the precision-mode scaling.

The same card gives the charge budget: the charge stored, what the wheels draw at full use, and what the alternators of the engines make (`ModuleAlternator`: the rate in the part file times the engine's normalised output, so in proportion to the throttle), with the throttle that covers the wheels.

## Delta-v table of the system

From a parking orbit of Kerbin (100 km by default) to a low orbit of every world: the cheapest transfer window found (the Launch windows tab's Lambert search, the capture burn
included; a moon of another planet is reached through its planet), the flight time, the circular speed of the low orbit, the climb from the surface (the Missions tab's simulated
ascent at thrust-to-weight 1.5, gravity and drag losses included) and the landing (the circular speed on a world without air; worlds with air are landed with a heat shield and
parachutes, not a burn). The Mun and Minmus rows agree with the community's delta-v maps to within a few per cent.

## What is not here

Low-thrust and long burns are impulsive; a series of passes assumes the same β each time; a gravity assist is a single hyperbola. A flyby followed by a capture (a "Oberth" burn at the
periapsis) is not planned: use the Launch windows tab for the transfer and this tab for the pass.
