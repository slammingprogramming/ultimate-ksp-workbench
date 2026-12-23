# Rendezvous and docking

The **Rendezvous** tab takes two vessels of the Scenario tab that orbit the same body (a chaser and a target) and plans the meeting at the scenario time. Two-body orbits and impulsive burns.

* **Where the two orbits stand:** phase angle (how far ahead the target is), distance, relative speed, relative inclination, the synodic period.
* **Plane change:** the two places where the chaser's path crosses the target's plane, when it gets there and the normal burn there (2 v sin(i/2)). The cheaper is where the speed is lower.
* **Phasing orbit:** for two near-circular orbits of the same height in one plane: burn to an orbit whose period closes the gap in 1 to 6 laps, with the low and high point, the time, and the total (burn and burn back). Laps that dip below the lowest safe altitude you give are flagged.
* **Cheapest intercept:** a Lambert arc search over waiting time and flight time, any orbits about the same body, with the plane change included: when to burn, flight time, burn to leave and burn to match speeds on arrival.
* **Final approach:** from a start distance, a rule of thumb: close at distance/80 s (up to your top speed), slow at a fifth of the distance, stop at 20 m, drift in at the port speed. It gives RCS speed and time.

## Limits

No manoeuvre-node targeting across a change of sphere of influence, no non-impulsive burns, no thrust or fuel (a long burn costs more than the figure), and the approach is a rule of thumb, not a game rule.
## Docking ports

The card at the bottom of the tab uses the game's own rules for docking ports (`ModuleDockingNode`, read from the game's code: [RESEARCH](RESEARCH.md) section 14). Pick the port of each vessel (and the craft, for its mass), the gap between the two port nodes, the angle off square, the roll error and the relative speed, and it tells you:

* whether the ports **mate** (the node types must be equal: size0 Clamp-O-Tron Jr, size1 Clamp-O-Tron and the inline, shielded and Mk2 ports, size2 Clamp-O-Tron Sr);
* whether the **magnets** take hold (inside 0.5 m, within 45.6° of facing each other) and whether the port **captures** (inside 6 cm, within 3.6° of square, relative speed 0.3 m/s or less), with each check, its value and its limit;
* the **pull** of the magnets at several gaps (acquireForce × 0.5 × d / max(d², 0.05) kN on each vessel: 2 kN at 50 cm, strongest near 22 cm) and the speed two vessels of your masses reach on the way in.

The magnet strength is the slider "Docking Acquire Force" (0 to 200 %, default 100): the field **Magnet strength %** sets it, the card flies the two ports together in a plane (force and torque from the game's code) and says whether they capture and which strengths do. Not modelled: contact between the port faces, your RCS, the roll check of the ports that have one (none of the stock ports do) and which way a port faces on an unusual craft (every port faces along its part's +Y). The game's magnets have no damping in the code that was read, so a light vessel pair reaches the capture range faster than 0.3 m/s from the pull alone: the card says so, as a reason to come in slowly, not as proof that docking fails. Not compared with a docking in the game.

The code is `js/rendezvous.js` (orbits) and `js/docking.js` (ports).

## Claws (grapple)

The *Claw (grapple)* card checks the Advanced Grabbing Unit and the Klaw against the game's capture rule (`ModuleGrappleNode`): inside the capture range (10 cm), within the facing angle (cos 0.733, about 43 degrees) and slower than 1 m/s relative speed. The claw has no magnets. Asteroid and comet masses are not predicted: an asteroid's mass is the volume of a mesh the game generates from a random seed and radius multiplier times its density, and the numbers for that are in a Unity asset that this app does not read, so read the mass in the game.
