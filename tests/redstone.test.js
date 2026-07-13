import { describe, it, expect } from 'vitest';
import { World } from '../src/core/world/world.js';
import { installSystems } from '../src/core/systems.js';
import {
  BLOCK, dustPower, rsTorchLit, rsTorchBurned, repeaterPowered, repeaterLocked,
  comparatorSignal, lampLit, pistonExtended, buttonPowered, plateActive
} from '../src/core/blocks/blocks.js';
import { getStrongPower, getWeakPower, isMechanismPowered, dustShape } from '../src/core/redstone/engine.js';
import { useBlock } from '../src/core/interact/placement.js';
import { CH_BLOCK } from '../src/core/light/lightEngine.js';

export function rsWorld(radius = 2) {
  const w = new World({ seed: 1 });
  installSystems(w);
  for (let cx = -radius; cx <= radius; cx++) {
    for (let cz = -radius; cz <= radius; cz++) w.loadChunk(cx, cz);
  }
  return w;
}

export function floorAt(w, y, r = 12) {
  for (let x = -r; x <= r; x++) {
    for (let z = -r; z <= r; z++) w.setBlock(x, y, z, BLOCK.STONE, 0, 13);
  }
}

/** thin stone strip along x — faster than a full floor */
export function stripAt(w, y, x0, x1, z = 0) {
  for (let x = x0; x <= x1; x++) w.setBlock(x, y, z, BLOCK.STONE, 0, 13);
}

const tick = (w, n = 1) => { for (let i = 0; i < n; i++) w.tick(); };
const Y = 21; // component layer above the test floor at y=20

describe('redstone dust', () => {
  it('redstone block feeds dust; 1 signal lost per block; 15 blocks reach zero', () => {
    const w = rsWorld();
    stripAt(w, 20, -1, 18);
    for (let x = 1; x <= 16; x++) w.setBlock(x, Y, 0, BLOCK.REDSTONE_DUST, 0);
    w.setBlock(0, Y, 0, BLOCK.REDSTONE_BLOCK);
    expect(dustPower(w.getBlockMeta(1, Y, 0))).toBe(15);
    expect(dustPower(w.getBlockMeta(5, Y, 0))).toBe(11);
    expect(dustPower(w.getBlockMeta(15, Y, 0))).toBe(1);
    expect(dustPower(w.getBlockMeta(16, Y, 0))).toBe(0); // 15 blocks -> gone
  });

  it('removing the source drains the whole line', () => {
    const w = rsWorld();
    floorAt(w, 20);
    w.setBlock(0, Y, 0, BLOCK.REDSTONE_BLOCK);
    for (let x = 1; x <= 8; x++) w.setBlock(x, Y, 0, BLOCK.REDSTONE_DUST, 0);
    w.setBlock(0, Y, 0, BLOCK.AIR);
    for (let x = 1; x <= 8; x++) expect(dustPower(w.getBlockMeta(x, Y, 0))).toBe(0);
  });

  it('dust climbs slopes; an opaque block cuts the climb but glass does not', () => {
    const w = rsWorld();
    floorAt(w, 20);
    w.setBlock(2, Y, 0, BLOCK.STONE); // step up
    w.setBlock(2, Y + 1, 0, BLOCK.REDSTONE_DUST, 0);
    w.setBlock(1, Y, 0, BLOCK.REDSTONE_DUST, 0);
    w.setBlock(0, Y, 0, BLOCK.REDSTONE_BLOCK);
    expect(dustPower(w.getBlockMeta(1, Y, 0))).toBe(15);
    expect(dustPower(w.getBlockMeta(2, Y + 1, 0))).toBe(14); // 1 hop up the slope

    w.setBlock(1, Y + 1, 0, BLOCK.STONE); // opaque cut above the lower dust
    expect(dustPower(w.getBlockMeta(2, Y + 1, 0))).toBe(0);
    w.setBlock(1, Y + 1, 0, BLOCK.GLASS); // glass does not cut
    expect(dustPower(w.getBlockMeta(2, Y + 1, 0))).toBe(14);
  });

  it('dust shape: isolated = cross, one neighbor = line, corners bend', () => {
    const w = rsWorld();
    floorAt(w, 20);
    w.setBlock(0, Y, 0, BLOCK.REDSTONE_DUST, 0);
    expect(dustShape(w, 0, Y, 0).cross).toBe(true);
    w.setBlock(1, Y, 0, BLOCK.REDSTONE_DUST, 0);
    const s = dustShape(w, 0, Y, 0);
    expect(s.cross).toBe(false);
    expect(s.conn[1]).toBeTruthy(); // east
    expect(s.conn[3]).toBeTruthy(); // and the opposite (line rendering)
    expect(s.conn[0]).toBeFalsy();
  });

  it('strong vs weak power: dust-powered blocks do not feed other dust', () => {
    const w = rsWorld();
    floorAt(w, 20);
    // dust -> block: block is weakly powered
    w.setBlock(0, Y, 0, BLOCK.REDSTONE_BLOCK);
    w.setBlock(1, Y, 0, BLOCK.REDSTONE_DUST, 0);
    w.setBlock(2, Y, 0, BLOCK.STONE);
    w.setBlock(3, Y, 0, BLOCK.REDSTONE_DUST, 0);
    expect(getWeakPower(w, 2, Y, 0)).toBeGreaterThan(0);
    expect(getStrongPower(w, 2, Y, 0)).toBe(0);
    // the dust behind the weakly powered block stays dark (classic rule)
    expect(dustPower(w.getBlockMeta(3, Y, 0))).toBe(0);
    // but a mechanism next to the weakly powered block activates
    expect(isMechanismPowered(w, 2, Y + 1, 0)).toBe(true);
  });
});

