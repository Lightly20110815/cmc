import { describe, it, expect } from 'vitest';
import { mix32, hash2, hash3, hashFloat2, makeRng, normalizeSeed } from '../src/core/math/rng.js';
import { valueNoise2, fbm2, smoothstep, spline } from '../src/core/math/noise.js';

describe('rng', () => {
  it('mix32 is deterministic and int32', () => {
    expect(mix32(12345)).toBe(mix32(12345));
    expect(Number.isInteger(mix32(-7))).toBe(true);
    expect(mix32(1)).not.toBe(mix32(2));
  });

  it('hash2/hash3 depend on all arguments', () => {
    expect(hash2(1, 2, 3)).toBe(hash2(1, 2, 3));
    expect(hash2(1, 2, 3)).not.toBe(hash2(1, 3, 2));
    expect(hash2(1, 2, 3)).not.toBe(hash2(2, 2, 3));
    expect(hash3(9, 1, 2, 3)).not.toBe(hash3(9, 3, 2, 1));
  });

  it('hashFloat2 in [0,1) and well spread', () => {
    let min = 1, max = 0, sum = 0;
    const n = 10000;
    for (let i = 0; i < n; i++) {
      const f = hashFloat2(42, i, i * 31 + 7);
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThan(1);
      min = Math.min(min, f); max = Math.max(max, f); sum += f;
    }
    expect(min).toBeLessThan(0.01);
    expect(max).toBeGreaterThan(0.99);
    expect(sum / n).toBeGreaterThan(0.45);
    expect(sum / n).toBeLessThan(0.55);
  });

  it('makeRng streams are reproducible', () => {
    const a = makeRng(777), b = makeRng(777);
    for (let i = 0; i < 100; i++) expect(a.next()).toBe(b.next());
    const c = makeRng(778);
    expect(makeRng(777).next()).not.toBe(c.next());
  });

  it('makeRng range respects bounds', () => {
    const r = makeRng(5);
    for (let i = 0; i < 1000; i++) {
      const v = r.range(3, 6);
      expect(v).toBeGreaterThanOrEqual(3);
      expect(v).toBeLessThanOrEqual(6);
    }
  });

  it('normalizeSeed handles numbers and strings', () => {
    expect(normalizeSeed(123)).toBe(123);
    expect(normalizeSeed('123')).toBe(123);
    expect(normalizeSeed('-45')).toBe(-45);
    expect(normalizeSeed('hello')).toBe(normalizeSeed('hello'));
    expect(normalizeSeed('hello')).not.toBe(normalizeSeed('hellp'));
  });
});

describe('noise', () => {
  it('valueNoise2 deterministic, bounded, continuous', () => {
    expect(valueNoise2(1, 3.7, -2.2)).toBe(valueNoise2(1, 3.7, -2.2));
    for (let i = 0; i < 2000; i++) {
      const v = valueNoise2(9, i * 0.13, i * -0.31);
      expect(v).toBeGreaterThanOrEqual(-1);
      expect(v).toBeLessThanOrEqual(1);
    }
    // continuity: small step -> small delta
    const a = valueNoise2(9, 5.5, 5.5);
    const b = valueNoise2(9, 5.501, 5.5);
    expect(Math.abs(a - b)).toBeLessThan(0.05);
  });

  it('different seeds give different fields', () => {
    let diff = 0;
    for (let i = 0; i < 50; i++) {
      if (valueNoise2(1, i * 0.7, 3) !== valueNoise2(2, i * 0.7, 3)) diff++;
    }
    expect(diff).toBeGreaterThan(40);
  });

  it('fbm2 bounded and deterministic', () => {
    for (let i = 0; i < 500; i++) {
      const v = fbm2(4, i * 0.11, -i * 0.07, 4);
      expect(v).toBeGreaterThanOrEqual(-1);
      expect(v).toBeLessThanOrEqual(1);
    }
    expect(fbm2(4, 1.5, 2.5, 5)).toBe(fbm2(4, 1.5, 2.5, 5));
  });

  it('smoothstep clamps and interpolates', () => {
    expect(smoothstep(0, 1, -1)).toBe(0);
    expect(smoothstep(0, 1, 2)).toBe(1);
    expect(smoothstep(0, 1, 0.5)).toBeCloseTo(0.5);
  });

  it('spline interpolates through control points', () => {
    const pts = [[-1, 0], [0, 10], [1, 20]];
    expect(spline(pts, -2)).toBe(0);
    expect(spline(pts, -1)).toBe(0);
    expect(spline(pts, -0.5)).toBeCloseTo(5);
    expect(spline(pts, 0)).toBeCloseTo(10);
    expect(spline(pts, 0.5)).toBeCloseTo(15);
    expect(spline(pts, 5)).toBe(20);
  });
});
