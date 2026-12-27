from dataclasses import dataclass

from .dates import add_days, days_between
from .levels import clamp_score, to_fixed
from .types import DailyRisk, DailyWeather, DateRange, GroupContext, RiskLevel

# Hypomagnesaemia ("grass staggers") in grazing cattle and sheep.
#
# Magnesium is not stored in the body, so an animal depends on what it eats that day.
# Two things the weather controls can cut that intake at the same time:
#   1. Lush, wet pasture: fast growth high in moisture and potassium holds little magnesium
#      per kilo of dry matter, and potassium gets in the way of absorbing it.
#   2. Weather that stops them grazing: cold, wet, windy days send stock into shelter.
# High risk needs both. Nothing carries over between days.
#
# Sources read 27 December 2026 (see the TypeScript module for the full note):
#   - APHA EEDAS alert, "Hypomagnesaemia in cattle and sheep", 29 April 2026
#   - Farm Health Online, "Magnesium Deficiency in Cattle"
#   - Scotland's Farm Advisory Service, "Magnesium Supplementation of Suckler Cows", 2021
# None gives weather thresholds as numbers, so every number below is our own reading of
# their description. heuristic TODO(verify source)

GRASS_GROWTH_C = 6  # heuristic TODO(verify source)
FLUSH_WINDOW_DAYS = 14  # heuristic TODO(verify source)
FLUSH_RAIN_MM = 30  # heuristic TODO(verify source)
FLUSH_GROWTH_FRACTION = 0.7  # heuristic TODO(verify source)
# The fewest days of weather needed before the sward is judged at all, so a single wet day
# at the start of a forecast with no history behind it does not read as a lush fortnight.
FLUSH_MIN_DAYS = 7  # heuristic TODO(verify source)
# How far behind the day being judged the newest reading in the window may be. The archive
# lags (up to 11 days: a five-day delay, then back to Sunday), so the window is the most
# recent FLUSH_WINDOW_DAYS days of weather on or before the day and the reason says which
# day the sward was read up to.
SWARD_LAG_DAYS = 11

GRAZING_COLD_C = 10  # heuristic TODO(verify source)
GRAZING_WET_MM = 5  # heuristic TODO(verify source)
GRAZING_WINDY_MS = 7  # heuristic TODO(verify source)
GRAZING_FACTORS_FOR_SUPPRESSION = 2  # heuristic TODO(verify source)

# The livestock classes the sources name: grazing adults, above all those in milk.
CLASSES_AT_RISK = ("EWES", "DAIRY_COWS", "BEEF_CATTLE")

# Score bands, so the chart never shows a Medium day above a High one.
_BAND: dict[RiskLevel, tuple[int, int]] = {
    "LOW": (0, 33),
    "MEDIUM": (34, 66),
    "HIGH": (67, 100),
}

_OUTCOME: dict[RiskLevel, str] = {
    "LOW": "low staggers risk",
    "MEDIUM": "some staggers risk",
    "HIGH": "high staggers risk: grazing stock may not be taking in enough magnesium",
}


@dataclass(frozen=True)
class SwardWindow:
    growing_days: int
    days_seen: int
    rain_mm: float
    air_only: bool


def sward_window(date: str, days: list[DailyWeather]) -> SwardWindow:
    """The most recent FLUSH_WINDOW_DAYS of weather on or before `date`.

    Reaches back up to SWARD_LAG_DAYS further when recent days are missing.
    """
    reach = FLUSH_WINDOW_DAYS + SWARD_LAG_DAYS
    in_reach = [d for d in days if 0 <= days_between(d.date, date) < reach]
    window = sorted(in_reach, key=lambda d: d.date, reverse=True)[:FLUSH_WINDOW_DAYS]

    growing_days = 0
    rain_mm = 0.0
    any_soil = False
    for day in window:
        temp = day.soil_temp_mean_c if day.soil_temp_mean_c is not None else day.temp_mean_c
        if day.soil_temp_mean_c is not None:
            any_soil = True
        if temp >= GRASS_GROWTH_C:
            growing_days += 1
        rain_mm += max(0.0, day.precipitation_mm)
    return SwardWindow(growing_days, len(window), rain_mm, not any_soil)


def flush_score(window: SwardWindow) -> float:
    """0–1: how far the window is towards a lush, wet sward. Needs both growth and moisture."""
    if window.days_seen < FLUSH_MIN_DAYS:
        return 0.0
    growth = window.growing_days / window.days_seen
    wet = min(1.0, window.rain_mm / FLUSH_RAIN_MM)
    return growth * wet


