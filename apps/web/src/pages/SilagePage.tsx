import { useQuery } from '@apollo/client';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { PageHero } from '../components/photos';
import { SILAGE_FARM_QUERY, SILAGE_PLAN_QUERY } from '../graphql/silage';
import { fullDate, shortDay } from '../dates';
import type { FarmRole } from '../types';

type Crop = 'CLAMP' | 'BALE';
type Swath = 'SPREAD' | 'ROW';
type Verdict = 'GOOD' | 'MARGINAL' | 'POOR';

interface SilageWindow {
  mowDate: string;
  mowHour: number;
  verdict: Verdict;
  readyAfterHours: number | null;
  readyAt: string | null;
  tooDryAfterHours: number | null;
  maxWiltHours: number;
  waterToRemoveMm: number;
  dryingAvailableMm: number;
  limitedBy: 'WEATHER' | 'PLANT';
  rainOnSwathMm: number;
  rainBeforeMowMm: number;
  projectedDryMatterPct: number;
  reason: string;
}

interface Plan {
  fieldId: string | null;
  fieldName: string | null;
  generatedAt: string;
  crop: Crop;
  swath: Swath;
  band: { min: number; max: number };
  maxWiltHours: number;
  best: { mowDate: string } | null;
  windows: SilageWindow[];
}

interface FarmData {
  farm: {
    id: string;
    name: string;
    myRole: FarmRole;
    fields: Array<{ id: string; name: string }>;
  } | null;
}

const VERDICT_WORD: Record<Verdict, string> = {
  GOOD: 'Good',
  MARGINAL: 'Workable',
  POOR: 'No',
};

const CROP_WORD: Record<Crop, string> = { CLAMP: 'Clamp', BALE: 'Bales' };

const hourLabel = (hour: number) => `${String(hour).padStart(2, '0')}:00`;

/** "Thu 4 at 22:00" from a local ISO date-time. */
function pickUpLabel(readyAt: string): string {
  const [date = '', time = ''] = readyAt.split('T');
  return `${shortDay(date)} at ${time}`;
}

const DEFAULTS = {
  crop: 'CLAMP' as Crop,
  swath: 'SPREAD' as Swath,
  startingDryMatterPct: 18,
  freshYieldTPerHa: 25,
  mowHour: 10,
};

/**
 * v4.3: when the weather allows grass to be cut and wilted to target dry matter.
 *
 * The figures a farmer gives — standing dry matter and fresh yield — matter more to the answer
 * than anything the forecast says, so the form asks for them plainly and the page shows the
 * arithmetic it did with them rather than only a verdict.
 */
