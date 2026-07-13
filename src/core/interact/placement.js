/**
 * Placement & use-interaction logic.
 *
 * computePlacement() turns a raycast hit + selected item into a list of
 * {x,y,z,id,meta} writes (doors need two), handling:
 *  - orientation (torch wall/floor, repeater/piston facing, slab halves...)
 *  - waterlogging (placing into a source cell sets the WATERLOGGED bit;
 *    torches & other washables simply cannot be placed into water)
 *  - support validation and player-intersection rejection
 *
 * useBlock() implements right-click interactions (levers, buttons, doors,
 * repeater delay, comparator mode, chests).
 */
import {
  BLOCK, blockDefs, isReplaceable, collisionBoxes,
  waterLevel, WATERLOGGED_BIT, hasFullTopFace, hasFullSideFace,
  repeaterDelay, doorUpper, buttonPowered
} from '../blocks/blocks.js';
import { DIRS, DIR_DOWN, DIR_UP, HFACING_DIRS, OPPOSITE } from '../constants.js';
import { canStay } from './support.js';
import { boxesIntersect } from '../physics/physics.js';
import { FLAG_RECORD, FLAG_LIGHT, FLAG_DIRTY } from '../world/world.js';

/** Horizontal facing index (N,E,S,W) the player is looking toward. */
export function hFacingFromYaw(yaw) {
  const dx = -Math.sin(yaw), dz = -Math.cos(yaw);
  if (Math.abs(dx) > Math.abs(dz)) return dx > 0 ? 1 : 3; // E : W
  return dz > 0 ? 2 : 0; // S : N
}

/** 6-direction the player is looking toward (for pistons). */
export function dirFromLook(dx, dy, dz) {
  const ax = Math.abs(dx), ay = Math.abs(dy), az = Math.abs(dz);
  if (ay > ax && ay > az) return dy > 0 ? DIR_UP : DIR_DOWN;
  if (ax > az) return dx > 0 ? 5 : 4; // E : W
  return dz > 0 ? 3 : 2; // S : N
}

function faceToDir(face) {
  if (face[1] < 0) return DIR_DOWN;
  if (face[1] > 0) return DIR_UP;
  if (face[2] < 0) return 2;
  if (face[2] > 0) return 3;
  if (face[0] < 0) return 4;
  return 5;
}

/**
 * @param hit raycast result {x,y,z,face,px,py,pz}
 * @param look {yaw, dx,dy,dz} player view
 * @param entityBoxes AABBs that block placement (player)
 * @returns array of placements or null
 */
