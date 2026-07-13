/**
 * Pistons: push up to 12 blocks, sticky pistons pull one back. Movement is
 * animated over PISTON_ANIM_TICKS: moved cells become MOVING_PISTON
 * placeholders (solid, invisible in the chunk mesh) while the renderer slides
 * ghost meshes; the scheduled finish tick writes the real blocks.
 *
 * Powering: any side except the face (no quasi-connectivity — documented).
 * Entities standing in the path are pushed out along the extension.
 */
import { BLOCK, blockDefs, pistonFacing, pistonExtended } from '../blocks/blocks.js';
import { DIRS, OPPOSITE } from '../constants.js';
import { registerScheduledHandler } from '../sim/scheduler.js';
import { isMechanismPowered, PISTON_ANIM_TICKS } from './engine.js';
import { boxesIntersect } from '../physics/physics.js';

const key = (x, y, z) => x + ',' + y + ',' + z;
export const PUSH_LIMIT = 12;

export function pistonUpdateHandler(world, x, y, z) {
  const id = world.getBlockId(x, y, z);
  if (id !== BLOCK.PISTON && id !== BLOCK.STICKY_PISTON) return;
  const meta = world.getBlockMeta(x, y, z);
  const dir = pistonFacing(meta);
  // ignore while an extend/retract is in flight
  if (world.scheduler.hasPending(x, y, z, id)) return;
  const powered = isMechanismPowered(world, x, y, z, dir);
  if (powered && !pistonExtended(meta)) {
    tryExtend(world, x, y, z, id, meta, dir);
  } else if (!powered && pistonExtended(meta)) {
    startRetract(world, x, y, z, id, meta, dir);
  }
}

/** Collect the blocks a piston at (x,y,z) would push. null = blocked. */
export function computePushList(world, x, y, z, dir) {
  const [dx, dy, dz] = DIRS[dir];
  const list = [];
  let cx = x + dx, cy = y + dy, cz = z + dz;
  for (;;) {
    const id = world.getBlockId(cx, cy, cz);
    if (id === BLOCK.AIR || id === BLOCK.WATER) break;
    const def = blockDefs[id];
    const meta = world.getBlockMeta(cx, cy, cz);
    if (def.pushable === 'destroy') break; // popped off at the push front
    if (def.pushable === 'block') return null;
    if ((id === BLOCK.PISTON || id === BLOCK.STICKY_PISTON) && pistonExtended(meta)) return null;
    list.push([cx, cy, cz, id, meta]);
    if (list.length > PUSH_LIMIT) return null;
    cx += dx; cy += dy; cz += dz;
    if (cy < 0 || cy > 255) return null;
  }
  return list;
}

function tryExtend(world, x, y, z, id, meta, dir) {
  const list = computePushList(world, x, y, z, dir);
  if (list === null) return;
  const [dx, dy, dz] = DIRS[dir];

  // destroy whatever sits at the front of the push train
  if (list.length > 0) {
    const [lx, ly, lz] = list[list.length - 1];
    const fx = lx + dx, fy = ly + dy, fz = lz + dz;
    const fid = world.getBlockId(fx, fy, fz);
    if (fid !== BLOCK.AIR && blockDefs[fid].pushable === 'destroy') {
      world.setBlock(fx, fy, fz, BLOCK.AIR, 0);
    }
  } else {
    const fid = world.getBlockId(x + dx, y + dy, z + dz);
    if (fid !== BLOCK.AIR && blockDefs[fid].pushable === 'destroy') {
      world.setBlock(x + dx, y + dy, z + dz, BLOCK.AIR, 0);
    }
  }

  // far-to-near: replace each moved block with a MOVING placeholder at dest
  for (let i = list.length - 1; i >= 0; i--) {
    const [sx, sy, sz, sid, smeta] = list[i];
    const tx2 = sx + dx, ty2 = sy + dy, tz2 = sz + dz;
    world.movingBlocks.set(key(tx2, ty2, tz2), {
      id: sid, meta: smeta & ~0x100, // moving strips waterlogging
      from: [sx, sy, sz], dir, start: world.gameTime,
      duration: PISTON_ANIM_TICKS, kind: 'push'
    });
    world.setBlock(tx2, ty2, tz2, BLOCK.MOVING_PISTON, dir);
  }
  // head cell animates out of the base
  const hx = x + dx, hy = y + dy, hz = z + dz;
  world.movingBlocks.set(key(hx, hy, hz), {
    id: BLOCK.PISTON_HEAD, meta: dir | (id === BLOCK.STICKY_PISTON ? 8 : 0),
    from: [x, y, z], dir, start: world.gameTime,
    duration: PISTON_ANIM_TICKS, kind: 'head'
  });
  world.setBlock(hx, hy, hz, BLOCK.MOVING_PISTON, dir);
  world.setBlock(x, y, z, id, meta | 8); // extended
  world.scheduler.schedule(world.gameTime, x, y, z, id, PISTON_ANIM_TICKS, { action: 'finishExtend' });

  pushEntities(world, x, y, z, dir, list.length + 1);
}

