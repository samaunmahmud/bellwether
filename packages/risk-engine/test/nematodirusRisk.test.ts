import { describe, expect, it } from 'vitest';
import { LEVEL_SCORE } from '../src/levels';
import {
  NEMATODIRUS_HATCH_C,
  NEMATODIRUS_MAX_HATCH_C,
  NEMATODIRUS_WARMING_C,
  hatchLevel,
  inHatchSeason,
  nematodirusRisk,
} from '../src/risks/nematodirusRisk';
import type { GroupContext } from '../src/types';
import { day } from './helpers';

const lambsAtGrass: GroupContext = { species: 'sheep', lambsAtGrassThisSpring: true };

describe('hatchLevel (soil 8 and 10 °C)', () => {
  it('uses the named thresholds', () => {
    expect(NEMATODIRUS_WARMING_C).toBe(8);
    expect(NEMATODIRUS_HATCH_C).toBe(10);
    expect(NEMATODIRUS_MAX_HATCH_C).toBe(17);
  });

  it.each([
    [7.9, 'LOW'],
    [8, 'MEDIUM'],
    [8.1, 'MEDIUM'],
    [9.9, 'MEDIUM'],
    [10, 'HIGH'],
    [10.1, 'HIGH'],
    // SCOPS puts the hatch between 10 °C and 17 °C: warmer than that and it is not synchronised.
    [17, 'HIGH'],
    [17.1, 'MEDIUM'],
    [24, 'MEDIUM'],
  ])('%s °C → %s', (temp, level) => {
    expect(hatchLevel(temp)).toBe(level);
  });
});

describe('a spell too warm for a synchronised hatch', () => {
  it('does not start one, and says why', () => {
    const results = nematodirusRisk.assess([day({ date: '2026-06-02', soilTempMeanC: 19 })], {
      group: lambsAtGrass,
    });

    expect(results[0]?.level).toBe('MEDIUM');
    expect(results[0]?.reason).toContain('too warm for eggs to hatch together');
  });

  it('still carries over larvae from a hatch that already happened', () => {
    const days = [
      day({ date: '2026-05-20', soilTempMeanC: 11 }),
      day({ date: '2026-05-25', soilTempMeanC: 21 }),
    ];

    const results = nematodirusRisk.assess(days, { group: lambsAtGrass });

    expect(results[0]?.level).toBe('HIGH');
    expect(results[1]?.level).toBe('HIGH');
    expect(results[1]?.reason).toContain('a hatch was likely from 2026-05-20');
  });
});

describe('inHatchSeason (March–June)', () => {
  it.each([
    ['2026-02-28', false],
    ['2026-03-01', true],
    ['2026-06-30', true],
    ['2026-07-01', false],
  ])('%s → %s', (date, expected) => {
    expect(inHatchSeason(date)).toBe(expected);
  });
});

