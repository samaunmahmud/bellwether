import { Icon } from './Icon';
import type { HeatmapGroup, VaccineCourseTiming } from '../types';

/**
 * How long is left to vaccinate before the bluetongue risk arrives.
 *
 * A risk level for next month is no use on its own: a cow needs two injections three weeks apart
 * and then three or four more weeks before the immunity is there. What a farmer needs from a
 * forecast is the last day they could start and still be covered.
 */
export function VaccinationWindow({ groups }: { groups: HeatmapGroup[] }) {
  const withDeadline = groups.filter((group) => group.forecast.vaccination?.riskArrives);
  if (withDeadline.length === 0) return null;

  return (
    <section
      className="rounded-xl border border-slate-200 bg-white p-4"
      aria-labelledby="vaccination-window"
    >
      <h2
        id="vaccination-window"
        className="flex items-center gap-2 text-base font-semibold text-slate-900"
      >
        <Icon name="medicine" size={18} />
        Time left to vaccinate
      </h2>

      <ul className="mt-3 space-y-4">
        {withDeadline.map((group) => {
          const lead = group.forecast.vaccination!;
          return (
            <li key={group.id}>
              <p
                className={`text-sm ${lead.anyInTime ? 'text-slate-700' : 'font-medium text-amber-800'}`}
              >
                {!lead.anyInTime && (
                  <span className="mr-1 inline-block align-text-bottom">
                    <Icon name="alert" size={16} />
                  </span>
                )}
                <strong className="font-semibold text-slate-900">{group.name}:</strong>{' '}
                {lead.summary}
              </p>
              <ul className="mt-1.5 space-y-1 text-xs text-slate-600">
                {lead.courses.map((course) => (
                  <li key={course.vaccine.id}>
                    <Course timing={course} />
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>

      <p className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-500">
        Course lengths are from each vaccine's Summary of Product Characteristics. A finished course
        is not a guarantee: vaccinated animals can still carry and spread the virus. Which vaccine,
        and whether to vaccinate at all, is a decision for your vet.
      </p>
    </section>
  );
}

const TONE: Record<VaccineCourseTiming['verdict'], string> = {
  TIME_TO_START: 'text-slate-600',
  START_TODAY: 'font-medium text-amber-800',
  TOO_LATE: 'text-slate-400 line-through decoration-slate-300',
  NO_RISK_FORECAST: 'text-slate-600',
};

function Course({ timing }: { timing: VaccineCourseTiming }) {
  return (
    <span className={TONE[timing.verdict]}>
      <span className="font-medium">{timing.vaccine.name}</span>
      {timing.startBy && timing.verdict !== 'TOO_LATE' && <> — start by {timing.startBy}</>}
      {timing.verdict === 'TOO_LATE' && <> — too late for this risk</>}
      {/* Said out loud, because it is the one figure here that is not measured. */}
      {!timing.vaccine.onsetEstablished && (
        <span className="ml-1 text-slate-400">
          (onset of immunity in cattle is not established; 21 days assumed)
        </span>
      )}
    </span>
  );
}
