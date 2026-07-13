/**
 * Circuit-level integration tests for the redstone engine (development
 * regression tests): NOT gate, repeater-loop clock, RS latch, sticky-piston
 * 2x2 door, comparator subtraction, signal decay + repeater refresh.
 */
import { describe, it, expect } from 'vitest';
import { World } from '../src/core/world/world.js';
import { installSystems } from '../src/core/systems.js';
import {
  BLOCK, dustPower, rsTorchLit, comparatorSignal, pistonExtended, lampLit
} from '../src/core/blocks/blocks.js';
import { useBlock } from '../src/core/interact/placement.js';

function rsWorld(radius = 2) {
  const w = new World({ seed: 1 });
  installSystems(w);
  for (let cx = -radius; cx <= radius; cx++) {
    for (let cz = -radius; cz <= radius; cz++) w.loadChunk(cx, cz);
  }
  return w;
}

function stripAt(w, y, x0, x1, z = 0) {
  for (let x = x0; x <= x1; x++) w.setBlock(x, y, z, BLOCK.STONE, 0, 13);
}

const tick = (w, n = 1) => { for (let i = 0; i < n; i++) w.tick(); };
const Y = 21;

describe('NOT gate', () => {
  it('input ON -> torch OFF; input OFF -> torch ON (with a lamp probe)', () => {
    const w = rsWorld();
    stripAt(w, 20, -3, 3);
    // lever -> dust -> block -> torch (on far side) -> lamp
    w.setBlock(-2, Y, 0, BLOCK.LEVER, 0);       // floor lever
    w.setBlock(-1, Y, 0, BLOCK.REDSTONE_DUST, 0);
    w.setBlock(0, Y, 0, BLOCK.STONE);            // the inverted block
    w.setBlock(1, Y, 0, BLOCK.REDSTONE_TORCH, 4 | 8); // torch on east face
    w.setBlock(2, Y, 0, BLOCK.REDSTONE_LAMP, 0);
    tick(w, 2);
    expect(rsTorchLit(w.getBlockMeta(1, Y, 0))).toBe(true);
    expect(lampLit(w.getBlockMeta(2, Y, 0))).toBe(true);

    useBlock(w, -2, Y, 0); // lever ON
    tick(w, 2);
    expect(rsTorchLit(w.getBlockMeta(1, Y, 0))).toBe(false); // inverted
    tick(w, 4);
    expect(lampLit(w.getBlockMeta(2, Y, 0))).toBe(false);

    useBlock(w, -2, Y, 0); // lever OFF
    tick(w, 2);
    expect(rsTorchLit(w.getBlockMeta(1, Y, 0))).toBe(true);
    expect(lampLit(w.getBlockMeta(2, Y, 0))).toBe(true);
  });
});

describe('clock circuit', () => {
  it('torch + repeater loop oscillates with period = 2 x total loop delay', () => {
    const w = rsWorld();
    stripAt(w, 20, 0, 2, 0);
    stripAt(w, 20, 0, 2, 1);
    stripAt(w, 20, 0, 2, 2);
    // Classic torch clock: torch output loops back to power the torch's block.
    // block A (0,Y,0), torch TA on its east face; dust snakes around to a
    // repeater that fires straight back INTO block A (strong power).
    w.setBlock(0, Y, 0, BLOCK.STONE); // block A
    w.setBlock(1, Y, 0, BLOCK.REDSTONE_TORCH, 4 | 8); // attached west to A
    w.setBlock(2, Y, 0, BLOCK.REDSTONE_DUST, 0);
    w.setBlock(2, Y, 1, BLOCK.REDSTONE_DUST, 0);
    w.setBlock(2, Y, 2, BLOCK.REDSTONE_DUST, 0);
    w.setBlock(1, Y, 2, BLOCK.REDSTONE_DUST, 0);
    w.setBlock(0, Y, 2, BLOCK.REDSTONE_DUST, 0);
    // repeater at (0,Y,1) facing north: back reads dust (0,Y,2), output
    // strongly powers block A at (0,Y,0). Delay 4rt.
    w.setBlock(0, Y, 1, BLOCK.REPEATER, 0 | (3 << 2));
    // sample the torch state over time
    const samples = [];
    for (let t = 0; t < 120; t++) {
      tick(w, 1);
      samples.push(rsTorchLit(w.getBlockMeta(1, Y, 0)) ? 1 : 0);
    }
    // it must oscillate
    const transitions = [];
    for (let i = 1; i < samples.length; i++) {
      if (samples[i] !== samples[i - 1]) transitions.push(i);
    }
    expect(transitions.length).toBeGreaterThanOrEqual(4);
    // period = gap between every second transition; loop delay = repeater 4rt
    // + torch 1rt = 5rt = 10gt -> period 20gt
    const periods = [];
    for (let i = 2; i < transitions.length; i++) {
      periods.push(transitions[i] - transitions[i - 2]);
    }
    for (const p of periods) expect(p).toBe(20);
  });
});

