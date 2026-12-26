import { describe, expect, it } from 'vitest';
import { buildTestApp, fakeDays, fakeWeather, type Gql } from './fakes';

type Id = { id: string };

const PLAN = /* GraphQL */ `
  query ($farmId: ID!, $fieldId: ID, $input: SilageCutInput!) {
    silagePlan(farmId: $farmId, fieldId: $fieldId, input: $input) {
      location {
        latitude
        longitude
      }
      fieldId
      fieldName
      crop
      swath
      band {
        min
        max
      }
      maxWiltHours
      windows {
        mowDate
        mowHour
        verdict
        readyAfterHours
        readyAt
        tooDryAfterHours
        waterToRemoveMm
        rainOnSwathMm
        limitedBy
        projectedDryMatterPct
        reason
      }
      best {
        mowDate
        verdict
      }
    }
  }
`;

interface Window {
  mowDate: string;
  verdict: string;
  readyAfterHours: number | null;
  waterToRemoveMm: number;
  reason: string;
}

interface Plan {
  crop: string;
  band: { min: number; max: number };
  maxWiltHours: number;
  fieldId: string | null;
  fieldName: string | null;
  location: { latitude: number; longitude: number };
  windows: Window[];
  best: { mowDate: string; verdict: string } | null;
}

const CUT = {
  crop: 'CLAMP',
  swath: 'SPREAD',
  startingDryMatterPct: 18,
  freshYieldTPerHa: 25,
};

async function farmFor(gql: Gql) {
  const farm = await gql<{ createFarm: Id }>(
    `mutation { createFarm(input: { name: "Hill Farm", postcode: "UB8 3PH" }) { id } }`,
  );
  return farm.data!.createFarm.id;
}

/** A settled fortnight: enough drying demand to get first cut off. */
const drying = (overrides = {}) => fakeDays(14, { et0Mm: 4, precipitationMm: 0, ...overrides });

