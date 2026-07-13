/**
 * Chunk streaming + mesh lifecycle.
 *
 * - Loads chunk data in rings around the player (radius = view distance + 1)
 *   and unloads (data + meshes disposed) beyond a hysteresis margin, so the
 *   JS heap stays bounded no matter how far the player travels.
 * - Meshes a chunk only when its 4 neighbors' data exist (border faces and
 *   smooth lighting need them); rebuilds dirty chunks with a per-frame
 *   millisecond budget, nearest first.
 */
import * as THREE from 'three';
import { CHUNK_SIZE, WORLD_HEIGHT } from '../core/constants.js';
import { chunkKey } from '../core/world/chunk.js';
import { buildChunkMesh } from '../core/render/mesher.js';

export class ChunkManager {
  constructor(world, scene, materials, viewDistance = 8) {
    this.world = world;
    this.scene = scene;
    this.materials = materials;
    this.viewDistance = viewDistance;
    /** @type {Map<string, {opaque?: THREE.Mesh, water?: THREE.Mesh}>} */
    this.meshes = new Map();
    this.dirtyQueue = new Set();
    this.center = { cx: 0, cz: 0 };
    world.onChunkUnloaded = (key) => this.disposeMesh(key);
  }

  /** Ordered ring offsets, nearest first (computed once). */
  static ringOffsets(radius) {
    const out = [];
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        out.push([dx, dz, dx * dx + dz * dz]);
      }
    }
    out.sort((a, b) => a[2] - b[2]);
    return out;
  }

  update(px, pz, budgetMs = 6) {
    const cx = Math.floor(px) >> 4;
    const cz = Math.floor(pz) >> 4;
    this.center = { cx, cz };
    const start = performance.now();
    const R = this.viewDistance + 1;

    if (!this._rings) this._rings = ChunkManager.ringOffsets(R);

    // 1. load missing data, nearest first, within budget
    for (const [dx, dz] of this._rings) {
      if (!this.world.isChunkLoaded(cx + dx, cz + dz)) {
        this.world.loadChunk(cx + dx, cz + dz);
        if (performance.now() - start > budgetMs) break;
      }
    }

    // 2. unload far chunks (hysteresis: +2)
    for (const key of [...this.world.chunks.keys()]) {
      const [kx, kz] = key.split(',').map(Number);
      if (Math.max(Math.abs(kx - cx), Math.abs(kz - cz)) > R + 2) {
        this.world.unloadChunk(kx, kz);
      }
    }

    // 3. collect dirty chunks from the world
    const dirty = this.world.consumeDirty();
    if (dirty) for (const k of dirty) this.dirtyQueue.add(k);

    // 4. rebuild dirty meshes, nearest first, within the remaining budget
    if (this.dirtyQueue.size) {
      const sorted = [...this.dirtyQueue].map((k) => {
        const [kx, kz] = k.split(',').map(Number);
        return [k, kx, kz, (kx - cx) * (kx - cx) + (kz - cz) * (kz - cz)];
      }).sort((a, b) => a[3] - b[3]);
      for (const [k, kx, kz] of sorted) {
        if (Math.max(Math.abs(kx - cx), Math.abs(kz - cz)) > this.viewDistance) {
          this.dirtyQueue.delete(k); // out of view: skip
          continue;
        }
        if (!this.neighborsLoaded(kx, kz)) continue; // retry later
        this.rebuild(kx, kz);
        this.dirtyQueue.delete(k);
        if (performance.now() - start > budgetMs * 2) break;
      }
    }
  }

  neighborsLoaded(cx, cz) {
    return this.world.isChunkLoaded(cx, cz) &&
      this.world.isChunkLoaded(cx - 1, cz) && this.world.isChunkLoaded(cx + 1, cz) &&
      this.world.isChunkLoaded(cx, cz - 1) && this.world.isChunkLoaded(cx, cz + 1);
  }

  /** fraction of view-area chunks that have meshes (loading progress) */
  meshedRatio() {
    const R = this.viewDistance;
    let have = 0, want = 0;
    for (let dx = -R; dx <= R; dx++) {
      for (let dz = -R; dz <= R; dz++) {
        want++;
        if (this.meshes.has(chunkKey(this.center.cx + dx, this.center.cz + dz))) have++;
      }
    }
    return have / want;
  }

  rebuild(cx, cz) {
    const key = chunkKey(cx, cz);
    const built = buildChunkMesh(this.world, cx, cz);
    this.disposeMesh(key);
    if (!built) return;
    const entry = {};
    if (built.opaque.vertexCount > 0) {
      entry.opaque = this.makeMesh(built.opaque, this.materials.opaque, cx, cz);
      this.scene.add(entry.opaque);
    }
    if (built.water.vertexCount > 0) {
      entry.water = this.makeMesh(built.water, this.materials.water, cx, cz);
      entry.water.renderOrder = 2;
      this.scene.add(entry.water);
    }
    this.meshes.set(key, entry);
  }

  makeMesh(geo, material, cx, cz) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(geo.positions, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(geo.uvs, 2));
    g.setAttribute('lightAttr', new THREE.BufferAttribute(geo.lights, 2));
    g.setAttribute('shade', new THREE.BufferAttribute(geo.shades, 1));
    g.setAttribute('tint', new THREE.BufferAttribute(geo.tints, 3));
    g.setIndex(new THREE.BufferAttribute(geo.indices, 1));
    // cheap bounding sphere: the chunk column
    g.boundingSphere = new THREE.Sphere(
      new THREE.Vector3(cx * CHUNK_SIZE + 8, WORLD_HEIGHT / 2, cz * CHUNK_SIZE + 8),
      Math.hypot(8, WORLD_HEIGHT / 2, 8) + 1
    );
    const mesh = new THREE.Mesh(g, material);
    mesh.matrixAutoUpdate = false;
    return mesh;
  }

  disposeMesh(key) {
    const entry = this.meshes.get(key);
    if (!entry) return;
    for (const m of Object.values(entry)) {
      if (!m) continue;
      this.scene.remove(m);
      m.geometry.dispose();
    }
    this.meshes.delete(key);
  }
}
