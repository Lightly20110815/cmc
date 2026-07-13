/** World layout constants shared by all modules. */
export const CHUNK_SIZE = 16;      // blocks per chunk edge (x/z)
export const WORLD_HEIGHT = 80;    // blocks per column (y: 0..79)
export const SEA_LEVEL = 28;       // top water surface y for oceans
export const TICKS_PER_SECOND = 20;      // game ticks (like MC)
export const DAY_LENGTH = 24000;         // game ticks per day (like MC)

/**
 * Direction table. Index order is load-bearing (stored in block meta):
 * 0=down 1=up 2=north(-z) 3=south(+z) 4=west(-x) 5=east(+x)
 */
export const DIRS = [
  [0, -1, 0],
  [0, 1, 0],
  [0, 0, -1],
  [0, 0, 1],
  [-1, 0, 0],
  [1, 0, 0]
];
export const DIR_DOWN = 0, DIR_UP = 1, DIR_NORTH = 2, DIR_SOUTH = 3, DIR_WEST = 4, DIR_EAST = 5;
/** Opposite direction index. */
export const OPPOSITE = [1, 0, 3, 2, 5, 4];
/** Horizontal facing order (clockwise from above): N, E, S, W. Stored in 2-bit metas. */
export const HFACING_DIRS = [DIR_NORTH, DIR_EAST, DIR_SOUTH, DIR_WEST];
/** horizontal facing index -> [dx, dz] */
export const HFACING_VEC = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0]
];
