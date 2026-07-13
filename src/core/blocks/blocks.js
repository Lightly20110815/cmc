/**
 * Block registry: ids, per-block properties, meta bit layouts and shapes.
 *
 * Meta is a 16-bit value per block. Bit layouts (documented per block below).
 * Bit 8 (0x100) is the shared WATERLOGGED flag for waterloggable blocks.
 *
 * Shape boxes are [minX, minY, minZ, maxX, maxY, maxZ] in local block
 * coordinates (0..1). Collision must be precise for non-full blocks
 * (fence = 1.5-tall post+arms, piston head = plate+arm, etc.).
 */
import { DIRS, DIR_DOWN, DIR_UP, DIR_NORTH, DIR_SOUTH, DIR_WEST, DIR_EAST, HFACING_DIRS, HFACING_VEC, OPPOSITE } from '../constants.js';

export const WATERLOGGED_BIT = 0x100;

// ---------------------------------------------------------------------------
// Block ids (stable — stored in world data)
// ---------------------------------------------------------------------------
export const BLOCK = {
  AIR: 0,
  STONE: 1,
  GRASS: 2,
  DIRT: 3,
  COBBLESTONE: 4,
  PLANKS: 5,
  BEDROCK: 6,
  SAND: 7,
  GRAVEL: 8,
  LOG: 9,          // meta bits0-1: axis 0=y 1=x 2=z
  LEAVES: 10,
  GLASS: 11,
  SANDSTONE: 12,
  WATER: 13,       // meta bits0-2: level 0=source,1..7 flowing; bit3: falling
  BRICKS: 14,
  BOOKSHELF: 15,
  MOSSY_COBBLESTONE: 16,
  OBSIDIAN: 17,
  GLOWSTONE: 18,
  COAL_ORE: 19,
  IRON_ORE: 20,
  GOLD_ORE: 21,
  DIAMOND_ORE: 22,
  TALL_GRASS: 23,
  POPPY: 24,
  DANDELION: 25,
  DEAD_BUSH: 26,
  CACTUS: 27,
  SUGAR_CANE: 28,
  SLAB: 29,        // meta bits0-1: material 0=planks 1=stone 2=sandstone 3=cobble; bit2: top half
  STAIRS: 30,      // meta bits0-1: hfacing (full side); bit2: upside down
  FENCE: 31,       // connections computed from neighbors
  TORCH: 32,       // meta bits0-2: attach dir (0=floor, else DIR index of support block)
  CHEST: 33,       // meta bits0-1: hfacing
  DOOR: 34,        // meta bit0: upper half; bits1-2: hfacing; bit3: open
  TRAPDOOR: 35,    // meta bits0-1: hfacing (hinge wall); bit2: open; bit3: top half
  PRESSURE_PLATE: 36, // meta bit0: powered; bit1: material 0=stone 1=wood
  BUTTON: 37,      // meta bits0-2: attach dir (DIR index of support); bit3: powered; bit4: wood
  LEVER: 38,       // meta bits0-2: attach dir (DIR index of support); bit3: on
  REDSTONE_DUST: 39,   // meta bits0-3: power
  REDSTONE_TORCH: 40,  // meta bits0-2: attach dir; bit3: lit; bit4: burned out
  REPEATER: 41,    // meta bits0-1: hfacing(output dir); bits2-3: delay-1; bit4: powered; bit5: locked
  COMPARATOR: 42,  // meta bits0-1: hfacing(output dir); bit2: subtract mode; bits3-6: output signal
  PISTON: 43,      // meta bits0-2: facing DIR index (head side); bit3: extended
  STICKY_PISTON: 44,
  PISTON_HEAD: 45, // meta bits0-2: facing DIR index; bit3: sticky
  REDSTONE_BLOCK: 46,
  REDSTONE_LAMP: 47, // meta bit0: lit
  MOVING_PISTON: 48  // technical block occupying cells during piston animation
};

export const BLOCK_COUNT = 49;

const FULL_BOX = [[0, 0, 0, 1, 1, 1]];

