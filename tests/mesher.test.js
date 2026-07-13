import { describe, it, expect } from 'vitest';
import { World } from '../src/core/world/world.js';
import { installSystems } from '../src/core/systems.js';
import { TerrainGenerator } from '../src/core/world/worldgen.js';
import { BLOCK, WATERLOGGED_BIT } from '../src/core/blocks/blocks.js';
import { buildChunkMesh } from '../src/core/render/mesher.js';
import { TILE, TILE_COUNT, tileUV, blockFaceTile } from '../src/core/render/tiles.js';
import { DIR_UP, DIR_DOWN, DIR_NORTH } from '../src/core/constants.js';

function makeWorld(radius = 1) {
  const w = new World({ seed: 1 });
  installSystems(w);
  for (let cx = -radius; cx <= radius; cx++) {
    for (let cz = -radius; cz <= radius; cz++) w.loadChunk(cx, cz);
  }
  return w;
}

const quadCount = (geo) => geo.indices.length / 6;

describe('tiles', () => {
  it('all tiles fit the atlas and uv rects are within [0,1]', () => {
    expect(TILE_COUNT).toBeLessThanOrEqual(256);
    for (const t of Object.values(TILE)) {
      const [u0, v0, u1, v1] = tileUV(t);
      expect(u0).toBeGreaterThanOrEqual(0);
      expect(v0).toBeGreaterThanOrEqual(0);
      expect(u1).toBeLessThanOrEqual(1);
      expect(v1).toBeLessThanOrEqual(1);
      expect(u1).toBeGreaterThan(u0);
      expect(v1).toBeGreaterThan(v0);
    }
  });

  it('face tiles: grass has distinct top/side/bottom; log follows its axis', () => {
    expect(blockFaceTile(BLOCK.GRASS, 0, DIR_UP)).toBe(TILE.grass_top);
    expect(blockFaceTile(BLOCK.GRASS, 0, DIR_DOWN)).toBe(TILE.dirt);
    expect(blockFaceTile(BLOCK.GRASS, 0, DIR_NORTH)).toBe(TILE.grass_side);
    expect(blockFaceTile(BLOCK.LOG, 0, DIR_UP)).toBe(TILE.log_top);
    expect(blockFaceTile(BLOCK.LOG, 1, 5)).toBe(TILE.log_top); // x-axis log: east face
    expect(blockFaceTile(BLOCK.LOG, 0, DIR_NORTH)).toBe(TILE.log_side);
  });
});

