/**
 * Crosshair target highlight: a black wireframe hugging the *actual shape*
 * of the selected block (fences show their fence outline, torches their tiny
 * box, etc.), like vanilla.
 */
import * as THREE from 'three';
import { outlineBoxes, BLOCK } from '../core/blocks/blocks.js';

export class Highlight {
  constructor(scene, world) {
    this.world = world;
    this.group = new THREE.Group();
    this.material = new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.7 });
    scene.add(this.group);
    this.lastKey = '';
  }

  update(hit) {
    if (!hit) {
      this.group.visible = false;
      this.lastKey = '';
      return;
    }
    const { x, y, z } = hit;
    const id = this.world.getBlockId(x, y, z);
    const meta = this.world.getBlockMeta(x, y, z);
    const key = `${x},${y},${z},${id},${meta}`;
    this.group.visible = true;
    if (key === this.lastKey) return;
    this.lastKey = key;

    // rebuild outline
    for (const child of [...this.group.children]) {
      this.group.remove(child);
      child.geometry.dispose();
    }
    const boxes = outlineBoxes(id, meta, this.world.getBlockFn, x, y, z) || [[0, 0, 0, 1, 1, 1]];
    const E = 0.004;
    for (const b of boxes) {
      const g = new THREE.BoxGeometry(
        b[3] - b[0] + E * 2, b[4] - b[1] + E * 2, b[5] - b[2] + E * 2);
      const edges = new THREE.EdgesGeometry(g);
      g.dispose();
      const line = new THREE.LineSegments(edges, this.material);
      line.position.set(
        x + (b[0] + b[3]) / 2,
        y + (b[1] + b[4]) / 2,
        z + (b[2] + b[5]) / 2
      );
      this.group.add(line);
    }
  }
}
