/**
 * Block "can stay" rules. When a neighbor changes, blocks that lost their
 * support pop off (torch on a broken wall, dust on a broken floor, the upper
 * half of a door, cactus next to a new solid block, ...).
 */
import { BLOCK, hasFullTopFace, hasFullSideFace, torchAttach, buttonAttach, leverAttach, doorUpper, pistonFacing, pistonExtended } from '../blocks/blocks.js';
import { DIRS, DIR_DOWN, DIR_UP } from '../constants.js';

const PLANT_SOIL = new Set([BLOCK.GRASS, BLOCK.DIRT]);

function fullTopBelow(world, x, y, z) {
  const id = world.getBlockId(x, y - 1, z);
  return hasFullTopFace(id, world.getBlockMeta(x, y - 1, z));
}

function attachSupported(world, x, y, z, attach) {
  if (attach === 0 || attach === DIR_DOWN) return fullTopBelow(world, x, y, z);
  if (attach === DIR_UP) {
    // ceiling mount (buttons/levers): needs a full bottom face above; treat
    // full cubes as valid
    const id = world.getBlockId(x, y + 1, z);
    return hasFullSideFace(id, world.getBlockMeta(x, y + 1, z), DIR_DOWN);
  }
  const [dx, , dz] = DIRS[attach];
  const id = world.getBlockId(x + dx, y, z + dz);
  return hasFullSideFace(id, world.getBlockMeta(x + dx, y, z + dz), attach);
}

/**
 * Returns true if the block at (x,y,z) may stay. If not, it is destroyed
 * (with its usual drop-to-water behavior) and false is returned.
 */
export function checkSupport(world, x, y, z) {
  const id = world.getBlockId(x, y, z);
  if (id === BLOCK.AIR) return true;
  const meta = world.getBlockMeta(x, y, z);
  if (canStay(world, x, y, z, id, meta)) return true;
  world.destroyBlock(x, y, z);
  return false;
}

/** Pure "may this block exist here" check (also used to validate placement). */
export function canStay(world, x, y, z, id, meta) {
  let ok = true;
  switch (id) {
    case BLOCK.TORCH:
    case BLOCK.REDSTONE_TORCH:
      ok = attachSupported(world, x, y, z, torchAttach(meta));
      break;
    case BLOCK.BUTTON:
      ok = attachSupported(world, x, y, z, buttonAttach(meta));
      break;
    case BLOCK.LEVER:
      ok = attachSupported(world, x, y, z, leverAttach(meta));
      break;
    case BLOCK.REDSTONE_DUST:
    case BLOCK.REPEATER:
    case BLOCK.COMPARATOR:
    case BLOCK.PRESSURE_PLATE:
      ok = fullTopBelow(world, x, y, z);
      break;
    case BLOCK.DOOR:
      if (doorUpper(meta)) {
        ok = world.getBlockId(x, y - 1, z) === BLOCK.DOOR;
      } else {
        ok = fullTopBelow(world, x, y, z) && world.getBlockId(x, y + 1, z) === BLOCK.DOOR;
      }
      break;
    case BLOCK.TALL_GRASS:
    case BLOCK.POPPY:
    case BLOCK.DANDELION:
      ok = PLANT_SOIL.has(world.getBlockId(x, y - 1, z));
      break;
    case BLOCK.DEAD_BUSH:
      ok = world.getBlockId(x, y - 1, z) === BLOCK.SAND;
      break;
    case BLOCK.SUGAR_CANE: {
      const below = world.getBlockId(x, y - 1, z);
      ok = below === BLOCK.SUGAR_CANE || below === BLOCK.SAND || PLANT_SOIL.has(below);
      break;
    }
    case BLOCK.CACTUS: {
      const below = world.getBlockId(x, y - 1, z);
      ok = below === BLOCK.CACTUS || below === BLOCK.SAND;
      if (ok) {
        for (let d = 2; d < 6; d++) {
          const [dx, , dz] = DIRS[d];
          const nid = world.getBlockId(x + dx, y, z + dz);
          if (nid !== BLOCK.AIR && nid !== BLOCK.WATER && world.isSolid(nid)) { ok = false; break; }
        }
      }
      break;
    }
    case BLOCK.PISTON_HEAD: {
      const dir = pistonFacing(meta);
      const [dx, dy, dz] = DIRS[dir];
      const baseId = world.getBlockId(x - dx, y - dy, z - dz);
      const baseMeta = world.getBlockMeta(x - dx, y - dy, z - dz);
      ok = (baseId === BLOCK.PISTON || baseId === BLOCK.STICKY_PISTON) &&
        pistonExtended(baseMeta) && pistonFacing(baseMeta) === dir;
      break;
    }
    default:
      return true;
  }
  return ok;
}
