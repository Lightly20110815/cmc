import { describe, it, expect } from 'vitest';
import { World } from '../src/core/world/world.js';
import { BLOCK, WATERLOGGED_BIT } from '../src/core/blocks/blocks.js';
import {
  PlayerBody, collideMove, makePlayerBox, boxInWater,
  PLAYER_WIDTH, PLAYER_HEIGHT
} from '../src/core/physics/physics.js';

function makeWorld(radius = 1) {
  const w = new World({ seed: 1 });
  for (let cx = -radius; cx <= radius; cx++) {
    for (let cz = -radius; cz <= radius; cz++) w.loadChunk(cx, cz);
  }
  return w;
}

function floorAt(w, y, r = 8) {
  for (let x = -r; x <= r; x++) {
    for (let z = -r; z <= r; z++) w.setBlock(x, y, z, BLOCK.STONE);
  }
}

const IDLE = { forward: 0, strafe: 0, jump: false, sneak: false, sprint: false, yaw: 0 };

describe('AABB collision', () => {
  it('player hitbox is 0.6 x 1.8 x 0.6', () => {
    const b = makePlayerBox(0, 10, 0);
    expect(b[3] - b[0]).toBeCloseTo(PLAYER_WIDTH);
    expect(b[4] - b[1]).toBeCloseTo(PLAYER_HEIGHT);
    expect(b[5] - b[2]).toBeCloseTo(0.6);
    expect(PLAYER_WIDTH).toBe(0.6);
    expect(PLAYER_HEIGHT).toBe(1.8);
  });

  it('falling body lands exactly on top of a block', () => {
    const w = makeWorld();
    floorAt(w, 20);
    const body = new PlayerBody(w, 0.5, 25, 0.5);
    for (let i = 0; i < 120; i++) body.update(1 / 60, IDLE);
    expect(body.pos.y).toBeCloseTo(21, 3);
    expect(body.onGround).toBe(true);
  });

  it('walls block horizontal movement', () => {
    const w = makeWorld();
    floorAt(w, 20);
    for (let y = 21; y <= 23; y++) w.setBlock(2, y, 0, BLOCK.STONE);
    const body = new PlayerBody(w, 0.5, 21, 0.5);
    // walk east (yaw = -90deg -> forward = +x)
    const input = { ...IDLE, forward: 1, yaw: -Math.PI / 2 };
    for (let i = 0; i < 120; i++) body.update(1 / 60, input);
    // wall face at x=2; player half-width 0.3 -> center stops at ~1.7
    expect(body.pos.x).toBeLessThanOrEqual(2 - 0.3 + 0.01);
    expect(body.pos.x).toBeGreaterThan(1.6);
    expect(body.pos.y).toBeCloseTo(21, 3); // didn't climb
  });

  it('jump rises about 1.25 blocks and can climb a 1-block step', () => {
    const w = makeWorld();
    floorAt(w, 20);
    const body = new PlayerBody(w, 0.5, 21, 0.5);
    body.update(1 / 60, IDLE); // settle onGround
    let maxY = 0;
    const input = { ...IDLE, jump: true };
    for (let i = 0; i < 60; i++) {
      body.update(1 / 60, input);
      maxY = Math.max(maxY, body.pos.y);
    }
    expect(maxY - 21).toBeGreaterThan(1.0);
    expect(maxY - 21).toBeLessThan(1.5);
  });

  it('fence is 1.5 blocks tall: a jump cannot clear it', () => {
    const w = makeWorld();
    floorAt(w, 20);
    w.setBlock(2, 21, 0, BLOCK.FENCE);
    const body = new PlayerBody(w, 0.5, 21, 0.5);
    const input = { ...IDLE, forward: 1, jump: true, yaw: -Math.PI / 2 };
    for (let i = 0; i < 240; i++) body.update(1 / 60, input);
    // fence post west face at x = 2 + 6/16 = 2.375
    expect(body.pos.x).toBeLessThan(2.375 - 0.3 + 0.01);
    // but landing on top of the fence rests at y = 22.5
    body.teleport(2.5, 24, 0.5);
    for (let i = 0; i < 120; i++) body.update(1 / 60, IDLE);
    expect(body.pos.y).toBeCloseTo(22.5, 3);
  });

  it('fence arms block movement between connected posts', () => {
    const w = makeWorld();
    floorAt(w, 20);
    w.setBlock(2, 21, 0, BLOCK.FENCE);
    w.setBlock(2, 21, 1, BLOCK.STONE); // fence grows an arm toward the stone
    // player at z 0.4..1.0 overlaps the south arm (z 10/16..1) but not the
    // stone; walking west from x=3.5 stops against the arm plane x=2.625
    const res = collideMove(w, makePlayerBox(3.5, 21, 0.7), -2, 0, 0);
    expect(res.hitX).toBe(true);
    expect(res.dx).toBeCloseTo(2.925 - 3.5, 3);
  });

  it('torches and plants have no collision', () => {
    const w = makeWorld();
    floorAt(w, 20);
    w.setBlock(2, 21, 0, BLOCK.TORCH, 0);
    w.setBlock(3, 21, 0, BLOCK.TALL_GRASS);
    const res = collideMove(w, makePlayerBox(0.5, 21, 0.5), 4, 0, 0);
    expect(res.dx).toBeCloseTo(4);
    expect(res.hitX).toBe(false);
  });

  it('slabs give a half-block landing; closed door blocks passage', () => {
    const w = makeWorld();
    floorAt(w, 20);
    w.setBlock(0, 21, 0, BLOCK.SLAB, 0);
    const body = new PlayerBody(w, 0.5, 23, 0.5);
    for (let i = 0; i < 90; i++) body.update(1 / 60, IDLE);
    expect(body.pos.y).toBeCloseTo(21.5, 3);

    // door across the corridor at z=2 (facing north: panel at south edge);
    // both halves written without updates so the pair validates
    const quiet = 13; // RECORD | LIGHT | DIRTY
    w.setBlock(0, 21, 2, BLOCK.DOOR, 0, quiet);
    w.setBlock(0, 22, 2, BLOCK.DOOR, 1, quiet);
    const res = collideMove(w, makePlayerBox(0.5, 21.5, 0.5), 0, 0, 2.5);
    expect(res.dz).toBeLessThan(2.5); // blocked by the panel
    expect(res.hitZ).toBe(true);
  });

  it('bedrock below y=0 prevents falling out of the world', () => {
    const w = makeWorld();
    const body = new PlayerBody(w, 0.5, 3, 0.5); // empty world, no floor
    for (let i = 0; i < 200; i++) body.update(1 / 60, IDLE);
    expect(body.pos.y).toBeCloseTo(0, 3);
  });
});