// ---------------------------------------------------------------------------
// Meta helpers
// ---------------------------------------------------------------------------
export const isWaterlogged = (meta) => (meta & WATERLOGGED_BIT) !== 0;

export const torchAttach = (meta) => meta & 7; // 0 = floor, else DIR index toward support
export const rsTorchLit = (meta) => (meta & 8) !== 0;
export const rsTorchBurned = (meta) => (meta & 16) !== 0;

export const hfacingOf = (meta, shift = 0) => (meta >> shift) & 3;

export const repeaterFacing = (meta) => meta & 3;
export const repeaterDelay = (meta) => ((meta >> 2) & 3) + 1; // 1..4 redstone ticks
export const repeaterPowered = (meta) => (meta & 16) !== 0;
export const repeaterLocked = (meta) => (meta & 32) !== 0;

export const comparatorFacing = (meta) => meta & 3;
export const comparatorSubtract = (meta) => (meta & 4) !== 0;
export const comparatorSignal = (meta) => (meta >> 3) & 15;

export const pistonFacing = (meta) => meta & 7;
export const pistonExtended = (meta) => (meta & 8) !== 0;
export const pistonHeadSticky = (meta) => (meta & 8) !== 0;

export const lampLit = (meta) => (meta & 1) !== 0;
export const leverOn = (meta) => (meta & 8) !== 0;
export const buttonPowered = (meta) => (meta & 8) !== 0;
export const buttonAttach = (meta) => meta & 7;
export const leverAttach = (meta) => meta & 7;
export const plateActive = (meta) => (meta & 1) !== 0;
export const plateWood = (meta) => (meta & 2) !== 0;

export const doorUpper = (meta) => (meta & 1) !== 0;
export const doorFacing = (meta) => (meta >> 1) & 3;
export const doorOpen = (meta) => (meta & 8) !== 0;

export const trapdoorFacing = (meta) => meta & 3;
export const trapdoorOpen = (meta) => (meta & 4) !== 0;
export const trapdoorTop = (meta) => (meta & 8) !== 0;

export const slabTop = (meta) => (meta & 4) !== 0;
export const slabMaterial = (meta) => meta & 3;

export const stairsFacing = (meta) => meta & 3;
export const stairsUpsideDown = (meta) => (meta & 4) !== 0;

export const dustPower = (meta) => meta & 15;

export const waterLevel = (meta) => meta & 7;   // 0 = source
export const waterFalling = (meta) => (meta & 8) !== 0;

/** Fluid surface height (0..1) for rendering/physics. */
export function fluidHeight(meta) {
  if (waterFalling(meta)) return 1;
  const level = waterLevel(meta);
  return (8 - level) / 9;
}

// ---------------------------------------------------------------------------
// Box transforms
// ---------------------------------------------------------------------------

/** Rotate a local box 90deg clockwise (top view) `times` times around block center. */
export function rotateBoxY(box, times) {
  let [x0, y0, z0, x1, y1, z1] = box;
  for (let i = 0; i < ((times % 4) + 4) % 4; i++) {
    // point map (x,z) -> (1-z, x)
    const nx0 = 1 - z1, nz0 = x0, nx1 = 1 - z0, nz1 = x1;
    x0 = nx0; z0 = nz0; x1 = nx1; z1 = nz1;
  }
  return [x0, y0, z0, x1, y1, z1];
}

export function rotateBoxesHoriz(boxes, hfacing) {
  // canonical is NORTH (hfacing 0); rotate CW by hfacing steps
  if (hfacing === 0) return boxes;
  return boxes.map((b) => rotateBoxY(b, hfacing));
}

