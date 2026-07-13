/**
 * Chunk mesher: block data -> geometry arrays (positions/uvs/light/shade/
 * tint/indices), independent of three.js so it can be unit tested.
 *
 * - Full cubes get per-vertex smooth lighting + ambient occlusion: each face
 *   corner averages the light of the 4 cells touching it on the face's side;
 *   corner occupancy darkens it (classic voxel AO with the flipped-quad fix).
 * - Non-cube blocks (torches, dust, fences, pistons, doors...) are built
 *   from their shape boxes or bespoke quads with flat lighting.
 * - Two passes: `opaque` (opaque + alpha-cutout: leaves, glass, plants) and
 *   `water` (translucent, variable surface height, waterlogged cells too).
 */
import {
  BLOCK, blockDefs, IS_OPAQUE, IS_FULL_CUBE, isWaterlogged, fluidHeight,
  collisionBoxes, torchAttach, rsTorchLit, dustPower, repeaterFacing,
  repeaterDelay, repeaterPowered, comparatorFacing, comparatorSubtract,
  comparatorSignal, leverAttach, leverOn, buttonAttach, buttonPowered,
  plateActive, pistonFacing, waterLevel, outlineBoxes
} from '../blocks/blocks.js';
import { CHUNK_SIZE, WORLD_HEIGHT, DIRS, DIR_DOWN, DIR_UP, HFACING_DIRS, OPPOSITE } from '../constants.js';
import { TILE, TINT, blockFaceTile, blockFaceTint, tileUV } from './tiles.js';
import { CH_BLOCK, CH_SKY } from '../light/lightEngine.js';
import { dustShape } from '../redstone/engine.js';

const AO_FACTOR = [1.0, 0.86, 0.72, 0.6];
const FACE_SHADE = [0.55, 1.0, 0.8, 0.8, 0.65, 0.65]; // by DIRS index
const TINT_RGB = {
  [TINT.NONE]: [1, 1, 1],
  [TINT.GRASS]: [0.55, 0.85, 0.38],
  [TINT.FOLIAGE]: [0.42, 0.74, 0.31]
};

/**
 * Cube face corner tables. For each DIRS direction: the 4 CCW-from-outside
 * corners (unit cube coords) and the in-face axes (u,v) used for AO/light.
 */
const FACES = [
  { // 0 down (-y)
    corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]],
    u: [1, 0, 0], v: [0, 0, 1]
  },
  { // 1 up (+y)
    corners: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]],
    u: [1, 0, 0], v: [0, 0, -1]
  },
  { // 2 north (-z)
    corners: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]],
    u: [-1, 0, 0], v: [0, 1, 0]
  },
  { // 3 south (+z)
    corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
    u: [1, 0, 0], v: [0, 1, 0]
  },
  { // 4 west (-x)
    corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]],
    u: [0, 0, 1], v: [0, 1, 0]
  },
  { // 5 east (+x)
    corners: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]],
    u: [0, 0, -1], v: [0, 1, 0]
  }
];

class GeoBuilder {
  constructor() {
    this.positions = [];
    this.uvs = [];
    this.lights = []; // 2 per vertex: block, sky (0..1)
    this.shades = []; // 1 per vertex
    this.tints = [];  // 3 per vertex
    this.indices = [];
    this.vertexCount = 0;
  }

  /**
   * corners: 4x[x,y,z]; uv: 4x[u,v]; light: 4x[b,s]; shade: 4 floats;
   * tint: [r,g,b]; flip: use the other diagonal (AO anisotropy fix)
   */
  quad(corners, uv, light, shade, tint, flip = false) {
    const base = this.vertexCount;
    for (let i = 0; i < 4; i++) {
      this.positions.push(corners[i][0], corners[i][1], corners[i][2]);
      this.uvs.push(uv[i][0], uv[i][1]);
      this.lights.push(light[i][0], light[i][1]);
      this.shades.push(shade[i]);
      this.tints.push(tint[0], tint[1], tint[2]);
    }
    if (flip) this.indices.push(base + 1, base + 2, base + 3, base + 1, base + 3, base);
    else this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    this.vertexCount += 4;
  }

  build() {
    return {
      positions: new Float32Array(this.positions),
      uvs: new Float32Array(this.uvs),
      lights: new Float32Array(this.lights),
      shades: new Float32Array(this.shades),
      tints: new Float32Array(this.tints),
      indices: new Uint32Array(this.indices),
      vertexCount: this.vertexCount
    };
  }
}

