# Rendezvous and docking

The **Rendezvous** tab takes two vessels of the Scenario tab that orbit the same body (a chaser and a target) and plans the meeting at the scenario time. Two-body orbits and impulsive burns.

* **Where the two orbits stand:** phase angle (how far ahead the target is), distance, relative speed, relative inclination, the synodic period.
* **Plane change:** the two places where the chaser's path crosses the target's plane, when it gets there and the normal burn there (2 v sin(i/2)). The cheaper is where the speed is lower.
* **Phasing orbit:** for two near-circular orbits of the same height in one plane: burn to an orbit whose period closes the gap in 1 to 6 laps, with the low and high point, the time, and the total (burn and burn back). Laps that dip below the lowest safe altitude you give are flagged.
* **Cheapest intercept:** a Lambert arc search over waiting time and flight time, any orbits about the same body, with the plane change included: when to burn, flight time, burn to leave and burn to match speeds on arrival.
* **Final approach:** from a start distance, a rule of thumb: close at distance/80 s (up to your top speed), slow at a fifth of the distance, stop at 20 m, drift in at the port speed. It gives RCS speed and time.

## Limits

No manoeuvre-node targeting across a change of sphere of influence, no non-impulsive burns, no thrust or fuel (a long burn costs more than the figure), and the approach is a rule of thumb, not a game rule.
Docking port alignment (the target marker) is up to the pilot. The code is `js/rendezvous.js`.
