import type { RadarItem } from '$lib/server/types';

export function unreadShownTrendIds(items: RadarItem[]): string[] {
  return [...new Set(items
    .filter((item) => item.kind !== 'concert' && item.status !== 'dismissed' && item.status !== 'viewed' && !item.viewedAt)
    .map((item) => item.id))];
}

export async function markShownTrendsRead(items: RadarItem[], markRead: (id: string) => Promise<boolean>): Promise<number> {
  const ids = unreadShownTrendIds(items);
  let failed = 0;
  for (const id of ids) {
    try {
      if (!await markRead(id)) failed++;
    } catch {
      failed++;
    }
  }
  return failed;
}
