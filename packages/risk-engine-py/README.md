# bellwether-risk (Python)

A Python port of the seven modules in `packages/risk-engine`: tick activity, dog heatstroke,
cattle heat stress (THI), sheep blowfly, newborn lamb chill, liver fluke and nematodirus. Same thresholds,
same reasons, no I/O. Cattle heat stress uses daily data only (the TS engine also has an hourly path).
The TypeScript engine is still the one the app uses.

`registry.py` lists the modules the way `registry.ts` does — same ids, same order, one
`assess(days, ctx)` shape — so callers need not know which extras each module wants.

The two engines are held together by the shared corpus in `packages/risk-engine-parity`:
`tests/test_parity.py` runs it through this port and checks the result against the forecast
the TypeScript engine gives. If you change a rule here, change it there too and run
`npm run parity:generate` from the repository root. See that package's README.

```sh
cd packages/risk-engine-py
python3 -m venv .venv && . .venv/bin/activate
pip install -e '.[dev]'
pytest
```
