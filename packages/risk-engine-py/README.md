# bellwether-risk (Python)

A Python port of the eight modules in `packages/risk-engine`: tick activity, dog heatstroke,
cattle heat stress (THI), sheep blowfly, newborn lamb chill, liver fluke, nematodirus and
too hot to travel. Same thresholds, same reasons, no I/O. Cattle heat stress and too hot to travel
use daily data only (the TS engine also has an hourly path for both).
The TypeScript engine is still the one the app uses.

The port is not only a convenience: the two implementations are written separately, so where they
agree they check each other. `apparent_temperature_c` is checked against a third, independent
implementation — ECMWF's [`thermofeel`](https://github.com/ecmwf/thermofeel) — in
`tests/test_transport_heat.py` and in `scripts/check-apparent-temperature.py`.

```sh
cd packages/risk-engine-py
python3 -m venv .venv && . .venv/bin/activate
pip install -e '.[dev]'
pytest
```
