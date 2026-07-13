/**
 * Water: still sources + finite flow, implemented MC-style.
 *
 * meta: bits0-2 = level (0 source, 1..7 flowing thinner), bit3 = falling.
 * Rules (scheduled every FLOW_DELAY game ticks, event-driven — still oceans
 * cost nothing until disturbed):
 *  - flows down into open cells as "falling" water;
 *  - if blocked below, spreads horizontally with level+1 up to 7;
 *  - flowing cells re-verify their supply and decay/vanish without it;
 *  - two adjacent sources over solid ground create a new source (classic
 *    infinite pool);
 *  - flowing into a cell with a washable attachment (torch, dust, repeater,
 *    plants...) breaks it first: torches pop the moment water arrives.
 */
import { BLOCK, blockDefs, waterLevel, waterFalling, isWashable } from '../blocks/blocks.js';
import { DIRS, HFACING_DIRS } from '../constants.js';
import { registerScheduledHandler } from '../sim/scheduler.js';

export const FLOW_DELAY = 5;
const FALLING = 8;

export function waterUpdateHandler(world, x, y, z) {
  if (world.getBlockId(x, y, z) !== BLOCK.WATER) return;
  if (!world.scheduler.hasPending(x, y, z, BLOCK.WATER)) {
    world.scheduler.schedule(world.gameTime, x, y, z, BLOCK.WATER, FLOW_DELAY);
  }
}

function canFlowInto(world, x, y, z, newLevelIsFalling, newLevel) {
  const id = world.getBlockId(x, y, z);
  if (id === BLOCK.AIR) return true;
  if (id === BLOCK.WATER) {
    const meta = world.getBlockMeta(x, y, z);
    if (waterLevel(meta) === 0 && !waterFalling(meta)) return false; // source stays
    if (newLevelIsFalling) return !waterFalling(meta);
    return !waterFalling(meta) && newLevel < waterLevel(meta);
  }
  const def = blockDefs[id];
  if (def.washable) return true;
  if (def.replaceable && !def.solid) return true;
  return false;
}

function flowInto(world, x, y, z, meta) {
  const id = world.getBlockId(x, y, z);
  if (id !== BLOCK.AIR && id !== BLOCK.WATER) {
    world.destroyBlock(x, y, z); // washables pop (torch drops instantly)
    if (world.getBlockId(x, y, z) !== BLOCK.AIR) return; // e.g. unbreakable
  }
  world.setBlock(x, y, z, BLOCK.WATER, meta);
}

/** True if the cell is solid ground water can rest and spread on. */
function solidGround(world, x, y, z) {
  const id = world.getBlockId(x, y, z);
  if (id === BLOCK.WATER) return false;
  const def = blockDefs[id];
  return def.solid && !def.washable;
}

/** ground OR water below (for the infinite-source rule). */
function blocksFall(world, x, y, z) {
  return world.getBlockId(x, y, z) === BLOCK.WATER || solidGround(world, x, y, z);
}

registerScheduledHandler(BLOCK.WATER, (world, x, y, z) => {
  const meta = world.getBlockMeta(x, y, z);
  const level = waterLevel(meta);
  const falling = waterFalling(meta);

  // --- 1. verify supply of flowing cells --------------------------------
  if (level > 0 || falling) {
    const aboveIsWater = world.getBlockId(x, y + 1, z) === BLOCK.WATER;
    let bestHoriz = Infinity;
    let sources = 0;
    for (let h = 0; h < 4; h++) {
      const d = HFACING_DIRS[h];
      const nx = x + DIRS[d][0], nz = z + DIRS[d][2];
      if (world.getBlockId(nx, y, nz) !== BLOCK.WATER) continue;
      const nm = world.getBlockMeta(nx, y, nz);
      // only a falling column node resting on SOLID ground feeds sideways
      // (at source strength — matching its spread rule); mid-column and
      // airborne falling nodes feed nothing
      const eff = waterFalling(nm)
        ? (solidGround(world, nx, y - 1, nz) ? 0 : 7)
        : waterLevel(nm);
      bestHoriz = Math.min(bestHoriz, eff);
      if (waterLevel(nm) === 0 && !waterFalling(nm)) sources++;
    }

    let want = null;
    if (sources >= 2 && blocksFall(world, x, y - 1, z)) {
      want = 0; // infinite-pool source creation
    } else if (aboveIsWater) {
      want = FALLING;
    } else if (bestHoriz <= 6) {
      want = bestHoriz + 1;
    }

    if (want === null) {
      world.setBlock(x, y, z, BLOCK.AIR, 0);
      return;
    }
    if (want !== meta) {
      world.setBlock(x, y, z, BLOCK.WATER, want);
      world.scheduler.schedule(world.gameTime, x, y, z, BLOCK.WATER, FLOW_DELAY);
      return;
    }
  }

  // --- 2. spread ---------------------------------------------------------
  const eff = falling ? 0 : level;
  if (world.getBlockId(x, y - 1, z) === BLOCK.WATER) {
    return; // mid-column node: the water below handles the spreading
  }
  if (!solidGround(world, x, y - 1, z) && y > 0) {
    if (canFlowInto(world, x, y - 1, z, true, 0)) {
      flowInto(world, x, y - 1, z, FALLING);
    }
    return; // water prefers falling; no sideways spread
  }
  if (eff >= 7) return;
  for (let h = 0; h < 4; h++) {
    const d = HFACING_DIRS[h];
    const nx = x + DIRS[d][0], nz = z + DIRS[d][2];
    if (canFlowInto(world, nx, y, nz, false, eff + 1)) {
      flowInto(world, nx, y, nz, eff + 1);
    }
  }
});
