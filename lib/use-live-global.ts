'use client';

import { useEffect, useState, useCallback } from 'react';

// Direct CoinGecko /global — Supabase edge function (402) ka bypass.
const GLOBAL_URL = 'https://api.coingecko.com/api/v3/global';
let cache: { t: number; v: GlobalMarketData } | null = null;

export interface GlobalMarketData {
  marketCap: number | null;
  volume24h: number | null;
  btcDominance: number | null;
  ethDominance: number | null;
  marketCapChange24h: number | null;
  activeCoins: number | null;
  updatedAt: number | null;
  source?: string;
}

export function useLiveGlobal(intervalMs = 60000) {
  const [data, setData] = useState<GlobalMarketData | null>(null);
  const [loading, setLoading] = useState(true);
  const [usingLive, setUsingLive] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchGlobal = useCallback(async () => {
    try {
      if (cache && Date.now() - cache.t < 60_000) {
        setData(cache.v);
      } else {
        // Same-origin proxy pehle (mobile-safe), direct CoinGecko fallback.
        let json: { data?: any };
        try {
          const resp = await fetch('/api/market?action=global', { headers: { Accept: 'application/json' } });
          if (!resp.ok) throw new Error(`proxy ${resp.status}`);
          json = await resp.json();
        } catch {
          const resp = await fetch(GLOBAL_URL, { headers: { Accept: 'application/json' } });
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
          json = await resp.json();
        }
        const d = json?.data;
        if (!d) throw new Error('Invalid global data');
        const value: GlobalMarketData = {
          marketCap: Number(d.total_market_cap?.usd) || null,
          volume24h: Number(d.total_volume?.usd) || null,
          btcDominance: Number(d.market_cap_percentage?.btc) || null,
          ethDominance: Number(d.market_cap_percentage?.eth) || null,
          marketCapChange24h: Number(d.market_cap_change_percentage_24h_usd) || null,
          activeCoins: Number(d.active_cryptocurrencies) || null,
          updatedAt: Number(d.updated_at) ? Number(d.updated_at) * 1000 : Date.now(),
          source: 'CoinGecko',
        };
        cache = { t: Date.now(), v: value };
        setData(value);
      }
      setUsingLive(true);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fetch failed');
      setUsingLive(false);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchGlobal();
    const timer = setInterval(fetchGlobal, intervalMs);
    return () => clearInterval(timer);
  }, [fetchGlobal, intervalMs]);

  return { data, loading, usingLive, error, refresh: fetchGlobal };
}