describe('redstone torch', () => {
  it('acts as an inverter with 1 redstone tick delay', () => {
    const w = rsWorld();
    floorAt(w, 20);
    w.setBlock(0, Y, 0, BLOCK.STONE);
    w.setBlock(0, Y + 1, 0, BLOCK.REDSTONE_TORCH, 8); // floor torch on the stone, lit
    tick(w, 2);
    expect(rsTorchLit(w.getBlockMeta(0, Y + 1, 0))).toBe(true);

    // power the stone with a lever on its side
    w.setBlock(1, Y, 0, BLOCK.LEVER, 4); // attached west -> support is the stone
    useBlock(w, 1, Y, 0); // flip on
    expect(rsTorchLit(w.getBlockMeta(0, Y + 1, 0))).toBe(true); // not yet (1rt delay)
    tick(w, 2);
    expect(rsTorchLit(w.getBlockMeta(0, Y + 1, 0))).toBe(false); // inverted

    useBlock(w, 1, Y, 0); // off
    tick(w, 2);
    expect(rsTorchLit(w.getBlockMeta(0, Y + 1, 0))).toBe(true);
  });

  it('strongly powers the block above: dust on that block lights up', () => {
    const w = rsWorld();
    floorAt(w, 20);
    w.setBlock(0, Y, 0, BLOCK.STONE);
    w.setBlock(1, Y, 0, BLOCK.REDSTONE_TORCH, 4 | 8); // lit wall torch, east side
    w.setBlock(1, Y + 1, 0, BLOCK.STONE);          // block above the torch
    w.setBlock(1, Y + 2, 0, BLOCK.REDSTONE_DUST, 0);
    tick(w, 2);
    expect(getStrongPower(w, 1, Y + 1, 0)).toBe(15);
    expect(dustPower(w.getBlockMeta(1, Y + 2, 0))).toBe(15);
  });

  it('emits light level 7 while lit', () => {
    const w = rsWorld();
    floorAt(w, 20);
    w.setBlock(0, Y, 0, BLOCK.STONE);
    w.setBlock(0, Y + 1, 0, BLOCK.REDSTONE_TORCH, 8);
    expect(w.light.getLight(CH_BLOCK, 0, Y + 1, 0)).toBe(7);
  });

  it('burns out after >8 toggles in 60 ticks, then relights after cooldown', () => {
    const w = rsWorld();
    floorAt(w, 20);
    w.setBlock(0, Y, 0, BLOCK.STONE);
    w.setBlock(0, Y + 1, 0, BLOCK.REDSTONE_TORCH, 8);
    w.setBlock(1, Y, 0, BLOCK.LEVER, 4);
    // hammer the lever every 2 ticks -> torch toggles every 2 ticks
    for (let i = 0; i < 24; i++) {
      useBlock(w, 1, Y, 0);
      tick(w, 2);
    }
    expect(rsTorchBurned(w.getBlockMeta(0, Y + 1, 0))).toBe(true);
    expect(rsTorchLit(w.getBlockMeta(0, Y + 1, 0))).toBe(false);
    // leave the lever OFF and wait for the relight tick
    if (w.getBlockMeta(1, Y, 0) & 8) useBlock(w, 1, Y, 0);
    tick(w, 170);
    expect(rsTorchBurned(w.getBlockMeta(0, Y + 1, 0))).toBe(false);
    tick(w, 4);
    expect(rsTorchLit(w.getBlockMeta(0, Y + 1, 0))).toBe(true);
  });
});

