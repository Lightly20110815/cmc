/**
 * Day/night cycle math. timeOfDay: 0..24000 game ticks (20min/day like MC).
 * 0 = sunrise-ish morning, 6000 = noon, 13000 = night, 18000 = midnight.
 */
import { DAY_LENGTH } from '../constants.js';

export const TIME_PRESETS = {
  day: 1000,
  noon: 6000,
  sunset: 12000,
  night: 13000,
  midnight: 18000,
  sunrise: 23000
};

const NIGHT_LEVEL = 0.22; // sky light multiplier floor at night

/** Sky light multiplier 0..1 for the current time. */
export function skyIntensity(t) {
  t = ((t % DAY_LENGTH) + DAY_LENGTH) % DAY_LENGTH;
  if (t < 12000) return 1;
  if (t < 13800) return 1 - (1 - NIGHT_LEVEL) * ((t - 12000) / 1800);
  if (t < 22200) return NIGHT_LEVEL;
  return NIGHT_LEVEL + (1 - NIGHT_LEVEL) * ((t - 22200) / 1800);
}

/** Sun angle in radians: 0 at sunrise (t=23000-ish)... simple mapping. */
export function sunAngle(t) {
  t = ((t % DAY_LENGTH) + DAY_LENGTH) % DAY_LENGTH;
  // t=0 morning => sun low east; t=6000 noon => overhead; t=12000 => west
  return ((t - 6000) / DAY_LENGTH) * Math.PI * 2;
}

/** Is it visually night (for stars/moon)? */
export function isNight(t) {
  return skyIntensity(t) < 0.5;
}