export function computePlacement(world, itemId, hit, look, entityBoxes = []) {
  if (!hit || hit.face.every((v) => v === 0)) return null;
  const def = blockDefs[itemId];
  if (!def) return null;

  // replaceable targets (grass plants) are replaced in place
  let tx, ty, tz;
  const targetId = world.getBlockId(hit.x, hit.y, hit.z);
  if (isReplaceable(targetId) && targetId !== BLOCK.AIR && targetId !== BLOCK.WATER && itemId !== targetId) {
    tx = hit.x; ty = hit.y; tz = hit.z;
  } else {
    tx = hit.x + hit.face[0];
    ty = hit.y + hit.face[1];
    tz = hit.z + hit.face[2];
  }

  const cur = world.getBlock(tx, ty, tz);
  if (!isReplaceable(cur.id)) return null;
  if (ty < 0) return null;

  const intoWater = cur.id === BLOCK.WATER && waterLevel(cur.meta) === 0;
  const faceDir = faceToDir(hit.face); // direction from struck block toward target cell
  const hFacing = hFacingFromYaw(look.yaw);
  const fracY = hit.py - hit.y; // hit height within the struck cell

  let meta = 0;
  let extra = null;

  switch (itemId) {
    case BLOCK.WATER:
      return [{ x: tx, y: ty, z: tz, id: BLOCK.WATER, meta: 0 }];

    case BLOCK.TORCH:
    case BLOCK.REDSTONE_TORCH: {
      if (intoWater) return null; // torches cannot be waterlogged
      let attach;
      if (faceDir === DIR_UP) attach = 0;
      else if (faceDir === DIR_DOWN) return null;
      else attach = OPPOSITE[faceDir]; // wall: points back at the support block
      meta = attach;
      if (itemId === BLOCK.REDSTONE_TORCH) meta |= 8; // starts lit
      if (!validAttach(world, tx, ty, tz, attach)) return null;
      break;
    }

    case BLOCK.LEVER:
    case BLOCK.BUTTON: {
      if (intoWater) return null;
      const attach = OPPOSITE[faceDir];
      meta = attach;
      if (!validAttach(world, tx, ty, tz, attach)) return null;
      break;
    }

    case BLOCK.REDSTONE_DUST:
    case BLOCK.PRESSURE_PLATE:
    case BLOCK.REPEATER:
    case BLOCK.COMPARATOR: {
      if (intoWater) return null;
      if (!hasFullTopFace(world.getBlockId(tx, ty - 1, tz), world.getBlockMeta(tx, ty - 1, tz))) return null;
      if (itemId === BLOCK.REPEATER || itemId === BLOCK.COMPARATOR) meta = hFacing;
      break;
    }

    case BLOCK.LOG: {
      const axis = faceDir === DIR_UP || faceDir === DIR_DOWN ? 0 : (faceDir === 4 || faceDir === 5 ? 1 : 2);
      meta = axis;
      break;
    }

    case BLOCK.SLAB: {
      // material planks (0); half from face/hit height
      const top = faceDir === DIR_DOWN || (faceDir !== DIR_UP && fracY > 0.5);
      meta = top ? 4 : 0;
      break;
    }

    case BLOCK.STAIRS: {
      const upside = faceDir === DIR_DOWN || (faceDir !== DIR_UP && fracY > 0.5);
      meta = hFacing | (upside ? 4 : 0);
      break;
    }

    case BLOCK.CHEST:
      meta = (hFacing + 2) % 4; // front toward the player
      break;

    case BLOCK.DOOR: {
      if (intoWater) return null;
      if (!hasFullTopFace(world.getBlockId(tx, ty - 1, tz), world.getBlockMeta(tx, ty - 1, tz))) return null;
      const above = world.getBlock(tx, ty + 1, tz);
      if (!isReplaceable(above.id) || above.id === BLOCK.WATER) return null;
      meta = hFacing << 1; // lower, closed
      extra = { x: tx, y: ty + 1, z: tz, id: BLOCK.DOOR, meta: (hFacing << 1) | 1 };
      break;
    }

    case BLOCK.TRAPDOOR: {
      let facing;
      if (faceDir === DIR_UP || faceDir === DIR_DOWN) {
        facing = (hFacing + 2) % 4; // hinge wall behind the player's target
      } else {
        facing = HFACING_DIRS.indexOf(OPPOSITE[faceDir]);
      }
      const top = faceDir === DIR_DOWN || (faceDir !== DIR_UP && fracY > 0.5);
      meta = facing | (top ? 8 : 0);
      break;
    }

    case BLOCK.PISTON:
    case BLOCK.STICKY_PISTON: {
      const toward = dirFromLook(look.dx, look.dy, look.dz);
      meta = OPPOSITE[toward]; // head faces the player
      break;
    }

    default:
      meta = 0;
  }

  // waterlogging
  if (intoWater) {
    if (def.waterloggable) meta |= WATERLOGGED_BIT;
    else if (def.washable || !def.solid) return null;
    // solid non-waterloggable cubes simply displace the water
  }

  const placements = [{ x: tx, y: ty, z: tz, id: itemId, meta }];
  if (extra) placements.push(extra);

  // support validation (doors validated as a pair, so skip the generic check)
  if (itemId !== BLOCK.DOOR && !canStayHypothetical(world, tx, ty, tz, itemId, meta)) return null;

  // player-intersection guard for solid blocks
  for (const p of placements) {
    const boxes = collisionBoxes(p.id, p.meta, world.getBlockFn, p.x, p.y, p.z);
    if (!boxes) continue;
    for (const b of boxes) {
      const wb = [p.x + b[0], p.y + b[1], p.z + b[2], p.x + b[3], p.y + b[4], p.z + b[5]];
      for (const eb of entityBoxes) {
        if (boxesIntersect(wb, eb)) return null;
      }
    }
  }
  return placements;
}

