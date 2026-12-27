import type { Forecast, RiskConfidence, RiskForecast, RiskLevel } from '../src/types';

const MEMBERS = 31;

/**
 * A plausible 31-member spread around the given level: most members on it, the rest either side.
 * Agreement eases off over the fortnight, the way a real ensemble does.
 */
export function fakeConfidence(level: RiskLevel, agreement: number): RiskConfidence {
  const rest = (1 - agreement) / 2;
  const probability: Record<RiskLevel, number> =
    level === 'HIGH'
      ? { LOW: rest, MEDIUM: rest, HIGH: agreement }
      : level === 'MEDIUM'
        ? { LOW: rest * 2, MEDIUM: agreement, HIGH: 0 }
        : { LOW: agreement, MEDIUM: rest * 2, HIGH: 0 };

  return {
    memberCount: MEMBERS,
    probability,
    atOrAbove: { MEDIUM: probability.MEDIUM + probability.HIGH, HIGH: probability.HIGH },
    agreement,
    agreementLabel: agreement >= 1 ? 'UNANIMOUS' : agreement >= 0.7 ? 'STRONG' : 'SPLIT',
  };
}

export const tickForecast: RiskForecast = {
  riskId: 'tick',
  name: 'Tick activity',
  category: 'PET',
  animals: ['dog', 'cat'],
  days: Array.from({ length: 14 }, (_, i) => ({
    date: `2026-06-${String(i + 1).padStart(2, '0')}`,
    level: i === 0 ? 'HIGH' : i % 2 ? 'MEDIUM' : 'LOW',
    score: i === 0 ? 85 : i % 2 ? 50 : 15,
    reason: i === 0 ? 'Mild and humid: ticks likely active' : 'Some tick activity possible',
    // Day 1 is all but settled; by day 14 the members have drifted apart.
    confidence: fakeConfidence(
      (i === 0 ? 'HIGH' : i % 2 ? 'MEDIUM' : 'LOW') as RiskLevel,
      Math.max(0.45, 0.95 - i * 0.04),
    ),
  })),
};

export const petForecast: Forecast = {
  location: { postcode: 'UB8 3PH', region: 'London' },
  generatedAt: '2026-06-01T09:00:00Z',
  risks: [tickForecast],
};

/** Adds the __typename fields Apollo's cache expects, so mocked responses match real ones. */
export function withTypenames(f: Forecast) {
  return {
    __typename: 'Forecast',
    ...f,
    location: { __typename: 'Location', ...f.location },
    risks: f.risks.map((r) => ({
      __typename: 'RiskForecast',
      ...r,
      days: r.days.map((d) => ({
        __typename: 'DailyRisk',
        ...d,
        confidence: d.confidence && {
          __typename: 'RiskConfidence',
          ...d.confidence,
          probability: { __typename: 'LevelProbabilities', ...d.confidence.probability },
          atOrAbove: { __typename: 'AtOrAbove', ...d.confidence.atOrAbove },
        },
      })),
    })),
  };
}
