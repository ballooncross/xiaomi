import { json } from '@sveltejs/kit';
import { getDb } from '$lib/server/db';
import { listRadarItems } from '$lib/server/radar-items';
import { env as privateEnv } from '$env/dynamic/private';
import { mergeLocalEnv } from '$lib/server/env';
import { requireSessionUser } from '$lib/server/request-auth';
import { runConcertFetchJob, runTrendFetchJob } from '$lib/server/jobs';
import { interestFeedOf, normalizeTrendCategory } from '$lib/interests';
import type { Env, WatchTopic } from '$lib/server/types';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ platform, locals }) => {
  const user = requireSessionUser(locals);
  const db = getDb(mergeLocalEnv(platform?.env as Env | undefined, privateEnv), user.id);
  return json({ topics: await db.listTopics() });
};

export const POST: RequestHandler = async ({ request, platform, locals }) => {
  const user = requireSessionUser(locals);
  const body = (await request.json()) as WatchTopicInput;
  if (!body.name) return json({ error: 'name is required' }, { status: 400 });

  const topic = topicFromBody(body);
  const env = mergeLocalEnv(platform?.env as Env | undefined, privateEnv);
  const db = getDb(env, user.id);
  await db.upsertTopic(topic);
  await fetchForTopic(env, topic);
  return json({ topic, items: await listRadarItems(db), topics: await db.listTopics() });
};

export const PATCH: RequestHandler = async ({ request, platform, locals }) => {
  const user = requireSessionUser(locals);
  const body = (await request.json()) as WatchTopicInput;
  if (!body.id || !body.name) {
    return json({ error: 'id and name are required' }, { status: 400 });
  }

  const topic = topicFromBody(body);
  const env = mergeLocalEnv(platform?.env as Env | undefined, privateEnv);
  const db = getDb(env, user.id);
  await db.upsertTopic(topic);
  await fetchForTopic(env, topic);
  return json({ topic, items: await listRadarItems(db), topics: await db.listTopics() });
};

export const DELETE: RequestHandler = async ({ request, platform, locals }) => {
  const user = requireSessionUser(locals);
  const body = (await request.json()) as { id?: string };
  if (!body.id) return json({ error: 'id is required' }, { status: 400 });

  const db = getDb(mergeLocalEnv(platform?.env as Env | undefined, privateEnv), user.id);
  await db.deleteTopic(body.id);
  return json({ ok: true, items: await listRadarItems(db), topics: await db.listTopics() });
};

async function fetchForTopic(env: Env, topic: WatchTopic): Promise<void> {
  if (topic.mode !== 'follow') return;
  if (topic.feed === 'concerts') {
    await runConcertFetchJob(env);
    return;
  }
  await runTrendFetchJob(env);
}

type WatchTopicInput = Partial<WatchTopic> & { type?: 'artist' | 'topic' | 'source' };

function topicFromBody(body: WatchTopicInput): WatchTopic {
  const name = body.name?.trim() ?? '';
  const feed = interestFeedOf(body);
  return {
    id: body.id || `${feed}-${slug(name)}`,
    feed,
    name,
    aliases: normalizeAliases(body.aliases),
    category: feed === 'concerts' ? 'general' : normalizeTrendCategory(body.category),
    priority: clampPriority(body.priority),
    mode: body.mode === 'blacklist' || body.mode === 'deprioritize' ? body.mode : 'follow',
    enabled: body.enabled ?? true,
    optimizeStatus: feed === 'concerts' ? 'locked' : body.optimizeStatus ?? 'pending'
  };
}

function normalizeAliases(aliases: unknown): string[] {
  if (!Array.isArray(aliases)) return [];
  return aliases.map((alias) => String(alias).trim()).filter(Boolean);
}

function clampPriority(priority: unknown): number {
  const value = Number(priority ?? 3);
  if (Number.isNaN(value)) return 3;
  return Math.max(1, Math.min(5, Math.round(value)));
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
