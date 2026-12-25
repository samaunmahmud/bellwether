from dataclasses import dataclass
from typing import Literal

RiskLevel = Literal["LOW", "MEDIUM", "HIGH"]
AnimalCategory = Literal["pet", "farm"]


@dataclass(frozen=True)
class DailyWeather:
    date: str  # ISO date, e.g. "2026-10-15"
    temp_mean_c: float
    temp_max_c: float
    temp_min_c: float
    humidity_mean_pct: float
    precipitation_mm: float
    # Optional extras. Modules must still work when they are missing.
    wind_speed_mean_ms: float | None = None  # mean wind speed at 10 m, m/s
    et0_mm: float | None = None  # FAO reference evapotranspiration, mm/day
    soil_temp_mean_c: float | None = None  # mean soil temperature near the surface, °C


Species = Literal["cattle", "sheep"]


@dataclass(frozen=True)
class GroupContext:
    """What we know about a livestock group. Dates are ISO (YYYY-MM-DD)."""

    species: Species
    livestock_class: str | None = None  # e.g. 'EWES', 'LAMBS'
    housed: bool = False
    last_shearing_date: str | None = None
    lambing_start: str | None = None
    lambing_end: str | None = None
    lambs_at_grass_this_spring: bool = False


@dataclass(frozen=True)
class DateRange:
    """Inclusive ISO dates."""

    start: str
    end: str


@dataclass(frozen=True)
class DailyRisk:
    date: str
    level: RiskLevel
    score: int  # 0–100, used for charts
    reason: str


@dataclass(frozen=True)
class RiskContext:
    """Everything a module may be given besides the forecast itself (mirrors RiskContext in TS)."""

    # Pet regularly walks in long grass or woodland
    high_exposure_habitat: bool = False
    # The livestock group being assessed
    group: GroupContext | None = None
    # Observed weather before the forecast, oldest first
    history: list[DailyWeather] | None = None