describe('nematodirusRisk.assess', () => {
  const ctx = { group: lambsAtGrass };

  it('is LOW outside the spring hatch period, whatever the soil', () => {
    const [r] = nematodirusRisk.assess([day({ date: '2026-08-01', soilTempMeanC: 15 })], ctx);
    expect(r).toEqual({
      date: '2026-08-01',
      level: 'LOW',
      score: LEVEL_SCORE.LOW,
      reason: 'Outside the spring hatch period (March–June)',
    });
  });

  it('is LOW while the soil is cold', () => {
    const [r] = nematodirusRisk.assess([day({ date: '2026-04-01', soilTempMeanC: 6.04 })], ctx);
    expect(r!.level).toBe('LOW');
    expect(r!.reason).toBe('Soil 6.0°C: too cold for a mass hatch');
  });

  it('is MEDIUM as the soil warms towards the trigger', () => {
    const [r] = nematodirusRisk.assess([day({ date: '2026-04-01', soilTempMeanC: 8.6 })], ctx);
    expect(r!.level).toBe('MEDIUM');
    expect(r!.reason).toBe('Soil 8.6°C: warming towards the 10°C hatch trigger');
  });

  it('is HIGH once the soil reaches the trigger', () => {
    const [r] = nematodirusRisk.assess([day({ date: '2026-04-01', soilTempMeanC: 10.4 })], ctx);
    expect(r!.level).toBe('HIGH');
    expect(r!.reason).toBe('Soil 10.4°C, at or above the 10°C hatch trigger: mass hatch likely');
  });

  it('stays HIGH on cooler days after a hatch, naming when it started', () => {
    const results = nematodirusRisk.assess(
      [
        day({ date: '2026-04-01', soilTempMeanC: 7 }),
        day({ date: '2026-04-02', soilTempMeanC: 10.5 }),
        day({ date: '2026-04-03', soilTempMeanC: 7.5 }),
      ],
      ctx,
    );
    expect(results.map((r) => r.level)).toEqual(['LOW', 'HIGH', 'HIGH']);
    expect(results[2]!.reason).toBe(
      'Soil 7.5°C, but a hatch was likely from 2026-04-02: larvae may still be on pasture',
    );
    expect(results[2]!.score).toBeGreaterThanOrEqual(LEVEL_SCORE.HIGH);
  });

  it('drops the hatch carry-over after 14 days', () => {
    const days = Array.from({ length: 16 }, (_, i) =>
      day({
        date: `2026-04-${String(i + 1).padStart(2, '0')}`,
        soilTempMeanC: i === 0 ? 11 : 7,
      }),
    );
    const levels = nematodirusRisk.assess(days, ctx).map((r) => r.level);
    expect(levels[14]).toBe('HIGH'); // 14 days after 1 April
    expect(levels[15]).toBe('LOW'); // 15 days after
  });

  it('falls back to air temperature when there is no soil reading, and says so', () => {
    const [r] = nematodirusRisk.assess([day({ date: '2026-04-01', tempMeanC: 9 })], ctx);
    expect(r!.level).toBe('MEDIUM');
    expect(r!.reason).toBe('Air 9.0°C (no soil reading): warming towards the 10°C hatch trigger');
  });

  it('notes when the group is housed', () => {
    const [r] = nematodirusRisk.assess([day({ date: '2026-04-01', soilTempMeanC: 11 })], {
      group: { ...lambsAtGrass, housed: true },
    });
    expect(r!.reason).toMatch(/\(housed: lambs indoors aren't grazing\)$/);
  });

  it('maps soil temperature onto the chart score', () => {
    const score = (t: number) =>
      nematodirusRisk.assess([day({ date: '2026-04-01', soilTempMeanC: t })], ctx)[0]!.score;
    expect(score(4)).toBe(0);
    expect(score(8.5)).toBe(50);
    expect(score(14)).toBe(100);
  });

  it('works with no context', () => {
    const [r] = nematodirusRisk.assess([day({ date: '2026-05-01', soilTempMeanC: 12 })]);
    expect(r!.level).toBe('HIGH');
  });
});

describe('nematodirusRisk.appliesTo', () => {
  const spring = [day({ date: '2026-04-01' }), day({ date: '2026-04-14' })];

  it('applies to sheep with lambs at grass during the hatch period', () => {
    expect(nematodirusRisk.appliesTo!({ group: lambsAtGrass }, spring)).toBe(true);
  });

  it('applies to a lamb group even without the flag', () => {
    const group: GroupContext = { species: 'sheep', livestockClass: 'LAMBS' };
    expect(nematodirusRisk.appliesTo!({ group }, spring)).toBe(true);
  });

  it('applies when the forecast only starts the season', () => {
    const lateFeb = [day({ date: '2026-02-20' }), day({ date: '2026-03-05' })];
    expect(nematodirusRisk.appliesTo!({ group: lambsAtGrass }, lateFeb)).toBe(true);
  });

  it('does not apply outside the hatch period', () => {
    const autumn = [day({ date: '2026-09-01' }), day({ date: '2026-09-14' })];
    expect(nematodirusRisk.appliesTo!({ group: lambsAtGrass }, autumn)).toBe(false);
  });

  it('does not apply to ewes without lambs at grass, cattle, or no group', () => {
    expect(nematodirusRisk.appliesTo!({ group: { species: 'sheep' } }, spring)).toBe(false);
    expect(
      nematodirusRisk.appliesTo!({ group: { species: 'cattle', livestockClass: 'LAMBS' } }, spring),
    ).toBe(false);
    expect(nematodirusRisk.appliesTo!({}, spring)).toBe(false);
    expect(nematodirusRisk.appliesTo!({ group: lambsAtGrass }, [])).toBe(false);
  });
});

describe('nematodirusRisk.checks', () => {
  it('suggests general checks at MEDIUM and HIGH, never products', () => {
    const all = [...nematodirusRisk.checks!.MEDIUM, ...nematodirusRisk.checks!.HIGH];
    expect(all.length).toBeGreaterThan(0);
    for (const check of all) expect(check).not.toMatch(/\b(dose|drench|product|mg|ml)\b/i);
  });
});