function validAttach(world, x, y, z, attach) {
  if (attach === 0 || attach === DIR_DOWN) {
    return hasFullTopFace(world.getBlockId(x, y - 1, z), world.getBlockMeta(x, y - 1, z));
  }
  if (attach === DIR_UP) {
    return hasFullSideFace(world.getBlockId(x, y + 1, z), world.getBlockMeta(x, y + 1, z), DIR_DOWN);
  }
  const [dx, , dz] = DIRS[attach];
  return hasFullSideFace(world.getBlockId(x + dx, y, z + dz), world.getBlockMeta(x + dx, y, z + dz), attach);
}

function canStayHypothetical(world, x, y, z, id, meta) {
  // canStay reads the world at (x,y,z)'s surroundings only, so it is safe to
  // evaluate before the block is actually written.
  return canStay(world, x, y, z, id, meta);
}

/** Write placements atomically: blocks first, neighbor updates afterwards. */
export function applyPlacements(world, placements) {
  const quiet = FLAG_RECORD | FLAG_LIGHT | FLAG_DIRTY;
  for (const p of placements) {
    world.setBlock(p.x, p.y, p.z, p.id, p.meta, quiet);
  }
  for (const p of placements) {
    world.enqueueUpdate(p.x, p.y, p.z);
    for (let d = 0; d < 6; d++) {
      world.enqueueUpdate(p.x + DIRS[d][0], p.y + DIRS[d][1], p.z + DIRS[d][2]);
    }
  }
  world.flushUpdates();
}

/**
 * Right-click interaction with the targeted block.
 * Returns 'chest' (open UI), true (handled) or false (not interactive).
 */
export function useBlock(world, x, y, z) {
  const id = world.getBlockId(x, y, z);
  const meta = world.getBlockMeta(x, y, z);
  // power flows *through* the block a lever/button is attached to, so that
  // block's neighbors must also re-evaluate
  const updateThroughSupport = (attach) => {
    const [sx, sy, sz] = DIRS[attach];
    const bx = x + sx, by = y + sy, bz = z + sz;
    world.enqueueUpdate(bx, by, bz);
    for (let d = 0; d < 6; d++) {
      world.enqueueUpdate(bx + DIRS[d][0], by + DIRS[d][1], bz + DIRS[d][2]);
    }
    world.flushUpdates();
  };

  switch (id) {
    case BLOCK.LEVER:
      world.setMeta(x, y, z, meta ^ 8);
      updateThroughSupport(meta & 7);
      return true;
    case BLOCK.BUTTON:
      if (!buttonPowered(meta)) {
        world.setMeta(x, y, z, meta | 8);
        world.scheduler.schedule(world.gameTime, x, y, z, BLOCK.BUTTON, (meta & 16) ? 30 : 20);
        updateThroughSupport(meta & 7);
      }
      return true;
    case BLOCK.REPEATER: {
      const d = (repeaterDelay(meta) % 4); // 1..4 -> next delay index 1..4%4
      world.setMeta(x, y, z, (meta & ~12) | (d << 2));
      return true;
    }
    case BLOCK.COMPARATOR:
      world.setMeta(x, y, z, meta ^ 4);
      return true;
    case BLOCK.DOOR: {
      const lowerY = doorUpper(meta) ? y - 1 : y;
      const lower = world.getBlockMeta(x, lowerY, z);
      const upper = world.getBlockMeta(x, lowerY + 1, z);
      world.setMeta(x, lowerY, z, lower ^ 8);
      if (world.getBlockId(x, lowerY + 1, z) === BLOCK.DOOR) {
        world.setMeta(x, lowerY + 1, z, upper ^ 8);
      }
      return true;
    }
    case BLOCK.TRAPDOOR:
      world.setMeta(x, y, z, meta ^ 4);
      return true;
    case BLOCK.CHEST:
      return 'chest';
    default:
      return false;
  }
}
