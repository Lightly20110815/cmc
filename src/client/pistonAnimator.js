/**
 * Piston motion ghosts: for every entry in world.movingBlocks, draws a
 * lit mesh sliding from the source cell to the destination, interpolated
 * every frame (>= 12 frames over the 4-tick move at 60fps).
 */
import * as THREE from 'three';
import { BLOCK, collisionBoxes, pistonFacing } from '../core/blocks/blocks.js';
import { DIRS, TICKS_PER_SECOND } from '../core/constants.js';
import { blockFaceTile, tileUV } from '../core/render/tiles.js';

export class PistonAnimator {
  constructor(scene, world, texture) {
    this.scene = scene;
    this.world = world;
    this.material = new THREE.MeshLambertMaterial({ map: texture, transparent: false });
    /** @type {Map<string, THREE.Mesh>} */
    this.ghosts = new Map();
  }

  /** geometry for a block's boxes with per-face tiles */
  buildGeometry(id, meta) {
    const boxes = collisionBoxes(id, meta, null, 0, 0, 0) || [[0, 0, 0, 1, 1, 1]];
    const pos = [], uv = [], norm = [], idx = [];
    let v = 0;
    const FACE = [
      { n: [0, -1, 0], c: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]] },
      { n: [0, 1, 0], c: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]] },
      { n: [0, 0, -1], c: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]] },
      { n: [0, 0, 1], c: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]] },
      { n: [-1, 0, 0], c: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]] },
      { n: [1, 0, 0], c: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]] }
    ];
    for (const b of boxes) {
      for (let d = 0; d < 6; d++) {
        const f = FACE[d];
        const tile = blockFaceTile(id, meta, d);
        const [u0, v0, u1, v1] = tileUV(tile);
        for (const c of f.c) {
          pos.push(
            c[0] ? b[3] : b[0],
            c[1] ? b[4] : b[1],
            c[2] ? b[5] : b[2]
          );
          norm.push(...f.n);
        }
        uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
        idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
        v += 4;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    return g;
  }

  /** tickFraction: sub-tick interpolation 0..1 within the current game tick */
  update(tickFraction) {
    const alive = new Set();
    for (const [key, info] of this.world.movingBlocks) {
      alive.add(key);
      let ghost = this.ghosts.get(key);
      if (!ghost) {
        ghost = new THREE.Mesh(this.buildGeometry(info.id, info.meta), this.material);
        this.scene.add(ghost);
        this.ghosts.set(key, ghost);
      }
      const [dx, dy, dz] = key.split(',').map(Number);
      const [fx, fy, fz] = info.from;
      const elapsed = (this.world.gameTime - info.start) + tickFraction;
      let t = Math.min(1, Math.max(0, elapsed / info.duration));
      if (info.kind === 'headRetract') t = 1 - t; // slides back home
      ghost.position.set(
        fx + (dx - fx) * t,
        fy + (dy - fy) * t,
        fz + (dz - fz) * t
      );
    }
    for (const [key, ghost] of [...this.ghosts]) {
      if (!alive.has(key)) {
        this.scene.remove(ghost);
        ghost.geometry.dispose();
        this.ghosts.delete(key);
      }
    }
  }
}
