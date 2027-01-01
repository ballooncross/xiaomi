import type { InterestFeed, ItemKind, RadarItem, TrendCategory, WatchTopic } from '$lib/server/types';

const TREND_CATEGORIES = new Set<TrendCategory>(['general', 'business', 'career', 'life', 'geopolitics']);

type LegacyInterestShape = {
  feed?: unknown;
  type?: unknown;
  category?: unknown;
};

/** Infer the explicit lane for rows or API clients created before `feed` existed. */
export function interestFeedOf(interest: LegacyInterestShape): InterestFeed {
  if (interest.feed === 'concerts' || interest.feed === 'trends') return interest.feed;
  return interest.type === 'artist' || interest.category === 'concerts' ? 'concerts' : 'trends';
}

export function normalizeTrendCategory(value: unknown): TrendCategory {
  return typeof value === 'string' && TREND_CATEGORIES.has(value as TrendCategory)
    ? (value as TrendCategory)
    : 'general';
}

export function feedForItemKind(kind: ItemKind): InterestFeed {
  return kind === 'concert' ? 'concerts' : 'trends';
}

type MatchableItem = Pick<RadarItem, 'title' | 'summary' | 'description' | 'location' | 'artists' | 'topics'>;
type MatchableTopic = Pick<WatchTopic, 'name' | 'aliases'>;

export function itemMatchesTopic(item: MatchableItem, topic: MatchableTopic): boolean {
  const haystack = [item.title, item.summary, item.description, item.location, ...item.artists, ...item.topics]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return [topic.name, ...topic.aliases]
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean)
    .some((name) => haystack.includes(name));
}

/** True when the user's own interests mark this item's performer as low priority. */
export function isDeprioritizedItem(item: RadarItem, topics: WatchTopic[]): boolean {
  const feed = feedForItemKind(item.kind);
  return topics.some((topic) => topic.enabled && topic.mode === 'deprioritize' && topic.feed === feed && itemMatchesTopic(item, topic));
}

/** Best-effort performer name from a show title, used only to prefill an editable field. */
export function guessPerformer(item: Pick<RadarItem, 'title' | 'artists'>): string {
  if (item.artists[0]?.trim()) return item.artists[0].trim();
  const title = item.title
    .replace(/^\s*\[[^\]]*\]\s*/, '')
    .replace(/^\s*\d{4}(\s*[–-]\s*\d{4})?\s*/, '');
  const head = title.split(/\s+[-–]\s+|[:：“"「《【<(（]|\s+(?:\d+(?:st|nd|rd|th)\s+)?(?:world\s+|asia\s+|solo\s+)?(?:tour|concert|live|asia|recital|in singapore)\b/i)[0];
  return head.replace(/\s+\d{4}(?:\s*[–-]\s*\d{4})?$/, '').trim() || item.title.trim();
}
