/**
 * `/demo` — builds six live redstone showcase circuits on a flattened
 * platform near the player:
 *   1. NOT gate (lever -> block -> torch -> lamp)
 *   2. torch + repeater clock (lamp flashes, period = 2 x loop delay)
 *   3. RS latch (crossed torches, set/reset buttons, indicator lamps)
 *   4. 2x2 sticky-piston door (torch-tower wiring, master lever)
 *   5. comparator reading a chest (dust line shows the fill signal)
 *   6. signal decay over 15 dust + repeater refresh (lamp at the far end)
 */
import { BLOCK } from '../blocks/blocks.js';
import { WORLD_HEIGHT, SEA_LEVEL } from '../constants.js';

export function buildRedstoneDemo(world, ox, oz) {
  const W = 31, D = 27;
  for (let cx = (ox - 4) >> 4; cx <= (ox + W + 2) >> 4; cx++) {
    for (let cz = (oz - 2) >> 4; cz <= (oz + D + 2) >> 4; cz++) {
      world.loadChunk(cx, cz);
    }
  }
  // ground height at the origin
  let py = SEA_LEVEL + 2;
  for (let y = WORLD_HEIGHT - 2; y > 1; y--) {
    if (world.isSolid(world.getBlockId(ox, y, oz))) {
      py = Math.min(y + 1, WORLD_HEIGHT - 10);
      break;
    }
  }

  // platform + cleared air above (quiet flags; updates come with components)
  for (let x = -3; x < W; x++) {
    for (let z = -1; z < D; z++) {
      world.setBlock(ox + x, py - 1, oz + z, BLOCK.STONE, 0, 13);
      for (let y = py; y < py + 7 && y < WORLD_HEIGHT; y++) {
        if (world.getBlockId(ox + x, y, oz + z) !== BLOCK.AIR) {
          world.setBlock(ox + x, y, oz + z, BLOCK.AIR, 0, 13);
        }
      }
    }
  }

  const set = (x, y, z, id, meta = 0) => world.setBlock(ox + x, py + y, oz + z, id, meta);

  // --- 1. NOT gate ---------------------------------------------------------
  set(0, 0, 0, BLOCK.LEVER, 0);
  set(1, 0, 0, BLOCK.REDSTONE_DUST, 0);
  set(2, 0, 0, BLOCK.STONE);
  set(3, 0, 0, BLOCK.REDSTONE_TORCH, 4 | 8); // on the block's east face
  set(4, 0, 0, BLOCK.REDSTONE_LAMP, 0);

  // --- 2. clock (torch + repeater delay 4 -> period 20 ticks) --------------
  set(0, 0, 4, BLOCK.STONE);                    // block A
  set(1, 0, 4, BLOCK.REDSTONE_TORCH, 4 | 8);
  set(2, 0, 4, BLOCK.REDSTONE_DUST, 0);
  set(2, 0, 5, BLOCK.REDSTONE_DUST, 0);
  set(2, 0, 6, BLOCK.REDSTONE_DUST, 0);
  set(1, 0, 6, BLOCK.REDSTONE_DUST, 0);
  set(0, 0, 6, BLOCK.REDSTONE_DUST, 0);
  set(0, 0, 5, BLOCK.REPEATER, 0 | (3 << 2));   // into A, delay 4
  set(0, 1, 4, BLOCK.REDSTONE_LAMP, 0);         // flashes on top of A

  // --- 3. RS latch ----------------------------------------------------------
  const LZ = 10;
  set(0, 0, LZ, BLOCK.STONE);                   // A
  set(1, 0, LZ, BLOCK.REDSTONE_TORCH, 4 | 8);   // TA lit
  set(2, 0, LZ, BLOCK.REDSTONE_DUST, 0);
  set(3, 0, LZ, BLOCK.REDSTONE_DUST, 0);
  set(4, 0, LZ, BLOCK.REDSTONE_DUST, 0);
  set(4, 0, LZ + 1, BLOCK.REDSTONE_DUST, 0);
  set(4, 0, LZ + 2, BLOCK.STONE);               // B
  set(3, 0, LZ + 2, BLOCK.REDSTONE_TORCH, 5);   // TB unlit (symmetry breaker)
  set(2, 0, LZ + 2, BLOCK.REDSTONE_DUST, 0);
  set(1, 0, LZ + 2, BLOCK.REDSTONE_DUST, 0);
  set(0, 0, LZ + 2, BLOCK.REDSTONE_DUST, 0);
  set(0, 0, LZ + 1, BLOCK.REDSTONE_DUST, 0);
  set(-1, 0, LZ, BLOCK.BUTTON, 5 | 16);         // SET (wooden, attached to A)
  set(5, 0, LZ + 2, BLOCK.BUTTON, 4 | 16);      // RESET (attached to B)
  set(0, 1, LZ, BLOCK.REDSTONE_LAMP, 0);        // Q
  set(4, 1, LZ + 2, BLOCK.REDSTONE_LAMP, 0);    // /Q

  // --- 4. 2x2 sticky piston door --------------------------------------------
  const DX = 10, DZ = 15;
  for (const [px, facing] of [[DX, 5], [DX + 5, 4]]) {
    set(px, 0, DZ, BLOCK.STICKY_PISTON, facing);
    set(px, 1, DZ, BLOCK.STICKY_PISTON, facing);
  }
  set(DX + 1, 0, DZ, BLOCK.PLANKS);
  set(DX + 1, 1, DZ, BLOCK.PLANKS);
  set(DX + 4, 0, DZ, BLOCK.PLANKS);
  set(DX + 4, 1, DZ, BLOCK.PLANKS);
  // frame around the doorway for looks
  for (let x = DX; x <= DX + 5; x++) set(x, 2, DZ, BLOCK.SANDSTONE);
  // torch towers (one per side): the wall torch powers the bottom piston,
  // and strongly powers the stone above it, which activates the top piston.
  // The control dust reaches the input block via a perpendicular dead-end
  // branch (so it points INTO the block) and never sits next to the
  // strongly-powered conductor above the torch (that would feed back).
  for (const X of [DX, DX + 5]) {
    set(X, 0, DZ + 2, BLOCK.STONE);                // input block IB
    set(X, 0, DZ + 1, BLOCK.REDSTONE_TORCH, 3 | 8); // torch on IB's north face
    set(X, 1, DZ + 1, BLOCK.STONE);                // conductor above the torch
    set(X, 0, DZ + 3, BLOCK.REDSTONE_DUST, 0);     // branch: points north into IB
  }
  for (let x = DX; x <= DX + 5; x++) set(x, 0, DZ + 4, BLOCK.REDSTONE_DUST, 0);
  set(DX + 2, 0, DZ + 5, BLOCK.LEVER, 0);          // master lever: ON = open

  // --- 5. comparator + chest -------------------------------------------------
  const CZ = 22;
  set(0, 0, CZ, BLOCK.CHEST, 1);                 // front faces east
  set(1, 0, CZ, BLOCK.COMPARATOR, 1);            // facing east
  for (let x = 2; x <= 16; x++) set(x, 0, CZ, BLOCK.REDSTONE_DUST, 0);

  // --- 6. decay + refresh ------------------------------------------------------
  const RZ = 24;
  set(0, 0, RZ, BLOCK.REDSTONE_BLOCK);
  for (let x = 1; x <= 15; x++) set(x, 0, RZ, BLOCK.REDSTONE_DUST, 0);
  set(16, 0, RZ, BLOCK.REPEATER, 1);             // refresh to 15
  for (let x = 17; x <= 25; x++) set(x, 0, RZ, BLOCK.REDSTONE_DUST, 0);
  set(26, 0, RZ, BLOCK.REDSTONE_LAMP, 0);

  return { x: ox, y: py, z: oz };
}
