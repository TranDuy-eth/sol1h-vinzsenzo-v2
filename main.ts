import { runBars, type Bar, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

// Architecture B (Iter 10): Tuned Regime-Beta Core (isBull breadth>=0.50) + 3-bar Washout Bounce
// Deterministic, causal, 1-bar sell-proceeds aware.

const MAX_SLIPPAGE_BPS = 10_000;
const DEADBAND_W = 0.045;
const MAX_SYM_WEIGHT = 0.24;
const CASH_RESERVE_FRAC = 0.005;

interface SymHist {
  closes: number[];
  highs: number[];
  lows: number[];
  ema6: number;
  ema20: number;
  holdBars: number;
}

const histMap = new Map<string, SymHist>();

function updateHistory(state: BarsState, bars: Bar[]): void {
  for (const b of bars) {
    const c = Number(b.c);
    const h = Number(b.h);
    const l = Number(b.l);

    let st = histMap.get(b.symbol);
    if (!st) {
      st = { closes: [], highs: [], lows: [], ema6: c, ema20: c, holdBars: 0 };
      histMap.set(b.symbol, st);
    } else {
      const k6 = 2 / (6 + 1);
      const k20 = 2 / (20 + 1);
      st.ema6 = c * k6 + st.ema6 * (1 - k6);
      st.ema20 = c * k20 + st.ema20 * (1 - k20);
    }
    if (state.positions.has(b.symbol)) st.holdBars += 1;
    else st.holdBars = 0;

    st.closes.push(c);
    st.highs.push(h);
    st.lows.push(l);
    if (st.closes.length > 120) {
      st.closes.shift();
      st.highs.shift();
      st.lows.shift();
    }
  }
}

function retN(closes: number[], n: number): number {
  const len = closes.length;
  if (len <= 1) return 0;
  const i0 = Math.max(0, len - 1 - n);
  const p0 = closes[i0]!;
  const p1 = closes[len - 1]!;
  return p0 > 0 ? (p1 - p0) / p0 : 0;
}

function median(arr: number[]): number {
  if (arr.length === 0) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : 0.5 * (s[mid - 1]! + s[mid]!);
}

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

function computeTargets(state: BarsState): Map<string, number> {
  const syms = state.hello.symbols.map((s) => s.symbol).filter((sym) => state.close(sym) !== null);
  const n = syms.length;
  const targets = new Map<string, number>();
  if (n === 0) return targets;

  const r1s: number[] = [];
  const r4s: number[] = [];
  const r6s: number[] = [];
  const r8s: number[] = [];
  const r12s: number[] = [];
  let breadthBull = 0;

  for (const sym of syms) {
    const st = histMap.get(sym)!;
    r1s.push(retN(st.closes, 1));
    r4s.push(retN(st.closes, 4));
    r6s.push(retN(st.closes, 6));
    r8s.push(retN(st.closes, 8));
    r12s.push(retN(st.closes, 12));
    if (st.ema6 >= st.ema20) breadthBull += 1;
  }

  const breadth = breadthBull / n;
  const medR1 = median(r1s);
  const medR4 = median(r4s);
  const medR12 = median(r12s);
  const histLen = histMap.get(syms[0]!)?.closes.length ?? 1;

  let betaTarget = 0.0;
  if (histLen < 4) {
    betaTarget = medR4 > 0.002 ? 0.99 : medR1 > 0 ? 0.65 : 0.0;
  } else {
    const isBear = (breadth < 0.45 && medR12 < -0.008) || medR4 < -0.015 || medR12 < -0.016;
    const isBull = breadth >= 0.50 && medR12 > -0.001 && medR4 > -0.006;
    if (isBear) {
      betaTarget = 0.0;
    } else if (isBull) {
      betaTarget = 0.99;
    } else {
      const trendScore =
        0.45 * (breadth - 0.5) * 2.0 +
        0.35 * clamp(medR12 / 0.02, -1, 1) +
        0.20 * clamp(medR4 / 0.01, -1, 1);
      betaTarget = clamp(0.68 + 0.35 * trendScore, 0.25, 0.99);
    }
  }

  const baseW = betaTarget / n;
  let sumW = 0;

  for (let i = 0; i < n; i++) {
    const sym = syms[i]!;
    const st = histMap.get(sym)!;
    const r4 = r4s[i]!;
    const r6 = r6s[i]!;
    const r8 = r8s[i]!;
    const r12 = r12s[i]!;
    const lastH = st.highs[st.highs.length - 1]!;
    const lastL = st.lows[st.lows.length - 1]!;
    const lastC = st.closes[st.closes.length - 1]!;
    const closePos = lastH > lastL ? (lastC - lastL) / (lastH - lastL) : 0.5;
    const isHeld = state.positions.has(sym);

    let w = baseW;

    if (betaTarget >= 0.25) {
      const relOversold = -(r4 - medR4) - 0.35 * (r12 - medR12);
      if (relOversold > 0.025 && closePos > 0.48) {
        w += clamp(relOversold * 1.6, 0.0, 0.08);
      } else if (relOversold < -0.035) {
        w += clamp(relOversold * 1.0, -0.05, 0.0);
      }
    } else {
      const deepWashout = r8 < -0.048 || r6 < -0.040 || r12 < -0.058;
      if (isHeld) {
        const takeProfit = r4 > 0.02 || st.holdBars >= 3;
        w = takeProfit && !deepWashout ? 0.0 : MAX_SYM_WEIGHT;
      } else if (deepWashout) {
        w = MAX_SYM_WEIGHT;
      }
    }

    w = clamp(w, 0.0, MAX_SYM_WEIGHT);
    targets.set(sym, w);
    sumW += w;
  }

  if (sumW > 0.99) {
    const scale = 0.99 / sumW;
    for (const sym of syms) targets.set(sym, targets.get(sym)! * scale);
  }

  return targets;
}

await runBars({
  onBatch(state, batch) {
    updateHistory(state, batch.bars);
    if (state.warmingUp) return [];

    const equity = Number(state.equity);
    if (equity <= 0) return [];

    const targets = computeTargets(state);
    const { fees, caps } = state.hello;
    const minNotional = BigInt(fees.min_notional_quote_units);

    const sells: OrderInput[] = [];
    const buyNeeds: { sym: string; deficitQuote: bigint; room: bigint }[] = [];

    for (const [sym, targetW] of targets) {
      const pos = state.positions.get(sym);
      const qty = pos?.qty ?? 0n;
      const curVal = Number(state.value(sym, qty));
      const curW = curVal / equity;
      const deltaW = targetW - curW;

      if (Math.abs(deltaW) < DEADBAND_W && !(targetW === 0 && curW > 0.005)) {
        continue;
      }

      if (deltaW < 0 && qty > 0n) {
        const sellFrac = targetW <= 0.001 ? 1.0 : Math.min(1.0, -deltaW / Math.max(curW, 1e-9));
        let sellQty = sellFrac >= 0.99 ? qty : (qty * BigInt(Math.floor(sellFrac * 10_000))) / 10_000n;
        if (sellQty > qty) sellQty = qty;
        const estVal = state.value(sym, sellQty);
        if (sellQty > 0n && estVal >= minNotional) {
          sells.push({ side: 'sell', symbol: sym, qty: sellQty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        }
      } else if (deltaW > 0) {
        const deficit = BigInt(Math.floor(deltaW * equity));
        const room = state.weightRoom(sym);
        const want = deficit < room ? deficit : room;
        if (want >= minNotional) {
          buyNeeds.push({ sym, deficitQuote: want, room });
        }
      }
    }

    for (const [sym, pos] of state.positions) {
      if (!targets.has(sym) && pos.qty > 0n) {
        const estVal = state.value(sym, pos.qty);
        if (estVal >= minNotional) {
          sells.push({ side: 'sell', symbol: sym, qty: pos.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        }
      }
    }

    const orders: OrderInput[] = [...sells];
    const remainingSlots = caps.max_orders_per_bar - orders.length;
    const usableCash = (state.cash * BigInt(Math.floor((1 - CASH_RESERVE_FRAC) * 10_000))) / 10_000n;

    if (remainingSlots > 0 && buyNeeds.length > 0 && usableCash >= minNotional) {
      buyNeeds.sort((a, b) => (a.deficitQuote > b.deficitQuote ? -1 : 1));
      const chosen = buyNeeds.slice(0, remainingSlots);
      const totalWant = chosen.reduce((acc, x) => acc + x.deficitQuote, 0n);

      for (const item of chosen) {
        let alloc = totalWant <= usableCash ? item.deficitQuote : (item.deficitQuote * usableCash) / totalWant;
        if (alloc > item.room) alloc = item.room;
        if (alloc >= minNotional) {
          orders.push({ side: 'buy', symbol: item.sym, notional_quote_units: alloc, max_slippage_bps: MAX_SLIPPAGE_BPS });
        }
      }
    }

    return orders.slice(0, caps.max_orders_per_bar);
  },
});