/** Orient boxes whose canonical facing is UP to an arbitrary DIR index. */
export function orientBoxesFromUp(boxes, dir) {
  if (dir === DIR_UP) return boxes;
  if (dir === DIR_DOWN) {
    return boxes.map(([x0, y0, z0, x1, y1, z1]) => [x0, 1 - y1, z0, x1, 1 - y0, z1]);
  }
  // First map UP -> NORTH: (x,y,z) -> (x, z, 1-y)
  const north = boxes.map(([x0, y0, z0, x1, y1, z1]) => [x0, z0, 1 - y1, x1, z1, 1 - y0]);
  const h = HFACING_DIRS.indexOf(dir); // 0..3
  return rotateBoxesHoriz(north, h);
}

// ---------------------------------------------------------------------------
// Shape builders for stateful blocks
// ---------------------------------------------------------------------------

const P = 1 / 16; // one texture pixel in block units

function torchBoxes(meta) {
  const a = torchAttach(meta);
  if (a === 0) {
    return [[7 * P, 0, 7 * P, 9 * P, 10 * P, 9 * P]];
  }
  // wall torch: box shifted toward the supporting wall, raised a bit
  const dir = DIRS[a];
  const cx = 0.5 + dir[0] * 5.5 * P;
  const cz = 0.5 + dir[2] * 5.5 * P;
  return [[cx - P, 3 * P, cz - P, cx + P, 13 * P, cz + P]];
}

function slabBoxes(meta) {
  return slabTop(meta) ? [[0, 0.5, 0, 1, 1, 1]] : [[0, 0, 0, 1, 0.5, 1]];
}

function stairsBoxes(meta) {
  const upside = stairsUpsideDown(meta);
  const base = upside ? [0, 0.5, 0, 1, 1, 1] : [0, 0, 0, 1, 0.5, 1];
  // canonical facing NORTH: full-height half at the north side
  const backCanonical = upside ? [0, 0, 0, 1, 0.5, 0.5] : [0, 0.5, 0, 1, 1, 0.5];
  const back = rotateBoxY(backCanonical, stairsFacing(meta));
  return [base, back];
}

function doorBoxes(meta) {
  const t = 3 * P;
  // canonical: facing NORTH => closed panel flush with the SOUTH edge of the cell
  // (player looked north; panel nearest the player). Hinge on the west edge.
  const closed = [0, 0, 1 - t, 1, 1, 1];
  const open = [0, 0, 0, t, 1, 1]; // swung against hinge wall (west)
  const box = doorOpen(meta) ? open : closed;
  return [rotateBoxY(box, doorFacing(meta))];
}

function trapdoorBoxes(meta) {
  const t = 3 * P;
  if (!trapdoorOpen(meta)) {
    return trapdoorTop(meta) ? [[0, 1 - t, 0, 1, 1, 1]] : [[0, 0, 0, 1, t, 1]];
  }
  // open: vertical panel against the hinge wall (canonical facing NORTH => north wall)
  return [rotateBoxY([0, 0, 0, 1, 1, t], trapdoorFacing(meta))];
}

function pistonBoxes(id, meta) {
  if (!pistonExtended(meta)) return FULL_BOX;
  // canonical facing UP: body is lower 12px + arm stub in top 4px
  const boxes = [
    [0, 0, 0, 1, 12 * P, 1],
    [6 * P, 12 * P, 6 * P, 10 * P, 1, 10 * P]
  ];
  return orientBoxesFromUp(boxes, pistonFacing(meta));
}

function pistonHeadBoxes(meta) {
  // canonical facing UP: plate at the FAR (top) 4px + arm rod below it
  const boxes = [
    [0, 12 * P, 0, 1, 1, 1],
    [6 * P, 0, 6 * P, 10 * P, 12 * P, 10 * P]
  ];
  return orientBoxesFromUp(boxes, pistonFacing(meta));
}

function buttonBoxes(meta) {
  const pressed = buttonPowered(meta);
  const d = pressed ? 1 * P : 2 * P;
  const a = buttonAttach(meta);
  if (a === DIR_DOWN) return [[5 * P, 0, 6 * P, 11 * P, d, 10 * P]];
  if (a === DIR_UP) return [[5 * P, 1 - d, 6 * P, 11 * P, 1, 10 * P]];
  // wall: canonical support NORTH (button on the south face of that wall,
  // i.e. flush against z=0 plane of our cell)
  const wall = [5 * P, 6 * P, 0, 11 * P, 10 * P, d];
  return [rotateBoxY(wall, HFACING_DIRS.indexOf(a))];
}