/** Push entities out of the swept region of an extension. */
function pushEntities(world, x, y, z, dir, cells) {
  const [dx, dy, dz] = DIRS[dir];
  for (let i = 1; i <= cells; i++) {
    const cx = x + dx * i, cy = y + dy * i, cz = z + dz * i;
    const cellBox = [cx, cy, cz, cx + 1, cy + 1, cz + 1];
    for (const ent of world.entities) {
      const box = ent.getAABB();
      if (!boxesIntersect(box, cellBox)) continue;
      // displacement needed to clear this cell along dir
      let move;
      if (dx > 0) move = [cellBox[3] - box[0] + 0.01, 0, 0];
      else if (dx < 0) move = [cellBox[0] - box[3] - 0.01, 0, 0];
      else if (dy > 0) move = [0, cellBox[4] - box[1] + 0.01, 0];
      else if (dy < 0) move = [0, cellBox[1] - box[4] - 0.01, 0];
      else if (dz > 0) move = [0, 0, cellBox[5] - box[2] + 0.01];
      else move = [0, 0, cellBox[2] - box[5] - 0.01];
      if (ent.nudge) ent.nudge(move[0], move[1], move[2]);
    }
  }
}

function startRetract(world, x, y, z, id, meta, dir) {
  const [dx, dy, dz] = DIRS[dir];
  const hx = x + dx, hy = y + dy, hz = z + dz;
  world.setBlock(x, y, z, id, meta & ~8); // base looks closed immediately

  if (world.getBlockId(hx, hy, hz) === BLOCK.PISTON_HEAD) {
    // head slides back in (visual only)
    world.movingBlocks.set(key(hx, hy, hz), {
      id: BLOCK.PISTON_HEAD, meta: dir | (id === BLOCK.STICKY_PISTON ? 8 : 0),
      from: [x, y, z], dir, start: world.gameTime,
      duration: PISTON_ANIM_TICKS, kind: 'headRetract'
    });
    world.setBlock(hx, hy, hz, BLOCK.MOVING_PISTON, dir);
  }

  if (id === BLOCK.STICKY_PISTON) {
    const px = hx + dx, py = hy + dy, pz = hz + dz;
    const pid = world.getBlockId(px, py, pz);
    const pdef = blockDefs[pid];
    const pmeta = world.getBlockMeta(px, py, pz);
    const pullable = pid !== BLOCK.AIR && pid !== BLOCK.WATER &&
      pdef.pushable === 'move' &&
      !((pid === BLOCK.PISTON || pid === BLOCK.STICKY_PISTON) && pistonExtended(pmeta));
    if (pullable) {
      world.setBlock(px, py, pz, BLOCK.AIR, 0);
      world.movingBlocks.set(key(hx, hy, hz), {
        id: pid, meta: pmeta & ~0x100,
        from: [px, py, pz], dir: OPPOSITE[dir], start: world.gameTime,
        duration: PISTON_ANIM_TICKS, kind: 'pull'
      });
      world.setBlock(hx, hy, hz, BLOCK.MOVING_PISTON, dir);
    }
  }
  world.scheduler.schedule(world.gameTime, x, y, z, id, PISTON_ANIM_TICKS, { action: 'finishRetract' });
}

function finishMove(world, x, y, z, data) {
  const meta = world.getBlockMeta(x, y, z);
  const dir = pistonFacing(meta);
  const [dx, dy, dz] = DIRS[dir];

  if (data.action === 'finishExtend') {
    // materialize all moving cells belonging to this extension
    for (const [k, info] of [...world.movingBlocks]) {
      if (info.kind !== 'push' && info.kind !== 'head') continue;
      const [mx, my, mz] = k.split(',').map(Number);
      if (world.getBlockId(mx, my, mz) !== BLOCK.MOVING_PISTON) {
        world.movingBlocks.delete(k);
        continue;
      }
      // does this mover belong to our column? walk back to the piston
      if (!belongsToPiston(x, y, z, dir, mx, my, mz)) continue;
      world.movingBlocks.delete(k);
      world.setBlock(mx, my, mz, info.id, info.meta);
    }
  } else {
    // finishRetract
    const hx = x + dx, hy = y + dy, hz = z + dz;
    const k = key(hx, hy, hz);
    const info = world.movingBlocks.get(k);
    world.movingBlocks.delete(k);
    if (world.getBlockId(hx, hy, hz) === BLOCK.MOVING_PISTON) {
      if (info && info.kind === 'pull') {
        world.setBlock(hx, hy, hz, info.id, info.meta);
      } else {
        world.setBlock(hx, hy, hz, BLOCK.AIR, 0);
      }
    }
  }
  // re-evaluate (input may have flipped during the animation)
  world.enqueueUpdate(x, y, z);
  world.flushUpdates();
}

function belongsToPiston(px, py, pz, dir, mx, my, mz) {
  const [dx, dy, dz] = DIRS[dir];
  for (let i = 1; i <= PUSH_LIMIT + 1; i++) {
    if (px + dx * i === mx && py + dy * i === my && pz + dz * i === mz) return true;
  }
  return false;
}

registerScheduledHandler(BLOCK.PISTON, finishMove);
registerScheduledHandler(BLOCK.STICKY_PISTON, finishMove);