export function buildChunkMesh(world, cx, cz) {
  const opaque = new GeoBuilder();
  const water = new GeoBuilder();
  const baseX = cx * CHUNK_SIZE, baseZ = cz * CHUNK_SIZE;
  const chunk = world.getChunk(cx, cz);
  if (!chunk) return null;

  const ctx = {
    world, opaque, water,
    lightAt(x, y, z) {
      return [
        world.light.getLight(CH_BLOCK, x, y, z) / 15,
        world.light.getLight(CH_SKY, x, y, z) / 15
      ];
    },
    opaqueAt(x, y, z) {
      if (y < 0 || y >= WORLD_HEIGHT) return false;
      return IS_OPAQUE[world.getBlockId(x, y, z)] === 1;
    }
  };

  for (let y = 0; y < WORLD_HEIGHT; y++) {
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const id = chunk.getId(lx, y, lz);
        if (id === BLOCK.AIR) continue;
        const meta = chunk.getMeta(lx, y, lz);
        const x = baseX + lx, z = baseZ + lz;
        emitBlock(ctx, x, y, z, id, meta);
        if (id === BLOCK.WATER) {
          emitWater(ctx, x, y, z, meta);
        } else if (isWaterlogged(meta)) {
          emitWater(ctx, x, y, z, 0);
        }
      }
    }
  }
  return { opaque: opaque.build(), water: water.build() };
}

function emitBlock(ctx, x, y, z, id, meta) {
  switch (id) {
    case BLOCK.WATER:
    case BLOCK.MOVING_PISTON:
      return; // water pass / invisible placeholder
    case BLOCK.TALL_GRASS:
    case BLOCK.POPPY:
    case BLOCK.DANDELION:
    case BLOCK.DEAD_BUSH:
    case BLOCK.SUGAR_CANE:
      return emitCross(ctx, x, y, z, id, meta);
    case BLOCK.TORCH:
      return emitTorch(ctx, x, y, z, meta, TILE.torch);
    case BLOCK.REDSTONE_TORCH:
      return emitTorch(ctx, x, y, z, meta, rsTorchLit(meta) ? TILE.rs_torch_on : TILE.rs_torch_off);
    case BLOCK.REDSTONE_DUST:
      return emitDust(ctx, x, y, z, meta);
    case BLOCK.REPEATER:
    case BLOCK.COMPARATOR:
      return emitDiode(ctx, x, y, z, id, meta);
    case BLOCK.LEVER:
      return emitLever(ctx, x, y, z, meta);
    case BLOCK.BUTTON:
      return emitBoxesModel(ctx, x, y, z, id, meta, outlineBoxes(id, meta, ctx.world.getBlockFn, x, y, z), () => TILE.stone);
    case BLOCK.PRESSURE_PLATE:
      return emitBoxesModel(ctx, x, y, z, id, meta,
        [[1 / 16, 0, 1 / 16, 15 / 16, plateActive(meta) ? 0.5 / 16 : 1 / 16, 15 / 16]],
        () => (meta & 2) ? TILE.planks : TILE.stone);
    default: {
      if (IS_FULL_CUBE[id]) return emitCube(ctx, x, y, z, id, meta);
      // everything else renders from its shape boxes
      const boxes = collisionBoxes(id, meta, ctx.world.getBlockFn, x, y, z) ||
        outlineBoxes(id, meta, ctx.world.getBlockFn, x, y, z);
      if (!boxes) return;
      return emitBoxesModel(ctx, x, y, z, id, meta, boxes,
        (dir) => blockFaceTile(id, meta, dir));
    }
  }
}

// ---------------------------------------------------------------------------
// full cubes with smooth lighting + AO
// ---------------------------------------------------------------------------

function cullCubeFace(ctx, x, y, z, id, dir) {
  const nx = x + DIRS[dir][0], ny = y + DIRS[dir][1], nz = z + DIRS[dir][2];
  if (ny < 0) return true;
  if (ny >= WORLD_HEIGHT) return false;
  const nid = ctx.world.getBlockId(nx, ny, nz);
  if (IS_OPAQUE[nid]) return true;
  if (id === BLOCK.GLASS && nid === BLOCK.GLASS) return true; // same-type cull
  return false; // leaves stay fancy (no neighbor culling)
}

