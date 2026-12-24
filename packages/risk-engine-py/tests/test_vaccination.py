"""Is there still time to vaccinate before the risk arrives?

The twin of packages/risk-engine/test/vaccinationLeadTime.test.ts: the same cases, the same
expected dates, so the two engines cannot drift apart.
"""

from __future__ import annotations

from typing import Optional

import pytest

from bellwether_risk import COURSES, vaccination_lead_time
from bellwether_risk.dates import add_days
from bellwether_risk.types import DailyRisk, RiskLevel

TODAY = "2026-05-01"


def forecast(
    from_date: Optional[str], level: RiskLevel = "HIGH", before: RiskLevel = "LOW"
) -> list[DailyRisk]:
    """A forecast that sits at `before` and then goes to `level` on `from_date`."""
    days = []
    for i in range(120):
        date = add_days(TODAY, i)
        reached = from_date is not None and date >= from_date
        days.append(
            DailyRisk(
                date=date,
                level=level if reached else before,
                score=80 if reached else 10,
                reason="test",
            )
        )
    return days


def for_vaccine(result, name: str):
    return next(one for one in result.courses if one.vaccine.name == name)


def test_courses_are_quickest_first_which_is_also_latest_to_start():
    for species in ("sheep", "cattle"):
        days = [v.total_days for v in COURSES[species]]
        assert days == sorted(days)


def test_courses_match_the_summaries_of_product_characteristics():
    assert [
        (v.name, v.doses, v.days_between_doses, v.onset_days, v.total_days) for v in COURSES["sheep"]
    ] == [
        ("Bultavo 3", 1, 0, 21, 21),
        ("Syvazul BTV 3", 1, 0, 28, 28),
        ("Bluevac-3", 2, 21, 21, 42),
    ]
    assert [
        (v.name, v.doses, v.days_between_doses, v.onset_days, v.total_days) for v in COURSES["cattle"]
    ] == [
        ("Bultavo 3", 2, 21, 21, 42),
        ("Bluevac-3", 2, 21, 21, 42),
        ("Syvazul BTV 3", 2, 21, 28, 49),
    ]


def test_the_cattle_onset_figure_is_marked_as_not_from_the_datasheet():
    assert all(v.onset_established for v in COURSES["sheep"])
    assert not any(v.onset_established for v in COURSES["cattle"])


def test_weeks_away_gives_the_last_day_to_start_each_course():
    result = vaccination_lead_time(forecast("2026-07-01"), "cattle", TODAY)

    assert for_vaccine(result, "Bultavo 3").start_by == "2026-05-20"
    assert for_vaccine(result, "Syvazul BTV 3").start_by == "2026-05-13"
    assert for_vaccine(result, "Bultavo 3").days_spare == 19
    assert for_vaccine(result, "Bultavo 3").second_dose_on == "2026-05-22"
    assert "two injections 21 days apart" in for_vaccine(result, "Bultavo 3").advice
    assert result.any_in_time
    assert "reaches HIGH on 2026-07-01" in result.summary
    assert "last day to start cattle on Bultavo 3 is 2026-05-20" in result.summary


def test_the_last_possible_day_says_so_rather_than_giving_todays_date():
    result = vaccination_lead_time(forecast("2026-05-22"), "sheep", TODAY)
    bultavo = for_vaccine(result, "Bultavo 3")

    assert bultavo.verdict == "START_TODAY"
    assert bultavo.days_spare == 0
    assert "last day to start" in bultavo.advice
    assert bultavo.second_dose_on is None


def test_too_late_says_so_and_still_says_vaccinating_is_worth_it():
    result = vaccination_lead_time(forecast("2026-05-10"), "cattle", TODAY)
    bultavo = for_vaccine(result, "Bultavo 3")

    assert bultavo.verdict == "TOO_LATE"
    assert bultavo.days_spare == -33
    assert "not be covered until 2026-06-12" in bultavo.advice
    assert "33 days after the risk arrives" in bultavo.advice
    assert not result.any_in_time
    assert "no course can be finished by then" in result.summary
    assert "speak to your vet" in result.summary


def test_a_forecast_that_never_gets_there_has_no_deadline():
    result = vaccination_lead_time(forecast(None), "sheep", TODAY)

    assert result.risk_arrives is None
    assert not result.any_in_time
    assert for_vaccine(result, "Bultavo 3").verdict == "NO_RISK_FORECAST"
    assert for_vaccine(result, "Bultavo 3").start_by is None
    assert for_vaccine(result, "Bultavo 3").days_spare is None
    assert "No high bluetongue risk in this forecast" in result.summary
    assert "cover them from 2026-05-22" in result.summary


@pytest.mark.parametrize(
    "forecast_level,asked,expected",
    [("MEDIUM", "MEDIUM", "2026-06-20"), ("MEDIUM", "HIGH", None), ("HIGH", "MEDIUM", "2026-06-20")],
)
def test_the_risk_arrives_on_the_first_day_at_or_above_the_level_asked_for(
    forecast_level: RiskLevel, asked: RiskLevel, expected: Optional[str]
):
    result = vaccination_lead_time(forecast("2026-06-20", forecast_level), "sheep", TODAY, asked)
    assert result.risk_arrives == expected


def test_a_day_that_has_already_gone_is_ignored():
    past = [DailyRisk(date="2026-04-20", level="HIGH", score=90, reason="yesterday")]
    past.extend(forecast("2026-04-01"))

    assert vaccination_lead_time(past, "sheep", TODAY).risk_arrives == TODAY


def test_one_day_of_plain_english_is_a_day_not_days():
    result = vaccination_lead_time(forecast("2026-05-23"), "sheep", TODAY)
    assert "1 day from now" in for_vaccine(result, "Bultavo 3").advice
