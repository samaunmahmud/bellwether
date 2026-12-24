"""Is there still time to vaccinate before the risk arrives?

A risk level for next Tuesday is no use on its own, because the thing you would do about
bluetongue takes weeks to work. Vaccination is the only proven protection — dips, insecticides
and repellents do not stop the virus — and an animal is not protected on the day it is injected.
A cow needs two injections three weeks apart and then three or four more weeks before the
immunity is there. So the question a farmer actually has is not "how bad will it be" but "have I
already left it too late".

Every number here is read off the vaccine's Summary of Product Characteristics. None of it is
ours. docs/vaccination.md lists each one against its source.

Two things this is careful about:

- For cattle, every one of the three SPCs says onset of immunity is "not established". The
  21-day figure used here is the UK veterinary guidance's working interpretation of a completed
  primary scheme, not a measured figure from the cattle section of the datasheet, and it is
  marked as such so that nobody mistakes one for the other.
- A completed course is not a guarantee. Vaccinated animals can still carry and spread the
  virus without showing signs; the vaccines reduce viraemia, and only Bultavo-3 in cattle is
  claimed to stop the virus entering the bloodstream at all.

The twin of packages/risk-engine/src/vaccinationLeadTime.ts; the tests check they agree.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal, Optional

from .dates import add_days, days_between
from .types import DailyRisk, RiskLevel, Species

VaccineId = Literal["BULTAVO_3", "BLUEVAC_3", "SYVAZUL_BTV_3"]
Verdict = Literal["NO_RISK_FORECAST", "TIME_TO_START", "START_TODAY", "TOO_LATE"]


@dataclass(frozen=True)
class VaccineCourse:
    id: VaccineId
    name: str
    #: Injections in the primary course.
    doses: int
    #: Days between the first and second injection, 0 for a single-dose course.
    days_between_doses: int
    #: Days after the last injection before immunity is there.
    onset_days: int
    #: True when the SPC says the onset of immunity is established for this species.
    onset_established: bool

    @property
    def total_days(self) -> int:
        """From the first injection to being protected."""
        return self.days_between_doses + self.onset_days


# Quickest course first. The order matters to the answer, not only to the display: the quickest
# course is also the one that can be left latest.
COURSES: dict[Species, list[VaccineCourse]] = {
    "sheep": [
        VaccineCourse("BULTAVO_3", "Bultavo 3", 1, 0, 21, True),
        VaccineCourse("SYVAZUL_BTV_3", "Syvazul BTV 3", 1, 0, 28, True),
        VaccineCourse("BLUEVAC_3", "Bluevac-3", 2, 21, 21, True),
    ],
    "cattle": [
        # "Onset of immunity: not established" on all three cattle sections; 21 days is the UK
        # veterinary guidance's working figure for a completed primary scheme.
        VaccineCourse("BULTAVO_3", "Bultavo 3", 2, 21, 21, False),
        VaccineCourse("BLUEVAC_3", "Bluevac-3", 2, 21, 21, False),
        VaccineCourse("SYVAZUL_BTV_3", "Syvazul BTV 3", 2, 21, 28, False),
    ],
}

_ORDER: dict[RiskLevel, int] = {"LOW": 0, "MEDIUM": 1, "HIGH": 2}


@dataclass(frozen=True)
class CourseTiming:
    vaccine: VaccineCourse
    verdict: Verdict
    #: The last day the first injection could be given, ISO. None when there is no risk date.
    start_by: Optional[str]
    #: Days between today and that date. Negative once it has passed.
    days_spare: Optional[int]
    #: When the second injection would be due, ISO. None for a single-dose course.
    second_dose_on: Optional[str]
    #: When the animals would be protected if the course started today, ISO.
    protected_from: str
    advice: str


@dataclass(frozen=True)
class LeadTime:
    species: Species
    #: The first day the forecast reaches the level asked about, ISO, or None.
    risk_arrives: Optional[str]
    risk_level: RiskLevel
    courses: list[CourseTiming]
    #: True when at least one course could still be finished in time.
    any_in_time: bool
    summary: str


def vaccination_lead_time(
    forecast: list[DailyRisk],
    species: Species,
    today: str,
    level: RiskLevel = "HIGH",
) -> LeadTime:
    """The last day to start each course so the animals are covered before the risk arrives."""
    arrival = next(
        (day for day in forecast if _at_least(day.level, level) and day.date >= today),
        None,
    )
    risk_arrives = arrival.date if arrival else None

    courses = [_timing(vaccine, risk_arrives, today) for vaccine in COURSES[species]]
    any_in_time = any(one.verdict in ("TIME_TO_START", "START_TODAY") for one in courses)

    return LeadTime(
        species=species,
        risk_arrives=risk_arrives,
        risk_level=level,
        courses=courses,
        any_in_time=any_in_time,
        summary=_summarise(species, risk_arrives, courses, any_in_time, level),
    )


def _timing(vaccine: VaccineCourse, risk_arrives: Optional[str], today: str) -> CourseTiming:
    protected_from = add_days(today, vaccine.total_days)
    second_dose_on = add_days(today, vaccine.days_between_doses) if vaccine.doses > 1 else None

    if risk_arrives is None:
        return CourseTiming(
            vaccine=vaccine,
            verdict="NO_RISK_FORECAST",
            start_by=None,
            days_spare=None,
            second_dose_on=second_dose_on,
            protected_from=protected_from,
            advice=f"Start today and they would be covered from {protected_from}.",
        )

    start_by = add_days(risk_arrives, -vaccine.total_days)
    days_spare = days_between(today, start_by)
    verdict: Verdict = (
        "TIME_TO_START" if days_spare > 0 else "START_TODAY" if days_spare == 0 else "TOO_LATE"
    )
    return CourseTiming(
        vaccine=vaccine,
        verdict=verdict,
        start_by=start_by,
        days_spare=days_spare,
        second_dose_on=second_dose_on,
        protected_from=protected_from,
        advice=_advice_for(verdict, vaccine, start_by, days_spare, protected_from, risk_arrives),
    )


def _advice_for(
    verdict: Verdict,
    vaccine: VaccineCourse,
    start_by: str,
    days_spare: int,
    protected_from: str,
    risk_arrives: str,
) -> str:
    course = (
        f"two injections {vaccine.days_between_doses} days apart, then {vaccine.onset_days} days"
        if vaccine.doses > 1
        else f"one injection, then {vaccine.onset_days} days"
    )
    if verdict == "TIME_TO_START":
        return (
            f"{course}. Start by {start_by} — {_plural(days_spare, 'day')} from now — "
            f"to be covered before {risk_arrives}."
        )
    if verdict == "START_TODAY":
        return f"{course}. Today is the last day to start and still be covered before {risk_arrives}."
    return (
        f"{course}. Starting now, they would not be covered until {protected_from}, which is "
        f"{_plural(-days_spare, 'day')} after the risk arrives. Worth starting anyway for the "
        f"rest of the season, but it will not cover {risk_arrives}."
    )


def _summarise(
    species: Species,
    risk_arrives: Optional[str],
    courses: list[CourseTiming],
    any_in_time: bool,
    level: RiskLevel,
) -> str:
    animals = "sheep" if species == "sheep" else "cattle"
    # COURSES is quickest first, so the head of the list is both the soonest cover and the latest
    # possible start.
    if risk_arrives is None:
        return (
            f"No {level.lower()} bluetongue risk in this forecast. If you started {animals} "
            f"today, the quickest course would cover them from {courses[0].protected_from}."
        )
    if not any_in_time:
        return (
            f"Bluetongue risk reaches {level} on {risk_arrives}, and no course can be finished "
            "by then. Vaccinating now still protects them for the rest of the season — speak to "
            "your vet."
        )
    latest = next(one for one in courses if one.verdict != "TOO_LATE")
    return (
        f"Bluetongue risk reaches {level} on {risk_arrives}. The last day to start {animals} "
        f"on {latest.vaccine.name} is {latest.start_by}."
    )


def _at_least(level: RiskLevel, wanted: RiskLevel) -> bool:
    return _ORDER[level] >= _ORDER[wanted]


def _plural(count: int, word: str) -> str:
    return f"{count} {word}{'' if count == 1 else 's'}"
