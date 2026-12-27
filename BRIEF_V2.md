# Drift Kings v2 — full rebuild brief (27 Dec 2026)
User: extreme high graphics, high-poly shapes (not low-poly), realistic, smooth no lag,
runs almost all PCs/laptops no dedicated GPU, Chrome browser game, GitHub Pages.
Previous v1 (midnight wet arena, 1 car) rejected as far below bar. Full rebuild, not patch.

## References
- Forza Horizon AAA drift/sports cars: distinct recognizable silhouettes, glossy paint/carbon/glass,
  rear chase cam car large in frame, daylight biomes, dynamic light/shadow, minimal HUD.
  Pinterest set summarized in parent chat; cars inspired: 911 GT3 RS, Ferrari 360, 918, Speedster, SF90, FXX K (no logos).
- Stylized offroad: yellow SUV dirt trail coastal rocks/pines; green/white SUV autumn golden grass,
  purple flowers, pine forest (images ~/workspace/user/files/1000297184..1000297193).
- AAA tools reel: proper physics, destructible props, NPC/rival AI pathfinding.
- Sibling repos (reuse pipelines, do not copy wholesale): ~/workspace/neon-velocity-3d
  (blender/build_cars.py lofted cars, src/physics.ts, props.ts, environment.ts, cars.ts),
  ~/workspace/sky-rift-3d (v2 jets/HUD), ~/workspace/arena-fps-3d.
- Queue/refs: ~/workspace/games-v2/REFERENCE_QUEUE.md, FLIGHT_REFERENCE.md
- UI skills: ~/workspace/ui-toolkit/UI_SKILLS_LIST.md (read relevant SKILL.md for HUD/menu polish)

## Deliverable v2
- Garage: 6 distinct cars, Blender GLBs loaded runtime lazy Draco ~<1MB each, high-poly 100k+ tris each,
  detailed interiors (cockpit cam), unique aero/wheels/lights, paints, stats, browse.
  Cars: drift coupe (Silvia-like), drift sedan, muscle drift, GT3-style, rally hatch, offroad SUV (yellow, roof rack/spare).
- World: daylight drift arena (asphalt, grandstand, floodlights, skyline) + offroad dirt/autumn biome
  (golden grass instanced, purple flowers, pines, dirt track, rocks, coastal) — mode/biome select or seamless zones.
- Physics: handbrake drift, bicycle model tire slip/load grip/weight transfer/suspension, drift breakaway/recovery.
- Game: 90s, combo bank-or-lose, gates +time, destructible cones/barriers/crates/tire stacks rigid debris,
  rival AI cars pathfinding/drifting, smoke/skid marks/sparks/dust, nitro, cameras chase/cockpit/hood,
  keyboard+touch, audio synth, leaderboard local, pause.
- Graphics: ACES, bloom, SMAA, soft shadows, planar wet reflection in arena, dust in offroad,
  procedural sky/PMREM, instancing/LOD, adaptive ULTRA/HIGH/SMOOTH + dynamic resolution integrated GPU 60fps.
- Blender: blender/build_cars.py (adapt neon factory), cars.blend, report json tri counts, lineup render.
  Blender binary: ~/workspace/.blender-dl/blender-4.2.9-linux-x64/blender
- QA: npm build clean, headless Chrome screenshots garage/arena/offroad/cockpit, iterate visual passes,
  zero console errors. Deploy gh-pages, verify live 200. README screenshots/controls/techniques.
- Commit author Aditya Chandrajit Deore <170283215+AdityaxDeore@users.noreply.github.com> (parent does git).

## Additions 22:38
- Huge world feel: tiny camera relative world, giant landmark visible after turns (mountain tower/lighthouse), autumn race route, river/lake wake crossing, fields/town, paper/stylized forest. Landmark always orienting.
- Commit+push every chunk checkpoint, deploy Pages each milestone (parent).
- Claude MUST plan proper structure/layout first: proportions, silhouette, scene composition, materials, lighting; verify shapes screenshot-by-screenshot vs refs before proceeding.
- Blender Cycles render each car/object/environment, renders in repo docs/renders/, QA shapes from renders before runtime.
- AAA tools reel: Wicked Engine, Jolt, Effekseer, Gryhme, Rodz Labs, Olex, LITWOLFGAMES, Tokisan, ozz-animation, meshoptimizer. Web equivalents: meshoptimizer/Draco, Rapier/Jolt wasm if fits, Effekseer-style particles, ozz-style anim, endless streaming, destructible, NPC pathfinding. Evaluate/document choices.