describe('repeater', () => {
  function repeaterRig(delayIdx = 0) {
    const w = rsWorld();
    floorAt(w, 20);
    // lever -> dust -> repeater(facing east) -> dust -> probe
    w.setBlock(-2, Y, 0, BLOCK.STONE);
    w.setBlock(-2, Y + 1, 0, BLOCK.LEVER, 0);
    w.setBlock(-1, Y, 0, BLOCK.REDSTONE_DUST, 0);
    // wait: lever on top of stone at (-2,Y+1); dust must be at floor level Y
    w.setBlock(0, Y, 0, BLOCK.REPEATER, 1 | (delayIdx << 2)); // facing east
    w.setBlock(1, Y, 0, BLOCK.REDSTONE_DUST, 0);
    return w;
  }

  it('passes signal with configured delay and refreshes to 15', () => {
    for (const delay of [1, 2, 3, 4]) {
      const w = rsWorld();
      stripAt(w, 20, -2, 13);
      w.setBlock(-1, Y, 0, BLOCK.REDSTONE_BLOCK);
      for (let x = 0; x <= 9; x++) w.setBlock(x, Y, 0, BLOCK.REDSTONE_DUST, 0);
      w.setBlock(10, Y, 0, BLOCK.REPEATER, 1 | ((delay - 1) << 2));
      w.setBlock(11, Y, 0, BLOCK.REDSTONE_DUST, 0);
      expect(dustPower(w.getBlockMeta(9, Y, 0))).toBe(6); // decayed input
      expect(dustPower(w.getBlockMeta(11, Y, 0))).toBe(0); // not yet
      tick(w, delay * 2 - 1);
      expect(dustPower(w.getBlockMeta(11, Y, 0))).toBe(0); // still waiting
      tick(w, 1);
      expect(repeaterPowered(w.getBlockMeta(10, Y, 0))).toBe(true);
      expect(dustPower(w.getBlockMeta(11, Y, 0))).toBe(15); // refreshed!
    }
  });

  it('turn-off is also delayed; short pulses pass through', () => {
    const w = rsWorld();
    floorAt(w, 20);
    w.setBlock(0, Y, 0, BLOCK.REPEATER, 1 | (3 << 2)); // facing east, delay 4
    w.setBlock(1, Y, 0, BLOCK.REDSTONE_DUST, 0);
    // 2-tick input pulse from a redstone block
    w.setBlock(-1, Y, 0, BLOCK.REDSTONE_BLOCK);
    tick(w, 2);
    w.setBlock(-1, Y, 0, BLOCK.AIR);
    // rise arrives at t=8, fall at t=10
    tick(w, 5); // t=7
    expect(repeaterPowered(w.getBlockMeta(0, Y, 0))).toBe(false);
    tick(w, 1); // t=8
    expect(repeaterPowered(w.getBlockMeta(0, Y, 0))).toBe(true);
    expect(dustPower(w.getBlockMeta(1, Y, 0))).toBe(15);
    tick(w, 2); // t=10
    expect(repeaterPowered(w.getBlockMeta(0, Y, 0))).toBe(false);
    expect(dustPower(w.getBlockMeta(1, Y, 0))).toBe(0);
  });

  it('locks when a powered repeater feeds its side, holding output', () => {
    const w = rsWorld();
    floorAt(w, 20);
    // main line: block -> repeater(east) -> dust
    w.setBlock(-1, Y, 0, BLOCK.REDSTONE_BLOCK);
    w.setBlock(0, Y, 0, BLOCK.REPEATER, 1);
    w.setBlock(1, Y, 0, BLOCK.REDSTONE_DUST, 0);
    tick(w, 2);
    expect(dustPower(w.getBlockMeta(1, Y, 0))).toBe(15);
    // locking repeater pointing north into the main one from the south
    w.setBlock(0, Y, 2, BLOCK.REDSTONE_BLOCK);
    w.setBlock(0, Y, 1, BLOCK.REPEATER, 0); // facing north -> into (0,Y,0)
    tick(w, 2);
    expect(repeaterLocked(w.getBlockMeta(0, Y, 0))).toBe(true);
    // input removed while locked: output must hold
    w.setBlock(-1, Y, 0, BLOCK.AIR);
    tick(w, 6);
    expect(repeaterPowered(w.getBlockMeta(0, Y, 0))).toBe(true);
    expect(dustPower(w.getBlockMeta(1, Y, 0))).toBe(15);
    // unlock: output now drops after its delay
    w.setBlock(0, Y, 2, BLOCK.AIR);
    tick(w, 4);
    expect(repeaterLocked(w.getBlockMeta(0, Y, 0))).toBe(false);
    expect(repeaterPowered(w.getBlockMeta(0, Y, 0))).toBe(false);
    expect(dustPower(w.getBlockMeta(1, Y, 0))).toBe(0);
  });
});

