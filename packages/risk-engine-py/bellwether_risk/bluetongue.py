import math

from .dates import add_days
from .levels import clamp_score, js_round, to_fixed
from .types import DailyRisk, DailyWeather, DateRange, GroupContext, RiskLevel

# Bluetongue: whether the weather lets midges spread it.
#
# A midge that bites an infected animal can only pass the virus on once it has multiplied
# inside the midge, and that depends on temperature. Carpenter et al. 2011 (PLoS ONE,
# PMC3220716) measured about 0.017–0.021 of that development per degree-day above a minimum
# of 11–13 °C; we use the middle of both. The Pirbright Institute also quotes about 12 °C as
# the daily mean needed. When it turns too cool, midges infected earlier can still spread it
# for as long as they live: Pirbright warned in October 2026 that this can last until January.
#
# This is weather only. It doesn't know whether there is bluetongue nearby.
BTV_MIN_C = 12
BTV_RATE_PER_DEGREE_DAY = 0.019
# Days of past weather averaged, about as long as a midge is likely to live.
BTV_WINDOW_DAYS = 28  # heuristic TODO(verify source)
BTV_HIGH_DAYS = 14  # heuristic TODO(verify source)
# How long after the last warm spell infected midges may still be about (October to January).
BTV_CARRY_OVER_DAYS = 90  # heuristic TODO(verify source)
# Farmers Weekly, quoting a vet: midges are only active above this.
MIDGE_ACTIVE_C = 4  # heuristic TODO(verify source)
# The archive runs a week or so behind, so the window is judged on the days we have, if enough.
_MIN_KNOWN_DAYS = 14


def development_per_day(temp_mean_c: float) -> float:
    """Virus development per day at a daily mean temperature: 1 means finished in a day."""
    return max(0.0, temp_mean_c - BTV_MIN_C) * BTV_RATE_PER_DEGREE_DAY


def days_to_develop(temps: dict[str, float], date: str) -> float | None:
    """Days the virus needs in a midge at the average warmth of the window ending on `date`."""
    known = 0
    total = 0.0
    for back in range(BTV_WINDOW_DAYS):
        temp = temps.get(add_days(date, -back))
        if temp is None:
            continue
        known += 1
        total += development_per_day(temp)
    if known < _MIN_KNOWN_DAYS:
        return None
    return math.inf if total == 0 else known / total


def spread_level(days: float) -> RiskLevel:
    if days <= BTV_HIGH_DAYS:
        return "HIGH"
    return "MEDIUM" if days <= BTV_WINDOW_DAYS else "LOW"


def _temperatures(days: list[DailyWeather], history: list[DailyWeather]) -> dict[str, float]:
    return {d.date: d.temp_mean_c for d in [*history, *days]}


def _last_warm_date(temps: dict[str, float], date: str) -> str | None:
    """The latest date within the carry-over when midges could still pick the virus up."""
    for back in range(1, BTV_CARRY_OVER_DAYS + 1):
        earlier = add_days(date, -back)
        needed = days_to_develop(temps, earlier)
        if needed is not None and spread_level(needed) != "LOW":
            return earlier
    return None


def _assess_day(day: DailyWeather, temps: dict[str, float]) -> tuple[RiskLevel, int, str]:
    needed = days_to_develop(temps, day.date)
    if needed is None:
        return "LOW", 0, "Not enough past weather to judge bluetongue spread"

    score = clamp_score(BTV_HIGH_DAYS / needed * 70)  # 70 at the start of High, 35 at Medium
    level = spread_level(needed)
    if level != "LOW":
        speed = (
            "warm enough to spread quickly"
            if level == "HIGH"
            else "warm enough to spread slowly"
        )
        return (
            level,
            score,
            f"At the last four weeks' temperatures the virus needs about "
            f"{js_round(needed)} days to develop in a midge: {speed}",
        )

    warm_until = _last_warm_date(temps, day.date)
    if warm_until is None:
        return level, score, "Too cool for the virus to develop in midges"
    if day.temp_mean_c < MIDGE_ACTIVE_C:
        return (
            level,
            score,
            f"Mean {to_fixed(day.temp_mean_c, 1)}°C: too cold for midges to be active",
        )
    return (
        "MEDIUM",
        max(score, 35),
        f"Now too cool for new spread, but midges infected before {warm_until} "
        "may still be biting",
    )


def assess_bluetongue(
    days: list[DailyWeather],
    group: GroupContext | None = None,
    history: list[DailyWeather] | None = None,
) -> list[DailyRisk]:
    temps = _temperatures(days, history or [])
    housed = " (housed: fewer bites, but midges do come indoors)" if group and group.housed else ""
    results: list[DailyRisk] = []
    for day in days:
        level, score, reason = _assess_day(day, temps)
        results.append(DailyRisk(day.date, level, score, reason + housed))
    return results


def bluetongue_applies(
    group: GroupContext | None,
    days: list[DailyWeather],
    history: list[DailyWeather] | None = None,
) -> bool:
    """Needs a livestock group and enough past weather."""
    if not days or group is None:
        return False
    return days_to_develop(_temperatures(days, history or []), days[0].date) is not None


def bluetongue_history_range(first_forecast_day: str) -> DateRange:
    return DateRange(
        add_days(first_forecast_day, -(BTV_CARRY_OVER_DAYS + BTV_WINDOW_DAYS)),
        add_days(first_forecast_day, -1),
    )
