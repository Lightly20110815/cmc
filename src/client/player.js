/**
 * First-person controller: pointer-lock mouse look, WASD/jump/sneak/sprint,
 * double-tap-space fly, and block interactions (break / place / use / pick).
 */
import { PlayerBody, EYE_HEIGHT, makePlayerBox } from '../core/physics/physics.js';
import { raycast } from '../core/interact/raycast.js';
import { computePlacement, applyPlacements, useBlock } from '../core/interact/placement.js';
import { BLOCK, blockDefs } from '../core/blocks/blocks.js';

const REACH = 5;

export class PlayerController {
  constructor(world, camera, dom) {
    this.world = world;
    this.camera = camera;
    this.dom = dom;
    this.body = new PlayerBody(world, 0.5, 60, 0.5);
    this.yaw = 0;
    this.pitch = 0;
    this.keys = new Set();
    this.selectedItem = BLOCK.GRASS;
    this.enabled = false;      // pointer locked & world ready
    this.paused = false;
    this.lastSpace = 0;
    this.breakHeld = false;
    this.placeHeld = false;
    this.actionCooldown = 0;
    this.onOpenChest = null;   // (x,y,z) => void
    this.onPickBlock = null;   // (id) => void

    world.entities.push({
      getAABB: () => this.body.getAABB(),
      nudge: (dx, dy, dz) => {
        this.body.pos.x += dx;
        this.body.pos.y += dy;
        this.body.pos.z += dz;
      }
    });

    this.bindInput();
  }

  bindInput() {
    document.addEventListener('keydown', (e) => {
      if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
      this.keys.add(e.code);
      if (e.code === 'Space') {
        const now = performance.now();
        if (now - this.lastSpace < 260) this.body.flying = !this.body.flying;
        this.lastSpace = now;
        e.preventDefault();
      }
    });
    document.addEventListener('keyup', (e) => this.keys.delete(e.code));

    document.addEventListener('mousemove', (e) => {
      if (!this.enabled || this.paused) return;
      this.yaw -= e.movementX * 0.0024;
      this.pitch -= e.movementY * 0.0024;
      this.pitch = Math.max(-Math.PI / 2 + 0.001, Math.min(Math.PI / 2 - 0.001, this.pitch));
    });

    this.dom.addEventListener('mousedown', (e) => {
      if (!this.enabled || this.paused) return;
      if (e.button === 0) {
        this.breakHeld = true;
        this.tryBreak();
      } else if (e.button === 2) {
        this.placeHeld = true;
        this.tryPlaceOrUse();
      } else if (e.button === 1) {
        e.preventDefault();
        this.pickBlock();
      }
    });
    document.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.breakHeld = false;
      if (e.button === 2) this.placeHeld = false;
    });
    this.dom.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  lookDir() {
    const cp = Math.cos(this.pitch);
    return {
      dx: -Math.sin(this.yaw) * cp,
      dy: Math.sin(this.pitch),
      dz: -Math.cos(this.yaw) * cp
    };
  }

  eye() {
    return {
      x: this.body.pos.x,
      y: this.body.pos.y + EYE_HEIGHT,
      z: this.body.pos.z
    };
  }

  target() {
    const e = this.eye();
    const d = this.lookDir();
    return raycast(this.world, e.x, e.y, e.z, d.dx, d.dy, d.dz, REACH);
  }

  tryBreak() {
    const hit = this.target();
    if (!hit) return;
    this.world.destroyBlock(hit.x, hit.y, hit.z);
    this.actionCooldown = 0.22;
  }

  tryPlaceOrUse() {
    const hit = this.target();
    if (!hit) return;
    // use interactions first (unless sneaking)
    if (!this.keys.has('ShiftLeft') && !this.keys.has('ShiftRight')) {
      const used = useBlock(this.world, hit.x, hit.y, hit.z);
      if (used === 'chest') {
        if (this.onOpenChest) this.onOpenChest(hit.x, hit.y, hit.z);
        this.actionCooldown = 0.25;
        return;
      }
      if (used) {
        this.actionCooldown = 0.25;
        return;
      }
    }
    const d = this.lookDir();
    const placements = computePlacement(
      this.world, this.selectedItem, hit,
      { yaw: this.yaw, dx: d.dx, dy: d.dy, dz: d.dz },
      [this.body.getAABB()]
    );
    if (placements) {
      applyPlacements(this.world, placements);
      this.actionCooldown = 0.25;
    }
  }

  pickBlock() {
    const hit = this.target();
    if (!hit) return;
    const id = this.world.getBlockId(hit.x, hit.y, hit.z);
    if (id !== BLOCK.AIR && this.onPickBlock) this.onPickBlock(id);
  }

  update(dt) {
    if (!this.enabled || this.paused) {
      this.updateCamera();
      return;
    }
    const input = {
      forward: (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0),
      strafe: (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0),
      jump: this.keys.has('Space'),
      sneak: this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'),
      sprint: this.keys.has('ControlLeft') || this.keys.has('KeyR'),
      yaw: this.yaw
    };
    this.body.update(dt, input);

    // held-button repeats
    this.actionCooldown -= dt;
    if (this.actionCooldown <= 0) {
      if (this.breakHeld) this.tryBreak();
      else if (this.placeHeld) this.tryPlaceOrUse();
    }

    this.updateCamera();
  }

  /** camera follows the eye (called every frame, locked or not) */
  updateCamera() {
    const e = this.eye();
    this.camera.position.set(e.x, e.y, e.z);
    this.camera.rotation.set(0, 0, 0);
    this.camera.rotateY(this.yaw);
    this.camera.rotateX(this.pitch);
  }

  teleport(x, y, z) {
    this.body.teleport(x, y, z);
  }

  get pos() {
    return this.body.pos;
  }
}