describe('RS NOR latch', () => {
  it('stores one bit through crossed torches; set/reset via buttons', () => {
    const w = rsWorld();
    stripAt(w, 20, -1, 6, 0);
    stripAt(w, 20, -1, 6, 1);
    stripAt(w, 20, -1, 6, 2);
    // block A (0,Y,0) with torch TA on east (1,Y,0)
    // block B (4,Y,2) with torch TB on west (3,Y,2)
    // TA output dust (1,Y,1)->... feed B; TB output feeds A
    w.setBlock(0, Y, 0, BLOCK.STONE);                  // A
    w.setBlock(1, Y, 0, BLOCK.REDSTONE_TORCH, 4 | 8);  // TA lit (attached to A)
    w.setBlock(2, Y, 0, BLOCK.REDSTONE_DUST, 0);
    w.setBlock(3, Y, 0, BLOCK.REDSTONE_DUST, 0);
    w.setBlock(4, Y, 0, BLOCK.REDSTONE_DUST, 0);
    w.setBlock(4, Y, 1, BLOCK.REDSTONE_DUST, 0);       // points into B (line N-S)
    w.setBlock(4, Y, 2, BLOCK.STONE);                  // B
    // TB starts UNLIT: breaks construction symmetry (in-game the two torches
    // are never placed in the same instant either)
    w.setBlock(3, Y, 2, BLOCK.REDSTONE_TORCH, 5);      // TB (attached east to B)
    w.setBlock(2, Y, 2, BLOCK.REDSTONE_DUST, 0);
    w.setBlock(1, Y, 2, BLOCK.REDSTONE_DUST, 0);
    w.setBlock(0, Y, 2, BLOCK.REDSTONE_DUST, 0);
    w.setBlock(0, Y, 1, BLOCK.REDSTONE_DUST, 0);       // wraps to A's south... points into A
    tick(w, 10); // settle: exactly one torch survives
    const a = rsTorchLit(w.getBlockMeta(1, Y, 0));
    const b = rsTorchLit(w.getBlockMeta(3, Y, 2));
    expect(a !== b).toBe(true); // complementary outputs = 1 stored bit

    // force the other state: power block A directly (simulates "set")
    w.setBlock(-1, Y, 0, BLOCK.REDSTONE_BLOCK);
    // wait: redstone block doesn't power blocks... use a lever on A instead
    w.setBlock(-1, Y, 0, BLOCK.AIR);
    w.setBlock(-1, Y, 0, BLOCK.LEVER, 5); // attached east -> support is A
    useBlock(w, -1, Y, 0); // ON: A powered -> TA off -> B unpowered -> TB on
    tick(w, 10);
    expect(rsTorchLit(w.getBlockMeta(1, Y, 0))).toBe(false);
    expect(rsTorchLit(w.getBlockMeta(3, Y, 2))).toBe(true);
    useBlock(w, -1, Y, 0); // release the set input
    tick(w, 10);
    // the latch REMEMBERS: TA stays off because TB keeps A's input high
    expect(rsTorchLit(w.getBlockMeta(1, Y, 0))).toBe(false);
    expect(rsTorchLit(w.getBlockMeta(3, Y, 2))).toBe(true);

    // reset via lever on B
    w.setBlock(5, Y, 2, BLOCK.LEVER, 4); // attached west -> support is B
    useBlock(w, 5, Y, 2);
    tick(w, 10);
    useBlock(w, 5, Y, 2);
    tick(w, 10);
    expect(rsTorchLit(w.getBlockMeta(1, Y, 0))).toBe(true);
    expect(rsTorchLit(w.getBlockMeta(3, Y, 2))).toBe(false);
  });
});

