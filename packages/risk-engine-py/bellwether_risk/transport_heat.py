"""Too hot to travel: does moving this group meet the hot-weather transport guidance?

A port of ``packages/risk-engine/src/risks/transportHeatRisk.ts``. Same thresholds, same
reasons. Daily data only: the TypeScript engine also has an hourly path.

Thresholds and their sources are documented in the TypeScript module. In short:
30°C comes from GOV.UK, "Keeping farm animals and horses in extreme weather" (last updated
19 June 2025) and is government *guidance*, not a numeric limit written into law.
"""

import math
from typing import Optional

from .dates import days_between
from .levels import raise_level
from .types import DailyRisk, DailyWeather, GroupContext, RiskLevel

#: GOV.UK guidance: do not transport above this without a temperature-controlled vehicle.
TRANSPORT_GUIDANCE_MAX_C = 30

#: How close to the limit counts as a day to plan around. Our own margin, not from a source.
TRANSPORT_MARGIN_C = 3

#: GOV.UK: reduce stocking density by at least this much in hot weather.
TRANSPORT_DENSITY_CUT_PCT = 30

#: Fleece regrowth after which a flock is treated as being in full fleece again (~6 weeks).
TRANSPORT_FULL_FLEECE_DAYS = 42

_SCORE_MIN_C = 15
_SCORE_MAX_C = 35


def apparent_temperature_c(temp_c: float, humidity_pct: float, wind_speed_ms: float) -> float:
    """Apparent temperature, the Bureau of Meteorology's non-radiation form of Steadman (1984).

    AT = Ta + 0.33e - 0.70ws - 4.00, with e the non-saturated vapour pressure in hPa.
    Checked against ECMWF thermofeel 2.3.0; see scripts/check-apparent-temperature.py.
    """
    vapour_pressure_hpa = (
        humidity_pct / 100 * 6.105 * math.exp(17.27 * temp_c / (237.7 + temp_c))
    )
    return temp_c + 0.33 * vapour_pressure_hpa - 0.7 * wind_speed_ms - 4


def _clamp_score(value: float) -> int:
    return max(0, min(100, round(value)))


def _fleece_note(date: str, group: Optional[GroupContext]) -> Optional[str]:
    """Why a flock's fleece matters on a hot travel day, or None if it doesn't."""
    if group is None or group.species != "sheep":
        return None
    shorn = group.last_shearing_date
    if not shorn:
        return "no shearing date is recorded, so the flock may be in full fleece"
    days = days_between(shorn, date)
    if days > TRANSPORT_FULL_FLEECE_DAYS:
        return f"the flock was shorn {days} days ago and may be in full fleece"
    return None


def transport_heat_applies(days: list[DailyWeather]) -> bool:
    """Most of the year nothing comes near the limit, so the module stays out of the way."""
    watch_from = TRANSPORT_GUIDANCE_MAX_C - TRANSPORT_MARGIN_C
    for day in days:
        feels = apparent_temperature_c(
            day.temp_max_c, day.humidity_mean_pct, day.wind_speed_mean_ms or 0
        )
        if day.temp_max_c >= watch_from or feels > TRANSPORT_GUIDANCE_MAX_C:
            return True
    return False


def _assess_day(day: DailyWeather, group: Optional[GroupContext]) -> DailyRisk:
    # Wind is often missing, and still air gives the highest apparent temperature, so
    # missing wind is treated as calm.
    air = day.temp_max_c
    feels = apparent_temperature_c(air, day.humidity_mean_pct, day.wind_speed_mean_ms or 0)
    watch_from = TRANSPORT_GUIDANCE_MAX_C - TRANSPORT_MARGIN_C

    level: RiskLevel
    if air > TRANSPORT_GUIDANCE_MAX_C:
        level = "HIGH"
        reason = (
            f"Peak {air:.1f}°C: above the {TRANSPORT_GUIDANCE_MAX_C}°C guidance for "
            "transporting animals without a temperature-controlled vehicle"
        )
    elif feels > TRANSPORT_GUIDANCE_MAX_C:
        level = "MEDIUM"
        reason = (
            f"Peak {air:.1f}°C, but feels like {feels:.1f}°C once humidity is counted: "
            f"at the {TRANSPORT_GUIDANCE_MAX_C}°C transport guidance"
        )
    elif air >= watch_from:
        level = "MEDIUM"
        reason = (
            f"Peak {air:.1f}°C: within {TRANSPORT_MARGIN_C}°C of the "
            f"{TRANSPORT_GUIDANCE_MAX_C}°C transport guidance"
        )
    else:
        level = "LOW"
        reason = f"Peak {air:.1f}°C: no transport heat concern"

    if level != "LOW":
        fleece = _fleece_note(day.date, group)
        if fleece:
            if level == "MEDIUM":
                level = raise_level(level)
            reason += f"; {fleece}"

    return DailyRisk(
        date=day.date,
        level=level,
        score=_clamp_score((air - _SCORE_MIN_C) / (_SCORE_MAX_C - _SCORE_MIN_C) * 100),
        reason=reason,
    )


def assess_transport_heat(
    days: list[DailyWeather], group: Optional[GroupContext] = None
) -> list[DailyRisk]:
    return [_assess_day(day, group) for day in days]
