/**
 * Texture atlas tile registry (pure data — the client draws each named tile
 * procedurally onto a canvas atlas in the same order).
 *
 * The atlas is a 16x16 grid of 16px tiles. This module maps (block, meta,
 * face) -> tile index and declares per-tile tinting.
 */
import {
  BLOCK, slabMaterial, slabTop, lampLit, rsTorchLit, pistonExtended,
  pistonFacing, hfacingOf, doorUpper
} from '../blocks/blocks.js';
import { DIR_DOWN, DIR_UP, HFACING_DIRS } from '../constants.js';

let n = 0;
export const TILE = {
  stone: n++, dirt: n++, grass_top: n++, grass_side: n++, cobblestone: n++,
  planks: n++, bedrock: n++, sand: n++, gravel: n++, log_side: n++,
  log_top: n++, leaves: n++, glass: n++, sandstone_side: n++,
  sandstone_top: n++, sandstone_bottom: n++, water: n++, bricks: n++,
  bookshelf: n++, mossy_cobblestone: n++, obsidian: n++, glowstone: n++,
  coal_ore: n++, iron_ore: n++, gold_ore: n++, diamond_ore: n++,
  tall_grass: n++, poppy: n++, dandelion: n++, dead_bush: n++,
  cactus_side: n++, cactus_top: n++, sugar_cane: n++,
  torch: n++, rs_torch_on: n++, rs_torch_off: n++,
  dust_line: n++, dust_dot: n++,
  repeater_off: n++, repeater_on: n++, comparator_off: n++, comparator_on: n++,
  smooth_stone: n++,
  piston_side: n++, piston_face: n++, piston_back: n++, piston_inner: n++,
  piston_face_sticky: n++,
  redstone_block: n++, lamp_off: n++, lamp_on: n++,
  chest_front: n++, chest_side: n++, chest_top: n++,
  door_upper: n++, door_lower: n++, trapdoor: n++,
  stone_slab_side: n++, stone_slab_top: n++
};
export const TILE_COUNT = n;
export const ATLAS_TILES = 16; // tiles per atlas row

/** tint codes baked as vertex colors */
export const TINT = {
  NONE: 0,
  GRASS: 1,  // biome green
  FOLIAGE: 2 // slightly darker green for leaves
};

const SIMPLE = new Map([
  [BLOCK.STONE, TILE.stone],
  [BLOCK.DIRT, TILE.dirt],
  [BLOCK.COBBLESTONE, TILE.cobblestone],
  [BLOCK.PLANKS, TILE.planks],
  [BLOCK.BEDROCK, TILE.bedrock],
  [BLOCK.SAND, TILE.sand],
  [BLOCK.GRAVEL, TILE.gravel],
  [BLOCK.GLASS, TILE.glass],
  [BLOCK.BRICKS, TILE.bricks],
  [BLOCK.MOSSY_COBBLESTONE, TILE.mossy_cobblestone],
  [BLOCK.OBSIDIAN, TILE.obsidian],
  [BLOCK.GLOWSTONE, TILE.glowstone],
  [BLOCK.COAL_ORE, TILE.coal_ore],
  [BLOCK.IRON_ORE, TILE.iron_ore],
  [BLOCK.GOLD_ORE, TILE.gold_ore],
  [BLOCK.DIAMOND_ORE, TILE.diamond_ore],
  [BLOCK.REDSTONE_BLOCK, TILE.redstone_block],
  [BLOCK.FENCE, TILE.planks],
  [BLOCK.MOVING_PISTON, TILE.piston_side]
]);

const SLAB_TILES = [
  { side: TILE.planks, top: TILE.planks, bottom: TILE.planks },
  { side: TILE.stone_slab_side, top: TILE.stone_slab_top, bottom: TILE.stone_slab_top },
  { side: TILE.sandstone_side, top: TILE.sandstone_top, bottom: TILE.sandstone_bottom },
  { side: TILE.cobblestone, top: TILE.cobblestone, bottom: TILE.cobblestone }
];

