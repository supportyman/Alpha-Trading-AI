import { NextResponse } from 'next/server';

// Server-side proxy for ForexFactory's public calendar feed.
// The feed blocks browser CORS, so the browser calls this same-origin route.
// Cached at the edge for 5 min to respect the upstream rate limit (429).

export const dynamic = 'force-dynamic';
export const revalidate = 300;

const SOURCE = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';

const CURRENCY: Record<string, string> = {
  'United States': 'USD',
  'Euro Zone': 'EUR',
  'European Union': 'EUR',
  Germany: 'EUR',
  France: 'EUR',
  Italy: 'EUR',
  Spain: 'EUR',
  'United Kingdom': 'GBP',
  Japan: 'JPY',
  China: 'CNY',
  Australia: 'AUD',
  'New Zealand': 'NZD',
  Canada: 'CAD',
  Switzerland: 'CHF',
  'South Korea': 'KRW',
  India: 'INR',
  Singapore: 'SGD',
  'Hong Kong': 'HKD',
  Brazil: 'BRL',
  Mexico: 'MXN',
  Turkey: 'TRY',
  'South Africa': 'ZAR',
  All: 'GLOBAL',
};

let memoryCache: { t: number; body: unknown } | null = null;

function str(v: unknown): string {
  return v === null || v === undefined ? '' : String(v).trim();
}

function mapEvent(raw: any, idx: number) {
  const dateRaw = str(raw.date);
  const parsed = dateRaw ? Date.parse(dateRaw) : NaN;
  const actual = str(raw.actual);
  const forecast = str(raw.forecast);
  const previous = str(raw.previous);
  const country = str(raw.country);
  const impact = str(raw.impact).toLowerCase();

  return {
    id: `ff-${idx}-${Math.abs(Number.isFinite(parsed) ? parsed : idx)}`,
    title: str(raw.title) || 'Economic event',
    country,
    currency: CURRENCY[country] || country || 'GLOBAL',
    impact: impact === 'high' || impact === 'medium' || impact === 'low' ? impact : 'low',
    date: Number.isFinite(parsed)
      ? new Date(parsed).toISOString().slice(0, 10)
      : dateRaw.slice(0, 10),
    time: Number.isFinite(parsed)
      ? new Date(parsed).toISOString().slice(11, 16) + ' UTC'
      : '',
    timestamp: Number.isFinite(parsed) ? parsed : null,
    actual: actual || null,
    forecast: forecast || null,
    previous: previous || null,
    source: 'ForexFactory',
  };
}

export async function GET() {
  if (memoryCache && Date.now() - memoryCache.t < 300_000) {
    return NextResponse.json(memoryCache.body, {
      headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' },
    });
  }

  try {
    const resp = await fetch(SOURCE, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 (compatible; AlphaTradeAI/1.0)',
      },
      next: { revalidate: 300 },
    });
    if (!resp.ok) throw new Error(`Upstream HTTP ${resp.status}`);
    const rows = await resp.json();
    if (!Array.isArray(rows)) throw new Error('Upstream returned non-array data');

    const events = rows.map(mapEvent).filter((e) => e.title && e.timestamp);
    const body = { events, source: 'ForexFactory', count: events.length, updatedAt: Date.now() };
    memoryCache = { t: Date.now(), body };
    return NextResponse.json(body, {
      headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' },
    });
  } catch (err) {
    // Rate-limited or upstream down — serve stale cache if we have it.
    if (memoryCache) {
      return NextResponse.json(
        { ...(memoryCache.body as object), stale: true },
        { headers: { 'Cache-Control': 'public, s-maxage=60' } }
      );
    }
    return NextResponse.json(
      { events: [], source: 'ForexFactory', error: err instanceof Error ? err.message : 'Upstream unavailable' },
      { status: 503, headers: { 'Cache-Control': 'public, s-maxage=60' } }
    );
  }
}
