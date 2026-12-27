# Drift Kings 3D

Browser drift game in Three.js. Six high-poly Blender cars, a daylight
drift arena and a 2.4 km autumn valley, a tire model that actually
slides, rival AI, and props to smash. Runs in Chrome on integrated-GPU
laptops.

![Autumn valley, chase camera](docs/shots/autumn-chase.png)

| | |
|---|---|
| ![Harbor drift arena](docs/shots/arena-chase.png) | ![Garage](docs/shots/garage-coupe.png) |
| ![Cockpit camera, autumn valley](docs/shots/autumn-cockpit.png) | ![Run results](docs/shots/autumn-start.png) |

## The game

Pick a car in the garage, pick a world, and you get 90 seconds on the clock.

- **Drift chain.** Drift angle × speed × multiplier builds a chain. The
  multiplier climbs every 2.5 s you hold the slide, up to ×5. Straighten
  up for a moment and the chain **banks** into your score. Spin out or
  hit something hard and it's **lost**.
- **Tandem bonus.** Drift within 9 m of a rival and the chain grows 1.5×
  faster.
- **Gates.** Each gate adds time (+5 s in the arena, +9 s in the valley)
  and 300 points. A compass on the HUD points to the next one.
- **Smash props.** Cones, water barriers, crates, tire stacks, hay bales
  and fences are rigid bodies. Crates and fences break into debris.
- **Rivals.** 1–3 AI cars (by quality tier) drive the same physics as
  you. They follow the racing line and throw the handbrake into tight
  bends.
- Your top eight runs per world are saved on this device.

### Worlds

- **Harbor drift arena.** A 340 × 230 m asphalt lot with a ~780 m
  technical course, curbs, a 14-tier grandstand with an instanced crowd,
  floodlight towers, a pit building, a city skyline with a 430 m tower,
  and wet patches that reflect the scene.
- **Amber valley.** A 2.4 km heightfield ringed by mountains, with a
  ~5 km dirt route. It fords a river twice, runs along a lake shore,
  crosses golden fields and a village, and climbs through a faceted
  forest. A lighthouse on a 1 km peak stays in view so you always know
  which way you're facing.

### Cars

Built in Blender (`blender/build_cars.py`) and Draco-compressed. Each car
loads only when you pick it. Triangle counts and sizes come from
`blender/cars_report.json`.

| Car | Type | Triangles | GLB |
|---|---|---:|---:|
| Kaze S15 | JDM drift coupe (RHD) | 166,916 | 717 KB |
| Ronin Four | Drift sedan (RHD) | 160,754 | 754 KB |
| Outlaw 70 | Muscle drift | 159,188 | 687 KB |
| Apex GT3 | GT3-style racer | 162,196 | 733 KB |
| Gravel Hatch | Rally hatch | 170,116 | 725 KB |
| Trail Hound | Offroad SUV | 184,150 | 908 KB |

Every car has a full interior for the cockpit camera: dash, gauges,
seats, a wheel that steers, and a roll cage and hydraulic handbrake on
the drift builds. Each one also has its own wheels, lights and body kit.
Paint is recolourable in the garage, in gloss, metallic or matte.

![Blender Cycles lineup](docs/blender-cars-lineup.png)

## Controls

| Keyboard | Gamepad | Action |
|---|---|---|
| `W` / `↑` | RT | Throttle |
| `S` / `↓` | LT | Brake / reverse |
| `A` `D` / `←` `→` | Left stick | Steer |
| `Space` | A / RB | Handbrake |
| `Shift` | B / LB | Nitro |
| `C` | Y | Camera: chase / hood / cockpit |
| `R` | X | Reset onto the track |
| `P` / `Esc` | Start | Pause |
| `G` | Back | Back to garage |
| `Q` | | Cycle quality tier |
| `M` | | Mute |

In the garage, `←` `→` (or `A` `D`) browse cars, `Enter` drives, and you
drag to orbit the car. On touch screens you get a steering pad plus Gas,
Brake, E-brake and N2O buttons.

## Techniques

**Vehicle physics** (`src/vehicle/physics.ts`)
- Bicycle model with per-axle slip angles and a peak-then-slide tire curve.
- Load-sensitive grip from longitudinal and lateral weight transfer. A
  friction circle per axle means wheelspin and braking eat lateral grip,
  which is what gives you power-oversteer and lift-off rotation.
- Handbrake locks the rear axle. Counter-steer assist helps you hold the
  angle.
- Spring-damper body pitch, roll and heave, plus per-wheel suspension travel.
- Surface grip and rolling drag for asphalt, dirt, grass, sand and water.

**Rendering**
- ACES filmic tone mapping. Bloom and SMAA on ULTRA/HIGH.
- Preetham sky dome with clouds, baked into a PMREM environment for
  reflections and IBL. The sun's soft shadows follow the car, with the
  shadow frustum snapped to texels so edges don't shimmer.
- Arena wet patches use a masked planar reflector (ULTRA/HIGH).
- The valley terrain is splat-mapped: grass, dirt, litter, rock, sand
  and field layers are generated on canvas, so there are no texture
  downloads.
- Trees are instanced, with near and far LODs streamed around the car.
  Grass and flowers are placed on the GPU over a tile grid that follows
  the car, with wind sway and a distance fade.
- Garage: a showroom with softbox reflections, a turntable, and a
  mirrored floor reflection.

**Effects and audio**
- Tire smoke and skid marks on asphalt, dust and ruts on dirt, spray and
  foam wake in water, sparks on impacts, and nitro flame. Skid marks are
  ring-buffer quads that fade in the shader, so old ones cost nothing.
- All sound is synthesised with WebAudio, with no audio files: engine,
  tire screech, gravel, wind, splash, nitro, impacts and UI chimes.

**AI**
- Rivals use pure pursuit on the route spline. Their look-ahead grows
  with speed and their corner speed comes from the curvature ahead. They
  avoid each other and respawn if stuck. Car-to-car contacts use a
  3-circle impulse model.

**Performance**
- Three quality tiers: ULTRA, HIGH and SMOOTH. The starting tier comes
  from a GPU check, or you can force one with `?q=ultra|high|smooth`.
- Dynamic resolution, driven by frame time, works within each tier's
  range. If resolution alone can't hold 60 fps, the game drops a tier.
- SMOOTH turns off post-processing, uses smaller shadow maps and
  environment maps, shrinks the tree and grass radius, runs one rival,
  and only renders car interiors in the cockpit camera.

## Build and run

```bash
npm install
npm run dev       # local dev server
npm run build     # typecheck + production build to dist/
npm run preview   # serve the production build
npm run deploy    # build + publish dist/ to GitHub Pages
```

### Headless QA

`scripts/qa.mjs` drives the game in headless Chrome (SwiftShader) using
the built-in autopilot (`?demo=1`). It takes garage, arena, autumn,
cockpit, results and mobile screenshots, and exits non-zero on any
console error. SwiftShader renders well under 1 fps, so the script
advances the simulation at a fixed step (`window.__dk.advance(sec)`)
rather than waiting in real time.

```bash
npm run build && npx vite preview --port 8948 &
node scripts/qa.mjs                      # garage arena autumn mobile
node scripts/qa.mjs autumn results       # one world + the results screen
```

Rebuild the cars (Blender 4.2):

```bash
blender -b --python blender/build_cars.py       # GLBs, cars.blend, cars_report.json, lineup render
blender -b --python blender/verify_cars.py      # re-import check: wheels, tris, size
```

## Credits

Built by **Aditya Chandrajit Deore** with Three.js, Vite and TypeScript.
Cars were modelled in Blender. MIT licensed; see [LICENSE](LICENSE).
