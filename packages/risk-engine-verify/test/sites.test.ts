import { describe, expect, it } from 'vitest';
import { SITES } from '../src/sites';

describe('the places checked', () => {
  it('has a unique id and a name for each', () => {
    expect(new Set(SITES.map((s) => s.id)).size).toBe(SITES.length);
    for (const site of SITES) {
      expect(site.id).toMatch(/^[a-z-]+$/);
      expect(site.name.length).toBeGreaterThan(3);
    }
  });

  it('puts them all inside the UK', () => {
    for (const site of SITES) {
      expect(site.latitude, site.id).toBeGreaterThan(49.8);
      expect(site.latitude, site.id).toBeLessThan(61);
      expect(site.longitude, site.id).toBeGreaterThan(-8.5);
      expect(site.longitude, site.id).toBeLessThan(2);
    }
  });

  it('rounds coordinates to about a kilometre, finer than any model behind them', () => {
    for (const site of SITES) {
      expect(Number(site.latitude.toFixed(2)), site.id).toBe(site.latitude);
      expect(Number(site.longitude.toFixed(2)), site.id).toBe(site.longitude);
    }
  });

  it('spreads over upland and lowland rather than one corner', () => {
    const latitudes = SITES.map((s) => s.latitude);
    expect(Math.max(...latitudes) - Math.min(...latitudes)).toBeGreaterThan(5);
    expect(SITES.length).toBeGreaterThanOrEqual(6);
  });
});