function emitCube(ctx, x, y, z, id, meta) {
  for (let dir = 0; dir < 6; dir++) {
    if (cullCubeFace(ctx, x, y, z, id, dir)) continue;
    const face = FACES[dir];
    const tile = blockFaceTile(id, meta, dir);
    const [u0, v0, u1, v1] = tileUV(tile);
    const tint = TINT_RGB[blockFaceTint(id, meta, dir)];
    const sx = x + DIRS[dir][0], sy = y + DIRS[dir][1], sz = z + DIRS[dir][2];

    const corners = [];
    const uvs = [];
    const lights = [];
    const shades = [];
    const aos = [];
    for (let i = 0; i < 4; i++) {
      const c = face.corners[i];
      corners.push([x + c[0], y + c[1], z + c[2]]);
      // uv from position within the face
      const fu = c[0] * face.u[0] + c[1] * face.u[1] + c[2] * face.u[2];
      const fv = c[0] * face.v[0] + c[1] * face.v[1] + c[2] * face.v[2];
      // normalize projections (they may be negative axis)
      const pu = face.u[0] < 0 || face.u[1] < 0 || face.u[2] < 0 ? 1 + fu : fu;
      const pv = face.v[0] < 0 || face.v[1] < 0 || face.v[2] < 0 ? 1 + fv : fv;
      uvs.push([u0 + (u1 - u0) * pu, v0 + (v1 - v0) * pv]);

      // smooth light: this corner touches 4 cells on the face's outside
      const su = cornerSign(c, face.u);
      const sv = cornerSign(c, face.v);
      const cells = [
        [sx, sy, sz],
        [sx + face.u[0] * su, sy + face.u[1] * su, sz + face.u[2] * su],
        [sx + face.v[0] * sv, sy + face.v[1] * sv, sz + face.v[2] * sv],
        [sx + face.u[0] * su + face.v[0] * sv, sy + face.u[1] * su + face.v[1] * sv, sz + face.u[2] * su + face.v[2] * sv]
      ];
      const o1 = ctx.opaqueAt(cells[1][0], cells[1][1], cells[1][2]);
      const o2 = ctx.opaqueAt(cells[2][0], cells[2][1], cells[2][2]);
      const oc = ctx.opaqueAt(cells[3][0], cells[3][1], cells[3][2]);
      const ao = o1 && o2 ? 3 : (o1 ? 1 : 0) + (o2 ? 1 : 0) + (oc ? 1 : 0);
      let b = 0, s = 0, cnt = 0;
      for (let k = 0; k < 4; k++) {
        if (k === 3 && o1 && o2) continue; // corner unreachable
        const [cxx, cyy, czz] = cells[k];
        if (k > 0 && ctx.opaqueAt(cxx, cyy, czz)) continue;
        const l = ctx.lightAt(cxx, cyy, czz);
        b += l[0]; s += l[1]; cnt++;
      }
      if (cnt === 0) cnt = 1;
      lights.push([b / cnt, s / cnt]);
      shades.push(FACE_SHADE[dir] * AO_FACTOR[ao]);
      aos.push(ao);
    }
    const flip = aos[0] + aos[2] > aos[1] + aos[3];
    ctx.opaque.quad(corners, uvs, lights, shades, tint, flip);
  }
}

/** sign of the corner along an in-face axis (+1/-1) */
function cornerSign(corner, axis) {
  const proj = corner[0] * axis[0] + corner[1] * axis[1] + corner[2] * axis[2];
  const neg = axis[0] < 0 || axis[1] < 0 || axis[2] < 0;
  const p = neg ? 1 + proj : proj;
  return p > 0.5 ? 1 : -1;
}

// ---------------------------------------------------------------------------
// box-based models (slabs, stairs, fences, pistons, doors, chests...)
// ---------------------------------------------------------------------------

function emitBoxesModel(ctx, x, y, z, id, meta, boxes, tileFor) {
  const ownLight = ctx.lightAt(x, y, z);
  for (const b of boxes) {
    emitBox(ctx.opaque, ctx, x, y, z, b, tileFor, ownLight);
  }
}

/**
 * Emit one local-space box at cell (x,y,z). Faces flush with the cell border
 * are culled against opaque neighbors and lit from the neighbor cell.
 */
