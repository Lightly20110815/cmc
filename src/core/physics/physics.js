/**
 * AABB physics: axis-separated collision against precise per-block shape
 * boxes (full cubes, slabs, 1.5-tall fences, piston heads, door panels...).
 *
 * Player hitbox is 0.6 x 1.8 x 0.6. Movement resolves Y first, then X, then
 * Z; each axis clamps against every candidate box. Candidate blocks are
 * gathered from the swept region expanded 1 down (fences reach 1.5 blocks up
 * into the cell above them).
 */
import { collisionBoxes, BLOCK, isWaterlogged, fluidHeight } from '../blocks/blocks.js';

export const PLAYER_WIDTH = 0.6;
export const PLAYER_HEIGHT = 1.8;
export const EYE_HEIGHT = 1.62;

const EPS = 1e-7;

/** AABB as [minX, minY, minZ, maxX, maxY, maxZ]. */
export function makePlayerBox(x, y, z) {
  const hw = PLAYER_WIDTH / 2;
  return [x - hw, y, z - hw, x + hw, y + PLAYER_HEIGHT, z + hw];
}

export function boxesIntersect(a, b) {
  return a[0] < b[3] && a[3] > b[0] && a[1] < b[4] && a[4] > b[1] && a[2] < b[5] && a[5] > b[2];
}

/** Collect world-space collision boxes overlapping `region`. */
export function collectBoxes(world, region) {
  const out = [];
  const x0 = Math.floor(region[0]) - 1, x1 = Math.floor(region[3]) + 1;
  const y0 = Math.floor(region[1]) - 1, y1 = Math.floor(region[4]) + 1;
  const z0 = Math.floor(region[2]) - 1, z1 = Math.floor(region[5]) + 1;
  for (let y = y0; y <= y1; y++) {
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const id = world.getBlockId(x, y, z);
        if (id === BLOCK.AIR) continue;
        const boxes = collisionBoxes(id, world.getBlockMeta(x, y, z), world.getBlockFn, x, y, z);
        if (!boxes) continue;
        for (const b of boxes) {
          const wb = [x + b[0], y + b[1], z + b[2], x + b[3], y + b[4], z + b[5]];
          if (boxesIntersect(wb, region)) out.push(wb);
        }
      }
    }
  }
  return out;
}

function expandRegion(box, dx, dy, dz) {
  return [
    box[0] + Math.min(dx, 0), box[1] + Math.min(dy, 0), box[2] + Math.min(dz, 0),
    box[3] + Math.max(dx, 0), box[4] + Math.max(dy, 0), box[5] + Math.max(dz, 0)
  ];
}

function clampAxis(boxes, box, d, axis) {
  // axis: 0=x 1=y 2=z; box moves by d along axis, clamped by every solid box
  const a0 = axis, a1 = (axis + 1) % 3, a2 = (axis + 2) % 3;
  for (const b of boxes) {
    // overlap on the other two axes?
    if (box[a1] >= b[a1 + 3] - EPS || box[a1 + 3] <= b[a1] + EPS) continue;
    if (box[a2] >= b[a2 + 3] - EPS || box[a2 + 3] <= b[a2] + EPS) continue;
    if (d > 0 && box[a0 + 3] <= b[a0] + EPS) {
      d = Math.min(d, b[a0] - box[a0 + 3] - EPS);
    } else if (d < 0 && box[a0] >= b[a0 + 3] - EPS) {
      d = Math.max(d, b[a0 + 3] - box[a0] + EPS);
    }
  }
  return d;
}

function translate(box, dx, dy, dz) {
  return [box[0] + dx, box[1] + dy, box[2] + dz, box[3] + dx, box[4] + dy, box[5] + dz];
}

/**
 * Move `box` by (dx,dy,dz) with collision. Returns the actual displacement
 * and collision flags per axis.
 */
export function collideMove(world, box, dx, dy, dz) {
  const boxes = collectBoxes(world, expandRegion(box, dx, dy, dz));
  const outY = clampAxis(boxes, box, dy, 1);
  let moved = translate(box, 0, outY, 0);
  const outX = clampAxis(boxes, moved, dx, 0);
  moved = translate(moved, outX, 0, 0);
  const outZ = clampAxis(boxes, moved, dz, 2);
  return {
    dx: outX, dy: outY, dz: outZ,
    hitX: Math.abs(outX - dx) > EPS,
    hitY: Math.abs(outY - dy) > EPS,
    hitZ: Math.abs(outZ - dz) > EPS
  };
}

