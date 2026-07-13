/**
 * Deterministic integer hashing & PRNG utilities.
 *
 * Everything in world generation is derived from these functions so that a
 * given seed reproduces the exact same world on every run and in every
 * chunk-load order. Only integer ops + IEEE754 multiplies are used, which are
 * bit-exact across JS engines. No Math.random() anywhere in core.
 *
 * The mixers are standard public-domain avalanche constructions
 * (splitmix/murmur-style finalizers).
 */

/** 32-bit avalanche mix. Maps int32 -> well distributed int32. */
export function mix32(h) {
  h |= 0;
  h = Math.imul(h ^ (h >>> 16), 0x21f0aaad);
  h = Math.imul(h ^ (h >>> 15), 0x735a2d97);
  h = h ^ (h >>> 15);
  return h | 0;
}

/** Hash of (seed, a). */
export function hash1(seed, a) {
  let h = (seed | 0) ^ Math.imul(a | 0, 0x9e3779b1);
  return mix32(h);
}

/** Hash of (seed, a, b). */
export function hash2(seed, a, b) {
  let h = (seed | 0) ^ Math.imul(a | 0, 0x9e3779b1) ^ Math.imul(b | 0, 0x85ebca77);
  h = mix32(h);
  return h;
}

/** Hash of (seed, a, b, c). */
export function hash3(seed, a, b, c) {
  let h = (seed | 0) ^ Math.imul(a | 0, 0x9e3779b1) ^ Math.imul(b | 0, 0x85ebca77) ^ Math.imul(c | 0, 0xc2b2ae3d);
  h = mix32(h);
  return h;
}

/** Hash -> float in [0, 1). */
export function toFloat01(h) {
  return (h >>> 0) / 4294967296;
}

export function hashFloat2(seed, a, b) {
  return toFloat01(hash2(seed, a, b));
}

export function hashFloat3(seed, a, b, c) {
  return toFloat01(hash3(seed, a, b, c));
}

/**
 * Small fast seeded PRNG (mulberry32-style stream over mix32).
 * Used for per-chunk decoration passes (ore veins etc).
 */
export function makeRng(seed) {
  let s = seed | 0;
  return {
    /** next float in [0,1) */
    next() {
      s = (s + 0x6d2b79f5) | 0;
      let t = mix32(s);
      return (t >>> 0) / 4294967296;
    },
    /** integer in [0, n) */
    nextInt(n) {
      return Math.floor(this.next() * n);
    },
    /** integer in [lo, hi] inclusive */
    range(lo, hi) {
      return lo + this.nextInt(hi - lo + 1);
    }
  };
}

/** Parse a user provided seed (string or number) into an int32. */
export function normalizeSeed(seed) {
  if (typeof seed === 'number' && Number.isFinite(seed)) return seed | 0;
  const str = String(seed ?? '');
  if (/^-?\d+$/.test(str.trim())) return Number(str.trim()) | 0;
  // string hash (djb2-style, then mixed)
  let h = 5381;
  for (let i = 0; i < str.length; i++) {
    h = (Math.imul(h, 33) ^ str.charCodeAt(i)) | 0;
  }
  return mix32(h);
}
