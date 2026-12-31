# Builder: the VAB and the SPH

The Builder tab lets you put a rocket or a plane together from the stock parts (the base game, Making History and Breaking Ground), look at what the craft will do before you fly it, and download a `.craft` file for the game's own `Ships/VAB` or `Ships/SPH` folder. You can also open a craft you already have, change it and save it again.

It is a planning tool. It does not replace the game's editor: the parts are drawn as plain boxes (the sizes of the game's drag cubes), there are no models, textures or part tweakables beyond the ones listed below, and the file it writes has been checked against the game's own crafts, not loaded in the game itself (see [what is and is not checked](#what-is-checked)).

## Building

1. Choose **VAB (rocket)** or **SPH (plane)**. The two differ in which way the craft faces: a rocket points along +Y, a plane along +Z.
2. Pick a category (or search) and choose a part. The first part is the root: a pod or probe core for a rocket, a cockpit for a plane. Everything else hangs from it.
3. Select the part to attach to (click it in the picture or in the parts list). Its **free attach nodes** are drawn as green dots. Then press **Add**:
   - **On a stack node**: the part joins the selected part's node, the way parts snap end to end. You can choose which node on each side, roll it, and make 2 to 8 copies spaced round the axis (for boosters, fins or landing legs).
   - **On the surface**: the part sits on the side (or the top or bottom face) of the selected part, at an angle round it and a height along it, with copies spaced evenly.
