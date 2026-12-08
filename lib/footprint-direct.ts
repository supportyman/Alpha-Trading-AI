'use client';

// Direct Binance footprint (order flow) — Supabase Edge Function 402 se completely alag.
// Klines + aggTrades seedha browser se, 30s cache ke saath.

export interface FootprintLevel {
  price: number;
  buyVolume: number;
  sellVolume: number;
  total: number;
  delta: number;
  cumulativeDelta?: number;
}

export interface FootprintCandle {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  totalVolume: number;
  buyVolume: number;
  sellVolume: number;
  delta: number;
  cumulativeDelta: number;
  pocPrice: number;
  pocVolume: number;
  levels: FootprintLevel[];
  imbalances: { price: number; direction: string }[];
  tradeCount: number;
}

const CACHE = new Map<string, { t: number; v: unknown }>();
async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = CACHE.get(key);
  if (hit && Date.now() - hit.t < ttlMs) return hit.v as T;
  const v = await fn();
  CACHE.set(key, { t: Date.now(), v });
  return v;
}

const INTERVALS: Record<string, string> = {
  '1': '1m', '5': '5m', '15': '15m', '60': '1h', '240': '4h', '1440': '1d',
};

// Same-origin proxy pehle — mobile par direct Binance block ho sakta hai.
async function fetchBinance(action: 'klines' | 'aggTrades', params: Record<string, string | number>): Promise<any> {
  const qs = new URLSearchParams({ action, ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])) }).toString();
  try {
    const resp = await fetch(`/api/market?${qs}`, { headers: { Accept: 'application/json' } });
    if (!resp.ok) throw new Error(`proxy ${resp.status}`);
    return await resp.json();
  } catch {
    const direct = new URLSearchParams(Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)]))).toString();
    const resp = await fetch(`https://api.binance.com/api/v3/${action}?${direct}`, { headers: { Accept: 'application/json' } });
    if (!resp.ok) throw new Error(`Binance ${action} failed: ${resp.status}`);
    return await resp.json();
  }
}

function normalize(symbol: string): string {
  return String(symbol || '').replace(/\//g, '').toUpperCase();
}

interface RawCandle {
  openTime: number;
  closeTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

async function getRaw(
  binanceSymbol: string,
  interval: string,
  candleCount: number
): Promise<{ candles: RawCandle[]; trades: { p: number; q: number; T: number; m: boolean }[] }> {
  const key = `foot:${binanceSymbol}:${interval}:${candleCount}`;
  return cached(key, 30_000, async () => {
    const raw = (await fetchBinance('klines', {
      symbol: binanceSymbol, interval, limit: candleCount,
    })) as unknown[][];
    const candles: RawCandle[] = raw.map((r) => ({
      openTime: Number(r[0]),
      open: parseFloat(r[1] as string),
      high: parseFloat(r[2] as string),
      low: parseFloat(r[3] as string),
      close: parseFloat(r[4] as string),
      volume: parseFloat(r[5] as string),
      closeTime: Number(r[6]),
    }));
    if (!candles.length) return { candles: [], trades: [] };

    const startTime = candles[0].openTime;
    const endTime = candles[candles.length - 1].closeTime;
    const agRows = await fetchBinance('aggTrades', {
      symbol: binanceSymbol, startTime, endTime, limit: 1000,
    });
    const trades = (agRows as any[]).map((t) => ({
      p: parseFloat(t.p),
      q: parseFloat(t.q),
      T: Number(t.T),
      m: Boolean(t.m),
    }));
    return { candles, trades };
  });
}

/** App ke Footprint view ke liye seedha Binance se data. */
export async function fetchFootprintDirect(
  symbol: string,
  timeframe: string,
  candleCount = 12
): Promise<FootprintCandle[]> {
  const binanceSymbol = normalize(symbol);
  const interval = INTERVALS[String(timeframe)] || '15m';
  const { candles, trades } = await getRaw(binanceSymbol, interval, candleCount);

  const footprint: FootprintCandle[] = candles.map((c) => {
    const inCandle = trades.filter((t) => t.T >= c.openTime && t.T <= c.closeTime);
    if (!inCandle.length) {
      return {
        time: new Date(c.openTime).toISOString(),
        open: c.open, high: c.high, low: c.low, close: c.close,
        totalVolume: c.volume, buyVolume: 0, sellVolume: 0,
        delta: 0, cumulativeDelta: 0,
        pocPrice: c.close, pocVolume: 0,
        levels: [], imbalances: [], tradeCount: 0,
      };
    }

    const range = c.high - c.low;
    const tickSize = range > 0 ? range / 20 : c.close * 0.0001;
    const bucketSize = Math.max(tickSize, c.close * 0.00005);

    const levelMap = new Map<number, { buyVol: number; sellVol: number }>();
    let buyVol = 0, sellVol = 0;
    for (const t of inCandle) {
      const bucket = Math.round(t.p / bucketSize) * bucketSize;
      let lvl = levelMap.get(bucket);
      if (!lvl) { lvl = { buyVol: 0, sellVol: 0 }; levelMap.set(bucket, lvl); }
      // m=true = aggressive seller (market maker is buyer), m=false = aggressive buyer
      if (!t.m) { lvl.buyVol += t.q; buyVol += t.q; }
      else { lvl.sellVol += t.q; sellVol += t.q; }
    }

    const delta = buyVol - sellVol;
    let cumDelta = 0;
    const levels: FootprintLevel[] = Array.from(levelMap.entries())
      .map(([price, v]) => ({
        price,
        buyVolume: v.buyVol,
        sellVolume: v.sellVol,
        total: v.buyVol + v.sellVol,
        delta: v.buyVol - v.sellVol,
      }))
      .sort((a, b) => b.price - a.price);
    for (let i = levels.length - 1; i >= 0; i--) {
      cumDelta += levels[i].delta;
      levels[i].cumulativeDelta = cumDelta;
    }

    let pocPrice = c.close, pocVolume = 0;
    for (const l of levels) {
      if (l.total > pocVolume) { pocVolume = l.total; pocPrice = l.price; }
    }
    const imbalances = levels.filter((l) => {
      const ratio = l.buyVolume > 0 && l.sellVolume > 0
        ? Math.max(l.buyVolume / l.sellVolume, l.sellVolume / l.buyVolume)
        : 0;
      return ratio >= 3 && l.total > pocVolume * 0.15;
    }).map((l) => ({
      price: l.price,
      direction: l.buyVolume > l.sellVolume ? 'buy' : 'sell',
    }));

    return {
      time: new Date(c.openTime).toISOString(),
      open: c.open, high: c.high, low: c.low, close: c.close,
      totalVolume: buyVol + sellVol,
      buyVolume: buyVol,
      sellVolume: sellVol,
      delta,
      cumulativeDelta: cumDelta,
      pocPrice,
      pocVolume,
      levels,
      imbalances,
      tradeCount: inCandle.length,
    };
  });

  let running = 0;
  for (const f of footprint) { running += f.delta; f.cumulativeDelta = running; }
  return footprint;
}
