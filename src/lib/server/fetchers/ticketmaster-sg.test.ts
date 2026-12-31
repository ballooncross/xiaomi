import { afterEach, expect, it, vi } from 'vitest';
import { getDb } from '../db';
import { runConcertFetchJob } from '../jobs';

// Synthetic HTML mirrors the public listing links and detail table columns.
function detail(title: string, dates: string[], status = 'Find tickets') {
  return `<h2>Events</h2><table><tr><th>Event Date &amp; Time</th><th>Event Name</th><th>Venue</th><th>Status</th></tr>${dates.map((date) =>
    `<tr><td>${date}</td><td>${title}</td><td>National Stadium</td><td>${status}</td></tr>`
  ).join('')}</table><h2>Event Details</h2><p>International band on tour.</p><h2>Ticket Pricing</h2>`;
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('stores public Singapore performances without API keys or follows, despite another provider failing, and upserts on reruns', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-31T00:00:00Z'));
  vi.spyOn(Object.getPrototypeOf(getDb({})), 'listTopicsForIngestion').mockResolvedValue([]);
  const pages: Record<string, string> = {
    'https://ticketmaster.sg/categories/concerts': '<a href="/activity/detail/test-jay">Jay Chou</a><a rel="next" href="/categories/concerts?page=2">more</a>',
    'https://ticketmaster.sg/categories/concerts?page=2': '<a href="/activity/detail/test-april">Example Music Tour</a>',
    'https://ticketmaster.sg/activity/list/detail?lang=en-SG': '<a href="/activity/detail/test-jay">Jay Chou</a><a href="/activity/detail/test-maroon">Maroon 5</a><a href="/activity/detail/test-cancelled">Cancelled</a>',
    'https://ticketmaster.sg/activity/detail/test-jay': detail('Jay Chou', ['08 Jan 2027 (Fri.) 08:00 pm', '09 Jan 2027 (Sat.) 07:30 pm', '10 Jan 2027 (Sun.) 07:30 pm', '32 Jan 2027 (Sun.) 07:30 pm', '10 Jan 2026 (Sat.) 07:30 pm'], 'Sold Out'),
    'https://ticketmaster.sg/activity/detail/test-maroon': detail('Maroon 5 Asia 2027 in Singapore', ['12 Feb 2027 (Fri.) 08:00 pm']),
    'https://ticketmaster.sg/activity/detail/test-april': detail('Example Music Tour', ['12 Apr 2027 (Mon.) 08:00 pm']),
    'https://ticketmaster.sg/activity/detail/test-cancelled': detail('Cancelled show', ['12 Feb 2027 (Fri.) 08:00 pm'], 'Cancelled')
  };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (!(url in pages)) throw new Error('provider unavailable');
    return new Response(pages[url]);
  }));
  const first = await runConcertFetchJob({});
  expect(first.considered).toBe(5);
  expect(first.inserted).toBe(5);
  const db = getDb({});
  const items = await db.listItems(200);
  const jay = items.filter((item) => item.externalId.startsWith('sg:test-jay:'));
  expect(jay.map((item) => item.startsAt).sort()).toEqual([
    '2027-01-08T20:00:00+08:00', '2027-01-09T19:30:00+08:00', '2027-01-10T19:30:00+08:00'
  ]);
  expect(items.find((item) => item.externalId.startsWith('sg:test-maroon:'))?.kind).toBe('concert');
  const second = await runConcertFetchJob({ TICKETMASTER_API_KEY: 'test' });
  expect(second.detail).toContain('Ticketmaster Discovery: provider unavailable');
  expect(second.inserted).toBe(0);
  expect(second.updated).toBe(5);
  pages['https://ticketmaster.sg/activity/detail/test-maroon'] = '<html>Service unavailable</html>';
  const partial = await runConcertFetchJob({});
  expect(partial.considered).toBe(4);
  expect(partial.detail).toContain('event table missing');
});
