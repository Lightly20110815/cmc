import { describe, it, expect } from 'vitest';
import {
  BLOCK, BLOCK_COUNT, blockDefs, collisionBoxes, outlineBoxes, emissionOf,
  rotateBoxY, orientBoxesFromUp, hasFullTopFace, fenceConnects,
  torchAttach, repeaterDelay, fluidHeight, isWaterlogged, WATERLOGGED_BIT
} from '../src/core/blocks/blocks.js';
import { DIR_UP, DIR_DOWN, DIR_NORTH, DIR_SOUTH, DIR_EAST, DIR_WEST } from '../src/core/constants.js';

describe('block registry', () => {
  it('all ids defined with derived properties', () => {
    for (let id = 0; id < BLOCK_COUNT; id++) {
      const d = blockDefs[id];
      expect(d).toBeTruthy();
      expect(d.id).toBe(id);
      expect(typeof d.opacity).toBe('number');
      expect(typeof d.conductor).toBe('boolean');
    }
  });

  it('bedrock unbreakable and immovable', () => {
    expect(blockDefs[BLOCK.BEDROCK].breakable).toBe(false);
    expect(blockDefs[BLOCK.BEDROCK].pushable).toBe('block');
  });

  it('glass and leaves are non-opaque; leaves attenuate by 1', () => {
    expect(blockDefs[BLOCK.GLASS].opaque).toBe(false);
    expect(blockDefs[BLOCK.GLASS].opacity).toBe(0);
    expect(blockDefs[BLOCK.LEAVES].opacity).toBe(1);
  });

  it('opaque full cubes conduct redstone; glowstone/glass/pistons do not', () => {
    expect(blockDefs[BLOCK.STONE].conductor).toBe(true);
    expect(blockDefs[BLOCK.REDSTONE_LAMP].conductor).toBe(true);
    expect(blockDefs[BLOCK.GLOWSTONE].conductor).toBe(false);
    expect(blockDefs[BLOCK.GLASS].conductor).toBe(false);
    expect(blockDefs[BLOCK.PISTON].conductor).toBe(false);
    expect(blockDefs[BLOCK.REDSTONE_BLOCK].conductor).toBe(false);
  });

  it('emission: torch 14, glowstone 15, redstone torch lit 7 / unlit 0, lamp by meta', () => {
    expect(emissionOf(BLOCK.TORCH, 0)).toBe(14);
    expect(emissionOf(BLOCK.GLOWSTONE, 0)).toBe(15);
    expect(emissionOf(BLOCK.REDSTONE_TORCH, 8)).toBe(7);
    expect(emissionOf(BLOCK.REDSTONE_TORCH, 0)).toBe(0);
    expect(emissionOf(BLOCK.REDSTONE_LAMP, 1)).toBe(15);
    expect(emissionOf(BLOCK.REDSTONE_LAMP, 0)).toBe(0);
    expect(emissionOf(BLOCK.STONE, 0)).toBe(0);
  });
});

describe('box transforms', () => {
  it('rotateBoxY rotates a quarter turn clockwise (top view)', () => {
    // north-edge slab strip -> east edge
    const northStrip = [0, 0, 0, 1, 1, 0.25];
    const east = rotateBoxY(northStrip, 1);
    expect(east.map((v) => Math.round(v * 100) / 100)).toEqual([0.75, 0, 0, 1, 1, 1]);
    const south = rotateBoxY(northStrip, 2);
    expect(south.map((v) => Math.round(v * 100) / 100)).toEqual([0, 0, 0.75, 1, 1, 1]);
    // 4 turns = identity
    expect(rotateBoxY(northStrip, 4)).toEqual(northStrip);
  });

  it('orientBoxesFromUp maps up-facing boxes to all 6 directions', () => {
    const plateUp = [[0, 0.75, 0, 1, 1, 1]]; // top 4px (piston head plate, facing up)
    const down = orientBoxesFromUp(plateUp, DIR_DOWN)[0];
    expect(down[1]).toBeCloseTo(0);
    expect(down[4]).toBeCloseTo(0.25);
    const north = orientBoxesFromUp(plateUp, DIR_NORTH)[0];
    // plate should hug z=0 (north) face
    expect(north[2]).toBeCloseTo(0);
    expect(north[5]).toBeCloseTo(0.25);
    const south = orientBoxesFromUp(plateUp, DIR_SOUTH)[0];
    expect(south[2]).toBeCloseTo(0.75);
    expect(south[5]).toBeCloseTo(1);
    const east = orientBoxesFromUp(plateUp, DIR_EAST)[0];
    expect(east[0]).toBeCloseTo(0.75);
    expect(east[3]).toBeCloseTo(1);
    const west = orientBoxesFromUp(plateUp, DIR_WEST)[0];
    expect(west[0]).toBeCloseTo(0);
    expect(west[3]).toBeCloseTo(0.25);
  });
});

