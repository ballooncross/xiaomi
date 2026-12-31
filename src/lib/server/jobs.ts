import { runCoeCheckJob } from './coe';
import { clusterForBackfill, dedupeBatch } from './dedup';
import { buildReminderDigestMessage, buildTemplateDigest, renderTelegramDigest, selectDigestItems } from './digest';
import { getDb } from './db';
import { fetchBandsintownConcerts } from './fetchers/bandsintown';
import { fetchTicketmasterConcerts } from './fetchers/ticketmaster';
import { fetchSingaporeConcerts, SingaporeConcertFetchError } from './fetchers/ticketmaster-sg';
import { buildTrendSearchItems } from './fetchers/trends';
import { isCronJobFeatureEnabled } from './features';
import { fallbackSummary, isStaleItem, scoreItem } from './scoring';
import { sendTelegramMessage } from './telegram';
import type { Env, JobResult, RadarItem } from './types';

export { runCoeCheckJob } from './coe';

export async function runConcertFetchJob(env: Env): Promise<JobResult> {
  const db = getDb(env);
  const topics = await db.listTopicsForIngestion();
  const providers = ['Ticketmaster SG', 'Ticketmaster Discovery', 'Bandsintown'];
  const results = await Promise.allSettled([
    fetchSingaporeConcerts(), fetchTicketmasterConcerts(env, topics), fetchBandsintownConcerts(env, topics)
  ]);
  const fetched: RadarItem[] = [];
  const failures: string[] = [];
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') fetched.push(...result.value);
    else {
      if (result.reason instanceof SingaporeConcertFetchError) fetched.push(...result.reason.items);
      failures.push(`${providers[index]}: ${result.reason instanceof Error ? result.reason.message : 'fetch failed'}`);
    }
  });

  let inserted = 0;
  let updated = 0;

  for (const item of fetched) {
    const scored = scoreItem(item, topics);
    const result = await db.upsertItem({
      ...scored,
      summary: scored.score >= 70 ? fallbackSummary(scored) : scored.summary,
      // Catalog is shared across users: ingest never carries a personal engagement state.
      status: 'new',
      savedAt: undefined,
      trackingAt: undefined,
      viewedAt: undefined
    });
    if (result === 'inserted') inserted += 1;
    else updated += 1;
  }

  const detail = `concert fetch considered ${fetched.length} items${failures.length ? `; ${failures.join('; ')}` : ''}`;
  await db.logJob({ jobName: 'fetch-concerts', status: failures.length ? 'error' : 'ok', detail });
  return { inserted, updated, considered: fetched.length, notified: 0, detail };
}

export async function runTrendFetchJob(env: Env): Promise<JobResult> {
  const db = getDb(env);
  const topics = await db.listTopicsForIngestion();
  const fetched = await buildTrendSearchItems(topics);
  const scored = fetched.map((item) => scoreItem(item, topics)).filter((item) => !isStaleItem(item));

  // Pull recent items once, dedup the whole batch locally before writing
  const existing = await db.listItemsForDedup(14);
  const adaptiveThreshold = await db.getAdaptiveDedupThreshold();
  const { toInsert, merges, duplicateCount } = dedupeBatch(scored, existing, adaptiveThreshold);

  let inserted = 0;
  let updated = 0;
  for (const item of toInsert) {
    // Catalog is shared across users: ingest never carries a personal engagement state.
    const result = await db.upsertItem({ ...item, status: 'new', savedAt: undefined, trackingAt: undefined, viewedAt: undefined });
    if (result === 'inserted') inserted += 1;
    else updated += 1;
  }
  for (const merge of merges) {
    await db.applyItemMerge(merge);
  }

  const detail = `trend fetch considered ${fetched.length} items; ${duplicateCount} merged as duplicate coverage`;
  await db.logJob({ jobName: 'fetch-trends', status: 'ok', detail });
  return { inserted, updated: updated + merges.length, considered: fetched.length, notified: 0, detail };
}

export async function runItemDedupJob(env: Env): Promise<JobResult> {
  const db = getDb(env);
  const items = await db.listItemsForDedup(90, 1000);
  const { merges, deleteIds } = clusterForBackfill(items);

  for (const merge of merges) {
    await db.applyItemMerge(merge);
  }
  await db.deleteItemsByIds(deleteIds);

  const detail = `dedup backfill scanned ${items.length} items, merged ${merges.length} clusters, removed ${deleteIds.length} duplicates`;
  await db.logJob({ jobName: 'dedup-items', status: 'ok', detail });
  return { inserted: 0, updated: merges.length, considered: items.length, notified: 0, detail };
}