function leverBoxes(meta) {
  const a = leverAttach(meta);
  if (a === DIR_DOWN) return [[5 * P, 0, 4 * P, 11 * P, 3 * P, 12 * P]];
  if (a === DIR_UP) return [[5 * P, 1 - 3 * P, 4 * P, 11 * P, 1, 12 * P]];
  const wall = [5 * P, 4 * P, 0, 11 * P, 12 * P, 3 * P];
  return [rotateBoxY(wall, HFACING_DIRS.indexOf(a))];
}

const REPEATER_BOX = [[0, 0, 0, 1, 2 * P, 1]];
const PLATE_BOX = [[P, 0, P, 15 * P, P, 15 * P]];
const DUST_BOX = [[0, 0, 0, 1, P, 1]];
const CHEST_BOX = [[P, 0, P, 15 * P, 14 * P, 15 * P]];
const CACTUS_BOX = [[P, 0, P, 15 * P, 1, 15 * P]];
const PLANT_BOX = [[3 * P, 0, 3 * P, 13 * P, 12 * P, 13 * P]];
const CANE_BOX = [[3 * P, 0, 3 * P, 13 * P, 1, 13 * P]];

/**
 * Fence connection test: fences connect to other fences and to full solid faces.
 * `getBlockFn(x,y,z) -> {id, meta}`.
 */
export function fenceConnects(getBlockFn, x, y, z, dir) {
  const [dx, , dz] = DIRS[dir];
  const n = getBlockFn(x + dx, y, z + dz);
  if (!n) return false;
  if (n.id === BLOCK.FENCE) return true;
  const def = blockDefs[n.id];
  if (!def) return false;
  if (def.fullCube) return true;
  // stairs/slab facing us with a full face would connect; keep it simple: no.
  return false;
}

function fenceBoxes(getBlockFn, x, y, z) {
  // MC-accurate: 1.5-block-tall collision, 4px-wide post, arms per connection.
  const boxes = [[6 * P, 0, 6 * P, 10 * P, 1.5, 10 * P]];
  if (getBlockFn) {
    if (fenceConnects(getBlockFn, x, y, z, DIR_NORTH)) boxes.push([6 * P, 0, 0, 10 * P, 1.5, 6 * P]);
    if (fenceConnects(getBlockFn, x, y, z, DIR_SOUTH)) boxes.push([6 * P, 0, 10 * P, 10 * P, 1.5, 1]);
    if (fenceConnects(getBlockFn, x, y, z, DIR_WEST)) boxes.push([0, 0, 6 * P, 6 * P, 1.5, 10 * P]);
    if (fenceConnects(getBlockFn, x, y, z, DIR_EAST)) boxes.push([10 * P, 0, 6 * P, 1, 1.5, 10 * P]);
  }
  return boxes;
}

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

/**
 * Definition fields:
 *  name          display name
 *  fullCube      exactly fills the cell (culling, support, conduction candidate)
 *  opaque        blocks all light (opacity 15)
 *  opacity       light attenuation 0..15 (derived: opaque ? 15 : x)
 *  emit          light emission (number) — dynamic emitters override via emissionOf()
 *  solid         participates in collision
 *  conductor     can be strongly/weakly powered (redstone "conducts")
 *  replaceable   placement into this cell replaces it (air, water, plants)
 *  waterloggable supports the WATERLOGGED meta bit
 *  washable      destroyed when water invades the cell
 *  pushable      'move' | 'destroy' | 'block' (piston interaction)
 *  breakable     false only for bedrock (and technical blocks)
 *  boxes(meta, getBlockFn, x, y, z) -> collision boxes (null = none)
 */