4. In a plane, tick **Mirror it to the other side** to build wings, tail surfaces and gear in left-right pairs. The mirror copy is a true reflection (the game's `Mirror` symmetry), not a rotation.
5. Select a part to change it: remove it (with what hangs on it), roll or spin it, mirror it, set the tank contents with the sliders, set an engine's thrust limiter, or set its stage by hand.

The picture has side, front and top views. Drag to pan, use the wheel to zoom. Three markers can be switched on: the **centre of mass** (yellow circle), the **centre of lift** (blue square, where the air forces act for a small change of angle) and the **centre of thrust** (red triangle).

## What it shows while you build

- Mass (dry and full), price, number of parts, crew.
- Delta-v per stage and in total (in vacuum and at sea level), thrust-to-weight, burn times. These are the same numbers as the Missions tab gives for an imported craft.
- **Stability**: in pitch and in yaw, how far the centre of lift is behind the centre of mass. A rocket whose centre of lift is ahead of its centre of mass tumbles in the air.
- **Sideways drag**: at the speed and altitude you set, the turning moment the drag makes when more of the craft is on one side. The line reads which way the nose will be turned. (A drag difference between left and right does not push the craft sideways; it turns it, which is why it shows as a moment.)
- **Thrust line**: how far the engines' thrust passes from the centre of mass, and the pitch, yaw and roll moments that makes.
- For planes: stall speed, top speed, take-off run on the KSC runway, glide ratio, pitch stability in flight, and where the wheels stand relative to the centre of mass.

## What it can fix

Each problem the checks find comes with a plain sentence and, where there is an automatic fix, a button:

| Problem | Fix offered |
|---|---|
| Engines or decouplers not staged, stages in the wrong order | **Stage it**: works out the stages the way the game's editor would: engines when nothing is left below them, side boosters and decouplers outermost first, fairings and clamps and parachutes in their places. Reproduces the staging of the game's Kerbal X and Orbiter One. Tick *keep staging up to date* to have it redone after every change. |
| Engines pushing off the centre of mass | **Balance with thrust limiters**: searches thrust percentages (20–100 %) so the thrust line passes through the centre of mass. |
| Centre of lift ahead of the centre of mass | **Add tail fins**: puts rings of fins on the lowest round tank, adding copies until the pitch margin is positive. |
| Drag turning the craft | Reported, with the direction. Put the same on the other side, or mirror the part. |
| Plane that sits on its tail or noses over | Reported, with the distance. |
| No command part, engines with no propellant, TWR below 1 at launch, plane that cannot take off | Reported. |

## Optimising

The Optimise card changes the craft you are looking at; the figures and checks follow at once.

- **Trim fuel to the target** (rockets): enter the delta-v you need (about 3,400 m/s reaches a low Kerbin orbit; the Maneuvers tab lists every other trip) and every tank is filled to the same share, the smallest share that still gives it, found by bisection. Liquid fuel and oxidiser are scaled together so the mixture stays right. A lighter rocket costs less and has more thrust-to-weight. If even full tanks fall short it says so and leaves the tanks full.
- **Fill every tank**.
- **Balance the wings** (planes): the main wings (the lifting surfaces with the most area, with whatever hangs on them) slide along the fuselage until the neutral point is behind the centre of mass by about 4% of the plane's length; tail surfaces stay. The stock Aeris 3A, with its wings pushed 1.2 m forward, is brought back to a stable plane this way.

Attach positions on a plane are chosen with the Right / Below / Left / Above buttons (angle 0 is the right side of a fuselage, 90 the belly); tick *Mirror it* to get the left side too.

## Opening crafts from the game

**Open .craft** reads crafts saved by KSP 1.10 and later without loss (every part, node, module and field it does not understand is kept and written back). Older crafts are read too; parts the game has retired (`zDeprecated`: for example the old Mainsail, the old Octo probe core) are in the catalogue, marked, and noted in the checks. A part that is in no catalogue (a mod part) is kept as it is, and listed as a warning.

## What is checked

- **The part data** (price, mass, attach nodes, tank contents, modules) comes from the game's own part configs, read by `scripts/build-parts-data.js` into `js/parts-data.js` (numbers only).
- **Placement** reproduces the position and rotation the game writes: tested on 465 stack joints in the game's shipped crafts (463 match; the other two have a deliberate offset). Radial attachments sit at the part's drag-cube radius, which for tapered parts is an approximation (median error 2 cm on the stock crafts).
- **The file**: every craft in the game's saves that was written by 1.10 or later is read, written out again, and read back with identical structure (test suite). The part-line key order, the `attN` format and the stage fields follow the game's writer, which was read from its code.
- **Not checked**: the file has not been loaded in KSP itself. If the game complains about a craft this tool wrote, that is a bug in the tool: please report it with the craft and the line the game's log names.

Known limits: `modCost`, `modMass` and the variant extras are written as zero (the game recalculates them on load), part tweakables other than tank contents, the thrust limiter and the stage are not editable, there are no action groups, and cargo and inventory contents are not edited here.

## Best fuel split

*Best fuel split (lightest)* and *(cheapest)* in the Optimise card choose how much fuel each stage carries so the rocket just gives your target delta-v with the least lift-off mass (or the lowest price), keeping at least 1.2 thrust-to-weight at lift-off. Tanks dropped together are one group; the search moves each group's share in 5% steps and is compared with *Trim fuel to the target* (every tank at the same share). If an even share is already best it says so and leaves that. It uses the same stage model as the delta-v readout (Kerbin gravity); drag and gravity losses are on you, so ask for about 3,400 m/s to reach low Kerbin orbit.

## Loader check

Loading a craft in KSP itself cannot be done from the page, so *Download .craft* runs a stand-in first (`validateFile`): the file text is held to what a load needs. A header with a type of VAB or SPH; every part id unique and a part the game has; every link, symmetry partner and attachment node pointing at a part that is in the file; every part reachable from the root; finite positions and unit quaternions; resource names the game knows, amounts inside their maxima; balanced braces and no NUL bytes from a cut-off write. All 43 craft that ship with the game pass, so the rules are not stricter than the real ones for real files. This is the best this tool can promise: a green check here is not the game loading the file, and the one test that matters (open it in the VAB) is still yours to do.

The *Margin for breathing room* slider (0 to 50%) applies to *Trim fuel* and both *Best fuel split* buttons: they size the tanks for your target plus that percentage of extra delta-v, so a clumsy ascent or a small error does not strand the craft. The result line says what it sized for.

The loader check follows the game's own template loader (`ShipTemplate.LoadShip`): a part's name is the text before the first underscore of its `part` value; the root is the one part that no other part lists as a child (not necessarily the first in the file); no root is an error, several is the game's "probably wrong" warning; a part name the game has no part for is a missing part; a repeated part id is a duplicate.