function emitBox(builder, ctx, x, y, z, box, tileFor, ownLight, tintRGB = TINT_RGB[TINT.NONE]) {
  const [x0, y0, z0, x1, y1, z1] = box;
  const bounds = [
    [1 - y0, y0 <= 0],   // down face at y0
    [y1, y1 >= 1],       // up
    [1 - z0, z0 <= 0],   // north
    [z1, z1 >= 1],       // south
    [1 - x0, x0 <= 0],   // west
    [x1, x1 >= 1]        // east
  ];
  for (let dir = 0; dir < 6; dir++) {
    const flush = bounds[dir][1];
    if (flush) {
      const nx = x + DIRS[dir][0], ny = y + DIRS[dir][1], nz = z + DIRS[dir][2];
      if (ny < 0 || (ny < WORLD_HEIGHT && IS_OPAQUE[ctx.world.getBlockId(nx, ny, nz)])) continue;
    }
    const face = FACES[dir];
    const tile = tileFor(dir);
    const [u0, v0, u1, v1] = tileUV(tile);
    const corners = [];
    const uvs = [];
    for (let i = 0; i < 4; i++) {
      const c = face.corners[i];
      const px = c[0] ? x1 : x0;
      const py = c[1] ? y1 : y0;
      const pz = c[2] ? z1 : z0;
      corners.push([x + px, y + py, z + pz]);
      const fu = px * face.u[0] + py * face.u[1] + pz * face.u[2];
      const fv = px * face.v[0] + py * face.v[1] + pz * face.v[2];
      const pu = face.u[0] < 0 || face.u[1] < 0 || face.u[2] < 0 ? 1 + fu : fu;
      const pv = face.v[0] < 0 || face.v[1] < 0 || face.v[2] < 0 ? 1 + fv : fv;
      uvs.push([u0 + (u1 - u0) * pu, v0 + (v1 - v0) * pv]);
    }
    let light = ownLight;
    if (flush) {
      light = ctx.lightAt(x + DIRS[dir][0], y + DIRS[dir][1], z + DIRS[dir][2]);
    }
    const lights = [light, light, light, light];
    const shade = FACE_SHADE[dir];
    builder.quad(corners, uvs, lights, [shade, shade, shade, shade], tintRGB);
  }
}

// ---------------------------------------------------------------------------
// special models
// ---------------------------------------------------------------------------

function emitCross(ctx, x, y, z, id, meta) {
  const tileMap = {
    [BLOCK.TALL_GRASS]: TILE.tall_grass,
    [BLOCK.POPPY]: TILE.poppy,
    [BLOCK.DANDELION]: TILE.dandelion,
    [BLOCK.DEAD_BUSH]: TILE.dead_bush,
    [BLOCK.SUGAR_CANE]: TILE.sugar_cane
  };
  const [u0, v0, u1, v1] = tileUV(tileMap[id]);
  const light = ctx.lightAt(x, y, z);
  const tint = TINT_RGB[blockFaceTint(id, meta, DIR_UP)];
  const lights = [light, light, light, light];
  const shades = [1, 1, 1, 1];
  const a = 0.146, b = 0.854; // sqrt-2 inset diagonals
  const quads = [
    [[x + a, y, z + a], [x + b, y, z + b], [x + b, y + 1, z + b], [x + a, y + 1, z + a]],
    [[x + a, y, z + b], [x + b, y, z + a], [x + b, y + 1, z + a], [x + a, y + 1, z + b]]
  ];
  for (const q of quads) {
    const uv = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
    ctx.opaque.quad(q, uv, lights, shades, tint);
    ctx.opaque.quad([q[3], q[2], q[1], q[0]], [[u0, v1], [u1, v1], [u1, v0], [u0, v0]], lights, shades, tint);
  }
}

/** 8 corners of a box; face corner lookup mirrors FACES tables. */
function boxPoints(x0, y0, z0, x1, y1, z1) {
  return {
    pt: (cx, cy, cz) => [cx ? x1 : x0, cy ? y1 : y0, cz ? z1 : z0]
  };
}

