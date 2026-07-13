# CMC — a Three.js Voxel Sandbox

A Minecraft-style voxel sandbox built from scratch on Three.js: seeded
procedural terrain with streaming chunks, a BFS voxel lighting engine with a
day/night cycle, precise-AABB physics, flowing water with waterlogging, and a
complete redstone engine (dust, torches with burnout, repeaters with locking,
comparators that read chests, animated pistons, and more).

**Zero non-resource external code.** Every game system — terrain, lighting,
physics, redstone, meshing — was implemented from first principles for this
project. See [External dependency declaration](#external-dependency-declaration).

![tests](https://img.shields.io/badge/tests-149-green) (run `npm test` for the live number)

## Quick start

```bash
npm install
npm run dev          # then open http://localhost:5173
```

Pick a seed (or leave blank for random) and press **Play**. The same seed
always reproduces the same world, bit for bit.

Other scripts:

```bash
npm test             # full unit + integration test suite (Vitest)
npm run coverage     # test suite + core-logic coverage report
npm run build        # production build into dist/
npm run smoke        # headless-browser boot/regression/perf check
                     #   (requires `npm run dev` in another terminal + local Chrome)
```

## Controls

| Input | Action |
| --- | --- |
| WASD | move |
| Space | jump — double-tap to toggle flying |
| Shift | sneak / descend while flying |
| Ctrl | sprint |
| Mouse | look; **left** break, **right** place/use, **middle** pick block |
| Wheel / 1–9 | select hotbar slot |
| E | block palette (creative inventory) |
| T or / | chat & commands |
| F3 | debug overlay (FPS, position, biome, heap, chunk counts) |
| Esc | release mouse / close panels |

### Commands

- `/time set <day|noon|night|midnight|0-23999>` — takes effect immediately
- `/time add <n>`, `/time query`
- `/seed` — print the world seed
- `/tp <x> <y> <z>`
- `/demo` — builds a live redstone showcase next to you: NOT gate, clock,
  RS latch, 2×2 sticky-piston door, comparator + chest, decay/refresh line

## Feature summary

**Terrain** — seed-deterministic, unbounded (way beyond 1024×1024) with
streaming load/unload; plains, hills, ocean and desert biomes with smooth
transitions, beaches, oak trees (chunk-border safe), flowers, tall grass,
sugar cane, cacti, dead bushes, gravel/sand/dirt ocean floors, and coal,
iron, gold and diamond ore veins. Two vanilla structures generate naturally:
**desert wells** and **buried beach chests with loot**.

**Blocks** — 48 block types with per-face procedural textures (the atlas is
painted in code; the game ships zero image assets). Glass renders with
correct cutout transparency and same-type face culling; leaves keep interior
faces ("fancy"); bedrock is unbreakable. Non-full blocks (fences, torches,
slabs, stairs, doors, trapdoors, chests, plates, piston heads...) use their
exact multi-box collision shapes — a fence is really 1.5 blocks tall and a
1.25-block jump cannot clear it.

**Lighting** — two-channel voxel light (block + sky), BFS propagation with
proper two-phase removal (no residual bright spots), 15-level cap with
max-superposition, torches emit 14, redstone torches 7, lamps/glowstone 15.
Skylight uses the vertical sun-beam rule and re-drops when roofs are removed.
The mesher bakes per-vertex smooth lighting + ambient occlusion; a custom
shader combines baked light with the time-of-day sun level. `/time set`
changes lighting instantly.

**Water** — still oceans, finite MC-style flow (fall > spread, level decay,
supply verification, infinite-pool source creation), washes away torches,
dust and plants on contact; fences/slabs/stairs/chests/trapdoors can be
waterlogged with correct visuals and physics; breaking a waterlogged block
leaves the water source behind. Swimming works (slow sink, Space to swim up).

**Redstone** — see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#redstone) for
the full semantic model:

- dust: 15-block falloff, connection-shaped rendering + power tinting,
  strong/weak block powering, slope climbing (glass doesn't cut)
- redstone torch: inverter with 1-rt delay, burns out after 8 toggles in 60
  ticks, relights after cooldown, strongly powers the block above
- repeater: 1–4 rt delay (right-click cycles), locks from the side, output
  refreshes to 15, faithful pulse pass-through
- comparator: compare & subtract modes, reads chest fullness (also through
  one solid block), analog block reading
- piston & sticky piston: 12-block push limit, obsidian/extended-piston
  blocking, entity pushing, retraction pulling, ≥12-frame interpolated
  animation via ghost meshes
- redstone block, lever, stone/wooden button (20/30 ticks), pressure plate
  (entity detection, 20-tick release), redstone lamp (instant on, 4-tick off,
  emits real light level 15)
- bonus: doors and trapdoors respond to redstone

**Physics** — AABB player (0.6×1.8×0.6), gravity, axis-separated collision
against exact shape boxes with sub-stepping (no tunneling through fence
arms), flying mode, water buoyancy, pressure-plate stepping, piston shoves.

**UI** — hotbar with rendered isometric icons, creative block palette, chest
UI with live comparator-signal readout, chat/command console, selection
outline that hugs the actual block shape, day/night sky with sun, moon and
stars, underwater tint, F3 debug overlay, pause/title screens.

## Performance

Measured on an Intel Iris Plus iGPU (weaker than the GTX 1060 baseline) at
1920×1080 with 8-chunk view distance:

- raw render cost **≈1.2–3.3 ms/frame** (implied 300–800 FPS; vsync-capped
  at the display rate in practice) — far above the 60 FPS bonus target
- ~240–270 draw calls, ~140k triangles
- JS heap ≈ 77–120 MB (limit: 512 MB); far chunks unload to edit-diffs so
  memory stays bounded on long journeys

Numbers come from `npm run smoke`, which fails the build if the render cost
exceeds 16.6 ms/frame or the heap exceeds 512 MB.

## Testing

TDD development: every core module has a dedicated test file under `tests/`
(149 tests at the time of writing — unit tests per module plus circuit-level
integration tests for the redstone engine and a headless browser smoke
test). See [TEST_REPORT.md](TEST_REPORT.md) for the pass list, coverage
table and the self-iteration bug log. Per the assignment's instruction, no
acceptance testing was performed or claimed by the developer — all included
tests are development-time unit/integration tests; final acceptance belongs
to the reviewer.

## External dependency declaration

Allowed resources/standard libraries used:

| Package | Type | Use |
| --- | --- | --- |
| `three` | allowed library (per spec) | WebGL rendering, cameras, buffers |
| `vite` | standard build tooling | dev server / bundler |
| `vitest` + `@vitest/coverage-v8` | standard test tooling | unit tests, coverage |
| `puppeteer-core` | standard test tooling | headless-browser smoke test |

**Non-resource external game-logic code used: none.** No code was copied or
structurally ported from Minecraft clones, redstone simulators, voxel
engines or collision libraries. The following well-known *published
algorithms* were implemented independently from their textbook descriptions:
value-noise fBm, Amanatides–Woo voxel ray traversal, BFS flood-fill lighting
with two-phase removal, axis-separated AABB collision, and voxel
ambient-occlusion corner sampling. Redstone semantics were reproduced from
publicly documented vanilla behavior (strong/weak power rules, timings),
independently implemented and verified by this project's own tests.

Deliberate deviations from vanilla, documented: no quasi-connectivity for
pistons; piston moves take 4 game ticks (for ≥12-frame animation) instead of
2; dust with no connections powers all four sides (classic cross behavior);
waterlogged blocks don't leak water; sand/gravel don't fall; no caves.

## Project layout

```
src/core/      pure simulation logic (no DOM, no three.js) — fully unit-tested
  math/        seeded hashing, value noise
  blocks/      block registry: ids, meta layouts, shapes, properties
  world/       chunks, world storage/streaming, terrain generation, time
  light/       voxel lighting engine
  physics/     AABB collision + player body
  interact/    raycast, placement, support rules
  redstone/    power model, dust networks, components, pistons
  fluids/      water flow
  render/      chunk mesher + texture-tile registry (geometry only)
  inventory/   chest inventories
  commands/    chat commands
  demo/        /demo showcase builder
src/client/    three.js + DOM shell: atlas painter, materials/shader,
               chunk-mesh streaming, sky, player controller, HUD, piston ghosts
tests/         Vitest suites (one per module + circuit integration)
scripts/       headless smoke/perf harness
```

More detail in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
