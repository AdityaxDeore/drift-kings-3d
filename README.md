# Drift Kings 3D

Midnight wet drift arena in Three.js — hold the slide, chain the multiplier,
thread the neon gates, bank the chain before a wall takes it.

![Gameplay](docs/screenshot.png)

![Menu](docs/shot-menu.png)

## The game

90 seconds on the clock in a floodlit, rain-slick circular arena. Drift
angle × speed × multiplier builds an unbanked **chain**; drive clean and
straight for a moment to **bank** it, but clip a barrier hard or spin out
and the chain is gone. The gold **neon gate** is next: thread it for +2s,
drift through it for a fat chain bonus. Nitro refills while you slide.
Top-5 leaderboard is kept in `localStorage`.

### Controls

| Input | Action |
|---|---|
| `W A S D` / arrows | Drive / steer |
| `SPACE` | Handbrake (breaks rear grip) |
| `SHIFT` | Nitro |
| `C` | Camera: chase / close / top |
| `P` / `Esc` | Pause |
| `1`–`4`, `0` | Quality tier / back to AUTO |
| Touch | On-screen steer, gas, brake, DRIFT, NITRO buttons |

Pick from 8 clearcoat paints on the menu.

## Blender pipeline

Everything hero-grade is authored in Blender (`blender/build_assets.py`,
headless) and exported as GLB with modifiers applied:

- **Drift car — 265,428 triangles** (6.2 MB GLB): subdivision-surface +
  bevel widebody, bolt-on fender flares with rivets, dual-element rear
  wing, front splitter with fences and support rods, roll cage, bucket
  seats and harnesses visible through tinted glass, 96×32 torus tyres with
  tread blocks, 10-spoke rims, drilled brake discs and calipers, emissive
  head/tail lights, quad exhausts, neon livery stripes. Principled PBR
  clearcoat paint (material `Paint_Clearcoat`, recolored at runtime),
  glass, carbon, chrome.
- **Arena set piece — 75,360 triangles**: grandstand with 14 tiered seat
  rows, roof truss and neon fascia sign, floodlight towers with emissive
  lamp arrays, neon gate arch, red/white barriers, cones, and a skyline
  of towers with emissive windows.
- **LOD car — 78,988 triangles** (subdiv level 1, bevels dropped) for the
  Performance tier.

At load, parts are merged by material (a handful of draw calls); wheels
stay separate per corner so they spin and steer. A procedural fallback car
keeps the game playable if a GLB ever fails to load.

![Blender Cycles render](docs/blender-render.png)

Regenerate assets (Blender 4.x):

```bash
blender -b --python blender/build_assets.py
# writes public/models/*.glb, blender/drift_kings.blend, docs/blender-render.png
# (Cycles CPU, 64 samples, denoised, 1280×720)
```

## Graphics techniques

- ACES Filmic tone mapping, sRGB output, PMREM procedural night
  environment for PBR reflections, fog, stars and moon.
- **Planar wet reflection** (`Reflector`) blended under translucent
  painted-asphalt PBR (procedural canvas albedo/normal/roughness with
  drift circles, clipping zones, start grid).
- UnrealBloom + custom grade pass (chromatic aberration, radial speed
  blur, teal night grade, vignette, film grain), SMAA.
- PCF soft-radius shadows following the car, headlight spotlights,
  taillight glow, emissive neon everywhere.
- Volumetric floodlight cones (additive fresnel-fade shader), rain,
  tyre-smoke particle pool, fading skid-mark ribbons, wall-scrape sparks,
  nitro exhaust flames with FOV kick.
- Synthesized WebAudio: engine, drift screech, nitro whoosh, gate chime,
  crash thud, countdown beeps — no audio files.
- **Adaptive quality** targeting 60 fps on integrated GPUs: four tiers
  (Ultra / High / Balanced / Performance) scaling pixel ratio, shadow map
  size, bloom/SMAA, reflection resolution, rain/smoke counts and the LOD
  car, auto-adjusted by FPS with manual override (keys `1`–`4`, menu and
  HUD buttons). FPS + tier are shown in the HUD.

## Build & run

```bash
npm install
npm run dev       # local dev server
npm run build     # typecheck + production build to dist/
npm run preview   # serve the production build
npm run deploy    # build + publish dist/ to GitHub Pages (gh-pages)
```

Headless QA (screenshots menu / drift / mobile, reports console errors,
triangles, score state):

```bash
npm run build && npx vite preview --port 8948 &
node scripts/qa.mjs
```

## Credits

Built by **Aditya Chandrajit Deore**. Three.js + Vite + TypeScript,
assets authored in Blender. MIT licensed — see [LICENSE](LICENSE).
