# token-launch-radar-makefun

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/aikun91d78-ops/token-launch-radar-makefun/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/aikun91d78-ops/token-launch-radar-makefun/reward.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

**SIGNAL // Token Launch Radar** — a deterministic, offline-rendered token launch intelligence radar built for make.fun's *Build the best token launch radar* (`token-radar-01`) bounty.

## What it does

- **Snapshot-native empirical valuation**: Calibrates base `Mcap/TVL` multiples directly from the live-token peers inside `/input/snapshot.json` (`n = 128` live protocols with market cap, winsorized `0.04x–0.85x`, empirical Bayes shrinkage `k = 6` toward the snapshot median for categories with `>= 3` live comps), then applies deterministic sub-linear TVL scaling, bounded 7-day momentum (`tanh`), pre-token operating tenure (`listed_at` to `as_of`), multi-chain breadth, and cohort adjustments. Zero hardcoded protocol names, zero wall clock, zero network calls.
- **Clean cohort separation**: Ranks `198` pre-token protocols (`40/40` watchlist protocols + `138` early below-floor protocols + `20` parent-linked protocols transparently flagged and discounted), separates `416` already-trading live-token protocols into a dedicated **Live-Token Comps** calibration view, and filters out `144` wrapped/staked/bridge/CEX/versioned derivative products.
- **Concrete, chain-aware farm playbooks**: Generates 5 concrete steps per protocol tailored to its DeFi category, TVL tier, and lowest-fee execution chain, stating explicit capital sizing, gas/fee budgets, holding horizons, cadence, and exit/risk controls.
- **Honest disclosures**: Implied values are deterministic model estimates from snapshot figures, not token prices or launch predictions. `"Records no token"` reflects DefiLlama's snapshot record, not proof.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-kit/input/snapshot.json
```

Open `out/dashboard/index.html` in any browser (fully offline, zero external requests).

---

<sub>Entered on [make.fun](https://make.fun/?ref=edth15zt&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
