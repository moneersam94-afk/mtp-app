import { createECDH } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';
import webPush from 'web-push';

import { renderNotificationDigest, sendNotificationEmail } from './notification-email.ts';
import {
  allowedPushEndpoint,
  pushMessage,
  runNotificationPush,
  sendNotificationPush,
  type PushJob,
} from './notification-push.ts';

const browser = createECDH('prime256v1');
browser.generateKeys();
const vapid = { ...webPush.generateVAPIDKeys(), subject: 'mailto:push@example.test' };
const job: PushJob = {
  id: '3',
  outboxId: '42',
  token: 'test',
  endpoint: 'https://fcm.googleapis.com/fcm/send/test',
  p256dh: browser.getPublicKey().toString('base64url'),
  auth: Buffer.alloc(16, 5).toString('base64url'),
  category: 'money',
  language: 'ar',
  locked: true,
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
};

describe('Web Push', () => {
  it('uses only trusted HTTPS providers and refuses ambiguous URLs', () => {
    expect(allowedPushEndpoint(job.endpoint)).toBe(true);
    expect(allowedPushEndpoint('https://web.push.apple.com/Q123')).toBe(true);
    expect(allowedPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/a')).toBe(true);
    expect(allowedPushEndpoint('https://db5.notify.windows.com/w/?token=x')).toBe(true);
    for (const endpoint of [
      'http://fcm.googleapis.com/path',
      'https://fcm.googleapis.com.evil.test/path',
      'https://fcm.googleapis.com@evil.test/path',
      'https://127.0.0.1/path',
      'https://web.push.apple.com:444/path',
      'https://fcm.googleapis.com/path#fragment',
    ])
      expect(allowedPushEndpoint(endpoint)).toBe(false);
  });

  it('renders a generic localized notification with a stable tag and safe route', () => {
    expect(pushMessage(job)).toEqual({
      title: 'إشعار جديد',
      body: 'افتح التطبيق لعرض التفاصيل.',
      tag: 'notification-42',
      path: '/account/notifications',
      lang: 'ar',
    });
    expect(pushMessage({ ...job, language: 'en' }).path).toBe('/en/account/notifications');
    expect(JSON.stringify(pushMessage(job))).not.toContain(job.endpoint);
  });

  it('uses real Web Push encryption, a VAPID authorization header and a stable topic', async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 201 }));
    expect(await sendNotificationPush(job, vapid, transport)).toBe('sent');
    const [url, init] = transport.mock.calls[0] ?? [];
    const headers = new Headers(init?.headers);
    expect(url).toBe(job.endpoint);
    expect(headers.get('authorization')).toMatch(/^vapid t=/i);
    expect(headers.get('content-encoding')).toBe('aes128gcm');
    expect(headers.get('topic')).toBe('k4t-42');
    expect(headers.get('urgency')).toBe('high');
    expect(init?.redirect).toBe('error');
    expect(init?.body).toBeInstanceOf(Uint8Array);
    expect(Buffer.from(init?.body as Uint8Array).toString()).not.toContain('إشعار جديد');
  });

  it('removes gone subscriptions and classifies retryable provider errors', async () => {
    const transport = vi.fn<typeof fetch>();
    for (const [status, expected] of [
      [410, 'expired_subscription'],
      [404, 'expired_subscription'],
      [429, 'retry'],
      [503, 'retry'],
      [400, 'failed'],
    ] as const) {
      transport.mockResolvedValueOnce(new Response(null, { status }));
      expect(await sendNotificationPush(job, vapid, transport)).toBe(expected);
    }
    transport.mockRejectedValueOnce(new Error('timeout'));
    expect(await sendNotificationPush(job, vapid, transport)).toBe('retry');
    transport.mockClear();
    expect(
      await sendNotificationPush({ ...job, endpoint: 'https://localhost/path' }, vapid, transport),
    ).toBe('failed');
    expect(
      await sendNotificationPush({ ...job, expiresAt: '2000-01-01T00:00:00Z' }, vapid, transport),
    ).toBe('failed');
    expect(transport).not.toHaveBeenCalled();
  });

  it('records delivery independently for each device and preserves uncertain lease outcomes', async () => {
    const jobs = [job, { ...job, id: '4' }, { ...job, id: '5' }];
    const finish = vi
      .fn()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const send = vi
      .fn()
      .mockResolvedValueOnce('sent')
      .mockResolvedValueOnce('sent')
      .mockResolvedValueOnce('retry');
    const summary = await runNotificationPush({ claim: async () => jobs, finish, send });
    expect(summary).toEqual({
      claimed: 3,
      sent: 1,
      retry: 1,
      failed: 0,
      expired_subscription: 0,
      unresolved: 1,
    });
    expect(finish).toHaveBeenCalledWith(jobs[2], 'retry');
  });
});

describe('daily email digest', () => {
  const digest = {
    id: '42',
    token: 'test',
    recipient: 'person@example.test',
    language: 'en' as const,
    counts: { levels: 4, team: 1 },
    localDay: '2026-12-19',
  };
  it('summarizes opted-in categories in the user’s language and links to their center', () => {
    const english = renderNotificationDigest(digest, 'https://king4trade.com');
    const arabic = renderNotificationDigest(
      { ...digest, language: 'ar' },
      'https://king4trade.com',
    );
    expect(english.text).toContain('Levels — 4');
    expect(english.text).toContain('https://king4trade.com/en/account/notifications');
    expect(arabic.text).toContain('ملخص الإشعارات اليومي');
    expect(arabic.html).toContain('dir="rtl"');
    expect(() =>
      renderNotificationDigest({ ...digest, counts: {} }, 'https://king4trade.com'),
    ).toThrow();
  });

  it('uses a different idempotency namespace from individual emails', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ id: 'sent' })));
    const message = renderNotificationDigest(digest, 'https://king4trade.com');
    await sendNotificationEmail({
      job: digest,
      message,
      apiKey: 'test',
      from: 'test@example.test',
      project: 'test',
      keyPrefix: 'notification-digest',
      fetcher,
    });
    expect(new Headers(fetcher.mock.calls[0]?.[1]?.headers).get('idempotency-key')).toBe(
      'notification-digest/test/42',
    );
  });
});
