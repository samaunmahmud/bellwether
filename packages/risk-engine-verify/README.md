# @bellwether/risk-engine-verify

Measures whether a risk level the engine gave five days out matched the level it gives once the
day has arrived — and whether that beats assuming nothing changes.

The full write-up, including what these numbers **do not** prove, is in
[docs/verification.md](../../docs/verification.md). The short version:

- **"Truth" is the engine's own level from the latest estimate of the day, not an observation.**
  So this measures forecast _consistency_, not accuracy. Every report says so in its first
  paragraph.
- Five of the seven risk modules are checked; liver fluke and nematodirus need variables
  Open-Meteo's Previous Model Runs API does not serve. A test fails if a new module is in neither
  list.
- A score with no denominator reads `—`, never 0.

```sh
# Deterministic, no network
npm run test -w @bellwether/risk-engine-verify
pip install 'scikit-learn>=1.5' && python check/metrics_check.py

# The live check
npm run verify -w @bellwether/risk-engine-verify -- --out verification-report.md
```

`check/metrics_check.py` recomputes every score with scikit-learn, where each already exists under
another name (POD is `recall_score`, CSI is `jaccard_score`, the Heidke skill score is Cohen's
kappa), so the maths is not only tested against itself. After changing `src/scores.ts`, run
`npm run export:fixture -w @bellwether/risk-engine-verify` so the fixture the Python check reads
matches the code.

Weather data by [Open-Meteo.com](https://open-meteo.com/), CC BY 4.0.