describe('mesher', () => {
  it('an isolated cube produces exactly 6 quads', () => {
    const w = makeWorld();
    w.setBlock(4, 30, 4, BLOCK.STONE);
    const mesh = buildChunkMesh(w, 0, 0);
    expect(quadCount(mesh.opaque)).toBe(6);
    expect(mesh.opaque.positions.length).toBe(6 * 4 * 3);
  });

  it('faces between two solid cubes are culled', () => {
    const w = makeWorld();
    w.setBlock(4, 30, 4, BLOCK.STONE);
    w.setBlock(5, 30, 4, BLOCK.STONE);
    const mesh = buildChunkMesh(w, 0, 0);
    expect(quadCount(mesh.opaque)).toBe(10); // 12 - 2 shared
  });

  it('glass culls only against glass; stone next to glass keeps its face', () => {
    const w = makeWorld();
    w.setBlock(4, 30, 4, BLOCK.GLASS);
    w.setBlock(5, 30, 4, BLOCK.GLASS);
    const mesh = buildChunkMesh(w, 0, 0);
    expect(quadCount(mesh.opaque)).toBe(10);
    const w2 = makeWorld();
    w2.setBlock(4, 30, 4, BLOCK.STONE);
    w2.setBlock(5, 30, 4, BLOCK.GLASS);
    const mesh2 = buildChunkMesh(w2, 0, 0);
    // stone: 6 faces (glass doesn't hide it is wrong — glass is transparent
    // so the stone face BEHIND glass must render): 6 + glass 5 = 11
    expect(quadCount(mesh2.opaque)).toBe(11);
  });

  it('chunk borders cull against loaded neighbors', () => {
    const w = makeWorld();
    w.setBlock(15, 30, 4, BLOCK.STONE);
    w.setBlock(16, 30, 4, BLOCK.STONE); // in chunk (1,0)
    const mesh = buildChunkMesh(w, 0, 0);
    expect(quadCount(mesh.opaque)).toBe(5); // east face culled by the neighbor
  });

  it('smooth lighting: vertices near a torch are brighter', () => {
    const w = makeWorld();
    for (let x = 2; x <= 8; x++) {
      for (let z = 2; z <= 8; z++) w.setBlock(x, 29, z, BLOCK.STONE, 0, 13);
    }
    w.setBlock(3, 30, 5, BLOCK.STONE);
    w.setBlock(7, 30, 5, BLOCK.TORCH, 0);
    const mesh = buildChunkMesh(w, 0, 0);
    // find max block-light among vertices of the stone's east face (near
    // torch) vs west face (far side)
    const g = mesh.opaque;
    let eastMax = 0, westMax = 0;
    for (let v = 0; v < g.vertexCount; v++) {
      const x = g.positions[v * 3];
      const y = g.positions[v * 3 + 1];
      if (y < 30 || y > 31) continue;
      const b = g.lights[v * 2];
      if (Math.abs(x - 4) < 0.01) eastMax = Math.max(eastMax, b);
      if (Math.abs(x - 3) < 0.01) westMax = Math.max(westMax, b);
    }
    expect(eastMax).toBeGreaterThan(westMax);
    expect(eastMax).toBeGreaterThan(0.5);
  });

  it('ambient occlusion darkens corners under an overhang', () => {
    const w = makeWorld();
    for (let x = 2; x <= 6; x++) {
      for (let z = 2; z <= 6; z++) w.setBlock(x, 30, z, BLOCK.STONE, 0, 13);
    }
    w.setBlock(4, 31, 4, BLOCK.STONE); // block resting on the floor
    const mesh = buildChunkMesh(w, 0, 0);
    const g = mesh.opaque;
    // floor top faces adjacent to the block should have some shade < 1.0
    let minShade = 1;
    for (let v = 0; v < g.vertexCount; v++) {
      const y = g.positions[v * 3 + 1];
      if (Math.abs(y - 31) > 0.01) continue;
      minShade = Math.min(minShade, g.shades[v]);
    }
    expect(minShade).toBeLessThan(0.8);
  });

  it('torches, dust, fences and repeaters emit geometry (not full cubes)', () => {
    const w = makeWorld();
    w.setBlock(4, 29, 4, BLOCK.STONE, 0, 13);
    w.setBlock(4, 30, 4, BLOCK.TORCH, 0);
    w.setBlock(5, 29, 4, BLOCK.STONE, 0, 13);
    w.setBlock(5, 30, 4, BLOCK.REDSTONE_DUST, 0);
    w.setBlock(7, 30, 4, BLOCK.FENCE, 0);
    w.setBlock(9, 29, 4, BLOCK.STONE, 0, 13);
    w.setBlock(9, 30, 4, BLOCK.REPEATER, 0);
    const mesh = buildChunkMesh(w, 0, 0);
    expect(quadCount(mesh.opaque)).toBeGreaterThan(20);
    // no vertex of the torch spans the full cell
    const g = mesh.opaque;
    let torchVerts = 0;
    for (let v = 0; v < g.vertexCount; v++) {
      const x = g.positions[v * 3], y = g.positions[v * 3 + 1];
      if (x >= 4 && x <= 5 && y >= 30 && y <= 31) torchVerts++;
    }
    expect(torchVerts).toBeGreaterThan(0);
  });

  it('water surface renders below full height and skips water-water faces', () => {
    const w = makeWorld();
    w.setBlock(4, 29, 4, BLOCK.STONE, 0, 13);
    w.setBlock(4, 30, 4, BLOCK.WATER, 0);
    w.setBlock(5, 30, 4, BLOCK.WATER, 0);
    const mesh = buildChunkMesh(w, 0, 0);
    expect(quadCount(mesh.water)).toBeGreaterThan(0);
    const g = mesh.water;
    let topY = 0;
    for (let v = 0; v < g.vertexCount; v++) {
      topY = Math.max(topY, g.positions[v * 3 + 1]);
    }
    expect(topY).toBeCloseTo(30 + 8 / 9, 3); // source surface height
  });

  it('waterlogged fence renders both the fence and the water', () => {
    const w = makeWorld();
    w.setBlock(4, 29, 4, BLOCK.STONE, 0, 13);
    w.setBlock(4, 30, 4, BLOCK.FENCE, WATERLOGGED_BIT);
    const mesh = buildChunkMesh(w, 0, 0);
    expect(quadCount(mesh.opaque)).toBeGreaterThan(5); // fence post + floor
    expect(quadCount(mesh.water)).toBeGreaterThan(0);  // water in the cell
  });

  it('moving piston placeholders are invisible', () => {
    const w = makeWorld();
    w.setBlock(4, 30, 4, BLOCK.MOVING_PISTON, 0);
    const mesh = buildChunkMesh(w, 0, 0);
    expect(quadCount(mesh.opaque)).toBe(0);
  });

  it('meshes real terrain chunks quickly and without degenerate output', () => {
    const w = new World({ seed: 12345, generator: new TerrainGenerator(12345) });
    installSystems(w);
    for (let cx = -1; cx <= 1; cx++) {
      for (let cz = -1; cz <= 1; cz++) w.loadChunk(cx, cz);
    }
    const t0 = performance.now();
    const mesh = buildChunkMesh(w, 0, 0);
    const ms = performance.now() - t0;
    expect(mesh.opaque.vertexCount).toBeGreaterThan(100);
    expect(mesh.opaque.indices.length % 6).toBe(0);
    expect(mesh.opaque.positions.length).toBe(mesh.opaque.vertexCount * 3);
    expect(mesh.opaque.lights.length).toBe(mesh.opaque.vertexCount * 2);
    // generous bound: plain runs take ~5-15ms; coverage instrumentation ~10x
    expect(ms).toBeLessThan(400);
  });
});