/** Emit a box whose points run through `transform` (for tilted torches). */
function emitTransformedBox(builder, ctx, x, y, z, box, tile, uvRegion, transform, light) {
  const [x0, y0, z0, x1, y1, z1] = box;
  const { pt } = boxPoints(x0, y0, z0, x1, y1, z1);
  const [u0, v0, u1, v1] = uvRegion;
  for (let dir = 0; dir < 6; dir++) {
    const face = FACES[dir];
    const corners = [];
    for (let i = 0; i < 4; i++) {
      const c = face.corners[i];
      let p = pt(c[0], c[1], c[2]);
      p = transform(p);
      corners.push([x + p[0], y + p[1], z + p[2]]);
    }
    const uv = dir === DIR_UP || dir === DIR_DOWN
      ? [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]
      : [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
    const shade = FACE_SHADE[dir];
    builder.quad(corners, uv, [light, light, light, light], [shade, shade, shade, shade], TINT_RGB[TINT.NONE]);
  }
}

function emitTorch(ctx, x, y, z, meta, tile) {
  const light = ctx.lightAt(x, y, z);
  const attach = torchAttach(meta);
  const P = 1 / 16;
  const box = [7 * P, 0, 7 * P, 9 * P, 10 * P, 9 * P];
  const [tu0, tv0, tu1, tv1] = tileUV(tile);
  const s = (tu1 - tu0) / 16;
  const t = (tv1 - tv0) / 16;
  // torch texture: 2px column centered, flame at rows 8..10 (tile space)
  const sideUV = [tu0 + 7 * s, tv0, tu0 + 9 * s, tv0 + 10 * t];
  let transform = (p) => p;
  if (attach !== 0) {
    // wall torch: tilt ~25deg away from the wall, base raised
    const dir = DIRS[attach]; // toward the wall
    const angle = 0.44;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    transform = (p) => {
      // pivot at the wall base
      let px = p[0] - 0.5, py = p[1], pz = p[2] - 0.5;
      // tilt around the axis perpendicular to the wall dir
      if (dir[0] !== 0) {
        const nx = px * cos + py * sin * -dir[0];
        py = py * cos + px * sin * dir[0];
        px = nx;
      } else {
        const nz = pz * cos + py * sin * -dir[2];
        py = py * cos + pz * sin * dir[2];
        pz = nz;
      }
      return [px + 0.5 + dir[0] * 0.30, py + 3 * P, pz + 0.5 + dir[2] * 0.30];
    };
  }
  emitTransformedBox(ctx.opaque, ctx, x, y, z, box, tile, sideUV, transform, light);
}

function emitDust(ctx, x, y, z, meta) {
  const power = dustPower(meta);
  const c = power > 0 ? 0.35 + 0.65 * (power / 15) : 0.28;
  const tint = [c, c * 0.12, c * 0.12];
  const light = ctx.lightAt(x, y, z);
  const lights = [light, light, light, light];
  const shades = [1, 1, 1, 1];
  const yy = y + 0.016;
  const shape = dustShape(ctx.world, x, y, z);
  const LINE = tileUV(TILE.dust_line);
  const DOT = tileUV(TILE.dust_dot);

  const straightEW = !shape.cross && shape.conn[1] && shape.conn[3] && !shape.conn[0] && !shape.conn[2];
  const straightNS = !shape.cross && shape.conn[0] && shape.conn[2] && !shape.conn[1] && !shape.conn[3];

  // uv mapping that follows the quad's corner order: u<-x, v<-z (or swapped
  // to rotate the line texture 90deg)
  const flatUV = ([tu0, tv0, tu1, tv1], x0, z0, x1, z1, swap) => {
    const u = (f) => tu0 + (tu1 - tu0) * f;
    const v = (f) => tv0 + (tv1 - tv0) * f;
    if (!swap) return [[u(x0), v(z1)], [u(x1), v(z1)], [u(x1), v(z0)], [u(x0), v(z0)]];
    return [[u(z1), v(x0)], [u(z1), v(x1)], [u(z0), v(x1)], [u(z0), v(x0)]];
  };

  const quadFlat = (x0, z0, x1, z1, tile, swap) => {
    ctx.opaque.quad(
      [[x + x0, yy, z + z1], [x + x1, yy, z + z1], [x + x1, yy, z + z0], [x + x0, yy, z + z0]],
      flatUV(tile, x0, z0, x1, z1, swap), lights, shades, tint
    );
  };

  if (straightNS) {
    quadFlat(0, 0, 1, 1, LINE, false); // texture line runs along z
  } else if (straightEW) {
    quadFlat(0, 0, 1, 1, LINE, true);  // rotated: line runs along x
  } else if (shape.cross) {
    quadFlat(0, 0, 1, 1, LINE, false);
    quadFlat(0, 0, 1, 1, LINE, true);
  } else {
    // bends and T/plus junctions: center dot + arm quads
    quadFlat(5 / 16, 5 / 16, 11 / 16, 11 / 16, DOT, false);
    const arms = [
      [shape.conn[0], 5 / 16, 0, 11 / 16, 5 / 16, false],  // north
      [shape.conn[2], 5 / 16, 11 / 16, 11 / 16, 1, false], // south
      [shape.conn[3], 0, 5 / 16, 5 / 16, 11 / 16, true],   // west
      [shape.conn[1], 11 / 16, 5 / 16, 1, 11 / 16, true]   // east
    ];
    for (const [on, ax0, az0, ax1, az1, swap] of arms) {
      if (!on) continue;
      quadFlat(ax0, az0, ax1, az1, LINE, swap);
    }
  }

  // climbing quads on walls for up-slopes
  for (let h = 0; h < 4; h++) {
    if (shape.conn[h] !== 2) continue;
    const d = HFACING_DIRS[h];
    const [dx, , dz] = DIRS[d];
    const e = 0.984; // hug the wall
    const corners = dx !== 0
      ? [
        [x + 0.5 + dx * (e - 0.5), y, z + 0], [x + 0.5 + dx * (e - 0.5), y, z + 1],
        [x + 0.5 + dx * (e - 0.5), y + 1, z + 1], [x + 0.5 + dx * (e - 0.5), y + 1, z + 0]
      ]
      : [
        [x + 0, y, z + 0.5 + dz * (e - 0.5)], [x + 1, y, z + 0.5 + dz * (e - 0.5)],
        [x + 1, y + 1, z + 0.5 + dz * (e - 0.5)], [x + 0, y + 1, z + 0.5 + dz * (e - 0.5)]
      ];
    const uv = [[lu0, lv0], [lu1, lv0], [lu1, lv1], [lu0, lv1]];
    ctx.opaque.quad(corners, uv, lights, shades, tint);
    ctx.opaque.quad([corners[3], corners[2], corners[1], corners[0]],
      [[lu0, lv1], [lu1, lv1], [lu1, lv0], [lu0, lv0]], lights, shades, tint);
  }
}

function emitDiode(ctx, x, y, z, id, meta) {
  const isRepeater = id === BLOCK.REPEATER;
  const facing = isRepeater ? repeaterFacing(meta) : comparatorFacing(meta);
  const powered = isRepeater ? repeaterPowered(meta) : comparatorSignal(meta) > 0;
  const light = ctx.lightAt(x, y, z);
  const topTile = isRepeater
    ? (powered ? TILE.repeater_on : TILE.repeater_off)
    : (powered ? TILE.comparator_on : TILE.comparator_off);

  // 2px base slab: top face uses the diode texture rotated by facing
  const P = 1 / 16;
  emitBox(ctx.opaque, ctx, x, y, z, [0, 0, 0, 1, 2 * P, 1],
    (dir) => (dir === DIR_UP ? topTile : TILE.smooth_stone), light);

  // torchlets (canonical facing north = output at -z; rotate positions)
  const rot = (px, pz) => {
    for (let i = 0; i < facing; i++) {
      const nx = 1 - pz, nz = px;
      px = nx; pz = nz;
    }
    return [px, pz];
  };
  const torchlet = (px, pz, lit, tall = false) => {
    const [rx, rz] = rot(px, pz);
    const tile = lit ? TILE.rs_torch_on : TILE.rs_torch_off;
    const [tu0, tv0, tu1, tv1] = tileUV(tile);
    const s = (tu1 - tu0) / 16, t = (tv1 - tv0) / 16;
    const h = tall ? 7 * P : 5 * P;
    emitTransformedBox(ctx.opaque, ctx, x, y, z,
      [rx - P, 2 * P, rz - P, rx + P, h, rz + P], tile,
      [tu0 + 7 * s, tv0, tu0 + 9 * s, tv0 + 6 * t], (p) => p, light);
  };
  if (isRepeater) {
    torchlet(0.5, 3 / 16, powered);                     // output-end torchlet
    torchlet(0.5, (7 + 2 * (repeaterDelay(meta) - 1)) / 16, powered); // delay knob
  } else {
    const sub = comparatorSubtract(meta);
    torchlet(5 / 16, 3 / 16, powered);
    torchlet(11 / 16, 3 / 16, powered);
    torchlet(0.5, 11 / 16, sub, true); // mode torch (lit = subtract)
  }
}

function emitLever(ctx, x, y, z, meta) {
  const light = ctx.lightAt(x, y, z);
  const on = leverOn(meta);
  const attach = leverAttach(meta);
  const boxes = outlineBoxes(BLOCK.LEVER, meta);
  // base plate
  emitBox(ctx.opaque, ctx, x, y, z, boxes[0], () => TILE.cobblestone, light);
  // handle: small tilted column
  const P = 1 / 16;
  const tile = TILE.torch;
  const [tu0, tv0, tu1, tv1] = tileUV(tile);
  const s = (tu1 - tu0) / 16, t = (tv1 - tv0) / 16;
  const angle = on ? 0.7 : -0.7;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  let transform;
  if (attach === DIR_DOWN || attach === 0) {
    transform = (p) => {
      const py = p[1], pz = p[2] - 0.5;
      return [p[0], py * cos - pz * sin, 0.5 + pz * cos + py * sin];
    };
  } else if (attach === DIR_UP) {
    transform = (p) => {
      const py = p[1], pz = p[2] - 0.5;
      return [p[0], 1 - (py * cos - pz * sin), 0.5 + pz * cos + py * sin];
    };
  } else {
    const dir = DIRS[attach];
    transform = (p) => {
      // stick pokes out of the wall horizontally, tilted up/down by state
      const along = p[1]; // reuse height as length
      const off = on ? along * 0.55 : -along * 0.55;
      return [
        p[0] + dir[0] * (0.4 - along * 0.8 * 0 + 0) - dir[0] * along * 0.8,
        0.5 + off + (p[2] - 0.5) * 0.001,
        p[2] + dir[2] * 0.4 - dir[2] * along * 0.8
      ];
    };
  }
  emitTransformedBox(ctx.opaque, ctx, x, y, z,
    [7 * P, 0, 7 * P, 9 * P, 10 * P, 9 * P], tile,
    [tu0 + 7 * s, tv0, tu0 + 9 * s, tv0 + 10 * t], transform, light);
}

// ---------------------------------------------------------------------------
// water pass
// ---------------------------------------------------------------------------

function emitWater(ctx, x, y, z, meta) {
  const world = ctx.world;
  const isWaterAt = (wx, wy, wz) =>
    world.getBlockId(wx, wy, wz) === BLOCK.WATER || isWaterlogged(world.getBlockMeta(wx, wy, wz));
  const h = fluidHeight(meta);
  const light = ctx.lightAt(x, y, z);
  const lights = [light, light, light, light];
  const tint = TINT_RGB[TINT.NONE];
  const [u0, v0, u1, v1] = tileUV(TILE.water);

  // top surface (visible unless water sits above)
  if (!isWaterAt(x, y + 1, z)) {
    const yy = y + h;
    ctx.water.quad(
      [[x, yy, z + 1], [x + 1, yy, z + 1], [x + 1, yy, z], [x, yy, z]],
      [[u0, v0], [u1, v0], [u1, v1], [u0, v1]],
      lights, [1, 1, 1, 1], tint
    );
  }
  // side faces where the neighbor is open
  for (let dir = 2; dir < 6; dir++) {
    const nx = x + DIRS[dir][0], nz = z + DIRS[dir][2];
    if (isWaterAt(nx, y, nz)) continue;
    if (IS_OPAQUE[world.getBlockId(nx, y, nz)]) continue;
    const face = FACES[dir];
    const corners = face.corners.map((c) => [x + c[0], y + c[1] * h, z + c[2]]);
    const uv = [[u0, v0], [u1, v0], [u1, v0 + (v1 - v0) * h], [u0, v0 + (v1 - v0) * h]];
    ctx.water.quad(corners, uv, lights, [FACE_SHADE[dir], FACE_SHADE[dir], FACE_SHADE[dir], FACE_SHADE[dir]], tint);
  }
  // bottom
  const below = world.getBlockId(x, y - 1, z);
  if (y > 0 && !isWaterAt(x, y - 1, z) && !IS_OPAQUE[below]) {
    const face = FACES[DIR_DOWN];
    const corners = face.corners.map((c) => [x + c[0], y, z + c[2]]);
    ctx.water.quad(corners, [[u0, v0], [u1, v0], [u1, v1], [u0, v1]],
      lights, [0.6, 0.6, 0.6, 0.6], tint);
  }
}