describe('water physics', () => {
  it('detects water and waterlogged cells', () => {
    const w = makeWorld();
    w.setBlock(0, 20, 0, BLOCK.WATER, 0);
    w.setBlock(4, 19, 0, BLOCK.STONE);
    w.setBlock(4, 20, 0, BLOCK.FENCE, WATERLOGGED_BIT);
    expect(boxInWater(w, makePlayerBox(0.5, 20, 0.5))).toBe(true);
    expect(boxInWater(w, makePlayerBox(4.5, 20.2, 0.5))).toBe(true);
    expect(boxInWater(w, makePlayerBox(8.5, 20, 8.5))).toBe(false);
  });

  it('sinking in water is slow; holding jump swims upward', () => {
    const w = makeWorld();
    floorAt(w, 10);
    for (let x = -3; x <= 3; x++) {
      for (let z = -3; z <= 3; z++) {
        for (let y = 11; y <= 20; y++) w.setBlock(x, y, z, BLOCK.WATER, 0);
      }
    }
    const body = new PlayerBody(w, 0.5, 18, 0.5);
    for (let i = 0; i < 30; i++) body.update(1 / 60, IDLE); // half a second
    expect(body.vel.y).toBeGreaterThan(-4.5); // capped sink speed
    const sunk = body.pos.y;
    expect(sunk).toBeLessThan(18);
    for (let i = 0; i < 90; i++) body.update(1 / 60, { ...IDLE, jump: true });
    expect(body.pos.y).toBeGreaterThan(sunk); // swimming up
  });
});
