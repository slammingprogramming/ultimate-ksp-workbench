# Best settings (optimisers)

The **Best settings** tab picks the sliders and numbers of the game for you. Import a craft on the Aircraft tab, choose it and a world, tell each card what you are doing, and press its button. Every search works on the game's own slider steps, so what it reports you can type in as it is.

## Wheels: spring, damper, brakes and steering

For the craft's wheels on the chosen world:

* **Ride** (spring strength 0.05 to 3, damper strength 0.05 to 2, step 0.05 on each wheel part): tuned for a step of the height and speed you give. The score is the worst shock to the chassis (in g) plus penalties for bottoming out, a wheel leaving the ground, weak damping (under 0.35 of critical) or too much (over 1.2), and a spring sitting more than 60 % on its stops. It shows the best pair, the next best, and what your saved sliders give.
* **Landing gear**: the same sliders for a touchdown at a sink speed with the wings carrying a share of the weight; the figure is the largest force over the static load.
* **Brakes** (0 to 200 % in steps of 5): the weakest slider that gives the shortest stop from a speed on a slope. More than the grip holds only locks the wheels, so the search stops there; it is also held under the tipping limit (the deceleration at which the craft goes nose over, from the height of the centre of mass and the wheel positions).
* **Steering**: the steering angle limiter to set at a speed: the smaller of the wheel's range, the game's own speed curve (`steeringMaxAngleCurve`, which the game applies when auto steering adjust is on) and the angle at which the side acceleration reaches the grip or roll-over limit. Read from the game: `angleTweakable` is the largest angle the wheel steers to (default: the part's range) and `responseTweakable` how fast it follows.

## Take-off: when to rotate

The take-off run is now flown the way a pilot does it: nose level (the wheels hold it) until the speed you rotate at, then the nose is raised at a rate you set to a pitch, and the craft leaves the ground when the lift reaches the weight. The card searches the speed to rotate at and the pitch (up to the highest pitch you say the tail clears: nothing in the files gives it) for the shortest ground run, and shows the plain rotation for comparison. Older versions of the app (and the route planner) started the run with the nose already up, which made runs far too short.

## Servos

For each servo of the craft: the traverse velocity (1 to 180), motor limit (5 to 100 %) and damping (0 to 200 %) that move its load from one angle (or length) to another in the least time, or with the weakest motor that still makes a time you give. A setting is allowed only when the load arrives within a degree (a centimetre for a piston), does not overshoot by more than that and does not stall.

## Docking

On the Rendezvous tab, the button "Find the best magnet strength and closing speed" flies the two ports together for a spread of pilot errors (the offset and angle you give, both signs and both together) and reports the magnet slider and closing speed that capture the most, quickest. The port faces are now solid discs: a fast approach bumps (restitution 0.25) before it captures. The disc size comes from the port size and the restitution is an assumption; the collider meshes were not read.

## Staging

Give the stages from the top (fires last) to the bottom, each with its Isp, structure share (tank mass over tank plus propellant: 0.11 for stock tanks) and engine mass, plus the delta-v and the payload. The card finds the split of delta-v that makes the lift-off mass least, with the propellant, dry mass, mass ratio and (if you enter the thrust) the thrust to weight of each stage, and how many identical stages would be lightest. Add the gravity and drag losses to the delta-v yourself. No asparagus or side boosters.

## The other optimisers

The tab lists the optimisers that live in other tabs and opens them: the relay planner and network plan (where relays go and what it costs), the antenna finder, launch windows, rendezvous, energy design, landing-site ranking, rover routes, the aircraft cruise height and speed, the ascent guidance search and the route planner.

## How it searches

`js/optimize.js` is one small engine for all of them: a coarse grid over the slider ranges, then a pattern search that steps by whole slider steps from the best few points until nothing improves. A setting that breaks a rule scores infinity. It is not a global guarantee for rough landscapes, but the scores here are smooth in the sliders, and the table of runners-up shows how flat the optimum is. The staging calculator moves delta-v between stages directly. The wheel and servo models are read from the game's code and have not been compared with drives or flights in the game.
