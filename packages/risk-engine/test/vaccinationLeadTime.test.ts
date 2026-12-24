import { describe, expect, it } from 'vitest';
import { COURSES, vaccinationLeadTime } from '../src/vaccinationLeadTime';
import type { DailyRisk, RiskLevel } from '../src/types';
import { addDays } from '../src/dates';

const TODAY = '2026-05-01';

/** A forecast that sits at `before` and then goes to `level` on `from`. */
function forecast(
  from: string | null,
  level: RiskLevel = 'HIGH',
  before: RiskLevel = 'LOW',
): DailyRisk[] {
  return Array.from({ length: 120 }, (_, i) => {
    const date = addDays(TODAY, i);
    const reached = from !== null && date >= from;
    return { date, level: reached ? level : before, score: reached ? 80 : 10, reason: 'test' };
  });
}

const forVaccine = (result: ReturnType<typeof vaccinationLeadTime>, name: string) =>
  result.courses.find((one) => one.vaccine.name === name)!;

describe('the published courses', () => {
  it('are listed quickest first, which is also latest to start', () => {
    for (const species of ['sheep', 'cattle'] as const) {
      const days = COURSES[species].map((v) => v.totalDays);
      expect(days).toEqual([...days].sort((a, b) => a - b));
    }
  });

  it('match the Summaries of Product Characteristics', () => {
    // Sheep: Bultavo and Syvazul are a single dose; Bluevac is two, three weeks apart.
    expect(
      COURSES.sheep.map((v) => [v.name, v.doses, v.daysBetweenDoses, v.onsetDays, v.totalDays]),
    ).toEqual([
      ['Bultavo 3', 1, 0, 21, 21],
      ['Syvazul BTV 3', 1, 0, 28, 28],
      ['Bluevac-3', 2, 21, 21, 42],
    ]);
    // Cattle: all three are two doses three weeks apart.
    expect(
      COURSES.cattle.map((v) => [v.name, v.doses, v.daysBetweenDoses, v.onsetDays, v.totalDays]),
    ).toEqual([
      ['Bultavo 3', 2, 21, 21, 42],
      ['Bluevac-3', 2, 21, 21, 42],
      ['Syvazul BTV 3', 2, 21, 28, 49],
    ]);
  });

  it('says plainly that the cattle onset figure is not from the datasheet', () => {
    expect(COURSES.sheep.every((v) => v.onsetEstablished)).toBe(true);
    expect(COURSES.cattle.every((v) => v.onsetEstablished)).toBe(false);
  });
});

describe('when the risk is still weeks away', () => {
  const result = vaccinationLeadTime(forecast('2026-07-01'), 'cattle', TODAY);

  it('gives the last day to start each course', () => {
    // 1 July minus 42 days for Bultavo, minus 49 for Syvazul.
    expect(forVaccine(result, 'Bultavo 3').startBy).toBe('2026-05-20');
    expect(forVaccine(result, 'Syvazul BTV 3').startBy).toBe('2026-05-13');
    expect(forVaccine(result, 'Bultavo 3').daysSpare).toBe(19);
    expect(result.anyInTime).toBe(true);
  });

  it('names the second injection, because the course is what takes the time', () => {
    expect(forVaccine(result, 'Bultavo 3').secondDoseOn).toBe('2026-05-22');
    expect(forVaccine(result, 'Bultavo 3').advice).toContain('two injections 21 days apart');
  });

  it('leads with the latest date that still works', () => {
    expect(result.summary).toContain('reaches HIGH on 2026-07-01');
    expect(result.summary).toContain('last day to start cattle on Bultavo 3 is 2026-05-20');
  });
});

describe('when it is the last day', () => {
  it('says so rather than giving a date that is today', () => {
    // Sheep on Bultavo need 21 days, so a risk arriving on 22 May is exactly today's deadline.
    const result = vaccinationLeadTime(forecast('2026-05-22'), 'sheep', TODAY);

    expect(forVaccine(result, 'Bultavo 3').verdict).toBe('START_TODAY');
    expect(forVaccine(result, 'Bultavo 3').daysSpare).toBe(0);
    expect(forVaccine(result, 'Bultavo 3').advice).toContain('last day to start');
    expect(forVaccine(result, 'Bultavo 3').secondDoseOn).toBeNull();
  });
});

describe('when it is already too late', () => {
  const result = vaccinationLeadTime(forecast('2026-05-10'), 'cattle', TODAY);

  it('says so, and still says vaccinating is worth it', () => {
    const bultavo = forVaccine(result, 'Bultavo 3');
    expect(bultavo.verdict).toBe('TOO_LATE');
    expect(bultavo.daysSpare).toBe(-33);
    expect(bultavo.advice).toContain('not be covered until 2026-06-12');
    expect(bultavo.advice).toContain('33 days after the risk arrives');
    expect(result.anyInTime).toBe(false);
    expect(result.summary).toContain('no course can be finished by then');
    expect(result.summary).toContain('speak to your vet');
  });
});

describe('when the forecast never gets there', () => {
  const result = vaccinationLeadTime(forecast(null), 'sheep', TODAY);

  it('has no deadline and says when a course started today would cover them', () => {
    expect(result.riskArrives).toBeNull();
    expect(result.anyInTime).toBe(false);
    expect(forVaccine(result, 'Bultavo 3').verdict).toBe('NO_RISK_FORECAST');
    expect(forVaccine(result, 'Bultavo 3').startBy).toBeNull();
    expect(forVaccine(result, 'Bultavo 3').daysSpare).toBeNull();
    expect(result.summary).toContain('No high bluetongue risk in this forecast');
    // 1 May + 21 days on the quickest course.
    expect(result.summary).toContain('cover them from 2026-05-22');
  });
});

describe('what counts as the risk arriving', () => {
  it('takes the first day at or above the level asked for', () => {
    const medium = vaccinationLeadTime(forecast('2026-06-20', 'MEDIUM'), 'sheep', TODAY, 'MEDIUM');
    expect(medium.riskArrives).toBe('2026-06-20');

    // The same forecast, asked about HIGH, never gets there.
    expect(
      vaccinationLeadTime(forecast('2026-06-20', 'MEDIUM'), 'sheep', TODAY, 'HIGH').riskArrives,
    ).toBeNull();

    // A HIGH day counts when MEDIUM was asked for, because it is worse.
    expect(
      vaccinationLeadTime(forecast('2026-06-20', 'HIGH'), 'sheep', TODAY, 'MEDIUM').riskArrives,
    ).toBe('2026-06-20');
  });

  it('ignores a day that has already gone', () => {
    const past = forecast('2026-04-01').map((day) => ({ ...day }));
    past.unshift({ date: '2026-04-20', level: 'HIGH', score: 90, reason: 'yesterday' });

    expect(vaccinationLeadTime(past, 'sheep', TODAY).riskArrives).toBe(TODAY);
  });

  it('counts one day of plain English as a day, not days', () => {
    // Sheep on Bultavo: 21 days, so a risk on 23 May leaves exactly one day spare.
    const result = vaccinationLeadTime(forecast('2026-05-23'), 'sheep', TODAY);
    expect(forVaccine(result, 'Bultavo 3').advice).toContain('1 day from now');
  });
});
