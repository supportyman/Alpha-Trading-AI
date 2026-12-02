'use client';

import { useCallback, useEffect, useState } from 'react';
import type { NewsItem, EconomicEvent } from './types';
import { INITIAL_NEWS } from './market-data';
import { fetchNewsDirect } from './news-direct';

// Live news: RSS2JSON (Cointelegraph + CoinDesk).
// Live calendar: same-origin API route — biquote primary, ForexFactory fallback.
// Both are server-side (upstream feeds block browser CORS). Supabase 402 bypass.
const CALENDAR_URL = '/api/economic-calendar';

export function useLiveNews(intervalMs = 120000) {
  const [news, setNews] = useState<NewsItem[]>(INITIAL_NEWS);
  const [events, setEvents] = useState<EconomicEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [usingLive, setUsingLive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const fetchNews = useCallback(async () => {
    setRefreshing(true);

    const [newsResult, calResult] = await Promise.allSettled([
      fetchNewsDirect(),
      fetch(CALENDAR_URL, { headers: { Accept: 'application/json' }, cache: 'no-store' }).then(
        async (resp) => {
          if (!resp.ok) throw new Error(`Calendar HTTP ${resp.status}`);
          const json = (await resp.json()) as { events?: EconomicEvent[] };
          if (!Array.isArray(json.events)) throw new Error('Invalid calendar data');
          return json.events as EconomicEvent[];
        }
      ),
    ]);

    // News
    if (newsResult.status === 'fulfilled' && newsResult.value.length > 0) {
      setNews(newsResult.value);
      setUsingLive(true);
      setError(null);
      setLastUpdated(new Date());
    } else {
      const msg = newsResult.status === 'rejected'
        ? (newsResult.reason instanceof Error ? newsResult.reason.message : 'Fetch failed')
        : 'Empty news feed';
      console.error('[useLiveNews] news fetch failed:', msg);
      setError(msg);
      setUsingLive(false);
    }

    // Calendar — independent of news
    if (calResult.status === 'fulfilled') {
      setEvents(calResult.value);
    } else {
      const msg = calResult.reason instanceof Error ? calResult.reason.message : 'Fetch failed';
      console.error('[useLiveNews] calendar fetch failed:', msg);
    }

    setLoading(false);
    setRefreshing(false);
  }, []);

  useEffect(() => {
    fetchNews();
    const timer = setInterval(fetchNews, intervalMs);
    return () => clearInterval(timer);
  }, [fetchNews, intervalMs]);

  return { news, events, loading, refreshing, usingLive, error, lastUpdated, refresh: fetchNews };
}
