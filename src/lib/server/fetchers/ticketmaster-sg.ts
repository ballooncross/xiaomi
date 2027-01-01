import { load } from 'cheerio';
import type { RadarItem } from '../types';

const origin = 'https://ticketmaster.sg';
const firstListing = `${origin}/categories/concerts`;
const maxListingPages = 10;
const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

type Show = { date: string; startsAt: string; status: string };
type Listing = { slug: string; url: string; title: string; imageUrl?: string; shows: Show[] };

async function readPage(url: string): Promise<string> {
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`Ticketmaster SG HTTP ${response.status}`);
  return response.text();
}

function eventSlug(href: string | undefined): string | undefined {
  if (!href) return;
  const url = new URL(href, origin);
  if (url.origin !== origin) return;
  return url.pathname.match(/^\/activity\/detail\/([\w-]+)$/)?.[1];
}

function parseShowTime(date: string): string | undefined {
  const match = date.match(/^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})\s*\([^)]*\)\s*(\d{1,2}):(\d{2})\s*(am|pm)$/i);
  if (!match) return;
  const [, day, month, year, hour, minute, meridiem] = match;
  const monthIndex = months.indexOf(month.toLowerCase());
  if (monthIndex < 0 || +hour < 1 || +hour > 12 || +minute > 59) return;
  const calendarDate = `${year}-${String(monthIndex + 1).padStart(2, '0')}-${day.padStart(2, '0')}`;
  const parsedDate = new Date(`${calendarDate}T00:00:00Z`);
  if (!Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== calendarDate) return;
  const hour24 = +hour % 12 + (meridiem.toLowerCase() === 'pm' ? 12 : 0);
  return `${calendarDate}T${String(hour24).padStart(2, '0')}:${minute}:00+08:00`;
}

/** Parses one page of the concerts category listing: one card per show, plus the next-page URL. */
export function parseSingaporeConcertListing(html: string): { cards: Array<Omit<Listing, 'shows'> & Show>; next?: string } {
  const $ = load(html);
  const cards: Array<Omit<Listing, 'shows'> & Show> = [];
  $('.eventContainer').each((_, container) => {
    const card = $(container);
    const link = card.find('a[href]').first();
    const slug = eventSlug(link.attr('href'));
    const title = card.find('.multi_ellipsis').first().text().replace(/\s+/g, ' ').trim();
    const date = card.find('.date').first().text().replace(/\s+/g, ' ').trim();
    const status = card.find('.note-end').first().text().replace(/\s+/g, ' ').replace(/\s*\d+\s*day\(s\).*$/i, '').trim();
    const startsAt = parseShowTime(date);
    if (!slug || !title || !startsAt) return;
    if (/cancel+ed|postponed/i.test(`${title} ${status}`)) return;
    const image = card.find('img[src]').first().attr('src');
    cards.push({
      slug, url: `${origin}/activity/detail/${slug}`, title, date, startsAt, status,
      imageUrl: image?.startsWith('https://') ? image : undefined
    });
  });
  const more = $('.page-show-more[data-action-url]').first();
  const action = more.attr('data-action-url');
  let next: string | undefined;
  if (action) {
    const url = new URL(action, origin);
    if (url.origin === origin) next = `${url.origin}${url.pathname}?${more.attr('data-parameter') ?? ''}`;
  }
  return { cards, next };
}

function toItem(listing: Listing): RadarItem {
  const shows = listing.shows.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const schedule = shows.map((show) => (show.status ? `${show.date} (${show.status})` : show.date)).join('; ');
  return {
    id: crypto.randomUUID(), sourceId: 'ticketmaster-sg-popular', sourceType: 'ticketmaster',
    externalId: `sg:${listing.slug}`, kind: 'concert', title: listing.title,
    summary: `Singapore · ${schedule}`, description: `${listing.title}. Singapore shows: ${schedule}`,
    url: listing.url, imageUrl: listing.imageUrl, location: 'Singapore', startsAt: shows[0].startsAt, artists: [],
    topics: ['Singapore concerts', 'popular discovery'], score: 0, status: 'new',
    raw: { shows }
  };
}

/** Reads every page of Ticketmaster SG's concerts category; one item per event with all upcoming show dates. */
export async function fetchSingaporeConcerts(): Promise<RadarItem[]> {
  const listings = new Map<string, Listing>();
  const failures: string[] = [];
  const visited = new Set<string>();
  let next: string | undefined = firstListing;
  while (next && visited.size < maxListingPages) {
    const url: string = next;
    visited.add(url);
    next = undefined;
    try {
      const page = parseSingaporeConcertListing(await readPage(url));
      if (url === firstListing && !page.cards.length) throw new Error('no concert cards found');
      for (const { date, startsAt, status, ...event } of page.cards) {
        if (Date.parse(startsAt) <= Date.now()) continue;
        const listing = listings.get(event.slug) ?? { ...event, shows: [] };
        if (!listing.shows.some((show) => show.startsAt === startsAt)) listing.shows.push({ date, startsAt, status });
        listings.set(event.slug, listing);
      }
      if (page.cards.length && page.next && !visited.has(page.next)) next = page.next;
    } catch (error) {
      failures.push(`${url}: ${error instanceof Error ? error.message : 'fetch failed'}`);
    }
  }
  if (next) failures.push('listing pagination limit reached');
  const items = [...listings.values()].filter((listing) => listing.shows.length).map(toItem);
  if (failures.length) throw new SingaporeConcertFetchError(items, failures.join('; '));
  return items;
}

export class SingaporeConcertFetchError extends Error {
  constructor(public readonly items: RadarItem[], message: string) { super(message); }
}