def is_flush(window: SwardWindow) -> bool:
    if window.days_seen < FLUSH_MIN_DAYS:
        return False
    return (
        window.growing_days / window.days_seen >= FLUSH_GROWTH_FRACTION
        and window.rain_mm >= FLUSH_RAIN_MM
    )


@dataclass(frozen=True)
class GrazingWeather:
    cold: bool
    wet: bool
    windy: bool
    wind_unknown: bool


def grazing_weather(day: DailyWeather) -> GrazingWeather:
    wind = day.wind_speed_mean_ms
    return GrazingWeather(
        cold=day.temp_mean_c < GRAZING_COLD_C,
        wet=day.precipitation_mm >= GRAZING_WET_MM,
        windy=wind is not None and wind >= GRAZING_WINDY_MS,
        wind_unknown=wind is None,
    )


def suppression_count(w: GrazingWeather) -> int:
    return int(w.cold) + int(w.wet) + int(w.windy)


def is_suppressed(w: GrazingWeather) -> bool:
    return suppression_count(w) >= GRAZING_FACTORS_FOR_SUPPRESSION


def staggers_level(flush: bool, suppressed: bool) -> RiskLevel:
    if flush and suppressed:
        return "HIGH"
    return "MEDIUM" if flush or suppressed else "LOW"


def _sward_phrase(window: SwardWindow, flush: bool) -> str:
    if window.days_seen < FLUSH_MIN_DAYS:
        days = "1 day" if window.days_seen == 1 else f"{window.days_seen} days"
        return f"Sward unknown: only {days} of weather behind this day"
    source = "air" if window.air_only else "soil"
    # The day count says how much weather was behind this day, which the archive's lag changes.
    counts = (
        f"{window.growing_days} of {window.days_seen} days above {GRASS_GROWTH_C}°C "
        f"({source}), {to_fixed(window.rain_mm, 0)} mm rain"
    )
    return f"Sward lush and wet: {counts}" if flush else f"Sward not in flush: {counts}"


def _today_phrase(day: DailyWeather, w: GrazingWeather) -> str:
    if w.wind_unknown:
        wind = "no wind data"
    else:
        assert day.wind_speed_mean_ms is not None
        wind = f"wind {to_fixed(day.wind_speed_mean_ms, 1)} m/s"
    readings = (
        f"{to_fixed(day.temp_mean_c, 1)}°C, {to_fixed(day.precipitation_mm, 1)} mm rain, {wind}"
    )
    parts = [name for name, on in (("cold", w.cold), ("wet", w.wet), ("windy", w.windy)) if on]
    words = " and ".join(parts) if parts else "fair for grazing"
    return f"{words} today ({readings})"


def _banded_score(index: float, level: RiskLevel) -> int:
    low, high = _BAND[level]
    return clamp_score(min(high, max(low, index)))


def assess_staggers(
    days: list[DailyWeather],
    group: GroupContext | None = None,
    history: list[DailyWeather] | None = None,
) -> list[DailyRisk]:
    # The sward window may reach back before the forecast, so judge against history too.
    timeline = [*(history or []), *days]
    results: list[DailyRisk] = []
    for day in days:
        window = sward_window(day.date, timeline)
        weather = grazing_weather(day)
        flush = is_flush(window)
        suppressed = is_suppressed(weather)
        level = staggers_level(flush, suppressed)

        index = 50 * flush_score(window) + 50 * (suppression_count(weather) / 3)
        reason = (
            f"{_sward_phrase(window, flush)}; "
            f"{_today_phrase(day, weather)}: {_OUTCOME[level]}"
        )
        if group and group.housed:
            reason += " (housed: stock indoors are not grazing this sward)"
        results.append(DailyRisk(day.date, level, _banded_score(index, level), reason))
    return results


def staggers_applies(group: GroupContext | None) -> bool:
    """Grazing adult groups only: the classes the sources name."""
    if group is None:
        return False
    if group.species not in ("cattle", "sheep"):
        return False
    return group.livestock_class in CLASSES_AT_RISK


def staggers_history_range(first_forecast_day: str) -> DateRange:
    """The days before the forecast that the first forecast day's sward window needs."""
    return DateRange(
        start=add_days(first_forecast_day, -(FLUSH_WINDOW_DAYS - 1 + SWARD_LAG_DAYS)),
        end=add_days(first_forecast_day, -1),
    )