describe('comparator', () => {
  it('compare mode: output = back if back >= side else 0', () => {
    const w = rsWorld();
    floorAt(w, 20);
    // back: redstone block west; side: dust line from the south
    w.setBlock(-1, Y, 0, BLOCK.REDSTONE_BLOCK);
    w.setBlock(0, Y, 0, BLOCK.COMPARATOR, 1); // facing east, compare
    w.setBlock(1, Y, 0, BLOCK.REDSTONE_DUST, 0);
    tick(w, 2);
    expect(comparatorSignal(w.getBlockMeta(0, Y, 0))).toBe(15);
    expect(dustPower(w.getBlockMeta(1, Y, 0))).toBe(15);
    // side signal 15 still lets 15 through (back >= side)
    w.setBlock(0, Y, 1, BLOCK.REDSTONE_BLOCK); // side neighbor: doesn't feed sides...
    // redstone block DOES feed comparator sides
    tick(w, 2);
    expect(comparatorSignal(w.getBlockMeta(0, Y, 0))).toBe(15);
    // weaken the back to 10 via a dust hop: block one further + dust
    w.setBlock(-1, Y, 0, BLOCK.AIR);
    for (let i = 0; i < 6; i++) w.setBlock(-1 - i, Y, 0, BLOCK.REDSTONE_DUST, 0);
    w.setBlock(-7, Y, 0, BLOCK.REDSTONE_BLOCK);
    tick(w, 2);
    // dust at (-1) has 15-5=10 < side 15 -> comparator cuts off
    expect(dustPower(w.getBlockMeta(-1, Y, 0))).toBe(10);
    expect(comparatorSignal(w.getBlockMeta(0, Y, 0))).toBe(0);
  });

  it('subtract mode: output = back - side', () => {
    const w = rsWorld();
    floorAt(w, 20);
    w.setBlock(-1, Y, 0, BLOCK.REDSTONE_BLOCK); // back 15
    w.setBlock(0, Y, 0, BLOCK.COMPARATOR, 1 | 4); // facing east, subtract
    for (let x = 1; x <= 14; x++) w.setBlock(x, Y, 0, BLOCK.REDSTONE_DUST, 0);
    // side: dust with power 10 pointing in from the south
    w.setBlock(0, Y, 5, BLOCK.REDSTONE_BLOCK);
    for (let z = 4; z >= 1; z--) w.setBlock(0, Y, z, BLOCK.REDSTONE_DUST, 0);
    tick(w, 4);
    expect(dustPower(w.getBlockMeta(0, Y, 1))).toBe(12); // 15-3 hops... wait: z=4,3,2,1 -> 15-1=14 at z4
    // side input at z=1 next to comparator: 15 - 4 = 11
    const side = dustPower(w.getBlockMeta(0, Y, 1));
    expect(comparatorSignal(w.getBlockMeta(0, Y, 0))).toBe(15 - side);
    // output length on the line: 15-side dust cells lit
    expect(dustPower(w.getBlockMeta(1, Y, 0))).toBe(15 - side);
  });

  it('reads chest fullness, also through one solid block', () => {
    const w = rsWorld();
    floorAt(w, 20);
    w.setBlock(-1, Y, 0, BLOCK.CHEST, 0);
    w.setBlock(0, Y, 0, BLOCK.COMPARATOR, 1);
    w.setBlock(1, Y, 0, BLOCK.REDSTONE_DUST, 0);
    tick(w, 2);
    expect(comparatorSignal(w.getBlockMeta(0, Y, 0))).toBe(0); // empty chest

    const inv = w.getBlockEntity(-1, Y, 0).inv;
    inv.setSlot(0, BLOCK.STONE, 64); // 1 full stack of 27 slots
    tick(w, 2);
    // signal = floor(1 + (1/27)*14) = floor(1.518) = 1
    expect(comparatorSignal(w.getBlockMeta(0, Y, 0))).toBe(1);

    for (let i = 0; i < 27; i++) inv.setSlot(i, BLOCK.STONE, 64);
    tick(w, 2);
    expect(comparatorSignal(w.getBlockMeta(0, Y, 0))).toBe(15); // full chest
    expect(dustPower(w.getBlockMeta(1, Y, 0))).toBe(15);

    // read through one solid block
    const w2 = rsWorld();
    floorAt(w2, 20);
    w2.setBlock(-2, Y, 0, BLOCK.CHEST, 0);
    w2.setBlock(-1, Y, 0, BLOCK.STONE);
    w2.setBlock(0, Y, 0, BLOCK.COMPARATOR, 1);
    w2.getBlockEntity(-2, Y, 0).inv.setSlot(0, BLOCK.STONE, 64);
    w2.enqueueUpdate(0, Y, 0);
    w2.flushUpdates();
    tick(w2, 2);
    expect(comparatorSignal(w2.getBlockMeta(0, Y, 0))).toBe(1);
  });
});