describe('shapes', () => {
  const emptyWorld = () => ({ id: BLOCK.AIR, meta: 0 });

  it('fence: 1.5-tall post; arms appear per connection', () => {
    const lone = collisionBoxes(BLOCK.FENCE, 0, () => ({ id: BLOCK.AIR, meta: 0 }), 0, 0, 0);
    expect(lone.length).toBe(1);
    expect(lone[0][4]).toBe(1.5); // 1.5 blocks tall!
    expect(lone[0][3] - lone[0][0]).toBeCloseTo(0.25); // 4px post

    const getBlock = (x, y, z) => (x === 1 ? { id: BLOCK.STONE, meta: 0 } : { id: BLOCK.AIR, meta: 0 });
    const connected = collisionBoxes(BLOCK.FENCE, 0, getBlock, 0, 0, 0);
    expect(connected.length).toBe(2); // post + east arm
    const arm = connected[1];
    expect(arm[0]).toBeCloseTo(10 / 16);
    expect(arm[3]).toBeCloseTo(1);
    expect(arm[4]).toBe(1.5);
  });

  it('fence connects to fences and full cubes, not to air/torch', () => {
    const g = (x) => (x === 1 ? { id: BLOCK.FENCE, meta: 0 } : { id: BLOCK.TORCH, meta: 0 });
    expect(fenceConnects((x, y, z) => g(x), 0, 0, 0, DIR_EAST)).toBe(true);
    expect(fenceConnects((x, y, z) => g(x), 0, 0, 0, DIR_WEST)).toBe(false);
  });

  it('torch has no collision but has an outline; wall torch hugs its wall', () => {
    expect(collisionBoxes(BLOCK.TORCH, 0, emptyWorld, 0, 0, 0)).toBe(null);
    const floor = outlineBoxes(BLOCK.TORCH, 0)[0];
    expect(floor[0]).toBeCloseTo(7 / 16);
    // attach east (dir 5): torch shifted toward +x wall
    const wall = outlineBoxes(BLOCK.TORCH, 5)[0];
    expect((wall[0] + wall[3]) / 2).toBeGreaterThan(0.8);
    expect(torchAttach(5)).toBe(5);
  });

  it('slab halves and stairs boxes', () => {
    const bottom = collisionBoxes(BLOCK.SLAB, 0, emptyWorld, 0, 0, 0);
    expect(bottom[0][4]).toBe(0.5);
    const top = collisionBoxes(BLOCK.SLAB, 4, emptyWorld, 0, 0, 0);
    expect(top[0][1]).toBe(0.5);
    const stairs = collisionBoxes(BLOCK.STAIRS, 0, emptyWorld, 0, 0, 0);
    expect(stairs.length).toBe(2);
  });

  it('piston: full cube retracted; 12px body when extended; head = plate + arm', () => {
    const retracted = collisionBoxes(BLOCK.PISTON, DIR_UP, emptyWorld, 0, 0, 0);
    expect(retracted).toEqual([[0, 0, 0, 1, 1, 1]]);
    const extended = collisionBoxes(BLOCK.PISTON, DIR_UP | 8, emptyWorld, 0, 0, 0);
    expect(extended.length).toBe(2);
    expect(extended[0][4]).toBeCloseTo(12 / 16);
    const head = collisionBoxes(BLOCK.PISTON_HEAD, DIR_UP, emptyWorld, 0, 0, 0);
    expect(head.length).toBe(2);
    // plate occupies the far 4px (top for an up-facing head)
    const plate = head.find((b) => b[3] - b[0] === 1);
    expect(plate[1]).toBeCloseTo(12 / 16);
    expect(plate[4]).toBeCloseTo(1);
  });

  it('door panel is 3px and rotates with facing/open', () => {
    const closedN = collisionBoxes(BLOCK.DOOR, 0, emptyWorld, 0, 0, 0)[0];
    expect(closedN[5] - closedN[2]).toBeCloseTo(3 / 16);
    const openN = collisionBoxes(BLOCK.DOOR, 8, emptyWorld, 0, 0, 0)[0];
    expect(openN[3] - openN[0]).toBeCloseTo(3 / 16);
    expect(openN[5] - openN[2]).toBeCloseTo(1);
  });

  it('pressure plate/button/lever have outlines but no collision', () => {
    expect(collisionBoxes(BLOCK.PRESSURE_PLATE, 0, emptyWorld, 0, 0, 0)).toBe(null);
    expect(collisionBoxes(BLOCK.BUTTON, 2, emptyWorld, 0, 0, 0)).toBe(null);
    expect(collisionBoxes(BLOCK.LEVER, 0, emptyWorld, 0, 0, 0)).toBe(null);
    expect(outlineBoxes(BLOCK.PRESSURE_PLATE, 0).length).toBe(1);
    expect(outlineBoxes(BLOCK.BUTTON, DIR_NORTH).length).toBe(1);
    expect(outlineBoxes(BLOCK.LEVER, DIR_DOWN).length).toBe(1);
  });

  it('support faces: slab top-half and retracted piston support torches', () => {
    expect(hasFullTopFace(BLOCK.STONE, 0)).toBe(true);
    expect(hasFullTopFace(BLOCK.SLAB, 4)).toBe(true);
    expect(hasFullTopFace(BLOCK.SLAB, 0)).toBe(false);
    expect(hasFullTopFace(BLOCK.PISTON, DIR_UP)).toBe(true);
    expect(hasFullTopFace(BLOCK.PISTON, DIR_UP | 8)).toBe(false);
    expect(hasFullTopFace(BLOCK.GLASS, 0)).toBe(true);
  });

  it('waterlogging bit and fluid heights', () => {
    expect(isWaterlogged(WATERLOGGED_BIT)).toBe(true);
    expect(isWaterlogged(0)).toBe(false);
    expect(fluidHeight(0)).toBeCloseTo(8 / 9); // source
    expect(fluidHeight(7)).toBeCloseTo(1 / 9); // thinnest flow
    expect(fluidHeight(8)).toBe(1); // falling
  });
});
