import { load } from 'cheerio';
import type { RadarItem } from '../types';

const origin = 'https://ticketmaster.sg';
const listings = ['/categories/concerts', '/activity/list/detail?lang=en-SG'];
const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

async function readPage(url: string): Promise<string> {
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`Ticketmaster SG HTTP ${response.status}`);
  return response.text();
}

function detailUrl(href: string): string | undefined {
  const url = new URL(href, origin);
  if (url.origin !== origin || !/^\/activity\/detail\/[\w-]+$/.test(url.pathname)) return;
  return `${origin}${url.pathname}`;
}

export function parseSingaporeConcertDetails(html: string, url: string, musicCategory: boolean): RadarItem[] {
  const $ = load(html);
  if (!$('tr').toArray().some((row) => /Event Date\s*&\s*Time/i.test($(row).text()))) {
    throw new Error('Ticketmaster SG event table missing');
  }
  const text = $.root().text();
  const details = text.split(/Event Details/i)[1]?.split(/Ticket Pricing|FAQ|Admission Policy/i)[0] ?? '';
  if (!musicCategory && !/\b(concert|tour|band|singer|music|musical|orchestra)\b|演唱会|音乐会/i.test(details)) return [];
  const items = new Map<string, RadarItem>();
  $('tr').each((_, row) => {
    const cells = $(row).children('td').map((_, cell) => $(cell).text().replace(/\s+/g, ' ').trim()).get();
    if (cells.length < 3) return;
    const [date, title, venue, status = ''] = cells;
    if (/cancelled|canceled|postponed/i.test(`${title} ${status}`)) return;
    const match = date.match(/^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})\s*\([^)]*\)\s*(\d{1,2}):(\d{2})\s*(am|pm)$/i);
    if (!match || !title) return;
    const [, day, month, year, hour, minute, meridiem] = match;
    const monthIndex = months.indexOf(month.toLowerCase());
    if (monthIndex < 0 || +hour < 1 || +hour > 12 || +minute > 59) return;
    const calendarDate = `${year}-${String(monthIndex + 1).padStart(2, '0')}-${day.padStart(2, '0')}`;
    const parsedDate = new Date(`${calendarDate}T00:00:00Z`);
    if (!Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== calendarDate) return;
    const hour24 = +hour % 12 + (meridiem.toLowerCase() === 'pm' ? 12 : 0);
    const startsAt = `${calendarDate}T${String(hour24).padStart(2, '0')}:${minute}:00+08:00`;
    if (Date.parse(startsAt) <= Date.now()) return;
    const externalId = `sg:${url.split('/').pop()}:${startsAt}`;
    items.set(externalId, {
      id: crypto.randomUUID(), sourceId: 'ticketmaster-sg-popular', sourceType: 'ticketmaster',
      externalId, kind: 'concert', title, summary: `${title} at ${venue || 'Singapore'}`,
      description: `${title} — ${date}, ${venue}. ${status}`.trim(), url,
      location: `${venue}, Singapore`, startsAt, artists: [],
      topics: ['Singapore concerts', 'popular discovery'], score: 0, status: 'new',
      raw: { date, venue, status }
    });
  });
  return [...items.values()];
}

export async function fetchSingaporeConcerts(): Promise<RadarItem[]> {
  const urls = new Map<string, boolean>();
  const failures: string[] = [];
  const pending = listings.map((path) => ({ path, musicCategory: path.startsWith('/categories/') }));
  const visited = new Set<string>();
  while (pending.length && visited.size < 8) {
    const { path, musicCategory } = pending.shift()!;
    if (visited.has(path)) continue;
    visited.add(path);
    try {
      const $ = load(await readPage(`${origin}${path}`));
      let found = 0;
      $('a[href]').each((_, link) => {
        const url = detailUrl($(link).attr('href')!);
        if (!url) return;
        found++;
        urls.set(url, (urls.get(url) ?? false) || musicCategory);
      });
      if (!found) throw new Error('no event links found');
      $('a[href]').each((_, link) => {
        const anchor = $(link);
        if (anchor.attr('rel') !== 'next' && !/^(more|next|load more)$/i.test(anchor.text().trim())) return;
        const next = new URL(anchor.attr('href')!, `${origin}${path}`);
        if (next.origin !== origin || !listings.some((listing) => next.pathname === listing.split('?')[0])) return;
        const nextPath = `${next.pathname}${next.search}`;
        if (!visited.has(nextPath)) pending.push({ path: nextPath, musicCategory });
      });
    } catch (error) {
      failures.push(`${path}: ${error instanceof Error ? error.message : 'fetch failed'}`);
    }
  }
  if (pending.length) failures.push('listing pagination limit reached');
  const items: RadarItem[] = [];
  const entries = [...urls];
  for (let offset = 0; offset < entries.length; offset += 4) {
    await Promise.all(entries.slice(offset, offset + 4).map(async ([url, musicCategory]) => {
      try {
        items.push(...parseSingaporeConcertDetails(await readPage(url), url, musicCategory));
      } catch (error) {
        failures.push(`${url}: ${error instanceof Error ? error.message : 'fetch failed'}`);
      }
    }));
  }
  if (failures.length) throw new SingaporeConcertFetchError(items, failures.join('; '));
  return items;
}

export class SingaporeConcertFetchError extends Error {
  constructor(public readonly items: RadarItem[], message: string) { super(message); }
}
