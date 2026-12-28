import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_NOTIFY_PREFS } from '$lib/notify-prefs';
import { sendTelegramToSubscribers } from './telegram';

const db = vi.hoisted(() => ({ listUsersWithTelegram: vi.fn(), getNotifyPrefs: vi.fn() }));
vi.mock('./db', () => ({ getDb: () => db }));
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

it('respects COE opt-out for linked admins even when there are no subscribers', async () => {
  const fetch = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal('fetch', fetch);
  db.listUsersWithTelegram.mockResolvedValue([
    { id: 'admin', email: 'admin@example.com', telegramChatId: 'admin-chat' }
  ]);
  db.getNotifyPrefs.mockResolvedValue({ ...DEFAULT_NOTIFY_PREFS, coe: false });
  const env = { TELEGRAM_BOT_TOKEN: 'test', ADMIN_EMAILS: 'admin@example.com' };
  expect((await sendTelegramToSubscribers(env, 'COE result', 'coe')).notified).toBe(0);
  expect(fetch).not.toHaveBeenCalled();
  db.getNotifyPrefs.mockResolvedValue({ ...DEFAULT_NOTIFY_PREFS, coe: true });
  expect((await sendTelegramToSubscribers(env, 'COE result', 'coe')).notified).toBe(1);
  expect(JSON.parse(fetch.mock.calls[0][1].body).chat_id).toBe('admin-chat');
});
