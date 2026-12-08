'use client';

import { useEffect, useState, useCallback } from 'react';

// Same-origin proxy — Supabase edge function (402) bypass, mobile safe.
const TRENDING_URL = '/api/market?action=trending';

export interface TrendingCoin {
  id: string | null;
  symbol: string;
  name: string;
  rank: number | null;
  price: number | null;
  change24h: number | null;
  volume: number | null;
}

export function useLiveTrending(intervalMs = 300000) {
  const [coins, setCoins] = useState<TrendingCoin[]>([]);
  const [loading, setLoading] = useState(true);
  const [usingLive, setUsingLive] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchTrending = useCallback(async () => {
    try {
      const resp = await fetch(TRENDING_URL, { headers: { Accept: 'application/json' } });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      if (json?.error) throw new Error(String(json.error));
      if (Array.isArray(json?.coins)) {
        // Normalize: CoinGecko values can arrive as currency dicts instead of numbers
        const toNum = (v: unknown): number | null => {
          if (typeof v === 'number' && isFinite(v)) return v;
          if (v && typeof v === 'object') {
            const o = v as Record<string, unknown>;
            for (const k of ['usd', 'btc', 'eth']) {
              const val = o[k];
              if (typeof val === 'number' && isFinite(val)) return val;
            }
          }
          return null;
        };
        setCoins(
          (json.coins as any[]).map((c) => ({
            id: c?.id ?? null,
            symbol: String(c?.symbol ?? ''),
            name: String(c?.name ?? ''),
            rank: typeof c?.rank === 'number' ? c.rank : null,
            price: toNum(c?.price),
            change24h: toNum(c?.change24h),
            volume: toNum(c?.volume),
          }))
        );
        setUsingLive(true);
        setError(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fetch failed');
      setUsingLive(false);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchTrending();
    const timer = setInterval(fetchTrending, intervalMs);
    return () => clearInterval(timer);
  }, [fetchTrending, intervalMs]);

  return { coins, loading, usingLive, error, refresh: fetchTrending };
}
