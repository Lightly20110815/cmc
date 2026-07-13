import { describe, it, expect } from 'vitest';
import { World } from '../src/core/world/world.js';
import { BLOCK, WATERLOGGED_BIT, isWaterlogged, torchAttach, repeaterFacing, slabTop, doorUpper, pistonFacing, repeaterDelay, comparatorSubtract } from '../src/core/blocks/blocks.js';
import { raycast } from '../src/core/interact/raycast.js';
import { computePlacement, applyPlacements, useBlock, hFacingFromYaw, dirFromLook } from '../src/core/interact/placement.js';
import { makePlayerBox } from '../src/core/physics/physics.js';

function makeWorld(radius = 1) {
  const w = new World({ seed: 1 });
  for (let cx = -radius; cx <= radius; cx++) {
    for (let cz = -radius; cz <= radius; cz++) w.loadChunk(cx, cz);
  }
  return w;
}

const LOOK_N = { yaw: 0, dx: 0, dy: 0, dz: -1 };       // looking north (-z)
const LOOK_E = { yaw: -Math.PI / 2, dx: 1, dy: 0, dz: 0 };
const LOOK_DOWN = { yaw: 0, dx: 0, dy: -1, dz: -0.01 };

describe('raycast', () => {
  it('hits the visible face of a cube and reports the normal', () => {
    const w = makeWorld();
    w.setBlock(0, 30, 0, BLOCK.STONE);
    const hit = raycast(w, 0.5, 30.5, 4.5, 0, 0, -1, 6);
    expect(hit).toBeTruthy();
    expect([hit.x, hit.y, hit.z]).toEqual([0, 30, 0]);
    expect(hit.face).toEqual([0, 0, 1]); // struck the south face
    expect(hit.dist).toBeCloseTo(3.5);
  });

  it('misses beyond max distance and through empty space', () => {
    const w = makeWorld();
    w.setBlock(0, 30, 0, BLOCK.STONE);
    expect(raycast(w, 0.5, 30.5, 8.5, 0, 0, -1, 5)).toBe(null);
    expect(raycast(w, 0.5, 35.5, 4.5, 0, 0, -1, 6)).toBe(null);
  });

  it('only hits a torch on its tiny box, not the whole cell', () => {
    const w = makeWorld();
    w.setBlock(0, 29, 0, BLOCK.STONE);
    w.setBlock(0, 30, 0, BLOCK.TORCH, 0);
    // ray passing through the corner of the torch cell: miss
    expect(raycast(w, 0.9, 30.9, 4.5, 0, 0, -1, 6)?.y).not.toBe(30);
    // ray through the center: hit the torch column
    const hit = raycast(w, 0.5, 30.4, 4.5, 0, 0, -1, 6);
    expect([hit.x, hit.y, hit.z]).toEqual([0, 30, 0]);
  });

  it('hits the tall part of a fence from the cell above', () => {
    const w = makeWorld();
    w.setBlock(0, 29, 0, BLOCK.STONE);
    w.setBlock(0, 30, 0, BLOCK.FENCE);
    // aim at y=31.3: inside cell (0,31,0) but within the fence's 1.5 box
    const hit = raycast(w, 0.5, 31.3, 4.5, 0, 0, -1, 6);
    expect([hit.x, hit.y, hit.z]).toEqual([0, 30, 0]);
  });

  it('water is not targetable', () => {
    const w = makeWorld();
    w.setBlock(0, 30, 0, BLOCK.WATER, 0);
    w.setBlock(0, 29, 0, BLOCK.STONE);
    const hit = raycast(w, 0.5, 30.5, 4.5, 0, 0, -1, 8);
    expect(hit && hit.y).not.toBe(30);
  });
});