describe('lamp, button, pressure plate', () => {
  it('lamp lights instantly, turns off after 4 ticks, and emits light 15', () => {
    const w = rsWorld();
    floorAt(w, 20);
    w.setBlock(0, Y, 0, BLOCK.REDSTONE_LAMP, 0);
    w.setBlock(1, Y, 0, BLOCK.LEVER, 5); // attached to lamp's east face... lever attach dir=east means support at +x
    // simpler: lever on the floor next to the lamp powers it? lever powers adjacent components
    w.setBlock(1, Y, 0, BLOCK.AIR);
    w.setBlock(1, Y, 0, BLOCK.LEVER, 0); // floor lever next to lamp
    useBlock(w, 1, Y, 0);
    expect(lampLit(w.getBlockMeta(0, Y, 0))).toBe(true);
    expect(w.light.getLight(CH_BLOCK, 0, Y + 1, 0)).toBe(14); // level 15 source
    useBlock(w, 1, Y, 0); // off
    expect(lampLit(w.getBlockMeta(0, Y, 0))).toBe(true); // 4-tick delay
    tick(w, 4);
    expect(lampLit(w.getBlockMeta(0, Y, 0))).toBe(false);
    expect(w.light.getLight(CH_BLOCK, 0, Y + 1, 0)).toBe(0);
  });

  it('button releases by itself after its duration', () => {
    const w = rsWorld();
    floorAt(w, 20);
    w.setBlock(0, Y, 0, BLOCK.STONE);
    w.setBlock(0, Y + 1, 0, BLOCK.BUTTON, 0); // stone button on the floor block? attach 0=down
    useBlock(w, 0, Y + 1, 0);
    expect(buttonPowered(w.getBlockMeta(0, Y + 1, 0))).toBe(true);
    tick(w, 19);
    expect(buttonPowered(w.getBlockMeta(0, Y + 1, 0))).toBe(true);
    tick(w, 1);
    expect(buttonPowered(w.getBlockMeta(0, Y + 1, 0))).toBe(false);
  });

  it('pressure plate activates under an entity and releases 20 ticks after it leaves', () => {
    const w = rsWorld();
    floorAt(w, 20);
    w.setBlock(0, Y, 0, BLOCK.PRESSURE_PLATE, 0);
    w.setBlock(1, Y, 0, BLOCK.REDSTONE_DUST, 0);
    let box = [0.2, Y, 0.2, 0.8, Y + 1.8, 0.8]; // standing on the plate
    w.entities.push({ getAABB: () => box });
    tick(w, 1);
    expect(plateActive(w.getBlockMeta(0, Y, 0))).toBe(true);
    expect(dustPower(w.getBlockMeta(1, Y, 0))).toBe(15);
    // walk away
    box = [10.2, Y, 10.2, 10.8, Y + 1.8, 10.8];
    tick(w, 25);
    expect(plateActive(w.getBlockMeta(0, Y, 0))).toBe(false);
    expect(dustPower(w.getBlockMeta(1, Y, 0))).toBe(0);
  });
});

