/**
 * CMC client entry point: builds the world from the seed, wires the renderer,
 * player, HUD and simulation loops.
 *
 * Loop structure:
 *  - fixed-step world.tick() at 20 TPS (accumulator)
 *  - per-frame: player physics (variable dt), chunk streaming (budgeted),
 *    piston ghost interpolation, sky/time uniforms, highlight, HUD, render.
 */
import * as THREE from 'three';
import { World } from '../core/world/world.js';
import { TerrainGenerator } from '../core/world/worldgen.js';
import { installSystems } from '../core/systems.js';
import { normalizeSeed } from '../core/math/rng.js';
import { TICKS_PER_SECOND } from '../core/constants.js';
import { BLOCK } from '../core/blocks/blocks.js';
import { buildAtlas } from './atlas.js';
import { createMaterials } from './materials.js';
import { ChunkManager } from './chunkManager.js';
import { Sky } from './sky.js';
import { PlayerController } from './player.js';
import { Highlight } from './highlight.js';
import { PistonAnimator } from './pistonAnimator.js';
import { Hud } from './hud.js';

const VIEW_DISTANCE = 8; // chunks

function start(seedText) {
  const seed = normalizeSeed(seedText === '' ? String((Math.random() * 1e9) | 0) : seedText);
  const url = new URL(location.href);
  url.searchParams.set('seed', String(seed));
  history.replaceState(null, '', url);

  const generator = new TerrainGenerator(seed);
  const world = new World({ seed, generator });
  installSystems(world);

  // --- three.js scaffolding ---
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  renderer.domElement.className = 'game';
  document.getElementById('app').prepend(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.08,
    VIEW_DISTANCE * 16 * 2 + 200);
  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });

  const atlas = buildAtlas();
  const materials = createMaterials(atlas, VIEW_DISTANCE * 16);
  const chunks = new ChunkManager(world, scene, materials, VIEW_DISTANCE);
  const sky = new Sky(scene, materials.uniforms);
  const player = new PlayerController(world, camera, renderer.domElement);
  const highlight = new Highlight(scene, world);
  const pistons = new PistonAnimator(scene, world, materials.texture);
  const hud = new Hud(world, atlas, player);

  // spawn
  const spawn = generator.findSpawn();
  player.teleport(spawn.x, spawn.y + 0.01, spawn.z);
  hud.log(`Seed ${seed} — type /help for commands, /demo builds a redstone showcase`);

  // pointer lock
  const crosshair = document.getElementById('crosshair');
  renderer.domElement.addEventListener('click', () => {
    if (!player.paused) renderer.domElement.requestPointerLock();
  });
  document.addEventListener('pointerlockchange', () => {
    player.enabled = document.pointerLockElement === renderer.domElement;
    crosshair.style.display = player.enabled ? 'block' : 'none';
  });

  // --- loading phase: stream chunks around spawn before dropping the player
  const progress = document.getElementById('progress');
  const bar = progress.firstElementChild;
  progress.style.display = 'block';

  let physicsReady = false;
  let lastTime = performance.now();
  let tickAccum = 0;
  const TICK_MS = 1000 / TICKS_PER_SECOND;

  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - lastTime) / 1000);
    lastTime = now;

    // world simulation at fixed 20 TPS
    tickAccum += dt * 1000;
    let ticks = 0;
    while (tickAccum >= TICK_MS && ticks < 5) {
      world.tick();
      tickAccum -= TICK_MS;
      ticks++;
    }
    if (tickAccum >= TICK_MS) tickAccum = 0; // drop backlog after hitches

    // stream chunks (bigger budget while loading)
    chunks.update(player.pos.x, player.pos.z, physicsReady ? 6 : 24);

    if (!physicsReady) {
      const ratio = chunks.meshedRatio();
      bar.style.width = `${Math.round(ratio * 100)}%`;
      if (ratio >= 0.55 && chunks.neighborsLoaded(Math.floor(player.pos.x) >> 4, Math.floor(player.pos.z) >> 4)) {
        physicsReady = true;
        const overlay = document.getElementById('overlay');
        overlay.style.display = 'none';
        // needs a user gesture in some browsers; the canvas click also locks
        try {
          const p = renderer.domElement.requestPointerLock();
          if (p && p.catch) p.catch(() => {});
        } catch { /* headless */ }
      }
      player.updateCamera();
    } else {
      player.update(dt);
    }

    // visuals
    pistons.update(tickAccum / TICK_MS);
    sky.update(world.timeOfDay, camera.position);
    highlight.update(player.enabled && !player.paused ? player.target() : null);

    const camBlock = world.getBlockId(
      Math.floor(camera.position.x), Math.floor(camera.position.y), Math.floor(camera.position.z));
    hud.update(dt, {
      generator,
      meshCount: chunks.meshes.size,
      cameraInWater: camBlock === BLOCK.WATER
    });

    renderer.render(scene, camera);
  }
  requestAnimationFrame(frame);

  // expose for the smoke test / curious consoles
  window.CMC = { world, player, chunks, renderer, scene, hud, generator };
}

// --- title screen ---
const params = new URLSearchParams(location.search);
const seedInput = document.getElementById('seedinput');
if (params.get('seed')) seedInput.value = params.get('seed');
const playBtn = document.getElementById('playbtn');
playBtn.addEventListener('click', () => {
  playBtn.disabled = true;
  seedInput.disabled = true;
  start(seedInput.value.trim());
});
if (params.get('autostart') === '1') playBtn.click();
