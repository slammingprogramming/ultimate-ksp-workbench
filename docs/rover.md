# Rover routes

The **Rover routes** tab plans travel over land on a body: where a rover can go from a start point for the steepest slope it can take, the fastest, safest, shortest and balanced route to a goal, how long it takes, how much it climbs, and whether any route exists at all.

## Using it

1. Pick the **body** (the ten bodies the game gives a height map: Kerbin, Mun, Duna, Eve, Laythe, Moho, Dres, Eeloo, Tylo, Vall; the others have noise terrain only).
2. Type the **start (A)** and **goal (B)** coordinates, or choose which one to set and **click the map**.
3. Either set the **steepest slope the rover can take** (degrees), its **top speed** on the flat (m/s) and the **charge a second** while driving by hand, or pick a **Rover** from a `.craft` file (the list is shared with the Aircraft tab; **Import .craft…** adds one). A craft sets the slope, the speed on every slope and the charge from its own wheels (below). On bodies with oceans there is a switch for a rover that can cross water.
4. Read the four routes in the table; choose one to see it bold on the map and its waypoints (latitude, longitude, height, biome, slope, share of the cell over the limit) below, and copy them as text.

Darkened cells on the map have more than half of their ground steeper than the limit (or open water).

If no chain of cells joins the points, the tab says so and gives the smallest slope a rover would need to take for them to connect.

## How it works

The terrain grid has 128 by 64 cells (about 29 km across at the Kerbin equator, 15 km on the Mun). Each cell holds its mean height and the 25th, 50th and 90th percentile of the slope inside it, measured on the game's own height map. A cell counts as open for a slope limit when no more than the allowed share of its ground (half for the fast route, a quarter for the safe one) is steeper than the limit. Routes are the cheapest chain of neighbouring cells (8 neighbours, around the world in longitude):

| Route | Minimises |
|---|---|
| Fastest | driving time: slower on steeper ground, with the grade between the cell heights added to the roughness inside the cells |
| Safest | distance weighted up strongly by the share of steep ground in the cells |
| Shortest | kilometres |
| Balanced | time with a penalty for risky cells |

## A rover from a craft

The wheels that have a motor push with the torque the motor's curve gives at the speed of the rim (read from the game's part files; the game's own `FixedUpdate` takes the curve value as the drive torque), divided by the wheel radius, up to what the wheel's friction can hold (the friction peak, 1.5 for the stock wheels, times the wheel's share of the weight, times the cosine of the slope). Against that the craft has its weight along the slope and a rolling resistance of 2% of its weight (**my assumption**; the game has no such number). The result is the top speed on the flat, the steepest slope it can climb at a crawl, the speed on any slope and the charge a second (the motors' rates, scaled by how hard they work). The planner uses a share (70% by default) of the climbing limit as its slope limit and the craft's speed for the time.

**Tipping**: the points where the wheels touch the ground make a support polygon; the centre of mass has to stay above it. For each edge the craft tips when the ground under it tilts by the angle whose tangent is the distance from the centre of mass to the edge over its height. The card gives that angle nose up, nose down and across a slope (standing still); the climbing limit is lowered to the nose-up angle when that is smaller than the traction limit, and a craft that tips on less than 20 degrees of cross slope is flagged. Not modelled: speed, braking and bumps (they make it worse), bouncing on rough ground, wheel damage, motors that overheat, steering, and the mass of what the rover carries after it is saved (the mass is the craft file's).

## What it cannot tell you

* **Anything smaller than a cell.** The game adds noise (craters, hills, boulders, gullies) on top of its height map; none of it is in these numbers. Use the route to choose a corridor and your own eyes for the last stretch.
* With the numbers set by hand, the speed rule (slower on steeper ground) and the risk weights are this tool's own assumptions, not game rules; wheel traction, power and your own driving decide the real speed.
* **Staying in touch**: the card "Staying in touch along the route" puts a landed rover with the antenna power you set on 12 points along the route and scans one rotation of the body against the relays and ground stations of the Scenario tab; each point gets the share of time it is in touch. Stock CommNet has no terrain blocking, so a deep crater is not shadowed (a mod may).
* No battery or solar simulation beyond the charge total, no night driving.
* Minmus, Ike, Gilly, Bop and Pol have no height map in the files: slopes are unknown, so there is no route planning for them.