export function SilagePage() {
  const { id = '' } = useParams();
  const [form, setForm] = useState(DEFAULTS);
  const [fieldId, setFieldId] = useState('');

  const farmQuery = useQuery<FarmData>(SILAGE_FARM_QUERY, { variables: { farmId: id } });
  const planQuery = useQuery<{ silagePlan: Plan }>(SILAGE_PLAN_QUERY, {
    variables: {
      farmId: id,
      fieldId: fieldId || null,
      input: {
        crop: form.crop,
        swath: form.swath,
        startingDryMatterPct: form.startingDryMatterPct,
        freshYieldTPerHa: form.freshYieldTPerHa,
        mowHour: form.mowHour,
      },
    },
  });

  if (farmQuery.loading) return <p aria-live="polite">Loading the farm…</p>;
  if (farmQuery.error)
    return (
      <p className="error" role="alert">
        {farmQuery.error.message}
      </p>
    );
  const farm = farmQuery.data?.farm;
  if (!farm) return <h1>Farm not found</h1>;

  const plan = planQuery.data?.silagePlan;
  const best = plan?.windows.find((w) => w.mowDate === plan.best?.mowDate) ?? null;
  const number =
    (key: 'startingDryMatterPct' | 'freshYieldTPerHa' | 'mowHour') =>
    (event: React.ChangeEvent<HTMLInputElement>) =>
      setForm((f) => ({ ...f, [key]: Number(event.target.value) }));

  return (
    <section>
      <PageHero photo="storm" eyebrow={<Link to={`/farms/${farm.id}`}>{farm.name}</Link>}>
        <div>
          <h1>When can we cut?</h1>
          <p className="lead">
            Mowing days in the next fortnight, and whether the grass would wilt to the dry matter
            you need before rain gets into it.
          </p>
        </div>
      </PageHero>

      <form className="silage-form" onSubmit={(e) => e.preventDefault()}>
        <fieldset>
          <legend>The crop</legend>
          <label htmlFor="silage-field">Field</label>
          <select id="silage-field" value={fieldId} onChange={(e) => setFieldId(e.target.value)}>
            <option value="">Whole farm</option>
            {farm.fields.map((field) => (
              <option key={field.id} value={field.id}>
                {field.name}
              </option>
            ))}
          </select>

          <label htmlFor="silage-crop">Cutting for</label>
          <select
            id="silage-crop"
            value={form.crop}
            onChange={(e) => setForm((f) => ({ ...f, crop: e.target.value as Crop }))}
          >
            <option value="CLAMP">Clamp</option>
            <option value="BALE">Bales</option>
          </select>

          <label htmlFor="silage-swath">Swath</label>
          <select
            id="silage-swath"
            value={form.swath}
            onChange={(e) => setForm((f) => ({ ...f, swath: e.target.value as Swath }))}
          >
            <option value="SPREAD">Spread wide</option>
            <option value="ROW">Left in a row</option>
          </select>

          <label htmlFor="silage-dm">Standing dry matter (%)</label>
          <input
            id="silage-dm"
            type="number"
            min={10}
            max={40}
            step={0.5}
            value={form.startingDryMatterPct}
            onChange={number('startingDryMatterPct')}
            aria-describedby="silage-dm-help"
          />
          <p id="silage-dm-help" className="silage-form__help">
            Test it before cutting rather than guessing — it changes the answer more than the
            weather does.
          </p>

          <label htmlFor="silage-yield">Fresh yield (tonnes per hectare)</label>
          <input
            id="silage-yield"
            type="number"
            min={1}
            max={60}
            step={0.5}
            value={form.freshYieldTPerHa}
            onChange={number('freshYieldTPerHa')}
          />

          <label htmlFor="silage-mow">Mowing from</label>
          <input
            id="silage-mow"
            type="number"
            min={0}
            max={23}
            step={1}
            value={form.mowHour}
            onChange={number('mowHour')}
            aria-describedby="silage-mow-help"
          />
          <p id="silage-mow-help" className="silage-form__help">
            Hour of the day, once the dew has dried off.
          </p>
        </fieldset>
      </form>

      {planQuery.loading && <p aria-live="polite">Working out the windows…</p>}
      {planQuery.error && (
        <p className="error" role="alert">
          {planQuery.error.message}
        </p>
      )}

      {plan && !planQuery.loading && (
        <>
          <div className="stats" aria-live="polite">
            <div className="stat">
              <span className="stat__label">Best day to mow</span>
              <span className="stat__value">
                {best && best.verdict !== 'POOR' ? shortDay(best.mowDate) : 'None'}
              </span>
              <span className="stat__note">
                {best && best.verdict !== 'POOR'
                  ? `${VERDICT_WORD[best.verdict]}, mowing from ${hourLabel(best.mowHour)}`
                  : 'Nothing in the forecast gets the grass to target'}
              </span>
            </div>
            <div className="stat">
              <span className="stat__label">Target dry matter</span>
              <span className="stat__value">
                {plan.band.min}–{plan.band.max}%
              </span>
              <span className="stat__note">
                {CROP_WORD[plan.crop]}, wilt no longer than {plan.maxWiltHours} hours
              </span>
            </div>
            <div className="stat">
              <span className="stat__label">Water to take off</span>
              <span className="stat__value">
                {(plan.windows[0]?.waterToRemoveMm ?? 0).toFixed(2)} mm
              </span>
              <span className="stat__note">
                From {form.startingDryMatterPct}% to {plan.band.min}%, per square metre
              </span>
            </div>
          </div>

          {plan.windows.length === 0 ? (
            <p className="empty">
              The forecast does not reach far enough ahead to wilt a crop for {plan.maxWiltHours}{' '}
              hours. Try again when there is more of it.
            </p>
          ) : (
            <div className="table-scroll">
              <table className="records silage-table">
                <caption>
                  Every mowing day the forecast can answer for
                  {plan.fieldName ? `, at ${plan.fieldName}` : ', at the farm postcode'}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Mow</th>
                    <th scope="col">Verdict</th>
                    <th scope="col">Ready</th>
                    <th scope="col">Dry matter</th>
                    <th scope="col">Rain on swath</th>
                    <th scope="col">What it means</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.windows.map((w) => (
                    <tr key={w.mowDate} className={`verdict verdict--${w.verdict.toLowerCase()}`}>
                      <th scope="row">
                        <span className="silage-table__date">{fullDate(w.mowDate)}</span>
                        <span className="silage-table__hour">from {hourLabel(w.mowHour)}</span>
                      </th>
                      <td>
                        <span className={`pill pill--${w.verdict.toLowerCase()}`}>
                          {VERDICT_WORD[w.verdict]}
                        </span>
                      </td>
                      <td>
                        {w.readyAt ? (
                          <>
                            {pickUpLabel(w.readyAt)}
                            <span className="silage-table__hour"> ({w.readyAfterHours} h)</span>
                          </>
                        ) : (
                          <span className="silage-table__hour">Not in {w.maxWiltHours} h</span>
                        )}
                      </td>
                      <td>{w.projectedDryMatterPct.toFixed(1)}%</td>
                      <td>{w.rainOnSwathMm.toFixed(1)} mm</td>
                      <td>{w.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <details className="silage-working">
            <summary>Where these numbers come from</summary>
            <p>
              The dry matter bands ({plan.band.min}–{plan.band.max}% here) and the{' '}
              {plan.maxWiltHours}-hour wilt limit come from{' '}
              <a href="https://ahdb.org.uk/knowledge-library/adapting-silage-making-to-dry-weather">
                AHDB
              </a>{' '}
              and its{' '}
              <a href="https://projectblue.blob.core.windows.net/media/Default/Beef%20&%20Lamb/MakingGrassBR_191002_WEB-1.pdf">
                Making grass silage for Better Returns
              </a>{' '}
              manual;{' '}
              <a href="https://www.fwi.co.uk/livestock/grassland-management/6-tips-on-producing-grass-silage-at-optimal-dry-matter">
                Farmers Weekly
              </a>{' '}
              puts the clamp band a little higher, at 32–34%, and gives the rate cut grass loses
              water at. The drying demand is FAO-56 reference evapotranspiration from the forecast.
              How much of that a lying swath actually achieves, and how much rain spoils it, are our
              own assumptions and are not taken from a source.
            </p>
            <p>
              Growth stage is not in this at all, and AHDB says it matters more to the feed value
              than anything else you control. Nor is ground-bearing capacity beyond recent rain, or
              whether a contractor is free.
            </p>
          </details>

          <p className="disclaimer" role="note">
            This reads the weather forecast. It is not advice on when to cut, and gives none on
            additives, products or doses.
          </p>
        </>
      )}
    </section>
  );
}
