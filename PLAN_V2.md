# Drift Kings v2 — build plan (27 Dec 2026)

Source of truth: `BRIEF_V2.md`. Full rebuild; v1 (`src/*`, `blender/build_assets.py`,
`public/models/drift_*.glb`) is replaced chunk by chunk and deleted once v2 runs.

Target hardware: Chrome on integrated-GPU laptops, 60 fps at SMOOTH, GitHub Pages static.

## Conventions (shared by every chunk)
- Blender space: +X = car front, +Y = car left, +Z up, ground at z=0, car centred on origin.
  glTF export is Y-up, so at runtime car front = +X, left = -Z. Runtime yaws the model -90° once
  into game space (forward = -Z).
- GLB node names the runtime depends on: `Wheel_FL/FR/RL/RR` (pivot empties at hub centre,
  spin about local Y in Blender = glTF Z), materials `Paint_<id>` (recolourable),
  `LightFront`, `LightRear` (emissive, brake/headlight boost), `Glass`.
- `blender/cars_report.json` is the runtime's metadata source: tris, bytes, dims, wheelbase,
  track, tire radius, hub positions, cockpit eye point, hood cam point, paint colours, stats.
  `src/` reads it (copied to `public/models/cars.json`) — no numbers duplicated by hand.

## Chunks (one at a time, commit checkpoint after each — parent does git)

### CHUNK 1 — Blender car factory  ← this session
- `blender/build_cars.py`: adapted from `../neon-velocity-3d/blender/build_cars.py`
  (lofted cross-section stations → Catmull-Rom → subdivision, EXACT boolean arches, wheels,
  interiors). Changes vs neon, since these are front-engine / boxy cars, not mid-engine supercars:
  - per-car **body key tables** (long hood, notch trunk, fastback, hatch, tall box) and
    per-car **cabin key tables** (windshield / roof / backlight positions), section style
    `sport` vs `box`, ground clearance, axle offset (unequal overhangs), separate front/rear tire widths.
  - glass/paint split with B/C pillars from spec (`pillars` s-values), painted roof.
  - interiors placed relative to the windshield: dash, cluster/screen, console, shifter +
    hydraulic handbrake on drift cars, wheel, bucket or bench seats, rear seats for 4-seaters,
    roll cage where fitting. RHD for the two JDM-style drift cars.
  - wheels: rim styles (deep-dish 5-spoke, mesh, 6-spoke rally, GT centre-lock, beadlock offroad),
    road vs offroad tire profiles + tread, brake disc + caliper per car colour.
  - per-car signature kit: overfenders, aero, hood scoop, light pods, mudflaps,
    roof rack + light bar + spare tire, bull bar, snorkel, side steps, skid plate, exhausts.
- Cars (inspired silhouettes only, no logos, blank plates):
  | id | name | archetype | signature |
  |---|---|---|---|
  | `coupe` | Kaze S15 | JDM drift coupe | slim swept lights, overfenders, ducktail on stands, deep-dish bronze rims, RHD |
  | `sedan` | Ronin Four | drift sedan | 4 doors, notch trunk + lip, mesh rims, quad exhaust, RHD |
  | `muscle` | Outlaw 70 | muscle drift | long flat hood + scoop, quad round lights, chrome bumpers, stripes, wide rears |
  | `gt3` | Apex GT3 | GT3-style | swan-neck wing, splitter + canards, hood vents, centre-lock, cage |
  | `rally` | Gravel Hatch | rally hatch | short hatch, roof vent + spoiler, 4-light pod, mudflaps, white 6-spoke |
  | `suv` | Trail Hound | offroad SUV, yellow | roof rack + light bar, rear spare tire, bull bar, snorkel, A/T tires, black flares |
- Outputs: `public/models/car_<id>.glb` (Draco, target < 1 MB, 100k+ tris),
  `blender/cars.blend`, `blender/cars_report.json`, `docs/blender-cars-lineup.png` (Cycles CPU, denoised).
- Verify: `blender/verify_cars.py` re-imports each GLB → asserts 4 `Wheel_*` nodes,
  counts tris, sizes; gate = all 6 present, 100k–250k tris, < 1 MB, wheels = 4.

### CHUNK 2 — Runtime core: renderer + garage
- New `src/` modules: `renderer.ts` (WebGLRenderer, ACES, PMREM sky env, quality tiers ULTRA/HIGH/SMOOTH,
  dynamic resolution from frame time), `post.ts` (bloom + SMAA via three/examples, off at SMOOTH),
  `assets.ts` (lazy DRACOLoader + GLTFLoader, per-car load on demand, decoder from `public/draco/`),
  `garage.ts` (turntable studio, browse 6 cars, paint swatches, stat bars, select).
- Reuse ideas, not files, from neon `cars.ts` / sky-rift HUD. Read ui-toolkit SKILL.md for HUD/menu polish.
- QA: build clean, headless screenshot garage for each car.

### CHUNK 3 — Physics + cameras
- `physics.ts`: bicycle model, per-axle slip angle, load transfer (long + lat), tire grip curve with
  peak → slide falloff, handbrake rear lock, counter-steer assist, drift breakaway/recovery, suspension
  spring/damper per wheel (visual pitch/roll + wheel travel), nitro. Stats from `cars.json`.
- Cameras: chase (car large in frame), hood, cockpit (eye from report). Keyboard + touch controls.

### CHUNK 4 — Worlds
- `arena.ts`: daylight drift arena — asphalt (procedural normal/rough), painted lines, grandstand
  (instanced seats/crowd cards), floodlight towers, skyline silhouettes, planar wet-patch reflector (ULTRA/HIGH).
- `offroad.ts`: dirt trail biome — heightfield, dirt track spline, instanced golden grass + purple
  flowers (wind in vertex shader), instanced pines with LOD, rocks, coastal edge + water plane, dust.
- Biome select from menu. Instancing + LOD + shadow cascade budget per tier.

### CHUNK 5 — Gameplay
- 90 s run, drift combo (angle × speed × multiplier) bank-or-lose on crash/straighten, gates +time,
  destructible cones/barriers/crates/tire stacks (simple rigid bodies, debris pooled),
  rival AI cars (waypoint spline pathfinding + drift lines), smoke, skid marks (ring buffer decal mesh),
  sparks, dust, audio synth (engine/tire/impacts), local leaderboard, pause.

### CHUNK 6 — QA, polish, ship
- Headless Chrome screenshots garage/arena/offroad/cockpit, visual iteration passes, zero console errors,
  perf check at SMOOTH, README (screens, controls, techniques), deploy gh-pages, verify live 200.
- Remove v1 leftovers (`blender/build_assets.py`, `drift_*.glb`, old `src` files).

## Risks / mitigations
- GLB size vs 100k tris: Draco level 6, pos quant 14, normal 10 (neon gave ~0.6–0.8 MB at ~140k).
- EXACT booleans on subdivided body are slow → acceptable offline; `--only <id>` for iteration.
- Lineup render time on CPU → 1920×800, 32 samples + OIDN denoise, `--no-render` to skip.
- Integrated GPU: runtime LOD = skip interior meshes outside cockpit cam, SMOOTH tier drops post + shadows map size.
