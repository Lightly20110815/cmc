/**
 * Deterministic 2D value noise + fractal Brownian motion (fBm).
 *
 * Implemented from the textbook definition: hash lattice corners to values,
 * interpolate with a quintic fade. This is our own implementation on top of
 * rng.js hashing — no third-party noise code.
 *
 * All outputs are in [-1, 1] and depend only on (seed, x, y).
 */
import { hash2, toFloat01 } from './rng.js';

/** Quintic fade curve 6t^5 - 15t^4 + 10t^3 (C2 continuous). */
function fade(t) {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/** Lattice value in [-1, 1] at integer coordinates. */
function lattice(seed, xi, yi) {
  return toFloat01(hash2(seed, xi, yi)) * 2 - 1;
}

/** Single octave of 2D value noise. x,y in "noise space". Output [-1,1]. */
export function valueNoise2(seed, x, y) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const tx = fade(x - xi);
  const ty = fade(y - yi);
  const v00 = lattice(seed, xi, yi);
  const v10 = lattice(seed, xi + 1, yi);
  const v01 = lattice(seed, xi, yi + 1);
  const v11 = lattice(seed, xi + 1, yi + 1);
  return lerp(lerp(v00, v10, tx), lerp(v01, v11, tx), ty);
}

/**
 * Fractal Brownian motion: `octaves` layers of value noise, each at double
 * frequency and `gain` amplitude. Normalized back into [-1, 1].
 */
export function fbm2(seed, x, y, octaves = 4, lacunarity = 2, gain = 0.5) {
  let amp = 1;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    // decorrelate octaves by hashing the octave index into the seed
    sum += amp * valueNoise2(seed + i * 0x51ab_7f, x * freq, y * freq);
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / norm;
}

/** Clamped smooth Hermite interpolation between two edges. */
export function smoothstep(edge0, edge1, x) {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Piecewise-linear spline through [x, y] control points (sorted by x).
 * Used to shape continentalness -> terrain height.
 */
export function spline(points, x) {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    if (x <= points[i][0]) {
      const [x0, y0] = points[i - 1];
      const [x1, y1] = points[i];
      return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
    }
  }
  return points[points.length - 1][1];
}
