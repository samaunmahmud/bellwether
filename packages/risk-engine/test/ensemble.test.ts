import { describe, expect, it } from 'vitest';
import {
  assessEnsemble,
  singleMemberEnsemble,
  STRONG_AGREEMENT,
  type EnsembleMember,
} from '../src/ensemble';
import { tickRisk } from '../src/risks/tickRisk';
import { LEVEL_SCORE } from '../src/levels';
import type { DailyRisk, DailyWeather, RiskLevel, RiskModule } from '../src/types';
import { day } from './helpers';

/**
 * A module with deliberately trivial thresholds, so a test can set an exact distribution
 * across members without hunting for real weather that produces it: 2°C or more is HIGH,
 * 1°C is MEDIUM, colder is LOW.
 */
const scripted: RiskModule = {
  id: 'scripted',
  name: 'Scripted',
  category: 'farm',
  animals: ['sheep'],
  assess(days): DailyRisk[] {
    return days.map((d) => {
      const level: RiskLevel = d.tempMeanC >= 2 ? 'HIGH' : d.tempMeanC >= 1 ? 'MEDIUM' : 'LOW';
      return { date: d.date, level, score: LEVEL_SCORE[level], reason: `because ${level}` };
    });
  },
};

const DIAL: Record<RiskLevel, number> = { LOW: 0, MEDIUM: 1, HIGH: 2 };

/** One member whose days carry the given levels, one per day from 10 June. */
const scriptedMember = (memberId: number, levels: RiskLevel[]): EnsembleMember => ({
  memberId,
  days: levels.map((level, i) =>
    day({ date: `2026-06-${String(i + 10).padStart(2, '0')}`, tempMeanC: DIAL[level] }),
  ),
});

/** `count` members all reporting the same level on a single day. */
const uniform = (level: RiskLevel, count: number, from = 0): EnsembleMember[] =>
  Array.from({ length: count }, (_, i) => scriptedMember(from + i, [level]));

const assessDayOne = (members: EnsembleMember[]) => assessEnsemble(scripted, members)[0]!;

