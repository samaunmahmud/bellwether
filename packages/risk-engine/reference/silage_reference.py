#!/usr/bin/env python3
"""An independent check on the silage window planner.

The TypeScript planner in src/planners/silageWindow.ts works in millimetres of water, using a
closed form for how much has to leave the crop. This script is written the other way round: it
keeps an explicit book of kilogrammes of dry matter and kilogrammes of water in a square metre
of crop, and works out dry matter from those masses each hour. If the two agree on hundreds of
forecasts, the arithmetic in the planner is probably right.

It is deliberately not a translation of the TypeScript. It was written from the same description
of the physics (see the comment at the top of silageWindow.ts) and the same sourced constants.

Run from the repository root:  python3 packages/risk-engine/reference/silage_reference.py
"""

from __future__ import annotations

import json
import random
import subprocess
import sys
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path

# Sourced constants (AHDB, AHDB BRP Manual 5, Farmers Weekly) — see silageWindow.ts for links.
DM_TARGET = {"CLAMP": (28.0, 32.0), "BALE": (35.0, 45.0)}
MAX_WILT_HOURS = {"CLAMP": 24, "BALE": 48}
PORES_OPEN_HOURS = 2
LITRES_PER_TONNE_HOUR_OPEN = 100.0
LITRES_PER_TONNE_HOUR_CLOSED = 20.0

# Heuristics, matching the planner's named constants.
SWATH_FACTOR = {"SPREAD": 0.9, "ROW": 0.5}
RAIN_RETENTION = {"SPREAD": 0.5, "ROW": 1.0}
RAIN_MARGINAL_MM = 1.0
RAIN_SPOILED_MM = 5.0
DRYING_START_HOUR = 7
DRYING_END_HOUR = 19
WET_GROUND_RAIN_MM = 25.0
WET_GROUND_LOOKBACK_DAYS = 3
REACHED_TOLERANCE_MM = 1e-9

SQUARE_METRES_PER_HECTARE = 10_000.0
KG_PER_TONNE = 1000.0



@dataclass
class Crop:
    """A square metre of standing crop, by mass."""

    dry_kg: float
    water_kg: float
    tonnes_fresh: float  # tonnes of fresh crop standing on this square metre, at mowing

    @classmethod
    def standing(cls, yield_t_per_ha: float, dm_pct: float) -> "Crop":
        fresh_kg = yield_t_per_ha * KG_PER_TONNE / SQUARE_METRES_PER_HECTARE
        dry_kg = fresh_kg * dm_pct / 100.0
        return cls(dry_kg=dry_kg, water_kg=fresh_kg - dry_kg, tonnes_fresh=fresh_kg / KG_PER_TONNE)

    def water_kg_at(self, dm_pct: float) -> float:
        """The water left in this square metre once it sits at `dm_pct` dry matter."""
        return self.dry_kg * 100.0 / dm_pct - self.dry_kg

    def water_to_lose_kg(self, dm_pct: float) -> float:
        return max(self.water_kg - self.water_kg_at(dm_pct), 0.0)

    def dm_pct_after_losing(self, water_kg: float) -> float:
        remaining = self.water_kg - max(water_kg, 0.0)
        total = self.dry_kg + remaining
        if total <= 0:
            return 100.0
        return min(self.dry_kg / total * 100.0, 100.0)

    def plant_ceiling_kg(self, hours: float) -> float:
        """Most water a square metre of this crop can give up in `hours`, from the FWI rates."""
        hours = max(hours, 0.0)
        open_h = min(hours, PORES_OPEN_HOURS)
        closed_h = max(hours - PORES_OPEN_HOURS, 0.0)
        litres_per_tonne = open_h * LITRES_PER_TONNE_HOUR_OPEN + closed_h * LITRES_PER_TONNE_HOUR_CLOSED
        return self.tonnes_fresh * litres_per_tonne  # 1 litre of water = 1 kg


def hour_slots(days: list[dict]) -> list[dict]:
    drying_hours = DRYING_END_HOUR - DRYING_START_HOUR
    slots = []
    for day in days:
        by_hour = {int(h["time"][11:13]): h for h in day.get("hours") or []}
        for hour in range(24):
            in_daylight = DRYING_START_HOUR <= hour < DRYING_END_HOUR
            hourly = by_hour.get(hour)
            slots.append(
                {
                    "date": day["date"],
                    "hour": hour,
                    "et0": (day.get("et0Mm") or 0.0) / drying_hours if in_daylight else 0.0,
                    "rain": hourly["precipitationMm"] if hourly else day["precipitationMm"] / 24.0,
                }
            )
    return slots