function def(overrides) {
  return Object.assign(
    {
      name: '?',
      fullCube: true,
      opaque: true,
      opacity: null, // filled below
      emit: 0,
      solid: true,
      conductor: null, // filled below (default: opaque && fullCube)
      replaceable: false,
      waterloggable: false,
      washable: false,
      pushable: 'move',
      breakable: true,
      boxes: null // null => fullCube ? FULL_BOX : none
    },
    overrides
  );
}

export const blockDefs = new Array(BLOCK_COUNT);
const B = BLOCK;

blockDefs[B.AIR] = def({ name: 'Air', fullCube: false, opaque: false, solid: false, replaceable: true, pushable: 'destroy' });
blockDefs[B.STONE] = def({ name: 'Stone' });
blockDefs[B.GRASS] = def({ name: 'Grass Block' });
blockDefs[B.DIRT] = def({ name: 'Dirt' });
blockDefs[B.COBBLESTONE] = def({ name: 'Cobblestone' });
blockDefs[B.PLANKS] = def({ name: 'Oak Planks' });
blockDefs[B.BEDROCK] = def({ name: 'Bedrock', breakable: false, pushable: 'block' });
blockDefs[B.SAND] = def({ name: 'Sand' });
blockDefs[B.GRAVEL] = def({ name: 'Gravel' });
blockDefs[B.LOG] = def({ name: 'Oak Log' });
blockDefs[B.LEAVES] = def({ name: 'Oak Leaves', opaque: false, opacity: 1, conductor: false });
blockDefs[B.GLASS] = def({ name: 'Glass', opaque: false, opacity: 0, conductor: false });
blockDefs[B.SANDSTONE] = def({ name: 'Sandstone' });
blockDefs[B.WATER] = def({
  name: 'Water', fullCube: false, opaque: false, opacity: 1, solid: false,
  replaceable: true, pushable: 'destroy', conductor: false
});
blockDefs[B.BRICKS] = def({ name: 'Bricks' });
blockDefs[B.BOOKSHELF] = def({ name: 'Bookshelf' });
blockDefs[B.MOSSY_COBBLESTONE] = def({ name: 'Mossy Cobblestone' });
blockDefs[B.OBSIDIAN] = def({ name: 'Obsidian', pushable: 'block' });
blockDefs[B.GLOWSTONE] = def({ name: 'Glowstone', opaque: false, opacity: 15, emit: 15, conductor: false });
blockDefs[B.COAL_ORE] = def({ name: 'Coal Ore' });
blockDefs[B.IRON_ORE] = def({ name: 'Iron Ore' });
blockDefs[B.GOLD_ORE] = def({ name: 'Gold Ore' });
blockDefs[B.DIAMOND_ORE] = def({ name: 'Diamond Ore' });
blockDefs[B.TALL_GRASS] = def({
  name: 'Grass', fullCube: false, opaque: false, solid: false, replaceable: true,
  washable: true, pushable: 'destroy', boxes: () => null
});
blockDefs[B.POPPY] = def({
  name: 'Poppy', fullCube: false, opaque: false, solid: false,
  washable: true, pushable: 'destroy', boxes: () => null
});
blockDefs[B.DANDELION] = def({
  name: 'Dandelion', fullCube: false, opaque: false, solid: false,
  washable: true, pushable: 'destroy', boxes: () => null
});
blockDefs[B.DEAD_BUSH] = def({
  name: 'Dead Bush', fullCube: false, opaque: false, solid: false, replaceable: true,
  washable: true, pushable: 'destroy', boxes: () => null
});
blockDefs[B.CACTUS] = def({
  name: 'Cactus', fullCube: false, opaque: false, solid: true,
  washable: true, pushable: 'destroy', boxes: () => CACTUS_BOX
});
blockDefs[B.SUGAR_CANE] = def({
  name: 'Sugar Cane', fullCube: false, opaque: false, solid: false,
  washable: true, pushable: 'destroy', boxes: () => null
});
blockDefs[B.SLAB] = def({
  name: 'Slab', fullCube: false, opaque: false, opacity: 0, waterloggable: true,
  boxes: (meta) => slabBoxes(meta)
});
blockDefs[B.STAIRS] = def({
  name: 'Oak Stairs', fullCube: false, opaque: false, opacity: 0, waterloggable: true,
  boxes: (meta) => stairsBoxes(meta)
});
blockDefs[B.FENCE] = def({
  name: 'Oak Fence', fullCube: false, opaque: false, opacity: 0, waterloggable: true,
  boxes: (meta, getBlockFn, x, y, z) => fenceBoxes(getBlockFn, x, y, z)
});
blockDefs[B.TORCH] = def({
  name: 'Torch', fullCube: false, opaque: false, solid: false, emit: 14,
  washable: true, pushable: 'destroy', boxes: () => null
});
blockDefs[B.CHEST] = def({
  name: 'Chest', fullCube: false, opaque: false, opacity: 0, waterloggable: true,
  pushable: 'block', boxes: () => CHEST_BOX
});
blockDefs[B.DOOR] = def({
  name: 'Oak Door', fullCube: false, opaque: false, solid: true,
  pushable: 'destroy', boxes: (meta) => doorBoxes(meta)
});
blockDefs[B.TRAPDOOR] = def({
  name: 'Oak Trapdoor', fullCube: false, opaque: false, waterloggable: true,
  boxes: (meta) => trapdoorBoxes(meta)
});
blockDefs[B.PRESSURE_PLATE] = def({
  name: 'Pressure Plate', fullCube: false, opaque: false, solid: false,
  washable: true, pushable: 'destroy', boxes: () => null
});
blockDefs[B.BUTTON] = def({
  name: 'Button', fullCube: false, opaque: false, solid: false,
  washable: true, pushable: 'destroy', boxes: () => null
});
blockDefs[B.LEVER] = def({
  name: 'Lever', fullCube: false, opaque: false, solid: false,
  washable: true, pushable: 'destroy', boxes: () => null
});
blockDefs[B.REDSTONE_DUST] = def({
  name: 'Redstone Dust', fullCube: false, opaque: false, solid: false,
  washable: true, pushable: 'destroy', boxes: () => null
});
blockDefs[B.REDSTONE_TORCH] = def({
  name: 'Redstone Torch', fullCube: false, opaque: false, solid: false,
  washable: true, pushable: 'destroy', boxes: () => null
});
blockDefs[B.REPEATER] = def({
  name: 'Redstone Repeater', fullCube: false, opaque: false, solid: true,
  washable: true, pushable: 'destroy', boxes: () => REPEATER_BOX
});
blockDefs[B.COMPARATOR] = def({
  name: 'Redstone Comparator', fullCube: false, opaque: false, solid: true,
  washable: true, pushable: 'destroy', boxes: () => REPEATER_BOX
});
blockDefs[B.PISTON] = def({
  name: 'Piston', fullCube: false, opaque: false, opacity: 0, conductor: false,
  boxes: (meta) => pistonBoxes(B.PISTON, meta)
});
blockDefs[B.STICKY_PISTON] = def({
  name: 'Sticky Piston', fullCube: false, opaque: false, opacity: 0, conductor: false,
  boxes: (meta) => pistonBoxes(B.STICKY_PISTON, meta)
});
blockDefs[B.PISTON_HEAD] = def({
  name: 'Piston Head', fullCube: false, opaque: false, opacity: 0, conductor: false,
  pushable: 'block', breakable: true, boxes: (meta) => pistonHeadBoxes(meta)
});
blockDefs[B.REDSTONE_BLOCK] = def({ name: 'Block of Redstone', conductor: false, opaque: true });
blockDefs[B.REDSTONE_LAMP] = def({ name: 'Redstone Lamp', conductor: true });
blockDefs[B.MOVING_PISTON] = def({
  name: 'Moving Piston', fullCube: false, opaque: false, opacity: 0, conductor: false,
  pushable: 'block', breakable: false, boxes: () => FULL_BOX
});