export async function runDailyDigestJob(env: Env, type: 'daily_digest' | 'manual_digest' = 'daily_digest'): Promise<JobResult> {
  const base = getDb(env);
  if (!(await isCronJobFeatureEnabled(base, 'daily-digest'))) {
    const detail = 'feature telegram_digest disabled';
    await base.logJob({ jobName: type === 'manual_digest' ? 'manual-digest' : 'daily-digest', status: 'skipped', detail });
    return { inserted: 0, updated: 0, considered: 0, notified: 0, detail };
  }

  const linked = await base.listUsersWithTelegram();

  if (linked.length === 0) {
    const detail = 'no users have linked Telegram';
    await base.logJob({
      jobName: type === 'manual_digest' ? 'manual-digest' : 'daily-digest',
      status: 'skipped',
      detail
    });
    return { inserted: 0, updated: 0, considered: 0, notified: 0, detail };
  }

  let notified = 0;
  const details: string[] = [];
  for (const user of linked) {
    const result = await sendDigestForUser(env, user.id, user.telegramChatId, type, base, false);
    notified += result.notified;
    details.push(`${user.email}:${result.detail}`);
  }

  const detail = `fan-out users=${linked.length} notified=${notified}; ${details.join('; ')}`;
  await base.logJob({
    jobName: type === 'manual_digest' ? 'manual-digest' : 'daily-digest',
    status: notified > 0 ? 'ok' : 'skipped',
    detail
  });
  return { inserted: 0, updated: 0, considered: linked.length, notified, detail };
}

/** Manual digest for one signed-in user (their feed → their Telegram). */
export async function runUserDigestJob(env: Env, userId: string): Promise<JobResult> {
  const base = getDb(env);
  const chatId = await base.getUserTelegramChatId(userId);
  if (!chatId) {
    return {
      inserted: 0,
      updated: 0,
      considered: 0,
      notified: 0,
      detail: 'Telegram 尚未连接。请先在「我的」里连接。'
    };
  }
  return sendDigestForUser(env, userId, chatId, 'manual_digest', base, true);
}

async function sendDigestForUser(
  env: Env,
  userId: string | undefined,
  chatId: string | null | undefined,
  type: 'daily_digest' | 'manual_digest',
  logDb = getDb(env),
  logJob = true
): Promise<JobResult> {
  const db = getDb(env, userId);
  const deliveryType = `digest_item:${userId}`;
  const [items, reminders, prefs] = await Promise.all([
    db.listItems(500, deliveryType),
    db.listReminders(),
    userId ? db.getNotifyPrefs(userId) : Promise.resolve(null)
  ]);
  const wantTrends = prefs?.digestTrends ?? true;
  const wantShows = prefs?.digestShows ?? true;
  const wantDates = prefs?.digestDates ?? true;

  if (!chatId) {
    return { inserted: 0, updated: 0, considered: items.length, notified: 0, detail: 'missing telegram chat id' };
  }

  let notified = 0;
  const details: string[] = [];

  for (const [channel, enabled, channelItems] of [
    ['trends', wantTrends, items.filter((item) => item.kind !== 'concert')],
    ['shows', wantShows, items.filter((item) => item.kind === 'concert')]
  ] as const) {
    const selectedItems = selectDigestItems(channelItems);
    if (enabled && selectedItems.length > 0) {
      const digest = buildTemplateDigest(selectedItems);
      const digestMessage = renderTelegramDigest(digest);
      const telegram = await sendTelegramMessage(env, digestMessage, chatId);
      if (telegram.ok) {
        notified += 1;
        for (const item of selectedItems) {
          await logDb.logNotification({
            itemId: item.id,
            channel: 'telegram',
            type: deliveryType,
            status: 'sent',
            message: ''
          });
        }
      }
      details.push(`${channel}:${telegram.detail}`);
      await logDb.logNotification({
        channel: 'telegram',
        type: userId ? `${type}_${channel}:${userId}` : `${type}_${channel}`,
        status: telegram.ok ? 'sent' : 'skipped',
        message: digestMessage
      });
    } else {
      details.push(`${channel}:${enabled ? 'no-new-items' : 'skipped-unsubscribed'}`);
    }
  }

  if (wantDates) {
    const datesMessage = buildReminderDigestMessage(reminders);
    if (datesMessage) {
      const telegram = await sendTelegramMessage(env, datesMessage, chatId);
      if (telegram.ok) notified += 1;
      details.push(`dates:${telegram.detail}`);
      await logDb.logNotification({
        channel: 'telegram',
        type: userId ? `${type}_dates:${userId}` : `${type}_dates`,
        status: telegram.ok ? 'sent' : 'skipped',
        message: datesMessage
      });
    } else {
      details.push('dates:empty');
    }
  } else {
    details.push('dates:skipped-unsubscribed');
  }

  const detail = details.join('; ');
  if (logJob) {
    await logDb.logJob({
      jobName: type === 'manual_digest' ? 'manual-digest' : 'daily-digest',
      status: notified > 0 ? 'ok' : 'skipped',
      detail
    });
  }
  return {
    inserted: 0,
    updated: 0,
    considered: items.length,
    notified,
    detail
  };
}

export async function runAllFetchJobs(env: Env): Promise<JobResult> {
  const concerts = await runConcertFetchJob(env);
  const trends = await runTrendFetchJob(env);
  const coe = await runCoeCheckJob(env);
  return {
    inserted: concerts.inserted + trends.inserted + coe.inserted,
    updated: concerts.updated + trends.updated + coe.updated,
    considered: concerts.considered + trends.considered + coe.considered,
    notified: concerts.notified + trends.notified + coe.notified,
    detail: `${concerts.detail}; ${trends.detail}; ${coe.detail}`
  };
}