describe('pistons', () => {
  it('extends when powered: head appears, block is pushed', () => {
    const w = rsWorld();
    floorAt(w, 20);
    w.setBlock(0, Y, 0, BLOCK.PISTON, 5); // facing east
    w.setBlock(1, Y, 0, BLOCK.PLANKS);
    w.setBlock(-1, Y, 0, BLOCK.REDSTONE_BLOCK);
    tick(w, 4);
    expect(pistonExtended(w.getBlockMeta(0, Y, 0))).toBe(true);
    expect(w.getBlockId(1, Y, 0)).toBe(BLOCK.PISTON_HEAD);
    expect(w.getBlockId(2, Y, 0)).toBe(BLOCK.PLANKS); // pushed one cell
  });

  it('retracts when unpowered; sticky pulls the block back', () => {
    const w = rsWorld();
    floorAt(w, 20);
    w.setBlock(0, Y, 0, BLOCK.STICKY_PISTON, 5);
    w.setBlock(1, Y, 0, BLOCK.PLANKS);
    w.setBlock(-1, Y, 0, BLOCK.REDSTONE_BLOCK);
    tick(w, 5);
    expect(w.getBlockId(2, Y, 0)).toBe(BLOCK.PLANKS);
    w.setBlock(-1, Y, 0, BLOCK.AIR);
    tick(w, 5);
    expect(pistonExtended(w.getBlockMeta(0, Y, 0))).toBe(false);
    expect(w.getBlockId(1, Y, 0)).toBe(BLOCK.PLANKS); // pulled back
    expect(w.getBlockId(2, Y, 0)).toBe(BLOCK.AIR);
  });

  it('regular piston leaves the block behind on retract', () => {
    const w = rsWorld();
    floorAt(w, 20);
    w.setBlock(0, Y, 0, BLOCK.PISTON, 5);
    w.setBlock(1, Y, 0, BLOCK.PLANKS);
    w.setBlock(-1, Y, 0, BLOCK.REDSTONE_BLOCK);
    tick(w, 5);
    w.setBlock(-1, Y, 0, BLOCK.AIR);
    tick(w, 5);
    expect(w.getBlockId(1, Y, 0)).toBe(BLOCK.AIR); // head retracted
    expect(w.getBlockId(2, Y, 0)).toBe(BLOCK.PLANKS); // stays put
  });

  it('pushes at most 12 blocks; obsidian and extended pistons block pushes', () => {
    // pistons and planks need no support: skip the floor for speed
    const w = rsWorld();
    w.setBlock(0, Y, 0, BLOCK.PISTON, 5);
    for (let x = 1; x <= 12; x++) w.setBlock(x, Y, 0, BLOCK.PLANKS);
    w.setBlock(-1, Y, 0, BLOCK.REDSTONE_BLOCK);
    tick(w, 5);
    expect(pistonExtended(w.getBlockMeta(0, Y, 0))).toBe(true); // 12 ok

    const w2 = rsWorld();
    w2.setBlock(0, Y, 0, BLOCK.PISTON, 5);
    for (let x = 1; x <= 13; x++) w2.setBlock(x, Y, 0, BLOCK.PLANKS);
    w2.setBlock(-1, Y, 0, BLOCK.REDSTONE_BLOCK);
    tick(w2, 5);
    expect(pistonExtended(w2.getBlockMeta(0, Y, 0))).toBe(false); // 13 = too many

    const w3 = rsWorld();
    w3.setBlock(0, Y, 0, BLOCK.PISTON, 5);
    w3.setBlock(1, Y, 0, BLOCK.OBSIDIAN);
    w3.setBlock(-1, Y, 0, BLOCK.REDSTONE_BLOCK);
    tick(w3, 5);
    expect(pistonExtended(w3.getBlockMeta(0, Y, 0))).toBe(false);
  });

  it('pushing destroys torches in the way; entities get shoved', () => {
    const w = rsWorld();
    floorAt(w, 20);
    w.setBlock(0, Y, 0, BLOCK.PISTON, 5);
    w.setBlock(1, Y, 0, BLOCK.PLANKS);
    w.setBlock(2, Y, 0, BLOCK.TORCH, 0);
    let pos = { x: 1.5, y: Y, z: 0.5 };
    const moves = [];
    w.entities.push({
      getAABB: () => [pos.x - 0.3, pos.y, pos.z - 0.3, pos.x + 0.3, pos.y + 1.8, pos.z + 0.3],
      nudge: (dx, dy, dz) => { moves.push([dx, dy, dz]); pos.x += dx; pos.y += dy; pos.z += dz; }
    });
    w.setBlock(-1, Y, 0, BLOCK.REDSTONE_BLOCK);
    tick(w, 5);
    expect(w.getBlockId(2, Y, 0)).toBe(BLOCK.PLANKS); // torch popped, plank moved in
    expect(moves.length).toBeGreaterThan(0);
    expect(pos.x).toBeGreaterThan(2); // pushed east out of the swept cells
  });

  it('MOVING placeholder is solid during the animation', () => {
    const w = rsWorld();
    floorAt(w, 20);
    w.setBlock(0, Y, 0, BLOCK.PISTON, 5);
    w.setBlock(1, Y, 0, BLOCK.PLANKS);
    w.setBlock(-1, Y, 0, BLOCK.REDSTONE_BLOCK);
    tick(w, 1); // mid-animation
    expect(w.getBlockId(2, Y, 0)).toBe(BLOCK.MOVING_PISTON);
    expect(w.movingBlocks.size).toBeGreaterThan(0);
    tick(w, 4);
    expect(w.movingBlocks.size).toBe(0);
  });
});
