from .dates import days_between
from .levels import LEVEL_SCORE, clamp_score, to_fixed
from .types import DailyRisk, DailyWeather, GroupContext, RiskLevel

# Nematodirus battus in lambs: spring hatch risk from soil temperature.
# Eggs left on pasture by last year's lambs hatch together once the soil warms after the cold.
# SCOPS: hatching follows "a period of chill followed by a mean day/night temperature of more
# than 10 °C, but below 17 °C" (Internal Parasites technical manual, 2.3.1). Van Dijk & Morgan
# (Parasites & Vectors, 2020) found 0-87% of eggs from 90 UK farms hatching with no chill, so
# the chill is treated as usual rather than required.
# Uses the 6 cm soil temperature, or mean air temperature when there is no soil reading.
NEMATODIRUS_WARMING_C = 8  # ours: a day's warning before the hatch figure
NEMATODIRUS_HATCH_C = 10  # SCOPS
NEMATODIRUS_MAX_HATCH_C = 17  # SCOPS: warmer than this and the hatch is not synchronised
# Days after a likely hatch that larvae are treated as still on pasture.
HATCH_CARRY_OVER_DAYS = 14  # heuristic TODO(verify source)
# The usual spring hatch period, in months. heuristic TODO(verify source)
_SEASON_FIRST_MONTH = 3  # March
_SEASON_LAST_MONTH = 6  # June

# Range used to map the temperature onto the 0–100 chart score.
_SCORE_MIN_C = 5
_SCORE_MAX_C = 12

_TOO_WARM = f"above {NEMATODIRUS_MAX_HATCH_C}°C: too warm for eggs to hatch together"

_OUTCOME: dict[RiskLevel, str] = {
    "LOW": "too cold for a mass hatch",
    "MEDIUM": f"warming towards the {NEMATODIRUS_HATCH_C}°C hatch trigger",
    "HIGH": f"at or above the {NEMATODIRUS_HATCH_C}°C hatch trigger: mass hatch likely",
}


def hatch_level(temp_c: float) -> RiskLevel:
    if temp_c < NEMATODIRUS_WARMING_C:
        return "LOW"
    if temp_c < NEMATODIRUS_HATCH_C:
        return "MEDIUM"
    # Above the ceiling the eggs are not hatching together any more, so the day on its own is
    # not a mass-hatch day. A hatch earlier in the forecast still carries over.
    return "HIGH" if temp_c <= NEMATODIRUS_MAX_HATCH_C else "MEDIUM"


def in_hatch_season(date: str) -> bool:
    return _SEASON_FIRST_MONTH <= int(date[5:7]) <= _SEASON_LAST_MONTH


def _temperature(day: DailyWeather) -> tuple[float, str]:
    if day.soil_temp_mean_c is not None:
        return day.soil_temp_mean_c, f"Soil {to_fixed(day.soil_temp_mean_c, 1)}°C"
    return day.temp_mean_c, f"Air {to_fixed(day.temp_mean_c, 1)}°C (no soil reading)"


def assess_nematodirus(
    days: list[DailyWeather], group: GroupContext | None = None
) -> list[DailyRisk]:
    hatch_date: str | None = None
    results: list[DailyRisk] = []
    for day in days:
        if not in_hatch_season(day.date):
            reason = "Outside the spring hatch period (March–June)"
            results.append(DailyRisk(day.date, "LOW", LEVEL_SCORE["LOW"], reason))
            continue

        temp_c, label = _temperature(day)
        level = hatch_level(temp_c)
        score = clamp_score((temp_c - _SCORE_MIN_C) / (_SCORE_MAX_C - _SCORE_MIN_C) * 100)

        if hatch_date and days_between(hatch_date, day.date) > HATCH_CARRY_OVER_DAYS:
            hatch_date = None
        if level == "HIGH":
            hatch_date = hatch_date or day.date
            reason = f"{label}, {_OUTCOME['HIGH']}"
        elif hatch_date:
            level = "HIGH"
            score = max(score, LEVEL_SCORE["HIGH"])
            reason = (
                f"{label}, but a hatch was likely from {hatch_date}: "
                "larvae may still be on pasture"
            )
        elif level == "MEDIUM" and temp_c > NEMATODIRUS_MAX_HATCH_C:
            reason = f"{label}, {_TOO_WARM}"
        else:
            reason = f"{label}: {_OUTCOME[level]}"

        if group and group.housed:
            reason += " (housed: lambs indoors aren't grazing)"
        results.append(DailyRisk(day.date, level, score, reason))
    return results


def nematodirus_applies(group: GroupContext | None, days: list[DailyWeather]) -> bool:
    """Only for sheep groups with lambs at grass, when the forecast touches the hatch period."""
    if group is None or group.species != "sheep":
        return False
    if not group.lambs_at_grass_this_spring and group.livestock_class != "LAMBS":
        return False
    return any(in_hatch_season(d.date) for d in days)
