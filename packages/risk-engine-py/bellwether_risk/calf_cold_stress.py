from .dates import add_days, days_between
from .levels import clamp_score, js_round, to_fixed
from .types import DailyRisk, DailyWeather, GroupContext, RiskLevel

# Calf cold stress: when it is cold enough that a young calf has to burn feed to stay warm.
#
# Below its lower critical temperature (LCT) a calf can no longer hold its body temperature
# by ordinary means, so energy that would have gone into growth goes into keeping warm.
#
# AHDB's "Managing calves in cold weather" (with the Royal Veterinary College) gives the LCT
# by age and by air speed at calf height, citing Webster (1981):
#
#            air speed 0.2 m/s   air speed 2.0 m/s
#   newborn (35 kg)      9 °C              17 °C
#   1 month  (50 kg)     0 °C               9 °C
#
# We read that as a plane and interpolate: linear in age between day 0 and day 28, linear in
# air speed between 0.2 and 2.0 m/s, flat outside. The table has four corners and no more, so
# anything between them is our reading of it, not a figure AHDB published.
#
# AHDB's own rules of thumb disagree with its table ("less than 3 weeks ... 10-15 °C"; over
# 3 weeks "6-10 °C" in the 2015 PDF but "5-10 °C" on the web page today). Those fold a typical
# air speed into one figure. We follow the table, which states its air speed. See
# docs/thresholds.md.

# The four corners of AHDB's Table 1, in °C.
LCT_NEWBORN_STILL = 9
LCT_NEWBORN_WINDY = 17
LCT_MONTH_OLD_STILL = 0
LCT_MONTH_OLD_WINDY = 9

# The two air speeds AHDB's table is measured at, in m/s.
LCT_STILL_MS = 0.2
LCT_WINDY_MS = 2.0

# The two ages AHDB's table is measured at, in days. "1 month" is read as 28 days.
LCT_NEWBORN_DAYS = 0
LCT_MONTH_OLD_DAYS = 28

# Air speed assumed inside a shed when nobody has measured it. AHDB calls 0.2 m/s
# "draught-free" and 0.3 m/s "draught on calf - calf will become chilled".
HOUSED_AIR_SPEED_MS = LCT_STILL_MS

# How far below its LCT a calf has to be before we call it more than a MEDIUM.
# Ours: AHDB steps its feeding advice in 5 °C, so we band in 5 °C.
COLD_DEFICIT_HIGH_C = 5

# Calves stop being this module's concern after this. AHDB's table stops at a month.
CALF_MAX_AGE_DAYS = 28

# AHDB: "Feed an extra 50 g of milk replacer or 0.33 l of whole milk per day for each 5 °C
# drop below 15 °C" under 3 weeks, and below 10 °C over 3 weeks. extra_milk reproduces every
# value in AHDB's published table from this rule; the tests check it against that table.
FEED_BASE_UNDER_3_WEEKS_C = 15
FEED_BASE_OVER_3_WEEKS_C = 10
FEED_STEP_C = 5
FEED_STEP_REPLACER_G = 50
FEED_STEP_WHOLE_MILK_L = 1 / 3
THREE_WEEKS_DAYS = 21

# Range the 0-100 chart score is drawn over: at its LCT, and 10 °C below it.
_SCORE_MIN_DEFICIT = 0
_SCORE_MAX_DEFICIT = 10

_OUTCOME: dict[RiskLevel, str] = {
    "LOW": "warm enough for the youngest calves",
    "MEDIUM": "the youngest calves will be burning feed to keep warm",
    "HIGH": "the youngest calves are well below the temperature they can keep warm at",
}


def _lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * max(0.0, min(1.0, t))


def lower_critical_temp(age_days: float, air_speed_ms: float) -> float:
    """LCT in °C for a calf of this age at this air speed, from AHDB's Table 1."""

    def by_age(still: float, windy: float) -> float:
        return _lerp(still, windy, (air_speed_ms - LCT_STILL_MS) / (LCT_WINDY_MS - LCT_STILL_MS))

    newborn = by_age(LCT_NEWBORN_STILL, LCT_NEWBORN_WINDY)
    month_old = by_age(LCT_MONTH_OLD_STILL, LCT_MONTH_OLD_WINDY)
    return _lerp(
        newborn,
        month_old,
        (age_days - LCT_NEWBORN_DAYS) / (LCT_MONTH_OLD_DAYS - LCT_NEWBORN_DAYS),
    )


