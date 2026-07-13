/**
 * Composition root for world simulation systems. Importing this module
 * registers all scheduled-tick handlers; installSystems() wires the
 * neighbor-update handlers into a World instance.
 */
import { redstoneUpdateHandler } from './redstone/engine.js';
import { pistonUpdateHandler } from './redstone/pistons.js';
import { waterUpdateHandler } from './fluids/water.js';

export function installSystems(world) {
  if (world._systemsInstalled) return world;
  world._systemsInstalled = true;
  world.updateHandlers.push(redstoneUpdateHandler, pistonUpdateHandler, waterUpdateHandler);
  return world;
}
