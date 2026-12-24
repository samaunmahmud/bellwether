import { addDays, daysBetween } from './dates';
import type { DailyRisk, RiskLevel, Species } from './types';

/*
 * Is there still time to vaccinate before the risk arrives?
 *
 * A risk level for next Tuesday is no use on its own, because the thing you would do about
 * bluetongue takes weeks to work. Vaccination is the only proven protection — dips, insecticides
 * and repellents do not stop the virus — and an animal is not protected on the day it is injected.
 * A cow needs two injections three weeks apart and then three or four more weeks before the
 * immunity is there. So the question a farmer actually has is not "how bad will it be" but "have I
 * already left it too late".
 *
 * Every number below is read off the vaccine's Summary of Product Characteristics. None of it is
 * ours. docs/vaccination.md lists each one against its source.
 *
 * Two things this is careful about:
 *
 * - For cattle, every one of the three SPCs says onset of immunity is "not established". The
 *   21-day figure used here is the UK veterinary guidance's working interpretation of a completed
 *   primary scheme, not a measured figure from the cattle section of the datasheet, and it is
 *   marked as such so that nobody mistakes one for the other.
 * - A completed course is not a guarantee. Vaccinated animals can still carry and spread the
 *   virus without showing signs; the vaccines reduce viraemia, and only Bultavo-3 in cattle is
 *   claimed to stop the virus entering the bloodstream at all.
 */

export type VaccineId = 'BULTAVO_3' | 'BLUEVAC_3' | 'SYVAZUL_BTV_3';

export interface VaccineCourse {
  id: VaccineId;
  name: string;
  /** Injections in the primary course. */
  doses: number;
  /** Days between the first and second injection, 0 for a single-dose course. */
  daysBetweenDoses: number;
  /** Days after the last injection before immunity is there. */
  onsetDays: number;
  /** True when the SPC says the onset of immunity is not established for this species. */
  onsetEstablished: boolean;
  /** From the first injection to being protected. */
  totalDays: number;
}

const course = (
  id: VaccineId,
  name: string,
  doses: number,
  daysBetweenDoses: number,
  onsetDays: number,
  onsetEstablished: boolean,
): VaccineCourse => ({
  id,
  name,
  doses,
  daysBetweenDoses,
  onsetDays,
  onsetEstablished,
  totalDays: daysBetweenDoses + onsetDays,
});

/**
 * The three BTV-3 vaccines available in the UK, by species, quickest course first.
 *
 * Sheep: Bultavo 3 and Syvazul are a single dose; Bluevac-3 is two, three weeks apart.
 * Cattle: all three are two doses three weeks apart.
 *
 * The order matters to the answer, not only to the display: the quickest course is also the one
 * that can be left latest, so the first entry is the one a farmer who has nearly run out of time
 * needs to see.
 */
export const COURSES: Record<Species, VaccineCourse[]> = {
  sheep: [
    course('BULTAVO_3', 'Bultavo 3', 1, 0, 21, true),
    course('SYVAZUL_BTV_3', 'Syvazul BTV 3', 1, 0, 28, true),
    course('BLUEVAC_3', 'Bluevac-3', 2, 21, 21, true),
  ],
  cattle: [
    // "Onset of immunity: not established" on all three cattle sections; 21 days is the UK
    // veterinary guidance's working figure for a completed primary scheme.
    course('BULTAVO_3', 'Bultavo 3', 2, 21, 21, false),
    course('BLUEVAC_3', 'Bluevac-3', 2, 21, 21, false),
    course('SYVAZUL_BTV_3', 'Syvazul BTV 3', 2, 21, 28, false),
  ],
};

export type Verdict =
  /** Nothing in the forecast crosses the level asked about. */
  | 'NO_RISK_FORECAST'
  /** There is time: start by the date given. */
  | 'TIME_TO_START'
  /** Today is the last day the course could be started and still be finished in time. */
  | 'START_TODAY'
  /** The course cannot be finished before the risk arrives. */
  | 'TOO_LATE';

export interface CourseTiming {
  vaccine: VaccineCourse;
  verdict: Verdict;
  /** The last day the first injection could be given, ISO. Null when there is no risk date. */
  startBy: string | null;
  /** Days between today and that date. Negative once it has passed. */
  daysSpare: number | null;
  /** When the second injection would be due, ISO. Null for a single-dose course. */
  secondDoseOn: string | null;
  /** When the animals would be protected if the course started today, ISO. */
  protectedFrom: string;
  advice: string;
}