/** Is any part of `box` inside water (block or waterlogged cell)? */
export function boxInWater(world, box) {
  const x0 = Math.floor(box[0]), x1 = Math.floor(box[3]);
  const y0 = Math.floor(box[1]), y1 = Math.floor(box[4]);
  const z0 = Math.floor(box[2]), z1 = Math.floor(box[5]);
  for (let y = y0; y <= y1; y++) {
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const id = world.getBlockId(x, y, z);
        const meta = world.getBlockMeta(x, y, z);
        let h = -1;
        if (id === BLOCK.WATER) h = fluidHeight(meta);
        else if (isWaterlogged(meta)) h = 8 / 9;
        if (h < 0) continue;
        const wb = [x, y, z, x + 1, y + h, z + 1];
        if (boxesIntersect(wb, box)) return true;
      }
    }
  }
  return false;
}

const GRAVITY = 32;
const JUMP_SPEED = 9.0;
const WALK_SPEED = 4.317;
const SPRINT_SPEED = 5.612;
const FLY_SPEED = 10.9;
const WATER_SPEED = 2.2;

/**
 * First-person player body. `update(dt, input)` integrates one step.
 * input: {forward, strafe: -1..1, jump, sneak, sprint, yaw}
 */
export class PlayerBody {
  constructor(world, x, y, z) {
    this.world = world;
    this.pos = { x, y, z }; // feet center
    this.vel = { x: 0, y: 0, z: 0 };
    this.onGround = false;
    this.inWater = false;
    this.flying = false;
  }

  getAABB() {
    return makePlayerBox(this.pos.x, this.pos.y, this.pos.z);
  }

  teleport(x, y, z) {
    this.pos = { x, y, z };
    this.vel = { x: 0, y: 0, z: 0 };
  }

  update(dt, input) {
    dt = Math.min(dt, 0.05);
    const box = this.getAABB();
    this.inWater = boxInWater(this.world, box);

    // --- desired horizontal velocity from input ---
    const sin = Math.sin(input.yaw), cos = Math.cos(input.yaw);
    // forward is -z in view space
    let wishX = -sin * input.forward + cos * input.strafe;
    let wishZ = -cos * input.forward - sin * input.strafe;
    const wishLen = Math.hypot(wishX, wishZ);
    if (wishLen > 1) {
      wishX /= wishLen;
      wishZ /= wishLen;
    }
    let speed = input.sprint ? SPRINT_SPEED : WALK_SPEED;
    if (input.sneak && !this.flying) speed *= 0.3;
    if (this.inWater && !this.flying) speed = WATER_SPEED;
    if (this.flying) speed = input.sprint ? FLY_SPEED * 2 : FLY_SPEED;

    const accel = this.onGround || this.flying ? 10 : this.inWater ? 6 : 2.5;
    this.vel.x += (wishX * speed - this.vel.x) * Math.min(1, accel * dt);
    this.vel.z += (wishZ * speed - this.vel.z) * Math.min(1, accel * dt);

    // --- vertical ---
    if (this.flying) {
      const targetY = (input.jump ? FLY_SPEED : 0) + (input.sneak ? -FLY_SPEED : 0);
      this.vel.y += (targetY - this.vel.y) * Math.min(1, 10 * dt);
    } else if (this.inWater) {
      this.vel.y -= GRAVITY * 0.25 * dt;
      if (input.jump) this.vel.y += (4.2 - this.vel.y) * Math.min(1, 8 * dt);
      this.vel.y = Math.max(this.vel.y, -4);
      this.vel.y *= 1 - Math.min(1, 1.5 * dt); // drag
    } else {
      this.vel.y -= GRAVITY * dt;
      this.vel.y = Math.max(this.vel.y, -78);
      if (input.jump && this.onGround) this.vel.y = JUMP_SPEED;
    }

    // --- integrate with sub-steps to avoid tunneling thin shapes ---
    const dist = Math.hypot(this.vel.x * dt, this.vel.y * dt, this.vel.z * dt);
    const steps = Math.max(1, Math.min(8, Math.ceil(dist / 0.25)));
    let hitDown = false;
    for (let i = 0; i < steps; i++) {
      const sdt = dt / steps;
      const res = collideMove(this.world, this.getAABB(),
        this.vel.x * sdt, this.vel.y * sdt, this.vel.z * sdt);
      this.pos.x += res.dx;
      this.pos.y += res.dy;
      this.pos.z += res.dz;
      if (res.hitX) this.vel.x = 0;
      if (res.hitZ) this.vel.z = 0;
      if (res.hitY) {
        if (this.vel.y < 0) hitDown = true;
        this.vel.y = 0;
      }
    }
    this.onGround = hitDown;
    if (this.flying && hitDown) this.flying = false;
  }
}
