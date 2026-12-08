import { NextResponse } from 'next/server';

// Diagnostic endpoint — open on any device to see exactly which build is running.
export const dynamic = 'force-dynamic';

const BUILD = '2026-12-08 · live-proxy-v2';

export async function GET() {
  let btc: string | null = null;
  let upstreamError: string | null = null;
  try {
    const resp = await fetch(
      'https://data-api.binance.vision/api/v3/ticker/price?symbol=BTCUSDT',
      { headers: { Accept: 'application/json' }, next: { revalidate: 20 } }
    );
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const json = (await resp.json()) as { price?: string };
    btc = json.price ?? null;
  } catch (err) {
    upstreamError = err instanceof Error ? err.message : 'fetch failed';
  }

  return NextResponse.json({
    build: BUILD,
    utc: new Date().toISOString(),
    btc,
    upstreamError,
    hint: 'Agar app me BTC 112,327.39 dikhe aur yahan 46,xxx dikha to app purana cached build chalaa rahi hai.',
  }, { headers: { 'Cache-Control': 'no-store' } });
}
