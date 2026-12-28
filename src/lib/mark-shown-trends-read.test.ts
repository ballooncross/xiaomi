import { expect, it, vi } from 'vitest';
import type { RadarItem } from '$lib/server/types';
import { markShownTrendsRead } from './mark-shown-trends-read';

it('marks each displayed unread trend once, leaving new arrivals and other items alone', async () => {
  const item = (id: string, fields: Partial<RadarItem> = {}) => ({ id, kind: 'news', status: 'new', ...fields }) as RadarItem;
  const shown = [
    item('featured'), item('featured'), item('saved', { status: 'saved' }),
    item('read', { viewedAt: '2026-12-28T00:00:00Z' }), item('viewed', { status: 'viewed' }),
    item('dismissed', { status: 'dismissed' }), item('concert', { kind: 'concert' }),
    item('failed'), item('offline'), item('last')
  ];
  const markRead = vi.fn(async (id: string) => {
    if (id === 'featured') shown.push(item('new-arrival'));
    if (id === 'offline') throw new Error('Network unavailable');
    return id !== 'failed';
  });

  expect(await markShownTrendsRead(shown, markRead)).toBe(2);
  expect(markRead.mock.calls.map(([id]) => id)).toEqual(['featured', 'saved', 'failed', 'offline', 'last']);
});
