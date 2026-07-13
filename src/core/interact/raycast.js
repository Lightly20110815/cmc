/**
 * Voxel raycast: grid traversal (DDA) + exact ray/box intersection against
 * each block's outline shape. Non-full blocks (torches, fences, plates...)
 * are only hit where their actual boxes are, and fences' 1.5-tall boxes are
 * also tested from the cell above.
 */
import { BLOCK, outlineBoxes } from '../blocks/blocks.js';

/**
 * Ray vs AABB (slab method). Returns {t, axis, sign} for the entry point or
 * null. Origin-inside boxes return t=0 with axis -1.
 */
export function rayBox(ox, oy, oz, dx, dy, dz, box) {
  let tmin = -Infinity, tmax = Infinity;
  let axis = -1, sign = 0;
  const o = [ox, oy, oz], d = [dx, dy, dz];
  for (let a = 0; a < 3; a++) {
    if (Math.abs(d[a]) < 1e-12) {
      if (o[a] < box[a] || o[a] > box[a + 3]) return null;
      continue;
    }
    const inv = 1 / d[a];
    let t0 = (box[a] - o[a]) * inv;
    let t1 = (box[a + 3] - o[a]) * inv;
    if (t0 > t1) [t0, t1] = [t1, t0];
    if (t0 > tmin) {
      tmin = t0;
      axis = a;
      sign = -Math.sign(d[a]); // entry face always opposes the ray
    }
    tmax = Math.min(tmax, t1);
    if (tmin > tmax) return null;
  }
  if (tmax < 0) return null;
  if (tmin < 0) return { t: 0, axis: -1, sign: 0 }; // origin inside
  return { t: tmin, axis, sign };
}

/**
 * Cast a ray through the world. Returns
 * {x, y, z, face:[fx,fy,fz], dist, px, py, pz} or null.
 * `face` is the normal of the struck surface; p* is the hit point.
 */
export function raycast(world, ox, oy, oz, dx, dy, dz, maxDist = 5) {
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-9) return null;
  dx /= len; dy /= len; dz /= len;

  let cx = Math.floor(ox), cy = Math.floor(oy), cz = Math.floor(oz);
  const stepX = dx > 0 ? 1 : -1, stepY = dy > 0 ? 1 : -1, stepZ = dz > 0 ? 1 : -1;
  const tDeltaX = Math.abs(dx) < 1e-12 ? Infinity : Math.abs(1 / dx);
  const tDeltaY = Math.abs(dy) < 1e-12 ? Infinity : Math.abs(1 / dy);
  const tDeltaZ = Math.abs(dz) < 1e-12 ? Infinity : Math.abs(1 / dz);
  let tMaxX = tDeltaX === Infinity ? Infinity : (dx > 0 ? cx + 1 - ox : ox - cx) * tDeltaX;
  let tMaxY = tDeltaY === Infinity ? Infinity : (dy > 0 ? cy + 1 - oy : oy - cy) * tDeltaY;
  let tMaxZ = tDeltaZ === Infinity ? Infinity : (dz > 0 ? cz + 1 - oz : oz - cz) * tDeltaZ;

  let best = null;

  const testCell = (bx, by, bz, onlyTall) => {
    const id = world.getBlockId(bx, by, bz);
    if (id === BLOCK.AIR || id === BLOCK.WATER || id === BLOCK.MOVING_PISTON) return;
    const boxes = outlineBoxes(id, world.getBlockMeta(bx, by, bz), world.getBlockFn, bx, by, bz);
    if (!boxes) return;
    for (const b of boxes) {
      if (onlyTall && b[4] <= 1) continue; // from the cell above, only >1-tall boxes
      const wb = [bx + b[0], by + b[1], bz + b[2], bx + b[3], by + b[4], bz + b[5]];
      const hit = rayBox(ox, oy, oz, dx, dy, dz, wb);
      if (hit && hit.t <= maxDist && (!best || hit.t < best.dist)) {
        const face = [0, 0, 0];
        if (hit.axis >= 0) face[hit.axis] = hit.sign;
        best = {
          x: bx, y: by, z: bz, face, dist: hit.t,
          px: ox + dx * hit.t, py: oy + dy * hit.t, pz: oz + dz * hit.t
        };
      }
    }
  };

  let tEnter = 0;
  for (let i = 0; i < 256; i++) {
    testCell(cx, cy, cz, false);
    testCell(cx, cy - 1, cz, true); // fences reach up from the cell below
    if (best && best.dist <= Math.min(tMaxX, tMaxY, tMaxZ)) return best;
    // advance to the next cell
    if (tMaxX < tMaxY && tMaxX < tMaxZ) {
      tEnter = tMaxX;
      tMaxX += tDeltaX;
      cx += stepX;
    } else if (tMaxY < tMaxZ) {
      tEnter = tMaxY;
      tMaxY += tDeltaY;
      cy += stepY;
    } else {
      tEnter = tMaxZ;
      tMaxZ += tDeltaZ;
      cz += stepZ;
    }
    if (tEnter > maxDist) break;
  }
  return best;
}
