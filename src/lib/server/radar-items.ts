import type { RadarDb } from './db';
import type { RadarItem } from './types';

/** The radar item set every page view starts from; each feed gets its own budget. */
export async function listRadarItems(db: RadarDb): Promise<RadarItem[]> {
  const [trends, concerts] = await Promise.all([
    db.listItems(80, undefined, 'trends'),
    db.listItems(60, undefined, 'concerts')
  ]);
  return [...trends, ...concerts].sort((a, b) => b.score - a.score);
}
