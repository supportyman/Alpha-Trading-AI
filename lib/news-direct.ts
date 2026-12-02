'use client';

// Live news — Supabase Edge Function (402/quota) ka bypass.
// RSS2JSON se Cointelegraph + CoinDesk RSS (browser CORS OK, verified).
// Sentiment/category/impact actual headline ke keywords se derive hote hain.

import type { NewsItem } from './types';

const FEEDS = [
  {
    url: 'https://api.rss2json.com/v1/api.json?rss_url=https%3A%2F%2Fcointelegraph.com%2Frss',
    source: 'Cointelegraph',
  },
  {
    url: 'https://api.rss2json.com/v1/api.json?rss_url=https%3A%2F%2Fwww.coindesk.com%2Farc%2Foutboundfeeds%2Frss%2F',
    source: 'CoinDesk',
  },
];

// Stem-based keyword classifier on real headlines. Each side is counted,
// so "rises after tumble" resolves by majority instead of being forced neutral.
const BULL_SRC = '\\b(surg\\w*|soar\\w*|rall\\w*|jump\\w*|gain\\w*|ris(?:e|es|ing)|record high|bullish|inflow\\w*|approv\\w*|adopt\\w*|breakout\\w*|positiv\\w*|boost\\w*|rebound\\w*|recover\\w*|institutional|accumulat\\w*|upside|higher|spik\\w*|overtak\\w*|expand\\w*|deal|growth|profit)\\b';
const BEAR_SRC = '\\b(crash\\w*|plung\\w*|drop\\w*|fall\\w*|slump\\w*|sell[-\\s]?off|hack\\w*|exploit\\w*|fraud\\w*|lawsuit\\w*|crackdown\\w*|bearish|outflow\\w*|liquidat\\w*|collaps\\w*|warn\\w*|risk\\w*|declin\\w*|dump\\w*|ban\\w*|downside|lower|fear\\w*|tumble\\w*|stall\\w*|delay\\w*|suspicious|prison|settlement|hurdle\\w*|miss(?:es|ed)?)\\b';

function countHits(text: string, src: string): number {
  const found = text.match(new RegExp(src, 'gi'));
  return found ? found.length : 0;
}

function classify(title: string): NewsItem['sentiment'] {
  const bull = countHits(title, BULL_SRC);
  const bear = countHits(title, BEAR_SRC);
  if (bull > bear) return 'bullish';
  if (bear > bull) return 'bearish';
  return 'neutral';
}

function categoryOf(title: string): string {
  if (/\b(Fed|FOMC|CPI|inflation|interest rate|rate cut|GDP|jobs|NFP|unemployment|economy|macro)\b/i.test(title)) return 'Macro';
  if (/\bETF\b/i.test(title)) return 'ETF';
  if (/\b(SEC|CFTC|regulat|lawsuit|court|bill|law|ban|probe)\b/i.test(title)) return 'Regulation';
  if (/\b(on-chain|onchain|whale|outflow|inflow|exchange|miner|wallet|staking)\b/i.test(title)) return 'On-Chain';
  return 'Market';
}

function impactOf(title: string): NewsItem['impact'] {
  if (/\b(SEC|Fed|FOMC|CPI|inflation|ETF|approval|hack|crash|rate|lawsuit|ban|regulation|NFP|jobless)\b/i.test(title)) return 'high';
  if (/\b(whale|exchange|mining|upgrade|partnership|fund|report|record)\b/i.test(title)) return 'medium';
  return 'low';
}

function relativeTime(pubDate: string): string {
  const t = Date.parse(pubDate);
  if (!Number.isFinite(t)) return 'recent';
  const mins = Math.max(0, Math.floor((Date.now() - t) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const h = Math.floor(mins / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function stripHtml(s: string): string {
  return s
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&quot;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

const CACHE = { t: 0, news: [] as NewsItem[] };

export async function fetchNewsDirect(): Promise<NewsItem[]> {
  if (CACHE.news.length && Date.now() - CACHE.t < 120_000) return CACHE.news;

  const results = await Promise.allSettled(
    FEEDS.map(async (feed) => {
      const resp = await fetch(feed.url, { headers: { Accept: 'application/json' } });
      if (!resp.ok) throw new Error(`${feed.source} HTTP ${resp.status}`);
      const json = (await resp.json()) as { status?: string; items?: any[] };
      if (json.status !== 'ok' || !Array.isArray(json.items)) throw new Error(`${feed.source}: bad payload`);
      return json.items.map((item, i) => {
        const title = stripHtml(String(item.title || ''));
        const description = stripHtml(String(item.description || item.content || ''));
        const published = String(item.pubDate || '');
        const ts = Date.parse(published);
        return {
          ts: Number.isFinite(ts) ? ts : 0,
          item: {
            id: `${feed.source.toLowerCase()}-${i}-${String(item.guid || item.link || '').slice(-12)}`,
            title,
            source: feed.source,
            sentiment: classify(title),
            impact: impactOf(title),
            time: relativeTime(published),
            category: categoryOf(title),
            summary: description.slice(0, 220) || title,
            url: String(item.link || '') || undefined,
          } as NewsItem,
        };
      });
    })
  );

  const news: { item: NewsItem; ts: number }[] = [];
  for (const r of results) {
    if (r.status === 'fulfilled') news.push(...r.value);
  }
  if (news.length === 0) throw new Error('All news feeds failed');

  // Newest first, dedupe by title.
  const seen = new Set<string>();
  const unique = news
    .sort((a, b) => b.ts - a.ts)
    .filter(({ item }) => {
      const key = item.title.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 30)
    .map(({ item }) => item);

  CACHE.t = Date.now();
  CACHE.news = unique;
  return unique;
}