describe('assessEnsemble', () => {
  describe('probabilities', () => {
    it('reports the share of members at each level', () => {
      const result = assessDayOne([...uniform('HIGH', 3), ...uniform('LOW', 1, 3)]);

      expect(result.confidence.probability).toEqual({ LOW: 0.25, MEDIUM: 0, HIGH: 0.75 });
      expect(result.confidence.memberCount).toBe(4);
    });

    it('always sums to 1 across the three levels', () => {
      const result = assessDayOne([
        ...uniform('LOW', 5),
        ...uniform('MEDIUM', 7, 5),
        ...uniform('HIGH', 9, 12),
      ]);
      const { LOW, MEDIUM, HIGH } = result.confidence.probability;

      expect(LOW + MEDIUM + HIGH).toBeCloseTo(1, 12);
    });

    it('accumulates at-or-above from the level upwards', () => {
      const result = assessDayOne([
        ...uniform('LOW', 2),
        ...uniform('MEDIUM', 3, 2),
        ...uniform('HIGH', 5, 5),
      ]);

      expect(result.confidence.atOrAbove).toEqual({ MEDIUM: 0.8, HIGH: 0.5 });
    });
  });

  describe('headline level (highest level at least half the members reach)', () => {
    it('is HIGH when exactly half the members are HIGH', () => {
      const result = assessDayOne([...uniform('HIGH', 2), ...uniform('LOW', 2, 2)]);

      expect(result.level).toBe('HIGH');
    });

    it('is not HIGH when just under half the members are HIGH', () => {
      const result = assessDayOne([...uniform('HIGH', 2), ...uniform('LOW', 3, 2)]);

      expect(result.level).toBe('LOW');
      expect(result.confidence.atOrAbove.HIGH).toBeCloseTo(0.4, 12);
    });

    it('is MEDIUM when HIGH and MEDIUM together pass half but HIGH alone does not', () => {
      const result = assessDayOne([
        ...uniform('HIGH', 2),
        ...uniform('MEDIUM', 2, 2),
        ...uniform('LOW', 3, 4),
      ]);

      expect(result.level).toBe('MEDIUM');
    });

    it('is MEDIUM when the HIGH members alone fall short but lift MEDIUM-or-above past half', () => {
      const result = assessDayOne([
        ...uniform('LOW', 2),
        ...uniform('MEDIUM', 1, 2),
        ...uniform('HIGH', 2, 3),
      ]);

      // MEDIUM-or-above is 3/5, so MEDIUM is the highest level half the members reach.
      expect(result.level).toBe('MEDIUM');
    });

    it('is LOW when most members are LOW', () => {
      const result = assessDayOne([...uniform('LOW', 4), ...uniform('HIGH', 1, 4)]);

      expect(result.level).toBe('LOW');
      expect(result.confidence.probability.HIGH).toBeCloseTo(0.2, 12);
    });
  });

  describe('agreement', () => {
    it('is UNANIMOUS when every member lands on the headline level', () => {
      const result = assessDayOne(uniform('HIGH', 6));

      expect(result.confidence.agreement).toBe(1);
      expect(result.confidence.agreementLabel).toBe('UNANIMOUS');
    });

    it('is STRONG exactly on the threshold', () => {
      const result = assessDayOne([...uniform('HIGH', 7), ...uniform('LOW', 3, 7)]);

      expect(result.confidence.agreement).toBeCloseTo(STRONG_AGREEMENT, 12);
      expect(result.confidence.agreementLabel).toBe('STRONG');
    });

    it('is SPLIT just below the threshold', () => {
      const result = assessDayOne([...uniform('HIGH', 69), ...uniform('LOW', 31, 69)]);

      expect(result.confidence.agreementLabel).toBe('SPLIT');
    });

    it('is SINGLE_FORECAST for one member, and claims no probability spread', () => {
      const result = assessDayOne(uniform('MEDIUM', 1));

      expect(result.confidence.agreementLabel).toBe('SINGLE_FORECAST');
      expect(result.confidence.agreement).toBe(1);
      expect(result.confidence.memberCount).toBe(1);
    });
  });

  describe('score and reason', () => {
    it('averages the members\u2019 scores', () => {
      const result = assessDayOne([...uniform('HIGH', 1), ...uniform('LOW', 1, 1)]);

      expect(result.score).toBe(Math.round((LEVEL_SCORE.HIGH + LEVEL_SCORE.LOW) / 2));
    });

    it('takes the reason from members at the headline level, not the majority of all members', () => {
      // LOW is the headline, so the reason must be the LOW members' words.
      const result = assessDayOne([...uniform('LOW', 3), ...uniform('HIGH', 2, 3)]);

      expect(result.level).toBe('LOW');
      expect(result.reason).toBe('because LOW');
    });
  });

  describe('aligning members with different horizons', () => {
    it('keeps every date in order and counts only the members that cover it', () => {
      const members = [
        scriptedMember(0, ['HIGH', 'HIGH', 'HIGH']),
        scriptedMember(1, ['HIGH', 'HIGH']),
        scriptedMember(2, ['HIGH']),
      ];

      const result = assessEnsemble(scripted, members);

      expect(result.map((r) => r.date)).toEqual(['2026-06-10', '2026-06-11', '2026-06-12']);
      expect(result.map((r) => r.confidence.memberCount)).toEqual([3, 2, 1]);
    });

    it('drops dates that too few members cover', () => {
      const members = [
        scriptedMember(0, ['HIGH', 'HIGH', 'HIGH']),
        scriptedMember(1, ['HIGH', 'HIGH']),
        scriptedMember(2, ['HIGH']),
      ];

      const result = assessEnsemble(scripted, members, {}, { minMembers: 2 });

      expect(result.map((r) => r.date)).toEqual(['2026-06-10', '2026-06-11']);
    });

    it('treats minMembers below 1 as 1', () => {
      const result = assessEnsemble(scripted, uniform('LOW', 1), {}, { minMembers: 0 });

      expect(result).toHaveLength(1);
    });

    it('returns nothing for an ensemble with no members', () => {
      expect(assessEnsemble(scripted, [])).toEqual([]);
    });
  });

  describe('with a real module', () => {
    const mild = (date: string, tempMeanC: number): DailyWeather =>
      day({ date, tempMeanC, humidityMeanPct: 85 });

    it('turns disagreeing members into a probability rather than a single verdict', () => {
      // Tick risk is HIGH at mean >= 7C with humidity >= 80%. Three members clear it, one does not.
      const members: EnsembleMember[] = [
        { memberId: 0, days: [mild('2026-04-02', 9)] },
        { memberId: 1, days: [mild('2026-04-02', 8)] },
        { memberId: 2, days: [mild('2026-04-02', 7)] },
        { memberId: 3, days: [mild('2026-04-02', 6.5)] },
      ];

      const [result] = assessEnsemble(tickRisk, members);

      expect(result!.level).toBe('HIGH');
      expect(result!.confidence.probability.HIGH).toBe(0.75);
      expect(result!.confidence.agreementLabel).toBe('STRONG');
      expect(result!.reason).toMatch(/mild and humid/i);
    });

    it('passes the ensemble context through to the module', () => {
      const members: EnsembleMember[] = [{ memberId: 0, days: [mild('2026-04-02', 6)] }];

      const [plain] = assessEnsemble(tickRisk, members);
      const [exposed] = assessEnsemble(tickRisk, members, { highExposureHabitat: true });

      expect(plain!.level).toBe('MEDIUM');
      expect(exposed!.level).toBe('HIGH');
    });

    it('assesses each member as a whole series, so look-back modules stay self-consistent', () => {
      const seen: number[] = [];
      const counting: RiskModule = {
        ...scripted,
        assess(days) {
          seen.push(days.length);
          return scripted.assess(days);
        },
      };

      assessEnsemble(counting, [
        scriptedMember(0, ['LOW', 'LOW', 'LOW']),
        scriptedMember(1, ['LOW', 'LOW']),
      ]);

      expect(seen).toEqual([3, 2]);
    });
  });
});

describe('singleMemberEnsemble', () => {
  it('wraps a deterministic forecast as one member numbered 0', () => {
    const days = [day({ date: '2026-06-01' })];

    expect(singleMemberEnsemble(days)).toEqual([{ memberId: 0, days }]);
  });

  it('produces the same levels the module would give on its own', () => {
    const days = [day({ date: '2026-06-01', tempMeanC: 9, humidityMeanPct: 85 })];

    const direct = tickRisk.assess(days);
    const wrapped = assessEnsemble(tickRisk, singleMemberEnsemble(days));

    expect(wrapped.map((r) => r.level)).toEqual(direct.map((r) => r.level));
    expect(wrapped.map((r) => r.reason)).toEqual(direct.map((r) => r.reason));
    expect(wrapped[0]!.confidence.agreementLabel).toBe('SINGLE_FORECAST');
  });
});