def extra_milk(age_days: float, temp_c: float) -> tuple[float, float]:
    """Extra (milk replacer g/day, whole milk l/day) AHDB says a calf needs at this temperature."""
    base = FEED_BASE_UNDER_3_WEEKS_C if age_days < THREE_WEEKS_DAYS else FEED_BASE_OVER_3_WEEKS_C
    steps = max(0.0, (base - temp_c) / FEED_STEP_C)
    return steps * FEED_STEP_REPLACER_G, steps * FEED_STEP_WHOLE_MILK_L


def cold_level(deficit_c: float) -> RiskLevel:
    if deficit_c <= 0:
        return "LOW"
    return "MEDIUM" if deficit_c < COLD_DEFICIT_HIGH_C else "HIGH"


def youngest_calf_age_days(group: GroupContext | None, date: str) -> int | None:
    """Age of the youngest calf on `date`, or None without calving dates or before calving."""
    if group is None or not group.calving_start or not group.calving_end:
        return None
    if date < group.calving_start:
        return None
    return max(0, days_between(group.calving_end, date))


def air_speed_for_group(group: GroupContext | None, day: DailyWeather) -> float:
    """Air speed to read the LCT table at: draught-free indoors, clamped forecast wind outdoors.

    TODO(verify source): find a published way to get from 10 m wind to calf-height air speed.
    """
    if group is not None and group.housed:
        return HOUSED_AIR_SPEED_MS
    if day.wind_speed_mean_ms is None:
        return HOUSED_AIR_SPEED_MS
    return max(LCT_STILL_MS, min(LCT_WINDY_MS, day.wind_speed_mean_ms))


def _describe_feed(replacer_g: float, whole_milk_l: float) -> str:
    if replacer_g <= 0:
        return ""
    return (
        f" AHDB's feeding guide works out at about {js_round(replacer_g)} g more milk replacer "
        f"a day, or {to_fixed(whole_milk_l, 2)} l of whole milk, to keep growth up."
    )


def _assess_day(day: DailyWeather, group: GroupContext | None) -> DailyRisk:
    age = youngest_calf_age_days(group, day.date)
    if age is None or age > CALF_MAX_AGE_DAYS:
        reason = (
            "No calving dates for this group"
            if age is None
            else "The youngest calves are over a month old"
        )
        return DailyRisk(day.date, "LOW", 0, reason)

    air_speed = air_speed_for_group(group, day)
    lct = lower_critical_temp(age, air_speed)
    coldest = day.temp_min_c
    deficit = lct - coldest
    level = cold_level(deficit)

    age_words = "newborn calves" if age == 0 else f"calves {age} day{'' if age == 1 else 's'} old"
    where = (
        "housed, assuming a draught-free shed"
        if group is not None and group.housed
        else f"outdoors, air speed taken as {to_fixed(air_speed, 1)} m/s"
    )

    reason = (
        f"Coldest {to_fixed(coldest, 1)}°C against a lower critical temperature of "
        f"{to_fixed(lct, 1)}°C for {age_words} ({where}): {_OUTCOME[level]}."
    )
    if level != "LOW":
        reason += _describe_feed(*extra_milk(age, day.temp_mean_c))

    score = clamp_score(
        (deficit - _SCORE_MIN_DEFICIT) / (_SCORE_MAX_DEFICIT - _SCORE_MIN_DEFICIT) * 100
    )
    return DailyRisk(day.date, level, score, reason)


def assess_calf_cold_stress(
    days: list[DailyWeather], group: GroupContext | None = None
) -> list[DailyRisk]:
    return [_assess_day(day, group) for day in days]


def calf_cold_stress_applies(group: GroupContext | None, days: list[DailyWeather]) -> bool:
    """Only for cattle whose calving, plus the month the table covers, overlaps the forecast."""
    if group is None or group.species != "cattle" or not days:
        return False
    if not group.calving_start or not group.calving_end:
        return False
    return (
        group.calving_start <= days[-1].date
        and add_days(group.calving_end, CALF_MAX_AGE_DAYS) >= days[0].date
    )
