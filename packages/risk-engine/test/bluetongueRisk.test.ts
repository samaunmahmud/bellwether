import { describe, expect, it } from 'vitest';
import {
  BTV_MIN_C,
  BTV_WINDOW_DAYS,
  bluetongueRisk,
  daysToDevelop,
  developmentPerDay,
  spreadLevel,
} from '../src/risks/bluetongueRisk';
import { addDays } from '../src/dates';
import type { DailyWeather, GroupContext } from '../src/types';
import { day } from './helpers';

const ewes: GroupContext = { species: 'sheep', livestockClass: 'EWES' };

/** `count` days ending the day before `before`, all at the same mean temperature. */
function run(before: string, count: number, tempMeanC: number): DailyWeather[] {
  return Array.from({ length: count }, (_, i) =>
    day({ date: addDays(before, -(count - i)), tempMeanC }),
  );
}

const reasonOn = (today: DailyWeather, history: DailyWeather[], group = ewes) =>
  bluetongueRisk.assess([today], { group, history })[0]!;

describe('developmentPerDay', () => {
  it('is nothing at or below the minimum temperature', () => {
    expect(BTV_MIN_C).toBe(12);
    expect(developmentPerDay(12)).toBe(0);
    expect(developmentPerDay(2)).toBe(0);
  });

  it('is 0.019 of the virus per degree above it', () => {
    expect(developmentPerDay(13)).toBeCloseTo(0.019, 6);
    expect(developmentPerDay(22)).toBeCloseTo(0.19, 6);
  });
});

describe('spreadLevel', () => {
  it.each([
    [5, 'HIGH'],
    [14, 'HIGH'],
    [14.1, 'MEDIUM'],
    [28, 'MEDIUM'],
    [28.1, 'LOW'],
    [Infinity, 'LOW'],
  ])('%s days to develop → %s', (days, level) => {
    expect(spreadLevel(days)).toBe(level);
  });
});

describe('daysToDevelop', () => {
  const temps = (days: DailyWeather[]) => new Map(days.map((d) => [d.date, d.tempMeanC]));

  it('is unknown without at least a fortnight of weather', () => {
    expect(daysToDevelop(temps(run('2026-08-01', 13, 20)), '2026-08-01')).toBeNull();
    expect(daysToDevelop(temps(run('2026-08-01', 14, 20)), '2026-08-01')).not.toBeNull();
  });

  it('matches the rate worked out by hand', () => {
    // 20°C is 8 above the minimum: 8 × 0.019 = 0.152 a day, so about 6.6 days.
    expect(daysToDevelop(temps(run('2026-08-01', 28, 20)), '2026-08-01')).toBeCloseTo(6.58, 2);
  });

  it('ignores days outside the window, and never divides by zero', () => {
    const cold = run('2026-11-01', BTV_WINDOW_DAYS, 6);
    const warmBefore = run(cold[0]!.date, 20, 25);
    expect(daysToDevelop(temps([...warmBefore, ...cold]), '2026-11-01')).toBe(Infinity);
  });
});

