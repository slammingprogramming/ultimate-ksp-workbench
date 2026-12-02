# Rover routes

The **Rover routes** tab plans travel over land on a body: where a rover can go from a start point for the steepest slope it can take, the fastest, safest, shortest and balanced route to a goal, how long it takes, how much it climbs, and whether any route exists at all.

## Using it

1. Pick the **body** (every world with a surface: slopes of the exact ground are shipped for all fifteen).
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

The wheels that have a motor push with the torque the motor's curve gives at the speed of the rim (read from the game's part files; the game's own `FixedUpdate` takes the curve value as the drive torque), divided by the wheel radius, up to what the wheel's friction can hold (the friction peak, 1.5 for the stock wheels, times the weight on that wheel: the weight across the slope, shared by the positions of the wheels and the centre of mass, with load moving to the rear wheels on a climb (static, level wheels; the springs are not followed)). Against that the craft has its weight along the slope and a rolling resistance of 2% of its weight (**my assumption**; the game has no such number). The result is the top speed on the flat, the steepest slope it can climb at a crawl, the speed on any slope and the charge a second (the motors' rates, scaled by how hard they work). The planner uses a share (70% by default) of the climbing limit as its slope limit and the craft's speed for the time.

**Tipping**: the points where the wheels touch the ground make a support polygon; the centre of mass has to stay above it. For each edge the craft tips when the ground under it tilts by the angle whose tangent is the distance from the centre of mass to the edge over its height. The card gives that angle nose up, nose down and across a slope (standing still); the climbing limit is lowered to the nose-up angle when that is smaller than the traction limit, and a craft that tips on less than 20 degrees of cross slope is flagged. Not modelled: speed, braking and bumps (they make it worse), bouncing on rough ground, wheel damage, motors that overheat, steering, and the mass of what the rover carries after it is saved (the mass is the craft file's).

## Planning on the exact ground

With the terrain pack loaded (see [terrain](terrain.md)) the card **Plan the route on the exact ground** searches again where the cells cannot see: a corridor around the cell route (15% of its length on each side, at least three grid spacings) is laid out as a grid, every node gets its exact height from the game's terrain generator, and the cheapest chain of eight-neighbour moves is found where no move is steeper than the slope limit over the grid spacing (the spacing is chosen so that the corridor has about 40,000 nodes; 65 m for a 24 km drive on the Mun, 0.2 s). It uses the same mode (fastest, safest, shortest, balanced), the same speed rule and the rover craft you picked. The result gives distance, time, climb, the steepest move, and the share of steps over the limit when the result is walked every 10 m. Bumps smaller than the spacing are not seen. The grid is a flat plane laid over the route (centred on it, true distances to a few per cent out to 0.6 radians), not a latitude and longitude grid, so routes work next to a pole and across the 180° meridian; a corridor that reaches farther than 0.6 radians from its middle is refused (plan it in legs).

## What it cannot tell you

* **Where the single bumps are.** Every cell holds the 25th, 50th and 90th percentile of the slope of the game's exact ground over 10 metres (craters, hills, ridges, the flat areas included; made once from the game's own terrain generator, see [terrain](terrain.md)), so a cell that is flat on the height map but sits in the Dres hills is not taken for a billiard table. These figures describe how rough a cell is, not which patch of it is the crater wall: load the terrain pack and the card "The route on the exact ground" walks the route over the real bumps, and "Plan the route on the exact ground" finds the route there. The slope depends on the distance it is measured over
  (a rover feels a few metres, the game's mesh is finer than 10 m only on the closest zoom), so the 10 m figure is a choice. Use the route to choose a corridor and your own eyes for the last stretch.
* With the numbers set by hand, the speed rule (slower on steeper ground) and the risk weights are this tool's own assumptions, not game rules; wheel traction, power and your own driving decide the real speed.
* **Staying in touch**: the card "Staying in touch along the route" puts a landed rover with the antenna power you set on 12 points along the route and scans one rotation of the body against the relays and ground stations of the Scenario tab; each point gets the share of time it is in touch. Stock CommNet has no terrain blocking, so a deep crater is not shadowed (a mod may).
* No battery or solar simulation beyond the charge total, no night driving.
* Minmus, Ike, Gilly, Bop and Pol have no height map in the files: slopes are unknown, so there is no route planning for them.

## Wheels: suspension, steering and brakes

The card **Wheels: suspension, steering and brakes** (rover craft only) reads the wheel parts and their saved sliders: the load on each wheel, the spring rate and the static sag, the damping ratio, a step of a height and speed you give (does the suspension bottom out, what g does the chassis feel), the steering angle against speed and the turning circle (about the axle line of the wheels that do not steer; with all wheels steering, about the middle), and the stopping distance from a speed on a slope with the brake slider as saved. Read from the game's code (RESEARCH section 14); not compared with a drive in the game.