def windows_for(days: list[dict], options: dict) -> list[dict]:
    crop_kind = options["crop"]
    swath = options["swath"]
    yield_t = options["freshYieldTPerHa"]
    dm0 = options["startingDryMatterPct"]
    mow_hour = options.get("mowHour", 10)
    band_min, band_max = DM_TARGET[crop_kind]
    max_wilt = MAX_WILT_HOURS[crop_kind]

    slots = hour_slots(days)
    index_of = {(s["date"], s["hour"]): i for i, s in enumerate(slots)}
    rain_by_date = {d["date"]: d["precipitationMm"] for d in days}

    out = []
    for day in days:
        start = index_of.get((day["date"], mow_hour))
        if start is None or start + max_wilt > len(slots):
            continue

        crop = Crop.standing(yield_t, dm0)
        need_min = crop.water_to_lose_kg(band_min)
        need_max = crop.water_to_lose_kg(band_max)

        weather = 0.0
        rain = 0.0
        lost = 0.0
        ready_h = None
        too_dry_h = None
        rain_at_ready = None
        lost_at_ready = None
        for h in range(1, max_wilt + 1):
            slot = slots[start + h - 1]
            weather += slot["et0"] * SWATH_FACTOR[swath]
            rain += slot["rain"]
            lost = min(weather, crop.plant_ceiling_kg(h)) - RAIN_RETENTION[swath] * rain
            if ready_h is None and lost >= need_min - REACHED_TOLERANCE_MM:
                ready_h, rain_at_ready, lost_at_ready = h, rain, lost
            if too_dry_h is None and lost >= need_max - REACHED_TOLERANCE_MM:
                too_dry_h = h
        if ready_h is None:
            rain_at_ready, lost_at_ready = rain, lost

        mow_on = date.fromisoformat(day["date"])
        rain_before = sum(
            rain_by_date.get((mow_on - timedelta(days=back)).isoformat(), 0.0)
            for back in range(1, WET_GROUND_LOOKBACK_DAYS + 1)
        )

        ground_wet = rain_before >= WET_GROUND_RAIN_MM
        if ground_wet or ready_h is None or rain_at_ready >= RAIN_SPOILED_MM:
            verdict = "POOR"
        elif rain_at_ready > RAIN_MARGINAL_MM:
            verdict = "MARGINAL"
        else:
            verdict = "GOOD"

        out.append(
            {
                "mowDate": day["date"],
                "verdict": verdict,
                "readyAfterHours": ready_h,
                "tooDryAfterHours": too_dry_h,
                "waterToRemoveMm": need_min,
                "dryingAvailableMm": min(weather, crop.plant_ceiling_kg(max_wilt)),
                "rainBeforeMowMm": rain_before,
                "projectedDryMatterPct": crop.dm_pct_after_losing(lost_at_ready),
                "rainOnSwathMm": rain_at_ready,
                "limitedBy": "WEATHER" if weather <= crop.plant_ceiling_kg(max_wilt) else "PLANT",
            }
        )
    return out


def build_cases(count: int, seed: int) -> list[dict]:
    rng = random.Random(seed)
    cases = []
    for n in range(count):
        length = rng.randint(2, 14)
        start = date(2026, rng.randint(4, 9), rng.randint(1, 28))
        hourly = rng.random() < 0.5
        days = []
        for i in range(length):
            on = (start + timedelta(days=i)).isoformat()
            rain = round(rng.choice([0.0, 0.0, 0.2, 1.5, 6.0, 14.0]) * rng.random(), 2)
            day = {
                "date": on,
                "tempMeanC": 14.0,
                "tempMaxC": 19.0,
                "tempMinC": 9.0,
                "humidityMeanPct": 70.0,
                "precipitationMm": rain,
                "et0Mm": round(rng.uniform(0.2, 7.5), 2),
            }
            if hourly:
                day["hours"] = [
                    {
                        "time": f"{on}T{h:02d}:00",
                        "tempC": 16.0,
                        "humidityPct": 65.0,
                        "windSpeedMs": 3.0,
                        "precipitationMm": round(rain * rng.random() / 3, 3),
                    }
                    for h in range(24)
                ]
            days.append(day)
        cases.append(
            {
                "id": f"case-{n}",
                "days": days,
                "options": {
                    "crop": rng.choice(["CLAMP", "BALE"]),
                    "swath": rng.choice(["SPREAD", "ROW"]),
                    "startingDryMatterPct": round(rng.uniform(13.0, 30.0), 1),
                    "freshYieldTPerHa": round(rng.uniform(8.0, 40.0), 1),
                    "mowHour": rng.choice([7, 10, 13, 16]),
                },
            }
        )
    return cases


def main() -> int:
    root = Path(__file__).resolve().parents[3]
    cases = build_cases(count=400, seed=20261226)

    result = subprocess.run(
        ["npx", "--no-install", "tsx", "packages/risk-engine/reference/dump_windows.ts"],
        cwd=root,
        input=json.dumps(cases),
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode != 0:
        print(result.stdout[-2000:], file=sys.stderr)
        print(result.stderr[-4000:], file=sys.stderr)
        print("could not run the TypeScript planner", file=sys.stderr)
        return 2

    from_ts = {entry["id"]: entry["windows"] for entry in json.loads(result.stdout)}

    mismatches = []
    compared = 0
    for case in cases:
        mine = windows_for(case["days"], case["options"])
        theirs = from_ts[case["id"]]
        if len(mine) != len(theirs):
            mismatches.append(f"{case['id']}: {len(theirs)} windows from TS, {len(mine)} here")
            continue
        for a, b in zip(theirs, mine):
            compared += 1
            for key in ("mowDate", "verdict", "readyAfterHours", "tooDryAfterHours", "limitedBy"):
                if a[key] != b[key]:
                    mismatches.append(f"{case['id']} {a['mowDate']}: {key} {a[key]!r} vs {b[key]!r}")
            # Full precision on both sides: these should agree to within floating-point noise.
            for key, tol in (
                ("waterToRemoveMm", 1e-9),
                ("projectedDryMatterPct", 1e-9),
                ("rainOnSwathMm", 1e-9),
                ("dryingAvailableMm", 1e-9),
                ("rainBeforeMowMm", 1e-9),
            ):
                if abs(a[key] - b[key]) > tol:
                    mismatches.append(f"{case['id']} {a['mowDate']}: {key} {a[key]} vs {b[key]}")

    if mismatches:
        print(f"{len(mismatches)} mismatches across {compared} windows:", file=sys.stderr)
        for line in mismatches[:25]:
            print(f"  {line}", file=sys.stderr)
        return 1

    print(f"{compared} windows over {len(cases)} forecasts: the two implementations agree")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
