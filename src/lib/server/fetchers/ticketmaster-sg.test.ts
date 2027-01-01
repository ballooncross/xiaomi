import { afterEach, expect, it, vi } from 'vitest';
import { getDb } from '../db';
import { runConcertFetchJob } from '../jobs';

const listing = 'https://ticketmaster.sg/categories/concerts';
const more = 'https://ticketmaster.sg/categories/get-more-game-list/concerts';

// Mirrors the live listing markup: detail pages sit behind a bot check, so the listing is the only source.
function card(slug: string, date: string, title: string, note = '') {
  return `<div class="col-lg-4 col-12 eventContainer ${slug}"><div class="thumbnails"><a href="https://ticketmaster.sg/activity/detail/${slug}"><div class="thumb-shadow"><img src="https://static.ticketmaster.sg/images/activity/${slug}.jpg" alt="${slug}">${note ? `<div class="note-end">${note}</div>` : ''}</div><div class="data"><div class="date">${date}</div><div class="multi_ellipsis">${title}</div></div></a></div></div>`;
}

function showMore(offset: number) {
  return `<div class="page-show-more text-center" data-action-url="${more}" data-parameter="type=card&amp;offset=${offset}" data-type="card"><a class="btn">more</a></div>`;
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('stores Singapore concerts from every listing page as one item per event, without opening detail pages', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2027-01-01T00:00:00Z'));
  vi.spyOn(Object.getPrototypeOf(getDb({})), 'listTopicsForIngestion').mockResolvedValue([]);
  const jay = 'Jay Chou “Carnival Ⅱ” World Tour 2027 in Singapore';
  const pages: Record<string, string> = {
    [listing]: `<div class="listing-container">${[
      card('27sg_past', '31 Dec 2026 (Thu.) 08:00 pm', 'Past Show'),
      card('27sg_jaychou', '08 Jan 2027 (Fri.) 08:00 pm', jay, 'Sold Out'),
      card('27sg_jaychou', '09 Jan 2027 (Sat.) 07:30 pm', jay),
      card('27sg_garethgates', '22 Jan 2027 (Fri.) 07:00 pm', '[CANCELLED] Gareth Gates Live in Singapore', 'Cancelled')
    ].join('')}${showMore(1)}</div>`,
    [`${more}?type=card&offset=1`]: card('27sg_jaychou', '10 Jan 2027 (Sun.) 07:30 pm', jay)
      + card('27sg_maroon5', '12 Feb 2027 (Fri.) 08:00 pm', 'Maroon 5 Asia 2027 in Singapore') + showMore(2),
    [`${more}?type=card&offset=2`]: '<script src="/js/queue-it/queueclient.min.js"></script>'
  };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (!(url in pages)) throw new Error(`unexpected fetch ${url}`);
    return new Response(pages[url]);
  }));

  const first = await runConcertFetchJob({});
  expect(first.detail).toBe('concert fetch considered 2 items');
  expect(first.inserted).toBe(2);
  const items = await getDb({}).listItems(200, undefined, 'concerts');
  const jayItem = items.find((item) => item.externalId === 'sg:27sg_jaychou');
  expect(jayItem?.startsAt).toBe('2027-01-08T20:00:00+08:00');
  expect(jayItem?.description).toContain('08 Jan 2027 (Fri.) 08:00 pm (Sold Out); 09 Jan 2027 (Sat.) 07:30 pm; 10 Jan 2027 (Sun.) 07:30 pm');
  expect(items.find((item) => item.externalId === 'sg:27sg_maroon5')?.startsAt).toBe('2027-02-12T20:00:00+08:00');

  const rerun = await runConcertFetchJob({});
  expect(rerun.inserted).toBe(0);
  expect(rerun.updated).toBe(2);
});