describe('placement', () => {
  it('facing helpers', () => {
    expect(hFacingFromYaw(0)).toBe(0);              // -z north
    expect(hFacingFromYaw(-Math.PI / 2)).toBe(1);   // +x east
    expect(hFacingFromYaw(Math.PI)).toBe(2);        // +z south
    expect(dirFromLook(0, -1, 0.1)).toBe(0);        // down
    expect(dirFromLook(0.9, 0.2, 0)).toBe(5);       // east
  });

  it('places a cube against the struck face', () => {
    const w = makeWorld();
    w.setBlock(0, 30, 0, BLOCK.STONE);
    const hit = raycast(w, 0.5, 30.5, 4.5, 0, 0, -1, 6);
    const p = computePlacement(w, BLOCK.PLANKS, hit, LOOK_N);
    expect(p).toEqual([{ x: 0, y: 30, z: 1, id: BLOCK.PLANKS, meta: 0 }]);
  });

  it('torch on top = floor torch; on side = wall torch; ceiling = refused', () => {
    const w = makeWorld();
    w.setBlock(0, 30, 0, BLOCK.STONE);
    const top = raycast(w, 0.5, 34, 0.5, 0, -1, 0.001, 6);
    let p = computePlacement(w, BLOCK.TORCH, top, LOOK_N);
    expect(p[0].y).toBe(31);
    expect(torchAttach(p[0].meta)).toBe(0);

    const side = raycast(w, 0.5, 30.5, 4.5, 0, 0, -1, 6); // south face
    p = computePlacement(w, BLOCK.TORCH, side, LOOK_N);
    expect([p[0].x, p[0].y, p[0].z]).toEqual([0, 30, 1]);
    expect(torchAttach(p[0].meta)).toBe(2); // attached toward north (the stone)

    const below = raycast(w, 0.5, 27, 0.5, 0, 1, 0.001, 6); // bottom face
    expect(computePlacement(w, BLOCK.TORCH, below, LOOK_N)).toBe(null);
  });

  it('wall torch cannot attach to glass sides but can sit on glass tops', () => {
    const w = makeWorld();
    w.setBlock(0, 30, 0, BLOCK.GLASS);
    const side = raycast(w, 0.5, 30.5, 4.5, 0, 0, -1, 6);
    expect(computePlacement(w, BLOCK.TORCH, side, LOOK_N)).toBe(null);
    const top = raycast(w, 0.5, 34, 0.5, 0, -1, 0.001, 6);
    expect(computePlacement(w, BLOCK.TORCH, top, LOOK_N)).not.toBe(null);
  });

  it('repeater faces away from the player and requires solid ground', () => {
    const w = makeWorld();
    w.setBlock(0, 30, 0, BLOCK.STONE);
    w.setBlock(0, 30, -1, BLOCK.STONE); // ground for the repeater
    const top = raycast(w, 0.05, 34, -0.5, 0, -1, 0.0001, 6);
    expect([top.x, top.y, top.z]).toEqual([0, 30, -1]);
    const p = computePlacement(w, BLOCK.REPEATER, top, LOOK_N);
    expect(repeaterFacing(p[0].meta)).toBe(0); // output north
    // floating: no ground
    const side = raycast(w, 0.5, 30.5, 4.5, 0, 0, -1, 6);
    expect(computePlacement(w, BLOCK.REPEATER, side, LOOK_N)).toBe(null);
  });

  it('slab half depends on hit height; stairs orient with view', () => {
    const w = makeWorld();
    w.setBlock(0, 30, 0, BLOCK.STONE);
    const high = raycast(w, 0.5, 30.8, 4.5, 0, 0, -1, 6);
    let p = computePlacement(w, BLOCK.SLAB, high, LOOK_N);
    expect(slabTop(p[0].meta)).toBe(true);
    const low = raycast(w, 0.5, 30.2, 4.5, 0, 0, -1, 6);
    p = computePlacement(w, BLOCK.SLAB, low, LOOK_N);
    expect(slabTop(p[0].meta)).toBe(false);
    p = computePlacement(w, BLOCK.STAIRS, low, LOOK_E);
    expect(p[0].meta & 3).toBe(1); // facing east
  });

  it('piston faces the player, including vertically', () => {
    const w = makeWorld();
    w.setBlock(0, 30, 0, BLOCK.STONE);
    const top = raycast(w, 0.5, 34, 0.5, 0, -1, 0.001, 6);
    const p = computePlacement(w, BLOCK.PISTON, top, LOOK_DOWN);
    expect(pistonFacing(p[0].meta)).toBe(1); // looking down -> head faces up
  });

  it('door places two halves and both are written atomically', () => {
    const w = makeWorld();
    w.setBlock(0, 30, 0, BLOCK.STONE);
    const top = raycast(w, 0.5, 34, 0.5, 0, -1, 0.001, 6);
    const p = computePlacement(w, BLOCK.DOOR, top, LOOK_N);
    expect(p.length).toBe(2);
    applyPlacements(w, p);
    expect(w.getBlockId(0, 31, 0)).toBe(BLOCK.DOOR);
    expect(w.getBlockId(0, 32, 0)).toBe(BLOCK.DOOR);
    expect(doorUpper(w.getBlockMeta(0, 32, 0))).toBe(true);
  });

  it('cannot place into an occupied cell or inside the player', () => {
    const w = makeWorld();
    w.setBlock(0, 30, 0, BLOCK.STONE);
    w.setBlock(0, 30, 1, BLOCK.STONE);
    const hit = raycast(w, 0.5, 30.5, 4.5, 0, 0, -1, 6); // hits (0,30,1) south face
    expect([hit.x, hit.z]).toEqual([0, 1]);
    // target cell (0,30,2) intersects the player standing there
    const player = makePlayerBox(0.5, 29.5, 2.5);
    expect(computePlacement(w, BLOCK.PLANKS, hit, LOOK_N, [player])).toBe(null);
    // torch has no collision -> allowed inside player
    w.setBlock(0, 29, 2, BLOCK.STONE);
    expect(computePlacement(w, BLOCK.TORCH, hit, LOOK_N, [player])).not.toBe(null);
  });

  it('placing into a water source waterlogs fences; torches are refused', () => {
    const w = makeWorld();
    w.setBlock(0, 29, 0, BLOCK.STONE);
    w.setBlock(0, 30, 0, BLOCK.WATER, 0);
    w.setBlock(0, 30, 1, BLOCK.STONE); // block to click on
    const hit = raycast(w, 0.5, 30.5, 3.5, 0, 0, -1, 6); // south face of stone
    expect([hit.x, hit.y, hit.z]).toEqual([0, 30, 1]);
    // place fence into the water cell by clicking... the water cell is at z=0
    // aim at the north face of the stone instead
    const hit2 = raycast(w, 0.5, 30.5, -2.5, 0, 0, 1, 6);
    expect([hit2.x, hit2.y, hit2.z]).toEqual([0, 30, 1]);
    expect(hit2.face).toEqual([0, 0, -1]);
    const p = computePlacement(w, BLOCK.FENCE, hit2, LOOK_N);
    expect([p[0].x, p[0].y, p[0].z]).toEqual([0, 30, 0]);
    expect(isWaterlogged(p[0].meta)).toBe(true);
    expect(computePlacement(w, BLOCK.TORCH, hit2, LOOK_N)).toBe(null);
    expect(computePlacement(w, BLOCK.REDSTONE_DUST, hit2, LOOK_N)).toBe(null);
  });

  it('replaceable plants are replaced in place', () => {
    const w = makeWorld();
    w.setBlock(0, 29, 0, BLOCK.GRASS);
    w.setBlock(0, 30, 0, BLOCK.TALL_GRASS);
    const hit = raycast(w, 0.5, 30.3, 4.5, 0, 0, -1, 6);
    expect([hit.x, hit.y, hit.z]).toEqual([0, 30, 0]);
    const p = computePlacement(w, BLOCK.PLANKS, hit, LOOK_N);
    expect([p[0].x, p[0].y, p[0].z]).toEqual([0, 30, 0]); // replaced, not stacked
  });
});

