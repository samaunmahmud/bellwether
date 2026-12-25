from dataclasses import dataclass

from .dates import add_days
from .levels import LEVEL_SCORE, clamp_score, js_round
from .types import DailyRisk, DailyWeather, DateRange, GroupContext, RiskLevel

# Lungworm (husk) in cattle: how much larval load the weather has been putting on pasture.
#
# Dictyocaulus viviparus larvae develop in the dung pat and have to get out of it onto the
# grass before they can be eaten. Two routes do that, and both are weather-driven: the fungus
# Pilobolus, which grows on the pat and fires its spore capsules (carrying larvae) onto the
# grass, and plain rain splash, which breaks the pat up.
#
# Parameters come from McCarthy, G. et al. (2022) "Predicting the unpredictable? A
# climate-based model of the timing of peak pasture infectivity for Dictyocaulus viviparus",
# Veterinary Parasitology 309:109770. https://doi.org/10.1016/j.vetpar.2022.109770
# It reports development above 1.4 °C, Pilobolus migration from 8.8 °C (peak 20.0 °C, stopping
# by 30.7 °C), and that "2 mm total daily rainfall is sufficient to disrupt the dung and allow
# rain splash dispersal of L3 larvae onto pasture". Its point is the lag: peak pasture
# infectivity comes "22-26 days before the onset of clinical signs", so this is an early
# warning about pasture, not a report of sick cattle.
#
# Season and at-risk groups follow COWS, "Control of lungworm in cattle" (September 2023):
# outbreaks run "generally from June until November", and "wet weather also promotes the
# release of larvae from the faecal pat".
# https://www.cattleparasites.org.uk/media/29/download/lungworm-240823.pdf
#
# The window length, the splash weight and the two bands are OUR heuristics, not the paper's.
# Kept in step with packages/risk-engine/src/risks/lungwormRisk.ts.

LUNGWORM_DEVELOPMENT_MIN_C = 1.4
PILOBOLUS_MIN_C = 8.8
PILOBOLUS_PEAK_C = 20.0
PILOBOLUS_MAX_C = 30.7
RAIN_SPLASH_MM = 2
RAIN_SPLASH_WEIGHT = 0.5  # heuristic TODO(verify source)
LUNGWORM_WINDOW_DAYS = 28  # heuristic TODO(verify source)
LUNGWORM_MIN_WINDOW_DAYS = 7  # heuristic TODO(verify source)
LUNGWORM_MEDIUM = 0.2  # heuristic TODO(verify source)
LUNGWORM_HIGH = 0.35  # heuristic TODO(verify source)
SIGNS_LAG_MIN_DAYS = 22
SIGNS_LAG_MAX_DAYS = 26
# How far past the first forecast day the season is still worth fetching history for.
SEASON_LOOKAHEAD_DAYS = 16
_SEASON_FIRST_MONTH = 6  # June
_SEASON_LAST_MONTH = 11  # November

_OUTCOME: dict[RiskLevel, str] = {
    "LOW": "little larval movement onto the grass",
    "MEDIUM": "larvae are moving onto the grass",
    "HIGH": "heavy larval movement onto the grass",
}


def pilobolus_factor(temp_c: float) -> float:
    """0 below 8.8 °C, rising to 1 at 20.0 °C, back to 0 at 30.7 °C."""
    if temp_c <= PILOBOLUS_MIN_C or temp_c >= PILOBOLUS_MAX_C:
        return 0.0
    if temp_c <= PILOBOLUS_PEAK_C:
        return (temp_c - PILOBOLUS_MIN_C) / (PILOBOLUS_PEAK_C - PILOBOLUS_MIN_C)
    return (PILOBOLUS_MAX_C - temp_c) / (PILOBOLUS_MAX_C - PILOBOLUS_PEAK_C)


def daily_dispersal(day: DailyWeather) -> float:
    """A day's larval dispersal onto grass, 0-1. Needs rain, and warmth to develop."""
    if day.temp_mean_c < LUNGWORM_DEVELOPMENT_MIN_C:
        return 0.0
    if day.precipitation_mm < RAIN_SPLASH_MM:
        return 0.0
    return max(RAIN_SPLASH_WEIGHT, pilobolus_factor(day.temp_mean_c))


def lungworm_level(index: float) -> RiskLevel:
    if index < LUNGWORM_MEDIUM:
        return "LOW"
    return "MEDIUM" if index < LUNGWORM_HIGH else "HIGH"


