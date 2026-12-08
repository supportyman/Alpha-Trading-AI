'use client';

// Live sentiment — Supabase Edge Function (402/quota) ka bypass.
// Fear & Greed: alternative.me (public, CORS *).
// Mood factors: real Binance 24h tickers se derived (koi static 72 nahi).

import type { SentimentData } from './types';
import { fetchCoinsFallback } from './binance-direct';

const CACHE = new Map<string, { t: number; v: unknown }>();
async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = CACHE.get(key);
  if (hit && Date.now() - hit.t < ttlMs) return hit.v as T;
  const v = await fn();
  CACHE.set(key, { t: Date.now(), v });
  return v;
}

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

type Fng = { value: number; label: string; source?: string };

async function fetchFng(): Promise<Fng> {
  return cached('fng', 5 * 60_000, async () => {
    // Same-origin proxy pehle (mobile-safe), direct fallback.
    let json: { data?: { value: string; value_classification: string }[] };
    try {
      const resp = await fetch('/api/market?action=fng', { headers: { Accept: 'application/json' } });
      if (!resp.ok) throw new Error(`proxy ${resp.status}`);
      json = await resp.json();
    } catch {
      const resp = await fetch('https://api.alternative.me/fng/?limit=1&format=json', {
        headers: { Accept: 'application/json' },
      });
      if (!resp.ok) throw new Error(`alternative.me HTTP ${resp.status}`);
      json = await resp.json();
    }
    const row = json.data && json.data[0];
    if (!row) throw new Error('alternative.me: empty data');
    const value = Number(row.value);
    if (!Number.isFinite(value)) throw new Error('alternative.me: bad value');
    return { value, label: row.value_classification, source: 'alternative.me' };
  });
}

/** App ke SentimentData shape me live data. */
export async function fetchSentimentDirect(): Promise<SentimentData> {
  const [fng, coins] = await Promise.all([
    fetchFng(),
    fetchCoinsFallback().catch(() => [] as any[]),
  ]);

  const changes = coins.map((c) => Number(c.change24h) || 0);
  const avgChange = changes.length ? changes.reduce((a, b) => a + b, 0) / changes.length : 0;
  const positive = changes.filter((c) => c > 0).length;
  const breadth = changes.length ? (positive / changes.length) * 100 : 50;
  const volSum = coins.reduce((a, c) => a + (Number(c.volume24h) || 0), 0) || 1;
  const weighted = coins.reduce(
    (a, c) => a + (Number(c.change24h) || 0) * (Number(c.volume24h) || 0),
    0
  ) / volSum;

  const momentum = clamp(50 + avgChange * 4);
  const volumeFlow = clamp(50 + weighted * 3);
  const headlineTone = clamp(fng.value);

  const sorted = [...coins].sort((a, b) => Math.abs(b.change24h) - Math.abs(a.change24h));
  const trending = sorted.slice(0, 5).map((c) => ({
    topic: `${String(c.symbol).replace('/USDT', '')} ${Number(c.change24h) >= 0 ? 'surge' : 'drop'}`,
    mentions: 0,
    change: Number((c.change24h || 0).toFixed(2)),
  }));
  const topCoins = [...coins]
    .sort((a, b) => (Number(b.volume24h) || 0) - (Number(a.volume24h) || 0))
    .slice(0, 5)
    .map((c) => ({
      symbol: String(c.symbol).replace('/USDT', ''),
      sentiment: clamp(50 + (Number(c.change24h) || 0) * 4),
      mentions: 0,
    }));

  return {
    score: fng.value,
    mood: fng.label as SentimentData['mood'],
    fng,
    twitter: momentum,
    reddit: clamp(breadth),
    telegram: volumeFlow,
    news: headlineTone,
    trending,
    topCoins,
  };
}