describe('useBlock interactions', () => {
  it('lever toggles, button presses with timed release', () => {
    const w = makeWorld();
    w.setBlock(0, 30, 0, BLOCK.STONE);
    w.setBlock(0, 31, 0, BLOCK.LEVER, 0);
    useBlock(w, 0, 31, 0);
    expect(w.getBlockMeta(0, 31, 0) & 8).toBe(8);
    useBlock(w, 0, 31, 0);
    expect(w.getBlockMeta(0, 31, 0) & 8).toBe(0);

    w.setBlock(1, 30, 0, BLOCK.STONE); // support for the button
    w.setBlock(1, 31, 0, BLOCK.BUTTON, 0); // floor attach: dir 0 => below
    useBlock(w, 1, 31, 0);
    expect(w.getBlockMeta(1, 31, 0) & 8).toBe(8);
    expect(w.scheduler.hasPending(1, 31, 0, BLOCK.BUTTON)).toBe(true);
  });

  it('repeater delay cycles 1-2-3-4-1; comparator toggles mode', () => {
    const w = makeWorld();
    w.setBlock(0, 30, 0, BLOCK.STONE);
    w.setBlock(1, 30, 0, BLOCK.STONE);
    w.setBlock(0, 31, 0, BLOCK.REPEATER, 0);
    expect(repeaterDelay(w.getBlockMeta(0, 31, 0))).toBe(1);
    useBlock(w, 0, 31, 0);
    expect(repeaterDelay(w.getBlockMeta(0, 31, 0))).toBe(2);
    useBlock(w, 0, 31, 0);
    useBlock(w, 0, 31, 0);
    expect(repeaterDelay(w.getBlockMeta(0, 31, 0))).toBe(4);
    useBlock(w, 0, 31, 0);
    expect(repeaterDelay(w.getBlockMeta(0, 31, 0))).toBe(1);

    w.setBlock(1, 31, 0, BLOCK.COMPARATOR, 0);
    useBlock(w, 1, 31, 0);
    expect(comparatorSubtract(w.getBlockMeta(1, 31, 0))).toBe(true);
  });

  it('doors and trapdoors toggle both halves; chest reports UI open', () => {
    const w = makeWorld();
    w.setBlock(0, 30, 0, BLOCK.STONE);
    applyPlacements(w, [
      { x: 0, y: 31, z: 0, id: BLOCK.DOOR, meta: 0 },
      { x: 0, y: 32, z: 0, id: BLOCK.DOOR, meta: 1 }
    ]);
    useBlock(w, 0, 32, 0); // click the upper half
    expect(w.getBlockMeta(0, 31, 0) & 8).toBe(8);
    expect(w.getBlockMeta(0, 32, 0) & 8).toBe(8);

    w.setBlock(2, 31, 0, BLOCK.TRAPDOOR, 0);
    useBlock(w, 2, 31, 0);
    expect(w.getBlockMeta(2, 31, 0) & 4).toBe(4);

    w.setBlock(3, 31, 0, BLOCK.CHEST, 0);
    expect(useBlock(w, 3, 31, 0)).toBe('chest');
  });
});