export interface LeadTime {
  species: Species;
  /** The first day the forecast reaches the level asked about, ISO, or null. */
  riskArrives: string | null;
  riskLevel: RiskLevel;
  courses: CourseTiming[];
  /** True when at least one course could still be finished in time. */
  anyInTime: boolean;
  summary: string;
}

/**
 * Works out, for each vaccine, the last day to start so the animals are protected before the
 * forecast first reaches `level`.
 *
 * @param forecast the daily risk for one disease, oldest first
 * @param species which animals
 * @param today ISO date to count from
 * @param level the level worth protecting against; HIGH by default
 */
export function vaccinationLeadTime(
  forecast: DailyRisk[],
  species: Species,
  today: string,
  level: RiskLevel = 'HIGH',
): LeadTime {
  const arrival = forecast.find((day) => atLeast(day.level, level) && day.date >= today);
  const riskArrives = arrival ? arrival.date : null;

  const courses = COURSES[species].map((vaccine) => timing(vaccine, riskArrives, today));
  const anyInTime = courses.some(
    (one) => one.verdict === 'TIME_TO_START' || one.verdict === 'START_TODAY',
  );

  return {
    species,
    riskArrives,
    riskLevel: level,
    courses,
    anyInTime,
    summary: summarise(species, riskArrives, courses, anyInTime, level),
  };
}

function timing(vaccine: VaccineCourse, riskArrives: string | null, today: string): CourseTiming {
  const protectedFrom = addDays(today, vaccine.totalDays);
  const secondDoseOn = vaccine.doses > 1 ? addDays(today, vaccine.daysBetweenDoses) : null;

  if (riskArrives === null) {
    return {
      vaccine,
      verdict: 'NO_RISK_FORECAST',
      startBy: null,
      daysSpare: null,
      secondDoseOn,
      protectedFrom,
      advice: `Start today and they would be covered from ${protectedFrom}.`,
    };
  }

  const startBy = addDays(riskArrives, -vaccine.totalDays);
  const daysSpare = daysBetween(today, startBy);
  const verdict: Verdict =
    daysSpare > 0 ? 'TIME_TO_START' : daysSpare === 0 ? 'START_TODAY' : 'TOO_LATE';

  return {
    vaccine,
    verdict,
    startBy,
    daysSpare,
    secondDoseOn,
    protectedFrom,
    advice: adviceFor(verdict, vaccine, startBy, daysSpare, protectedFrom, riskArrives),
  };
}

function adviceFor(
  verdict: Verdict,
  vaccine: VaccineCourse,
  startBy: string,
  daysSpare: number,
  protectedFrom: string,
  riskArrives: string,
): string {
  const course =
    vaccine.doses > 1
      ? `two injections ${vaccine.daysBetweenDoses} days apart, then ${vaccine.onsetDays} days`
      : `one injection, then ${vaccine.onsetDays} days`;
  switch (verdict) {
    case 'TIME_TO_START':
      return `${course}. Start by ${startBy} — ${plural(daysSpare, 'day')} from now — to be covered before ${riskArrives}.`;
    case 'START_TODAY':
      return `${course}. Today is the last day to start and still be covered before ${riskArrives}.`;
    default:
      return `${course}. Starting now, they would not be covered until ${protectedFrom}, which is ${plural(
        -daysSpare,
        'day',
      )} after the risk arrives. Worth starting anyway for the rest of the season, but it will not cover ${riskArrives}.`;
  }
}

function summarise(
  species: Species,
  riskArrives: string | null,
  courses: CourseTiming[],
  anyInTime: boolean,
  level: RiskLevel,
): string {
  const animals = species === 'sheep' ? 'sheep' : 'cattle';
  // COURSES is quickest first, so the head of the list is both the soonest cover and the latest
  // possible start. No searching, and nothing to get wrong if a vaccine is added.
  const quickest = courses[0]!;
  if (riskArrives === null) {
    return `No ${level.toLowerCase()} bluetongue risk in this forecast. If you started ${animals} today, the quickest course would cover them from ${quickest.protectedFrom}.`;
  }
  if (!anyInTime) {
    return `Bluetongue risk reaches ${level} on ${riskArrives}, and no course can be finished by then. Vaccinating now still protects them for the rest of the season — speak to your vet.`;
  }
  const latest = courses.find((one) => one.verdict !== 'TOO_LATE')!;
  return `Bluetongue risk reaches ${level} on ${riskArrives}. The last day to start ${animals} on ${latest.vaccine.name} is ${latest.startBy}.`;
}

const ORDER: Record<RiskLevel, number> = { LOW: 0, MEDIUM: 1, HIGH: 2 };

function atLeast(level: RiskLevel, wanted: RiskLevel): boolean {
  return ORDER[level] >= ORDER[wanted];
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}