def in_lungworm_season(date: str) -> bool:
    return _SEASON_FIRST_MONTH <= int(date[5:7]) <= _SEASON_LAST_MONTH


@dataclass(frozen=True)
class DispersalWindow:
    index: float  # mean daily dispersal across the days found, 0-1
    days_found: int
    dispersal_days: int
    rain_mm: float


def _js_sum(values: list[float]) -> float:
    """Add left to right, as JavaScript's Array.reduce does.

    Python's built-in sum() uses compensated (Neumaier) summation for floats, so it is more
    accurate than JavaScript and the two engines disagree on the last bit: one series here
    sums to exactly 149.5 under sum() but 149.49999999999997 in JavaScript, which rounds to
    150 and 149. Matching JavaScript matters more than being right to the last bit.
    """
    total = 0.0
    for value in values:
        total += value
    return total


def dispersal_window(weather: list[DailyWeather], end_date: str) -> DispersalWindow:
    """Sums the dispersal of the LUNGWORM_WINDOW_DAYS up to and including end_date."""
    start = add_days(end_date, -(LUNGWORM_WINDOW_DAYS - 1))
    window = [d for d in weather if start <= d.date <= end_date]
    total = _js_sum([daily_dispersal(d) for d in window])
    return DispersalWindow(
        index=total / len(window) if window else 0.0,
        days_found=len(window),
        dispersal_days=sum(1 for d in window if daily_dispersal(d) > 0),
        rain_mm=_js_sum([d.precipitation_mm for d in window]),
    )


def _describe(window: DispersalWindow, date: str) -> tuple[RiskLevel, str]:
    level = lungworm_level(window.index)
    span = f"{window.days_found} days" if window.days_found < LUNGWORM_WINDOW_DAYS else "4 weeks"
    reason = (
        f"{window.dispersal_days} of the last {span} moved larvae onto pasture "
        f"({js_round(window.rain_mm)} mm rain): {_OUTCOME[level]}"
    )
    if level != "LOW":
        start = add_days(date, SIGNS_LAG_MIN_DAYS)
        end = add_days(date, SIGNS_LAG_MAX_DAYS)
        reason += f". Coughing would follow around {start} to {end}, so act now, not then"
    return level, reason


def assess_lungworm(
    days: list[DailyWeather],
    group: GroupContext | None = None,
    history: list[DailyWeather] | None = None,
) -> list[DailyRisk]:
    weather = [*(history or []), *days]
    results: list[DailyRisk] = []

    for day in days:
        if not in_lungworm_season(day.date):
            results.append(
                DailyRisk(
                    date=day.date,
                    level="LOW",
                    score=LEVEL_SCORE["LOW"],
                    reason="Outside the lungworm season (June–November)",
                )
            )
            continue

        window = dispersal_window(weather, day.date)
        if window.days_found < LUNGWORM_MIN_WINDOW_DAYS:
            found = "No weather" if window.days_found == 0 else f"Only {window.days_found} days"
            results.append(
                DailyRisk(
                    date=day.date,
                    level="LOW",
                    score=0,
                    reason=(
                        f"{found} for the four weeks before this day, "
                        "so how loaded the pasture is cannot be said"
                    ),
                )
            )
            continue

        level, reason = _describe(window, day.date)
        if group is not None and group.housed:
            reason = f"{reason} (housed: these cattle are not grazing)"
        results.append(
            DailyRisk(
                date=day.date,
                level=level,
                score=clamp_score((window.index / LUNGWORM_HIGH) * LEVEL_SCORE["HIGH"]),
                reason=reason,
            )
        )

    return results


def lungworm_applies(group: GroupContext | None, days: list[DailyWeather]) -> bool:
    """Cattle at grass, when the forecast touches the season."""
    if group is None or group.species != "cattle" or group.housed:
        return False
    return any(in_lungworm_season(d.date) for d in days)


def lungworm_history_range(first_forecast_day: str) -> DateRange | None:
    """The four weeks before the forecast, so the first forecast day has a full window.

    None when the season is out of reach of the forecast, so the app does not ask the weather
    archive for four extra weeks all winter and never use them.
    """
    in_reach = in_lungworm_season(first_forecast_day) or in_lungworm_season(
        add_days(first_forecast_day, SEASON_LOOKAHEAD_DAYS)
    )
    if not in_reach:
        return None
    return DateRange(
        start=add_days(first_forecast_day, -LUNGWORM_WINDOW_DAYS),
        end=add_days(first_forecast_day, -1),
    )
