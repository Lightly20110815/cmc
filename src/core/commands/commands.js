/**
 * Chat command parser/executor. `/time set <...>` is required by the spec and
 * takes effect immediately; the rest are conveniences.
 */
import { TIME_PRESETS } from '../world/time.js';
import { DAY_LENGTH } from '../constants.js';
import { buildRedstoneDemo } from '../demo/demo.js';

/**
 * @param world World
 * @param line  raw input starting with '/'
 * @param ctx   {player?: {pos:{x,y,z}, teleport(x,y,z)}}
 * @returns {ok: boolean, message: string}
 */
export function executeCommand(world, line, ctx = {}) {
  const parts = line.trim().replace(/^\//, '').split(/\s+/);
  const cmd = (parts[0] || '').toLowerCase();
  switch (cmd) {
    case 'time': {
      const sub = (parts[1] || '').toLowerCase();
      if (sub === 'set') {
        const arg = (parts[2] || '').toLowerCase();
        let value;
        if (arg in TIME_PRESETS) value = TIME_PRESETS[arg];
        else if (/^\d+$/.test(arg)) value = parseInt(arg, 10) % DAY_LENGTH;
        else return { ok: false, message: `Usage: /time set <day|noon|night|midnight|0-${DAY_LENGTH - 1}>` };
        world.timeOfDay = value;
        return { ok: true, message: `Set the time to ${value}` };
      }
      if (sub === 'add' && /^\d+$/.test(parts[2] || '')) {
        world.timeOfDay = (world.timeOfDay + parseInt(parts[2], 10)) % DAY_LENGTH;
        return { ok: true, message: `Added time; now ${world.timeOfDay}` };
      }
      if (sub === 'query' || !sub) {
        return { ok: true, message: `Time is ${world.timeOfDay}` };
      }
      return { ok: false, message: 'Usage: /time set <value> | /time add <n> | /time query' };
    }
    case 'seed':
      return { ok: true, message: `Seed: ${world.seed}` };
    case 'tp': {
      const [x, y, z] = parts.slice(1).map(Number);
      if (![x, y, z].every(Number.isFinite) || !ctx.player) {
        return { ok: false, message: 'Usage: /tp <x> <y> <z>' };
      }
      ctx.player.teleport(x, y, z);
      return { ok: true, message: `Teleported to ${x} ${y} ${z}` };
    }
    case 'demo': {
      if (!ctx.player) return { ok: false, message: 'No player' };
      const p = ctx.player.pos;
      const origin = buildRedstoneDemo(world, Math.floor(p.x) + 3, Math.floor(p.z) - 8);
      return { ok: true, message: `Built the redstone demo at ${origin.x} ${origin.y} ${origin.z}` };
    }
    case 'help':
      return { ok: true, message: 'Commands: /time set <day|noon|night|midnight|0-23999>, /time add <n>, /seed, /tp <x> <y> <z>, /demo' };
    default:
      return { ok: false, message: `Unknown command: /${cmd}` };
  }
}
