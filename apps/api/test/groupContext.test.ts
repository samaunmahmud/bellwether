import { calfColdStressRisk, modulesForGroup } from '@bellwether/risk-engine';
import { describe, expect, it } from 'vitest';
import type { LivestockGroup } from '../src/domain/farm';
import { toGroupContext } from '../src/domain/groupContext';

const group = (over: Partial<LivestockGroup> = {}): LivestockGroup => ({
  id: 'g1',
  farmId: 'f1',
  name: 'Spring calvers',
  species: 'CATTLE',
  livestockClass: 'BEEF_CATTLE',
  headCount: 40,
  currentFieldId: null,
  housed: true,
  lastShearingDate: null,
  lambingStart: null,
  lambingEnd: null,
  lambsAtGrassThisSpring: false,
  cattleType: null,
  calvingStart: null,
  calvingEnd: null,
  archivedOn: null,
  archiveReason: null,
  ...over,
});

const day = (date: string) => ({
  date,
  tempMeanC: 2,
  tempMaxC: 5,
  tempMinC: -1,
  humidityMeanPct: 85,
  precipitationMm: 0,
});

describe('toGroupContext', () => {
  it('carries the sheep dates through', () => {
    const ctx = toGroupContext(
      group({ species: 'SHEEP', lambingStart: '2026-03-01', lambingEnd: '2026-03-20' }),
    );
    expect(ctx.species).toBe('sheep');
    expect(ctx.lambingStart).toBe('2026-03-01');
    expect(ctx.lambingEnd).toBe('2026-03-20');
  });

  it('carries the calving dates through, so calf cold stress can see them', () => {
    const ctx = toGroupContext(group({ calvingStart: '2026-02-01', calvingEnd: '2026-02-20' }));
    expect(ctx.species).toBe('cattle');
    expect(ctx.calvingStart).toBe('2026-02-01');
    expect(ctx.calvingEnd).toBe('2026-02-20');
  });

  it('leaves the calving dates null when there are none', () => {
    const ctx = toGroupContext(group());
    expect(ctx.calvingStart).toBeNull();
    expect(ctx.calvingEnd).toBeNull();
  });

  it('gives a calving group the calf cold stress module', () => {
    const ctx = toGroupContext(group({ calvingStart: '2026-02-01', calvingEnd: '2026-02-20' }));
    const days = [day('2026-02-10'), day('2026-02-14')];
    const ids = modulesForGroup({ group: ctx }, days).map((m) => m.id);
    expect(ids).toContain(calfColdStressRisk.id);
  });

  it('does not give it to a cattle group with no calving dates', () => {
    const ctx = toGroupContext(group());
    const days = [day('2026-02-10'), day('2026-02-14')];
    const ids = modulesForGroup({ group: ctx }, days).map((m) => m.id);
    expect(ids).not.toContain(calfColdStressRisk.id);
  });
});