// Fill derived defaults.
for (let id = 0; id < BLOCK_COUNT; id++) {
  const d = blockDefs[id];
  if (!d) throw new Error(`missing block def ${id}`);
  if (d.opacity === null) d.opacity = d.opaque ? 15 : 0;
  if (d.conductor === null) d.conductor = d.opaque && d.fullCube;
  d.id = id;
}

// Fast lookup tables for hot paths.
export const OPACITY = new Uint8Array(BLOCK_COUNT);
export const IS_OPAQUE = new Uint8Array(BLOCK_COUNT);
export const IS_FULL_CUBE = new Uint8Array(BLOCK_COUNT);
export const IS_SOLID = new Uint8Array(BLOCK_COUNT);
for (let id = 0; id < BLOCK_COUNT; id++) {
  OPACITY[id] = blockDefs[id].opacity;
  IS_OPAQUE[id] = blockDefs[id].opaque ? 1 : 0;
  IS_FULL_CUBE[id] = blockDefs[id].fullCube ? 1 : 0;
  IS_SOLID[id] = blockDefs[id].solid ? 1 : 0;
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

/** Light emitted by a block instance (id + meta). */
export function emissionOf(id, meta) {
  switch (id) {
    case B.TORCH: return 14;
    case B.GLOWSTONE: return 15;
    case B.REDSTONE_TORCH: return rsTorchLit(meta) ? 7 : 0;
    case B.REDSTONE_LAMP: return lampLit(meta) ? 15 : 0;
    case B.REDSTONE_BLOCK: return 0;
    default: return blockDefs[id].emit;
  }
}

/** Collision boxes in local block coords; null/[] when no collision. */
export function collisionBoxes(id, meta, getBlockFn, x, y, z) {
  const d = blockDefs[id];
  if (!d.solid) return null;
  if (d.boxes) return d.boxes(meta, getBlockFn, x, y, z);
  return d.fullCube ? FULL_BOX : null;
}

/**
 * Selection outline boxes (what the crosshair highlights). Unlike collision,
 * intangible blocks (torch, dust, plants...) still have an outline.
 */
export function outlineBoxes(id, meta, getBlockFn, x, y, z) {
  switch (id) {
    case B.TORCH:
    case B.REDSTONE_TORCH:
      return torchBoxes(meta);
    case B.REDSTONE_DUST: return DUST_BOX;
    case B.PRESSURE_PLATE: return PLATE_BOX;
    case B.BUTTON: return buttonBoxes(meta);
    case B.LEVER: return leverBoxes(meta);
    case B.TALL_GRASS:
    case B.POPPY:
    case B.DANDELION:
    case B.DEAD_BUSH:
      return PLANT_BOX;
    case B.SUGAR_CANE: return CANE_BOX;
    case B.REPEATER:
    case B.COMPARATOR:
      return REPEATER_BOX;
    default: {
      const c = collisionBoxes(id, meta, getBlockFn, x, y, z);
      return c && c.length ? c : FULL_BOX;
    }
  }
}

/** True if the top face of this block is a full square (supports torches etc). */
export function hasFullTopFace(id, meta) {
  if (IS_FULL_CUBE[id]) return blockDefs[id].solid;
  if (id === B.SLAB) return slabTop(meta);
  if (id === B.STAIRS) return stairsUpsideDown(meta);
  if (id === B.PISTON || id === B.STICKY_PISTON) return !pistonExtended(meta);
  return false;
}

/** True if the given side face of this block is a full square (wall attachment). */
export function hasFullSideFace(id, meta, dir) {
  if (id === B.GLASS) return false; // torches can't hang on glass walls
  if (IS_FULL_CUBE[id]) return blockDefs[id].solid;
  if (id === B.SLAB || id === B.STAIRS) return false; // keep it simple
  if (id === B.PISTON || id === B.STICKY_PISTON) return !pistonExtended(meta);
  return false;
}

export const isReplaceable = (id) => blockDefs[id].replaceable;
export const isWashable = (id) => blockDefs[id].washable;

/** Blocks a fence post can visually/logically connect to. */
export { FULL_BOX };
