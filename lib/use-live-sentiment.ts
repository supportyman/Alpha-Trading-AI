'use client';

import { useEffect, useState, useCallback } from 'react';
import type { SentimentData } from './types';
import { SENTIMENT } from './market-data';
import { fetchSentimentDirect } from './sentiment-direct';

export function useLiveSentiment(intervalMs = 60000) {
  const [sentiment, setSentiment] = useState<SentimentData>(SENTIMENT);
  const [loading, setLoading] = useState(true);
  const [usingLive, setUsingLive] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchSentiment = useCallback(async () => {
    try {
      // Live Fear & Greed (alternative.me) + mood factors derived from
      // real Binance tickers. Supabase edge function 402 tha — bypass.
      const data = await fetchSentimentDirect();
      setSentiment(data);
      setUsingLive(true);
      setError(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Fetch failed';
      console.error('[useLiveSentiment] direct fetch failed:', msg);
      setError(msg);
      setUsingLive(false);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSentiment();
    const timer = setInterval(fetchSentiment, intervalMs);
    return () => clearInterval(timer);
  }, [fetchSentiment, intervalMs]);

  return { sentiment, loading, usingLive, error };
}
