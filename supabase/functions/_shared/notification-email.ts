import { createTranslator } from 'use-intl/core';
import ar from '../../../messages/ar.json' with { type: 'json' };
import en from '../../../messages/en.json' with { type: 'json' };
import { isNotificationEvent, notificationParts } from '../../../src/lib/notifications.ts';

export type EmailJob = {
  id: string;
  token: string;
  recipient: string;
  language: 'ar' | 'en';
  event: string;
  payload: Record<string, unknown>;
};

export type EmailMessage = { subject: string; text: string; html: string };
export type EmailResult = { status: 'sent'; providerId: string } | { status: 'retry' | 'failed' };

const copy = {
  ar: {
    open: 'افتح حسابك',
    footer: 'أُرسل هذا البريد من King4Trade إلى صاحب الحساب.',
    withdrawal: 'رمز تأكيد السحب',
    address: 'رمز تأكيد عنوان السحب',
    code: 'أدخل الرمز التالي في التطبيق. لا تشاركه مع أي شخص.',
    expires: 'ينتهي الرمز في',
    ignore: 'إذا لم تطلب هذه العملية، تجاهل الرسالة وتواصل مع الدعم.',
  },
  en: {
    open: 'Open your account',
    footer: 'King4Trade sent this email to the account holder.',
    withdrawal: 'Withdrawal confirmation code',
    address: 'Withdrawal address confirmation code',
    code: 'Enter the following code in the app. Never share it with anyone.',
    expires: 'Code expires at',
    ignore: 'If you did not request this, ignore this email and contact support.',
  },
};

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char,
  );

function formatDate(iso: string | null, locale: 'ar' | 'en'): string {
  if (!iso || !Number.isFinite(Date.parse(iso))) return '—';
  return (
    new Intl.DateTimeFormat(locale === 'ar' ? 'ar-u-nu-latn' : 'en', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'UTC',
    }).format(new Date(iso)) + ' UTC'
  );
}

function layout(language: 'ar' | 'en', subject: string, body: string, url?: string): EmailMessage {
  const words = copy[language];
  const paragraphs = body
    .split('\n')
    .map((line) => `<p style="margin:0 0 16px">${escapeHtml(line)}</p>`)
    .join('');
  const link = url
    ? `<p><a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 20px;background:#18243a;color:white;border-radius:8px;text-decoration:none">${escapeHtml(words.open)}</a></p>`
    : '';
  return {
    subject,
    text: `${subject}\n\n${body}${url ? `\n\n${words.open}: ${url}` : ''}\n\n${words.footer}`,
    html: `<!doctype html><html lang="${language}" dir="${language === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head><body style="margin:0;background:#f4f6f8;color:#152236;font:16px/1.6 Arial,sans-serif"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:24px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff;border-radius:12px"><tr><td style="padding:28px;text-align:start"><p style="font-size:18px;font-weight:bold">King4Trade</p><h1 style="font-size:24px;line-height:1.3">${escapeHtml(subject)}</h1>${paragraphs}${link}<hr style="border:none;border-top:1px solid #d9dfe6"><p style="color:#46556a;font-size:13px">${escapeHtml(words.footer)}</p></td></tr></table></td></tr></table></body></html>`,
  };
}

/** Uses the same translations and validated values as the in-app center. Codes are email-only. */
export function renderNotificationEmail(job: EmailJob, siteUrl: string): EmailMessage {
  const language = job.language;
  const words = copy[language];
  if (job.event === 'security.email_code') {
    const { purpose, code, expires_at: expires } = job.payload;
    if (
      (purpose !== 'withdrawal' && purpose !== 'withdrawal_address') ||
      typeof code !== 'string' ||
      !/^\d{6}$/.test(code) ||
      typeof expires !== 'string' ||
      !Number.isFinite(Date.parse(expires))
    ) {
      throw new Error('Invalid confirmation code payload');
    }
    const subject = purpose === 'withdrawal' ? words.withdrawal : words.address;
    return layout(
      language,
      subject,
      `${words.code}\n${'\u2066'}${code}${'\u2069'}\n${words.expires}: ${formatDate(expires, language)}\n${words.ignore}`,
    );
  }
  if (!isNotificationEvent(job.event)) throw new Error('Unknown notification event');
  const messages = (language === 'ar' ? ar : en).notifications.events;
  const t = createTranslator({
    locale: language,
    messages,
    timeZone: 'UTC',
    onError: () => {
      throw new Error('Notification template could not be formatted');
    },
  });
  const { values, when, href } = notificationParts(job.event, job.payload);
  const params = {
    ...values,
    n: (chunks: string) => `\u2066${chunks}\u2069`,
    when: () => formatDate(when, language),
  };
  const subject = t.markup(`${job.event}.title`, params).replace(/[\r\n]+/g, ' ');
  const body = t.markup(`${job.event}.body`, params);
  const base = new URL(siteUrl);
  if (base.protocol !== 'https:') throw new Error('Email links require HTTPS');
  const path = href ?? '/account/notifications';
  const url = new URL(`${language === 'en' ? '/en' : ''}${path}`, base).href;
  return layout(language, subject, body, url);
}

