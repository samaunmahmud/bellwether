#!/usr/bin/env python3
"""Check the engine's apparent temperature against an independent implementation.

The TypeScript engine (and its Python port) compute the Bureau of Meteorology's
non-radiation form of Steadman's apparent temperature. This script compares both of them
against ECMWF's `thermofeel`, a separate library that implements the same formula, over a
grid of temperatures, humidities and wind speeds.

    pip install thermofeel
    python3 scripts/check-apparent-temperature.py

Exits non-zero if any value differs by more than 1e-9 °C.
"""

import subprocess
import sys
from pathlib import Path

import numpy as np
import thermofeel

ROOT = Path(__file__).resolve().parent.parent

TEMPS = np.arange(-5.0, 40.1, 2.5)
HUMIDITIES = np.arange(20.0, 100.1, 10.0)
WINDS = np.arange(0.0, 12.1, 2.0)

GRID = [(t, h, w) for t in TEMPS for h in HUMIDITIES for w in WINDS]
TOLERANCE = 1e-9


def reference(temp_c: float, rh: float, wind_ms: float) -> float:
    """thermofeel works in kelvin."""
    kelvin = thermofeel.calculate_apparent_temperature(
        np.array([temp_c + 273.15]), np.array([wind_ms]), np.array([rh])
    )
    return float(kelvin[0]) - 273.15


def from_typescript() -> list[float]:
    cases = ",".join(f"[{t},{h},{w}]" for t, h, w in GRID)
    script = (
        "import { apparentTemperatureC } from './packages/risk-engine/src/risks/transportHeatRisk';"
        f"const cases: [number, number, number][] = [{cases}];"
        "console.log(JSON.stringify(cases.map(([t, h, w]) => apparentTemperatureC(t, h, w))));"
    )
    out = subprocess.run(
        ["npx", "--yes", "tsx", "--eval", script],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    )
    import json

    return json.loads(out.stdout.strip().splitlines()[-1])


def from_python() -> list[float]:
    sys.path.insert(0, str(ROOT / "packages" / "risk-engine-py"))
    from bellwether_risk import apparent_temperature_c

    return [apparent_temperature_c(t, h, w) for t, h, w in GRID]


def compare(name: str, values: list[float]) -> int:
    worst = 0.0
    failures = 0
    for (t, h, w), got in zip(GRID, values):
        want = reference(t, h, w)
        diff = abs(got - want)
        worst = max(worst, diff)
        if diff > TOLERANCE:
            failures += 1
            if failures <= 5:
                print(f"  {t}°C {h}% {w}m/s: {name} {got!r} vs thermofeel {want!r}")
    print(f"{name}: {len(values)} cases, largest difference {worst:.3e} °C")
    return failures


def main() -> int:
    print(f"thermofeel {thermofeel.__version__}, {len(GRID)} cases")
    failures = compare("python", from_python())
    failures += compare("typescript", from_typescript())
    if failures:
        print(f"FAILED: {failures} values differ by more than {TOLERANCE} °C")
        return 1
    print("OK: both implementations agree with thermofeel")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