describe('bluetongueRisk.assess', () => {
  it('is HIGH in a warm summer, with the days the virus needs in the reason', () => {
    const today = day({ date: '2026-08-01', tempMeanC: 20 });
    const result = reasonOn(today, run('2026-08-01', BTV_WINDOW_DAYS, 20));
    expect(result.level).toBe('HIGH');
    expect(result.reason).toBe(
      "At the last four weeks' temperatures the virus needs about 7 days to develop in a midge: warm enough to spread quickly",
    );
    expect(result.score).toBeGreaterThan(70);
  });

  it('is MEDIUM when the virus develops, but slowly', () => {
    const today = day({ date: '2026-10-01', tempMeanC: 14 });
    const result = reasonOn(today, run('2026-10-01', BTV_WINDOW_DAYS, 14));
    expect(result.level).toBe('MEDIUM');
    expect(result.reason).toMatch(
      /about 26 days to develop in a midge: warm enough to spread slowly/,
    );
  });

  it('warns that midges infected in the warm weather may still be biting', () => {
    const summer = run('2026-10-15', 40, 20);
    const autumn = run('2026-12-01', 46, 8);
    const today = day({ date: '2026-12-01', tempMeanC: 8 });
    const result = reasonOn(today, [...summer, ...autumn]);
    expect(result.level).toBe('MEDIUM');
    // The window still reaches back into the warm spell on 4 November, a fortnight after it ended.
    expect(result.reason).toBe(
      'Now too cool for new spread, but midges infected before 2026-11-04 may still be biting',
    );
  });

  it('is LOW once that has long passed, or when it is too cold for midges to fly', () => {
    const longCold = run('2026-03-01', 120, 6);
    expect(reasonOn(day({ date: '2026-03-01', tempMeanC: 6 }), longCold).reason).toBe(
      'Too cool for the virus to develop in midges',
    );

    const afterSummer = [...run('2026-10-20', 40, 20), ...run('2026-12-01', 41, 2)];
    const freezing = reasonOn(day({ date: '2026-12-01', tempMeanC: 1.5 }), afterSummer);
    expect(freezing.level).toBe('LOW');
    expect(freezing.reason).toBe('Mean 1.5°C: too cold for midges to be active');
  });

  it('is LOW when the days before the window are unknown, rather than assuming warmth', () => {
    // Only three weeks of weather: the days before that can't be judged, so there is no warm spell to carry over.
    const result = reasonOn(day({ date: '2026-03-01', tempMeanC: 6 }), run('2026-03-01', 21, 6));
    expect(result.level).toBe('LOW');
    expect(result.reason).toBe('Too cool for the virus to develop in midges');
  });

  it('says when there is not enough past weather, instead of guessing', () => {
    const result = reasonOn(day({ date: '2026-08-01', tempMeanC: 20 }), run('2026-08-01', 5, 20));
    expect(result).toMatchObject({ level: 'LOW', score: 0 });
    expect(result.reason).toBe('Not enough past weather to judge bluetongue spread');
  });

  it('uses the forecast days themselves, not only the past', () => {
    const forecast = Array.from({ length: 14 }, (_, i) =>
      day({ date: addDays('2026-08-01', i), tempMeanC: 20 }),
    );
    const results = bluetongueRisk.assess(forecast, { group: ewes });
    expect(results.map((r) => r.level).slice(-1)).toEqual(['HIGH']);
    expect(results[0]!.reason).toBe('Not enough past weather to judge bluetongue spread');
  });

  it('notes a housed group without making it safe', () => {
    const result = reasonOn(day({ date: '2026-08-01', tempMeanC: 20 }), run('2026-08-01', 28, 20), {
      ...ewes,
      housed: true,
    });
    expect(result.level).toBe('HIGH');
    expect(result.reason).toMatch(/\(housed: fewer bites, but midges do come indoors\)$/);
  });
});

describe('bluetongueRisk.appliesTo and historyRange', () => {
  const warm = run('2026-08-01', BTV_WINDOW_DAYS, 20);
  const today = [day({ date: '2026-08-01', tempMeanC: 20 })];

  it('applies to both species when the past weather is there', () => {
    expect(bluetongueRisk.appliesTo!({ group: ewes, history: warm }, today)).toBe(true);
    expect(bluetongueRisk.appliesTo!({ group: { species: 'cattle' }, history: warm }, today)).toBe(
      true,
    );
    expect(bluetongueRisk.animals).toEqual(['sheep', 'cattle']);
  });

  it('does not apply without a group, without past weather, or with no days', () => {
    expect(bluetongueRisk.appliesTo!({ history: warm }, today)).toBe(false);
    expect(bluetongueRisk.appliesTo!({ group: ewes }, today)).toBe(false);
    expect(bluetongueRisk.appliesTo!({ group: ewes, history: warm }, [])).toBe(false);
  });

  it('asks for the four weeks that matter, plus the carry-over before them', () => {
    expect(bluetongueRisk.historyRange!('2026-08-01')).toEqual({
      start: '2026-04-05',
      end: '2026-07-31',
    });
  });
});

describe('bluetongueRisk.checks', () => {
  it('says to report it, and never names a product or a dose', () => {
    const all = [...bluetongueRisk.checks!.MEDIUM, ...bluetongueRisk.checks!.HIGH];
    expect(all.join(' ')).toMatch(/notifiable/);
    for (const check of all) expect(check).not.toMatch(/\b(dose|drench|product|mg|ml)\b/i);
  });
});