/** Retries use exactly one idempotency key per project/event, including on an ambiguous timeout. */
export async function sendNotificationEmail(options: {
  job: Pick<EmailJob, 'id' | 'recipient'>;
  message: EmailMessage;
  keyPrefix?: 'notification-email' | 'notification-digest';
  apiKey: string;
  from: string;
  project: string;
  fetcher?: typeof fetch;
}): Promise<EmailResult> {
  const {
    job,
    message,
    apiKey,
    from,
    project,
    fetcher = fetch,
    keyPrefix = 'notification-email',
  } = options;
  try {
    const response = await fetcher('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
        'idempotency-key': `${keyPrefix}/${project}/${job.id}`,
      },
      body: JSON.stringify({ from, to: [job.recipient], ...message }),
      signal: AbortSignal.timeout(4500),
    });
    if (response.ok) {
      const value = (await response.json()) as { id?: unknown };
      return typeof value.id === 'string' && value.id.length > 0
        ? { status: 'sent', providerId: value.id }
        : { status: 'retry' };
    }
    if ([401, 403, 408, 429].includes(response.status) || response.status >= 500)
      return { status: 'retry' };
    if (response.status === 409) {
      const value = (await response.json()) as { name?: unknown };
      if (value.name === 'concurrent_idempotent_requests') return { status: 'retry' };
    }
    return { status: 'failed' };
  } catch {
    return { status: 'retry' };
  }
}

export type DigestJob = {
  id: string;
  token: string;
  recipient: string;
  language: 'ar' | 'en';
  counts: Record<string, number>;
  localDay: string;
};

export function renderNotificationDigest(job: DigestJob, siteUrl: string): EmailMessage {
  const words = job.language === 'ar' ? ar.notifications.categories : en.notifications.categories;
  const subject =
    job.language === 'ar' ? 'ملخص الإشعارات اليومي' : 'Your daily notification digest';
  const lines = Object.entries(job.counts).flatMap(([category, count]) => {
    if (!Object.hasOwn(words, category) || !Number.isSafeInteger(count) || count < 1) return [];
    return [`${words[category as keyof typeof words]} — ${count}`];
  });
  if (!lines.length) throw new Error('Empty notification digest');
  const base = new URL(siteUrl);
  if (base.protocol !== 'https:') throw new Error('Email links require HTTPS');
  const path = `${job.language === 'en' ? '/en' : ''}/account/notifications`;
  return layout(job.language, subject, lines.join('\n'), new URL(path, base).href);
}

export async function runNotificationDigest(options: {
  claim: () => Promise<DigestJob[]>;
  finish: (job: DigestJob, result: EmailResult) => Promise<boolean>;
  send: (job: DigestJob, message: EmailMessage) => Promise<EmailResult>;
  siteUrl: string;
  wait?: () => Promise<void>;
}) {
  const jobs = await options.claim();
  const summary = { claimed: jobs.length, sent: 0, retry: 0, failed: 0, unresolved: 0 };
  for (const job of jobs) {
    await (options.wait ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 550))))();
    let result: EmailResult = { status: 'failed' };
    let message: EmailMessage | undefined;
    try {
      message = renderNotificationDigest(job, options.siteUrl);
    } catch {
      // A malformed or empty digest cannot be meaningfully delivered.
    }
    if (message) {
      try {
        result = await options.send(job, message);
      } catch {
        result = { status: 'retry' };
      }
    }
    try {
      if (await options.finish(job, result)) summary[result.status] += 1;
      else summary.unresolved += 1;
    } catch {
      summary.unresolved += 1;
    }
  }
  return summary;
}

export async function runNotificationEmail(options: {
  claim: () => Promise<EmailJob[]>;
  finish: (job: EmailJob, result: EmailResult) => Promise<boolean>;
  send: (job: EmailJob, message: EmailMessage) => Promise<EmailResult>;
  siteUrl: string;
  wait?: () => Promise<void>;
}): Promise<{ claimed: number; sent: number; retry: number; failed: number; unresolved: number }> {
  const jobs = await options.claim();
  const summary = { claimed: jobs.length, sent: 0, retry: 0, failed: 0, unresolved: 0 };
  for (const [index, job] of jobs.entries()) {
    if (index > 0)
      await (options.wait ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 550))))();
    let message: EmailMessage | undefined;
    let result: EmailResult;
    try {
      message = renderNotificationEmail(job, options.siteUrl);
    } catch {
      // A malformed template or payload cannot be retried safely.
    }
    if (!message) result = { status: 'failed' };
    else if (
      job.event === 'security.email_code' &&
      Date.parse(String(job.payload.expires_at)) <= Date.now()
    ) {
      result = { status: 'failed' };
    } else {
      try {
        result = await options.send(job, message);
      } catch {
        result = { status: 'retry' };
      }
    }
    try {
      if (await options.finish(job, result)) summary[result.status] += 1;
      else summary.unresolved += 1;
    } catch {
      // The lease expires and the same idempotency key is used on the next attempt.
      summary.unresolved += 1;
    }
  }
  return summary;
}
