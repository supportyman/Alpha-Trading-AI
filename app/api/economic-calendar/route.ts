import { NextResponse } from 'next/server';

// Server-side calendar proxy.
// Primary: biquote.io — keyless, 49 countries, actual/forecast/previous, source URLs.
// Fallback: ForexFactory public JSON (existing source), if biquote fails or is empty.
// Both are fetched server-side so browser CORS is never an issue.
// Cached 5 min to respect upstream limits.

export const dynamic = 'force-dynamic';
export const revalidate = 300;

const BIQUOTE_BASE = 'https://biquote.io/api/calendar';
const FF_SOURCE = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';

const CURRENCY: Record<string, string> = {
  'United States': 'USD', 'Euro Zone': 'EUR', 'European Union': 'EUR',
  Germany: 'EUR', France: 'EUR', Italy: 'EUR', Spain: 'EUR',
  'United Kingdom': 'GBP', Japan: 'JPY', China: 'CNY', Australia: 'AUD',
  'New Zealand': 'NZD', Canada: 'CAD', Switzerland: 'CHF', 'South Korea': 'KRW',
  India: 'INR', Singapore: 'SGD', 'Hong Kong': 'HKD', Brazil: 'BRL',
  Mexico: 'MXN', Turkey: 'TRY', 'South Africa': 'ZAR', All: 'GLOBAL',
};

let memoryCache: { t: number; body: any } | null = null;

function str(v: unknown): string {
  return v === null || v === undefined ? '' : String(v).trim();
}

function isoDay(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10);
}

function isoTime(ts: number): string {
  return new Date(ts).toISOString().slice(11, 16) + ' UTC';
}

function value(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  return String(v);
}

function mapBiquote(raw: any, idx: number) {
  const ts = Date.parse(str(raw.time));
  const impact = str(raw.importance).toLowerCase();
  return {
    id: str(raw.eventId || raw.id || `bq-${idx}`),
    title: str(raw.name) || 'Economic event',
    country: str(raw.countryCode),
    currency: str(raw.currency) || str(raw.countryCode),
    impact: impact === 'high' || impact === 'medium' || impact === 'low' ? impact : 'low',
    // Non-exact timeMode means the clock is only a placeholder — show date only.
    date: Number.isFinite(ts) ? isoDay(ts) : str(raw.time).slice(0, 10),
    time: raw.timeMode === 'exact' ? (Number.isFinite(ts) ? isoTime(ts) : '') : 'TBC',
    timestamp: Number.isFinite(ts) ? ts : null,
    actual: value(raw.actual),
    forecast: value(raw.forecast),
    previous: value(raw.previous),
    source: 'biquote',
    url: str(raw.sourceUrl) || undefined,
  };
}

function mapForexFactory(raw: any, idx: number) {
  const dateRaw = str(raw.date);
  const parsed = dateRaw ? Date.parse(dateRaw) : NaN;
  const country = str(raw.country);
  const impact = str(raw.impact).toLowerCase();
  return {
    id: `ff-${idx}-${Math.abs(Number.isFinite(parsed) ? parsed : idx)}`,
    title: str(raw.title) || 'Economic event',
    country,
    currency: CURRENCY[country] || country || 'GLOBAL',
    impact: impact === 'high' || impact === 'medium' || impact === 'low' ? impact : 'low',
    date: Number.isFinite(parsed) ? isoDay(parsed) : dateRaw.slice(0, 10),
    time: Number.isFinite(parsed) ? isoTime(parsed) : '',
    timestamp: Number.isFinite(parsed) ? parsed : null,
    actual: value(raw.actual),
    forecast: value(raw.forecast),
    previous: value(raw.previous),
    source: 'ForexFactory',
  };
}

async function fetchBiquote() {
  const now = new Date();
  const from = new Date(now.getTime() - 7 * 86_400_000).toISOString().slice(0, 10);
  const to = new Date(now.getTime() + 30 * 86_400_000).toISOString().slice(0, 10);
  const resp = await fetch(`${BIQUOTE_BASE}?from=${from}&to=${to}&importance=high`, {
    headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; AlphaTradeAI/1.0)' },
    next: { revalidate: 300 },
  });
  if (!resp.ok) throw new Error(`biquote HTTP ${resp.status}`);
  const rows = await resp.json();
  if (!Array.isArray(rows)) throw new Error('biquote: non-array payload');
  const events = rows.map(mapBiquote).filter((e: any) => e.title && e.timestamp);
  if (events.length === 0) throw new Error('biquote: empty calendar');
  return events;
}

async function fetchForexFactory() {
  const resp = await fetch(FF_SOURCE, {
    headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; AlphaTradeAI/1.0)' },
    next: { revalidate: 300 },
  });
  if (!resp.ok) throw new Error(`ForexFactory HTTP ${resp.status}`);
  const rows = await resp.json();
  if (!Array.isArray(rows)) throw new Error('ForexFactory: non-array payload');
  return rows.map(mapForexFactory).filter((e: any) => e.title && e.timestamp);
}

export async function GET() {
  if (memoryCache && Date.now() - memoryCache.t < 300_000) {
    return NextResponse.json(memoryCache.body, {
      headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' },
    });
  }

  try {
    const events = await fetchBiquote();
    const body = { events, source: 'biquote', count: events.length, updatedAt: Date.now() };
    memoryCache = { t: Date.now(), body };
    return NextResponse.json(body, {
      headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' },
    });
  } catch (primaryErr) {
    // Fallback to the previous provider so the UI never goes empty.
    try {
      const events = await fetchForexFactory();
      const body = {
        events,
        source: 'ForexFactory',
        count: events.length,
        fallbackReason: primaryErr instanceof Error ? primaryErr.message : 'Primary unavailable',
        updatedAt: Date.now(),
      };
      memoryCache = { t: Date.now(), body };
      return NextResponse.json(body, {
        headers: { 'Cache-Control': 'public, s-maxage=120, stale-while-revalidate=300' },
      });
    } catch (fallbackErr) {
      if (memoryCache) {
        return NextResponse.json(
          { ...memoryCache.body, stale: true },
          { headers: { 'Cache-Control': 'public, s-maxage=60' } }
        );
      }
      return NextResponse.json(
        {
          events: [],
          source: null,
          error: fallbackErr instanceof Error ? fallbackErr.message : 'Upstream unavailable',
        },
        { status: 503, headers: { 'Cache-Control': 'public, s-maxage=60' } }
      );
    }
  }
}
