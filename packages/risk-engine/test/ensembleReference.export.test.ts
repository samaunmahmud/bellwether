import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { assessEnsemble, type EnsembleMember } from '../src/ensemble';
import { tickRisk } from '../src/risks/tickRisk';
import members from './fixtures/ensemble-members.json' with { type: 'json' };
import stats from './fixtures/ensemble-stats.json' with { type: 'json' };

/**
 * Writes what the TypeScript engine makes of the shared fixture, for the Python reference in
 * packages/risk-engine-py to check independently (see the `ensemble-reference` CI job).
 *
 * The committed file is also a golden record: CI regenerates it and fails if it has moved, so
 * a change to the statistics has to be an intended, reviewed change.
 */
const OUTPUT = new URL('./fixtures/ensemble-stats.json', import.meta.url);

describe('ensemble reference export', () => {
  const produced = assessEnsemble(tickRisk, members.members as EnsembleMember[]);

  it('writes the statistics for the shared fixture', () => {
    writeFileSync(OUTPUT, `${JSON.stringify({ risk: tickRisk.id, days: produced }, null, 2)}\n`);

    expect(produced).toHaveLength(14);
    expect(produced.map((d) => d.confidence.memberCount)).toEqual([
      ...Array(10).fill(31),
      ...Array(4).fill(27),
    ]);
  });

  it('matches the committed golden record', () => {
    expect({ risk: tickRisk.id, days: produced }).toEqual(stats);
  });

  it('finds genuine disagreement in the fixture, not a run of certainties', () => {
    const split = produced.filter((d) => d.confidence.agreementLabel === 'SPLIT');

    expect(split.length).toBeGreaterThan(0);
    expect(produced.some((d) => d.confidence.probability.HIGH > 0 && d.level !== 'HIGH')).toBe(
      true,
    );
  });
});
