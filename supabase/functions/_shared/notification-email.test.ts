import { describe, expect, it, vi } from 'vitest';
import { notificationEvents } from '../../../src/lib/notifications.ts';
import {
  renderNotificationEmail,
  runNotificationEmail,
  sendNotificationEmail,
  type EmailJob,
} from './notification-email.ts';

const site = 'https://king4trade.com';
const job: EmailJob = {
  id: '9007199254740993',
  token: 'lease',
  recipient: 'test@example.test',
  language: 'en',
  event: 'deposit.credited',
  payload: { amount: '1234.500001' },
};

describe('notification email templates', () => {
  it.each(['ar', 'en'] as const)('renders every catalog event in %s', (language) => {
    for (const event of notificationEvents.filter((value) => value !== 'security.email_code')) {
      const message = renderNotificationEmail({ ...job, event, language }, site);
      expect(message.subject, event).not.toContain(`${event}.title`);
      expect(message.text, event).not.toContain(`${event}.body`);
      expect(message.html, event).toContain(`lang="${language}"`);
      expect(message.text, event).toContain(site);
    }
  });

  it('preserves exact amounts and escapes user-controlled HTML', () => {
    expect(renderNotificationEmail(job, site).text).toContain('1,234.500001');
    const message = renderNotificationEmail(
      {
        ...job,
        event: 'support.replied',
        payload: { subject: '<script>alert(1)</script>', ticket_id: 12 },
      },
      site,
    );
    expect(message.html).toContain('&lt;script&gt;');
    expect(message.html).not.toContain('<script>');
    expect(message.text).toContain(`${site}/en/account/support/12`);
  });

  it('keeps confirmation codes in email only, preserves leading zeros, and excludes links', () => {
    const message = renderNotificationEmail(
      {
        ...job,
        language: 'ar',
        event: 'security.email_code',
        payload: {
          purpose: 'withdrawal_address',
          code: '012345',
          expires_at: '2027-01-16T12:15:00Z',
        },
      },
      site,
    );
    expect(message.subject).toContain('عنوان السحب');
    expect(message.text).toContain('012345');
    expect(message.html).toContain('dir="rtl"');
    expect(message.html).not.toContain('href=');
    expect(() =>
      renderNotificationEmail(
        { ...job, event: 'security.email_code', payload: { code: '123' } },
        site,
      ),
    ).toThrow();
  });
});

describe('email delivery', () => {
  it('reuses an idempotency key after a transient failure', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(Response.json({ id: 'provider-id' }));
    const options = {
      job,
      message: renderNotificationEmail(job, site),
      apiKey: 'test',
      from: 'King4Trade <no-reply@king4trade.com>',
      project: 'test-project',
      fetcher,
    };
    await expect(sendNotificationEmail(options)).resolves.toEqual({ status: 'retry' });
    await expect(sendNotificationEmail(options)).resolves.toEqual({
      status: 'sent',
      providerId: 'provider-id',
    });
    expect(fetcher.mock.calls[0]?.[1]?.headers).toEqual(fetcher.mock.calls[1]?.[1]?.headers);
    expect(new Headers(fetcher.mock.calls[1]?.[1]?.headers).get('idempotency-key')).toContain(
      job.id,
    );
  });

  it('records per-message success/failure and leaves a failed acknowledgment recoverable', async () => {
    const other = { ...job, id: '2' };
    const finish = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const send = vi
      .fn()
      .mockResolvedValueOnce({ status: 'sent', providerId: 'provider-id' })
      .mockResolvedValueOnce({ status: 'retry' });
    const summary = await runNotificationEmail({
      siteUrl: site,
      claim: async () => [job, other],
      send,
      finish,
      wait: async () => {},
    });
    expect(summary).toEqual({ claimed: 2, sent: 0, retry: 1, failed: 0, unresolved: 1 });
    expect(finish).toHaveBeenCalledWith(job, { status: 'sent', providerId: 'provider-id' });
  });
});
