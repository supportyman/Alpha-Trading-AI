import { NextRequest, NextResponse } from 'next/server';

// Same-origin proxy for public market data.
// Mobile networks/browsers sometimes block api.binance.com / api.coingecko.com
// directly (CORS, carrier DNS, geo filters). The browser only calls this route;
// Vercel's server fetches the upstream. All upstream URLs are allowlisted below.

export const dynamic = 'force-dynamic';

// Binance blocks some server regions (HTTP 451). Try several public hosts.
const BINANCE_BASES = [
  'https://data-api.binance.vision/api/v3',
  'https://api.binance.com/api/v3',
  'https://api1.binance.com/api/v3',
  'https://api2.binance.com/api/v3',
  'https://api3.binance.com/api/v3',
];
const COINGECKO = 'https://api.coingecko.com/api/v3';
const FNG = 'https://api.alternative.me/fng/?limit=1&format=json';

const COIN_IDS: Record<string, string> = {
  BTC: 'bitcoin', ETH: 'ethereum', SOL: 'solana', XRP: 'ripple', BNB: 'binancecoin',
  ADA: 'cardano', AVAX: 'avalanche-2', LINK: 'chainlink', DOGE: 'dogecoin', DOT: 'polkadot',
  MATIC: 'matic-network', ARB: 'arbitrum', OP: 'optimism', INJ: 'injective-protocol', SUI: 'sui',
  COW: 'cow-protocol', BANK: 'banker-dao', ACE: 'fusionist', HEI: 'heima-network',
};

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

async function binanceGet(path: string, ttlMs: number) {
  let last: unknown;
  for (const base of BINANCE_BASES) {
    try {
      return await get(`${base}${path}`, ttlMs);
    } catch (err) {
      last = err;
    }
  }
  throw last instanceof Error ? last : new Error('All Binance hosts failed');
}

async function coinGeckoTickers() {
  const ids = Object.values(COIN_IDS).join(',');
  const rows = (await get(
    `${COINGECKO}/coins/markets?vs_currency=usd&ids=${ids}&price_change_percentage=24h`,
    30_000
  )) as any[];
  const byId = new Map(rows.map((r) => [String(r.id), r]));
  return Object.entries(COIN_IDS).flatMap(([base, id]) => {
    const r: any = byId.get(id);
    if (!r) return [];
    return [{
      symbol: `${base}USDT`,
      lastPrice: String(r.current_price ?? 0),
      priceChangePercent: String(r.price_change_percentage_24h ?? 0),
      quoteVolume: String(r.total_volume ?? 0),
      highPrice: String(r.high_24h ?? r.current_price ?? 0),
      lowPrice: String(r.low_24h ?? r.current_price ?? 0),
    }];
  });
}

function bad(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const action = p.get('action') || 'ticker';

  try {
    if (action === 'ticker') {
      const path = `/ticker/24hr?symbols=${encodeURIComponent(JSON.stringify(SYMBOLS))}`;
      let data: unknown;
      try {
        data = await binanceGet(path, 20_000);
      } catch {
        // CoinGecko works from server regions where Binance returns 451.
        data = await coinGeckoTickers();
      }
      return NextResponse.json(data, { headers: { 'Cache-Control': 'public, s-maxage=20' } });
    }

    if (action === 'klines' || action === 'aggTrades') {
      const symbol = (p.get('symbol') || '').toUpperCase();
      if (!/^[A-Z0-9]{4,20}$/.test(symbol)) return bad('Invalid symbol');
      const interval = p.get('interval') || '4h';
      if (action === 'klines' && !INTERVALS.has(interval)) return bad('Invalid interval');
      const limit = Math.min(1000, Math.max(1, Number(p.get('limit')) || (action === 'klines' ? 200 : 1000)));

      let path: string;
      let ttl: number;
      if (action === 'klines') {
        path = `/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`;
        ttl = 60_000;
      } else {
        const startTime = Number(p.get('startTime')) || 0;
        const endTime = Number(p.get('endTime')) || 0;
        path = `/aggTrades?symbol=${symbol}&limit=${limit}` +
          (startTime ? `&startTime=${startTime}` : '') +
          (endTime ? `&endTime=${endTime}` : '');
        ttl = 30_000;
      }
      const data = await binanceGet(path, ttl);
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