/**
 * Tile index for a cube-ish block face. dir is a DIRS index.
 * Blocks with special models pick their own tiles inside the mesher.
 */
export function blockFaceTile(id, meta, dir) {
  const simple = SIMPLE.get(id);
  if (simple !== undefined) return simple;
  switch (id) {
    case BLOCK.GRASS:
      if (dir === DIR_UP) return TILE.grass_top;
      if (dir === DIR_DOWN) return TILE.dirt;
      return TILE.grass_side;
    case BLOCK.LOG: {
      const axis = meta & 3; // 0=y 1=x 2=z
      const axisDirs = axis === 0 ? [DIR_UP, DIR_DOWN] :
        axis === 1 ? [4, 5] : [2, 3];
      return axisDirs.includes(dir) ? TILE.log_top : TILE.log_side;
    }
    case BLOCK.LEAVES: return TILE.leaves;
    case BLOCK.SANDSTONE:
      if (dir === DIR_UP) return TILE.sandstone_top;
      if (dir === DIR_DOWN) return TILE.sandstone_bottom;
      return TILE.sandstone_side;
    case BLOCK.WATER: return TILE.water;
    case BLOCK.CACTUS:
      return dir === DIR_UP || dir === DIR_DOWN ? TILE.cactus_top : TILE.cactus_side;
    case BLOCK.SLAB: {
      const t = SLAB_TILES[slabMaterial(meta)];
      if (dir === DIR_UP) return t.top;
      if (dir === DIR_DOWN) return t.bottom;
      return t.side;
    }
    case BLOCK.STAIRS: return TILE.planks;
    case BLOCK.REDSTONE_LAMP: return lampLit(meta) ? TILE.lamp_on : TILE.lamp_off;
    case BLOCK.CHEST: {
      if (dir === DIR_UP || dir === DIR_DOWN) return TILE.chest_top;
      const facing = HFACING_DIRS[hfacingOf(meta)];
      return dir === facing ? TILE.chest_front : TILE.chest_side;
    }
    case BLOCK.PISTON:
    case BLOCK.STICKY_PISTON: {
      const facing = pistonFacing(meta);
      if (dir === facing) {
        if (pistonExtended(meta)) return TILE.piston_inner;
        return id === BLOCK.STICKY_PISTON ? TILE.piston_face_sticky : TILE.piston_face;
      }
      const opposite = facing ^ 1; // DIRS pairs: 0/1, 2/3, 4/5
      if (dir === opposite) return TILE.piston_back;
      return TILE.piston_side;
    }
    case BLOCK.PISTON_HEAD:
      return TILE.piston_side;
    case BLOCK.DOOR: return doorUpper(meta) ? TILE.door_upper : TILE.door_lower;
    case BLOCK.TRAPDOOR: return TILE.trapdoor;
    case BLOCK.REPEATER: return TILE.smooth_stone;
    case BLOCK.COMPARATOR: return TILE.smooth_stone;
    default:
      return TILE.stone;
  }
}

/** tint code for a face */
export function blockFaceTint(id, meta, dir) {
  if (id === BLOCK.GRASS && dir === DIR_UP) return TINT.GRASS;
  if (id === BLOCK.LEAVES) return TINT.FOLIAGE;
  if (id === BLOCK.TALL_GRASS) return TINT.GRASS;
  return TINT.NONE;
}

/** uv rect [u0,v0,u1,v1] of a tile in atlas coordinates (v up). */
export function tileUV(tile) {
  const tx = tile % ATLAS_TILES;
  const ty = Math.floor(tile / ATLAS_TILES);
  const s = 1 / ATLAS_TILES;
  // atlas row 0 is at the TOP of the canvas; three.js flipY makes v=1 the top
  const v1 = 1 - ty * s;
  return [tx * s, v1 - s, (tx + 1) * s, v1];
}