describe('2x2 sticky piston door', () => {
  it('opens and closes a 2x2 doorway', () => {
    const w = rsWorld();
    // Flush 2x2 door: doorway columns x=2,3 (rows Y,Y+1) at z=1.
    // Left: sticky pistons at x=0 facing east, doors at x=1 -> close x=2.
    // Right: sticky pistons at x=5 facing west, doors at x=4 -> close x=3.
    for (const [px, facing] of [[0, 5], [5, 4]]) {
      w.setBlock(px, Y, 1, BLOCK.STICKY_PISTON, facing);
      w.setBlock(px, Y + 1, 1, BLOCK.STICKY_PISTON, facing);
    }
    w.setBlock(1, Y, 1, BLOCK.PLANKS);
    w.setBlock(1, Y + 1, 1, BLOCK.PLANKS);
    w.setBlock(4, Y, 1, BLOCK.PLANKS);
    w.setBlock(4, Y + 1, 1, BLOCK.PLANKS);
    // power: redstone blocks behind both piston columns
    w.setBlock(-1, Y, 1, BLOCK.REDSTONE_BLOCK);
    w.setBlock(-1, Y + 1, 1, BLOCK.REDSTONE_BLOCK);
    w.setBlock(6, Y, 1, BLOCK.REDSTONE_BLOCK);
    w.setBlock(6, Y + 1, 1, BLOCK.REDSTONE_BLOCK);
    tick(w, 6);
    // closed: pistons extended, door blocks meet in the middle (x=2,3)
    expect(pistonExtended(w.getBlockMeta(0, Y, 1))).toBe(true);
    expect(pistonExtended(w.getBlockMeta(5, Y + 1, 1))).toBe(true);
    expect(w.getBlockId(2, Y, 1)).toBe(BLOCK.PLANKS);
    expect(w.getBlockId(2, Y + 1, 1)).toBe(BLOCK.PLANKS);
    expect(w.getBlockId(3, Y, 1)).toBe(BLOCK.PLANKS);
    expect(w.getBlockId(3, Y + 1, 1)).toBe(BLOCK.PLANKS);

    // open: cut power -> pistons retract and pull the doors back
    w.setBlock(-1, Y, 1, BLOCK.AIR);
    w.setBlock(-1, Y + 1, 1, BLOCK.AIR);
    w.setBlock(6, Y, 1, BLOCK.AIR);
    w.setBlock(6, Y + 1, 1, BLOCK.AIR);
    tick(w, 6);
    expect(pistonExtended(w.getBlockMeta(0, Y, 1))).toBe(false);
    expect(w.getBlockId(2, Y, 1)).toBe(BLOCK.AIR);      // doorway open
    expect(w.getBlockId(2, Y + 1, 1)).toBe(BLOCK.AIR);
    expect(w.getBlockId(3, Y, 1)).toBe(BLOCK.AIR);
    expect(w.getBlockId(3, Y + 1, 1)).toBe(BLOCK.AIR);
    expect(w.getBlockId(1, Y, 1)).toBe(BLOCK.PLANKS);   // doors pulled back
    expect(w.getBlockId(4, Y + 1, 1)).toBe(BLOCK.PLANKS);
  });
});

describe('comparator subtraction', () => {
  it('output = back(15) - side(dust level), verified along an output line', () => {
    const w = rsWorld();
    stripAt(w, 20, -2, 16, 0);
    stripAt(w, 20, 0, 0, 1);
    stripAt(w, 20, 0, 0, 2);
    stripAt(w, 20, 0, 0, 3);
    w.setBlock(-1, Y, 0, BLOCK.REDSTONE_BLOCK);           // back = 15
    w.setBlock(0, Y, 0, BLOCK.COMPARATOR, 1 | 4);         // facing east, subtract
    for (let x = 1; x <= 15; x++) w.setBlock(x, Y, 0, BLOCK.REDSTONE_DUST, 0);
    // side chain: redstone block at z=3 -> dust z=2,1 -> side input = 13
    w.setBlock(0, Y, 3, BLOCK.REDSTONE_BLOCK);
    w.setBlock(0, Y, 2, BLOCK.REDSTONE_DUST, 0);
    w.setBlock(0, Y, 1, BLOCK.REDSTONE_DUST, 0);
    tick(w, 4);
    const side = dustPower(w.getBlockMeta(0, Y, 1));
    expect(side).toBe(14); // one hop from the block
    expect(comparatorSignal(w.getBlockMeta(0, Y, 0))).toBe(15 - side); // = 1
    expect(dustPower(w.getBlockMeta(1, Y, 0))).toBe(1);
    expect(dustPower(w.getBlockMeta(2, Y, 0))).toBe(0);

    // shorten the side chain -> side 13... remove one dust: side comes via z=1 only
    w.setBlock(0, Y, 2, BLOCK.AIR);
    tick(w, 4);
    const side2 = dustPower(w.getBlockMeta(0, Y, 1));
    expect(side2).toBe(0); // chain broken -> side 0
    expect(comparatorSignal(w.getBlockMeta(0, Y, 0))).toBe(15);
    expect(dustPower(w.getBlockMeta(15, Y, 0))).toBe(1); // full line lit
  });
});

describe('signal decay and refresh', () => {
  it('15 dust reach zero; a repeater mid-line refreshes to 15', () => {
    const w = rsWorld(3);
    stripAt(w, 20, -2, 30);
    w.setBlock(-1, Y, 0, BLOCK.REDSTONE_BLOCK);
    for (let x = 0; x < 10; x++) w.setBlock(x, Y, 0, BLOCK.REDSTONE_DUST, 0);
    w.setBlock(10, Y, 0, BLOCK.REPEATER, 1); // facing east, delay 1
    for (let x = 11; x <= 26; x++) w.setBlock(x, Y, 0, BLOCK.REDSTONE_DUST, 0);
    tick(w, 2);
    expect(dustPower(w.getBlockMeta(0, Y, 0))).toBe(15);
    expect(dustPower(w.getBlockMeta(9, Y, 0))).toBe(6);   // decayed before repeater
    expect(dustPower(w.getBlockMeta(11, Y, 0))).toBe(15); // refreshed after
    expect(dustPower(w.getBlockMeta(25, Y, 0))).toBe(1);  // 15th dust
    expect(dustPower(w.getBlockMeta(26, Y, 0))).toBe(0);  // 16th: zero
  });
});