describe('silagePlan (v4.3)', () => {
  it('finds mowing days in a settled forecast, and names the band it used', async () => {
    const t = buildTestApp({ weather: fakeWeather(drying()).client });
    const ann = await t.signedIn();
    const farmId = await farmFor(ann);

    const res = await ann<{ silagePlan: Plan }>(PLAN, { farmId, input: CUT });
    expect(res.errors?.[0]?.message).toBeUndefined();
    const plan = res.data!.silagePlan;

    expect(plan.crop).toBe('CLAMP');
    expect(plan.band).toEqual({ min: 28, max: 32 });
    expect(plan.maxWiltHours).toBe(24);
    // 14 days of forecast, and the last day's wilt would run off the end of it.
    expect(plan.windows).toHaveLength(13);
    expect(plan.best?.verdict).toBe('GOOD');
    expect(plan.windows[0]!.readyAfterHours).toBeGreaterThan(0);
    expect(plan.windows[0]!.reason).toContain('28–32%');
  });

  it('says there is no window in a wet fortnight rather than inventing one', async () => {
    const t = buildTestApp({
      weather: fakeWeather(fakeDays(14, { et0Mm: 0.3, precipitationMm: 11 })).client,
    });
    const ann = await t.signedIn();
    const farmId = await farmFor(ann);

    const res = await ann<{ silagePlan: Plan }>(PLAN, { farmId, input: CUT });
    const plan = res.data!.silagePlan;
    expect(plan.windows.every((w) => w.verdict === 'POOR')).toBe(true);
    expect(plan.windows.every((w) => w.readyAfterHours === null)).toBe(true);
    expect(plan.best?.verdict).toBe('POOR');
  });

  it('uses a pinned field and reports which field it answered for', async () => {
    const weather = fakeWeather(drying());
    const t = buildTestApp({ weather: weather.client });
    const ann = await t.signedIn();
    const farmId = await farmFor(ann);
    const field = await ann<{ createField: Id }>(
      `mutation ($farmId: ID!) {
        createField(input: { farmId: $farmId, name: "Long Meadow", latitude: 51.5, longitude: -0.5 }) { id }
      }`,
      { farmId },
    );
    const fieldId = field.data!.createField.id;

    const res = await ann<{ silagePlan: Plan }>(PLAN, { farmId, fieldId, input: CUT });
    expect(res.errors?.[0]?.message).toBeUndefined();
    expect(res.data!.silagePlan.fieldName).toBe('Long Meadow');
    expect(res.data!.silagePlan.fieldId).toBe(fieldId);
    expect(res.data!.silagePlan.location).toEqual({ latitude: 51.5, longitude: -0.5 });
    expect(weather.calls.at(-1)).toEqual([51.5, -0.5]);
  });

  it('needs more off for bales, and allows longer to get it off', async () => {
    const t = buildTestApp({ weather: fakeWeather(drying()).client });
    const ann = await t.signedIn();
    const farmId = await farmFor(ann);

    const clamp = await ann<{ silagePlan: Plan }>(PLAN, { farmId, input: CUT });
    const bale = await ann<{ silagePlan: Plan }>(PLAN, {
      farmId,
      input: { ...CUT, crop: 'BALE' },
    });
    expect(bale.data!.silagePlan.band).toEqual({ min: 35, max: 45 });
    expect(bale.data!.silagePlan.maxWiltHours).toBe(48);
    expect(bale.data!.silagePlan.windows[0]!.waterToRemoveMm).toBeGreaterThan(
      clamp.data!.silagePlan.windows[0]!.waterToRemoveMm,
    );
  });

  it.each([
    [{ startingDryMatterPct: 5 }, /dry matter/i],
    [{ startingDryMatterPct: 60 }, /dry matter/i],
    [{ freshYieldTPerHa: 0 }, /yield/i],
    [{ freshYieldTPerHa: 500 }, /yield/i],
    [{ mowHour: 25 }, /hour of the day/i],
    // The schema's Int catches a fractional hour before the service sees it.
    [{ mowHour: 10.5 }, /non-integer/i],
  ])('refuses %j rather than answering confidently', async (fields, message) => {
    const t = buildTestApp({ weather: fakeWeather(drying()).client });
    const ann = await t.signedIn();
    const farmId = await farmFor(ann);

    const res = await ann(PLAN, { farmId, input: { ...CUT, ...fields } });
    expect(res.errors?.[0]?.message).toMatch(message);
  });

  it('will not answer for a farm that is not yours', async () => {
    const t = buildTestApp({ weather: fakeWeather(drying()).client });
    const ann = await t.signedIn();
    const bob = await t.signedIn('bob@example.com');
    const farmId = await farmFor(ann);

    const res = await bob(PLAN, { farmId, input: CUT });
    expect(res.errors?.[0]?.message).toBeTruthy();
    expect(res.data?.silagePlan ?? null).toBeNull();
  });

  it('will not answer without signing in', async () => {
    const t = buildTestApp({ weather: fakeWeather(drying()).client });
    const ann = await t.signedIn();
    const farmId = await farmFor(ann);

    const res = await t.gql(PLAN, { farmId, input: CUT });
    expect(res.errors?.[0]?.message).toBeTruthy();
  });

  it("will not answer for another farm's field", async () => {
    const t = buildTestApp({ weather: fakeWeather(drying()).client });
    const ann = await t.signedIn();
    const mine = await farmFor(ann);
    const other = await ann<{ createFarm: Id }>(
      `mutation { createFarm(input: { name: "Other", postcode: "UB8 3PH" }) { id } }`,
    );
    const field = await ann<{ createField: Id }>(
      `mutation ($farmId: ID!) { createField(input: { farmId: $farmId, name: "Theirs" }) { id } }`,
      { farmId: other.data!.createFarm.id },
    );

    const res = await ann(PLAN, {
      farmId: mine,
      fieldId: field.data!.createField.id,
      input: CUT,
    });
    expect(res.errors?.[0]?.message).toMatch(/not found/i);
  });
});
