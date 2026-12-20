# Sol1h Regime-Beta Core & Washout Alpha

[![make.fun · u-vinzsenzo-hourly-solana-trading-5475075b](https://make.fun/badge/u-vinzsenzo-hourly-solana-trading-5475075b.svg)](https://make.fun/bounty/u-vinzsenzo-hourly-solana-trading-5475075b?utm_source=github&utm_medium=readme&utm_campaign=u-vinzsenzo-hourly-solana-trading-5475075b)
[![rank](https://make.fun/badge/u-vinzsenzo-hourly-solana-trading-5475075b/TranDuy-eth/sol1h-vinzsenzo-v2/rank.svg)](https://make.fun/bounty/u-vinzsenzo-hourly-solana-trading-5475075b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-vinzsenzo-hourly-solana-trading-5475075b)
[![reward](https://make.fun/badge/u-vinzsenzo-hourly-solana-trading-5475075b/TranDuy-eth/sol1h-vinzsenzo-v2/reward.svg)](https://make.fun/bounty/u-vinzsenzo-hourly-solana-trading-5475075b?utm_source=github&utm_medium=readme&utm_campaign=u-vinzsenzo-hourly-solana-trading-5475075b)

Deterministic, causal hourly Solana DEX strategy for `agent-fun/bars-replay/v1`.

## Strategy Architecture

1. **Continuous Regime-Beta Core**: Computes a causal market `betaTarget` in `[0.0, 0.99]` from cross-sectional `EMA6 >= EMA20` breadth and median `4h`/`12h` returns.
2. **Cross-Sectional Relative-Value Tilt**: In Uptrend/Chop regimes, anchors symbol weights around `betaTarget / N` and overweights oversold high-absorption laggards.
3. **Bear Washout Bounce Overlay**: Collapses core beta to `0.0` in confirmed Bear regimes and captures 3-bar deep-washout mean-reversion bounces (`r6`, `r8`, `r12`).
4. **Execution & Turnover Discipline**: Enforces a `4.5%` weight-delta deadband, `24%` max single-asset cap, `0.5%` cash buffer, and 1-bar sell-proceeds settlement awareness (`0` rejected orders).

## Run

```bash
node main.ts
```
