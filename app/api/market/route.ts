import { NextRequest, NextResponse } from 'next/server';

// Same-origin proxy for public market data.
// Mobile networks/browsers sometimes block api.binance.com / api.coingecko.com
// directly (CORS, carrier DNS, geo filters). The browser only calls this route;
// Vercel's server fetches the upstream. All upstream URLs are allowlisted below.

export const dynamic = 'force-dynamic';

const BINANCE = 'https://api.binance.com/api/v3';
const COINGECKO = 'https://api.coingecko.com/api/v3';
const FNG = 'https://api.alternative.me/fng/?limit=1&format=json';

const SYMBOLS = [
  'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'BNBUSDT', 'ADAUSDT', 'AVAXUSDT',
  'LINKUSDT', 'DOGEUSDT', 'DOTUSDT', 'MATICUSDT', 'ARBUSDT', 'OPUSDT',
  'INJUSDT', 'SUIUSDT', 'COWUSDT', 'BANKUSDT', 'ACEUSDT', 'HEIUSDT',
];

const INTERVALS = new Set(['1m', '5m', '15m', '1h', '4h', '1d', '1w']);
const CACHE = new Map<string, { t: number; data: unknown }>();

async function get(url: string, ttlMs: number) {
  const hit = CACHE.get(url);
  if (hit && Date.now() - hit.t < ttlMs) return hit.data;
  const resp = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; AlphaTradeAI/1.0)' },
    next: { revalidate: Math.max(1, Math.floor(ttlMs / 1000)) },
  });
  if (!resp.ok) throw new Error(`Upstream HTTP ${resp.status}`);
  const data = await resp.json();
  CACHE.set(url, { t: Date.now(), data });
  return data;
}

function bad(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const action = p.get('action') || 'ticker';

  try {
    if (action === 'ticker') {
      const url = `${BINANCE}/ticker/24hr?symbols=${encodeURIComponent(JSON.stringify(SYMBOLS))}`;
      const data = await get(url, 20_000);
      return NextResponse.json(data, { headers: { 'Cache-Control': 'public, s-maxage=20' } });
    }

    if (action === 'klines' || action === 'aggTrades') {
      const symbol = (p.get('symbol') || '').toUpperCase();
      if (!/^[A-Z0-9]{4,20}$/.test(symbol)) return bad('Invalid symbol');
      const interval = p.get('interval') || '4h';
      if (action === 'klines' && !INTERVALS.has(interval)) return bad('Invalid interval');
      const limit = Math.min(1000, Math.max(1, Number(p.get('limit')) || (action === 'klines' ? 200 : 1000)));

      let url: string;
      let ttl: number;
      if (action === 'klines') {
        url = `${BINANCE}/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`;
        ttl = 60_000;
      } else {
        const startTime = Number(p.get('startTime')) || 0;
        const endTime = Number(p.get('endTime')) || 0;
        url = `${BINANCE}/aggTrades?symbol=${symbol}&limit=${limit}` +
          (startTime ? `&startTime=${startTime}` : '') +
          (endTime ? `&endTime=${endTime}` : '');
        ttl = 30_000;
      }
      const data = await get(url, ttl);
      return NextResponse.json(data, { headers: { 'Cache-Control': `public, s-maxage=${Math.floor(ttl / 1000)}` } });
    }

    if (action === 'global') {
      const data = await get(`${COINGECKO}/global`, 60_000);
      return NextResponse.json(data, { headers: { 'Cache-Control': 'public, s-maxage=60' } });
    }

    if (action === 'trending') {
      const raw = (await get(`${COINGECKO}/search/trending`, 300_000)) as { coins?: any[] };
      const coins = (raw.coins || []).map((entry) => {
        const item = entry?.item || {};
        return {
          id: item.id ?? null,
          symbol: String(item.symbol || '').toUpperCase(),
          name: String(item.name || ''),
          rank: typeof item.score === 'number' ? item.score + 1 : null,
          price: null,
          change24h: null,
          volume: null,
        };
      });
      return NextResponse.json({ coins }, { headers: { 'Cache-Control': 'public, s-maxage=300' } });
    }

    if (action === 'fng') {
      const data = await get(FNG, 300_000);
      return NextResponse.json(data, { headers: { 'Cache-Control': 'public, s-maxage=300' } });
    }

    return bad('Unknown action');
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Upstream unavailable' },
      { status: 502, headers: { 'Cache-Control': 'public, s-maxage=10' } }
    );
  }
}
