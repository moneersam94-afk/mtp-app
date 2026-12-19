import webPush from 'web-push';

export type PushJob = {
  id: string;
  outboxId: string;
  token: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  category: string;
  language: 'ar' | 'en';
  locked: boolean;
  expiresAt: string;
};

export type PushResult = 'sent' | 'retry' | 'failed' | 'expired_subscription';
export type VapidDetails = { subject: string; publicKey: string; privateKey: string };

const providers = [
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^[a-z0-9-]+\.push\.apple\.com$/,
  /^(?:[a-z0-9-]+\.)*notify\.windows\.com$/,
  /^(?:[a-z0-9-]+\.)*wns\.windows\.com$/,
];

/** The URL is checked again independently of database validation. Never follow redirects. */
export function allowedPushEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      value.length <= 2048 &&
      url.protocol === 'https:' &&
      !url.port &&
      !url.username &&
      !url.password &&
      !url.hash &&
      url.pathname !== '/' &&
      providers.some((provider) => provider.test(url.hostname))
    );
  } catch {
    return false;
  }
}

/** A lock-screen notification never contains identity, codes, amounts or event payloads. */
export function pushMessage(job: PushJob) {
  const english = job.language === 'en';
  return {
    title: english ? 'New notification' : 'إشعار جديد',
    body: english ? 'Open the app to view the details.' : 'افتح التطبيق لعرض التفاصيل.',
    tag: `notification-${job.outboxId}`,
    path: `${english ? '/en' : ''}/account/notifications`,
    lang: job.language,
  };
}

export async function sendNotificationPush(
  job: PushJob,
  vapid: VapidDetails,
  request: typeof fetch = fetch,
): Promise<PushResult> {
  if (!allowedPushEndpoint(job.endpoint) || !/^\d{1,18}$/.test(job.outboxId)) return 'failed';
  const ttl = Math.floor((Date.parse(job.expiresAt) - Date.now()) / 1000);
  if (!Number.isFinite(ttl) || ttl <= 0) return 'failed';
  let details: ReturnType<typeof webPush.generateRequestDetails>;
  try {
    details = webPush.generateRequestDetails(
      { endpoint: job.endpoint, keys: { p256dh: job.p256dh, auth: job.auth } },
      JSON.stringify(pushMessage(job)),
      {
        vapidDetails: vapid,
        TTL: Math.min(ttl, 86400),
        topic: `k4t-${job.outboxId}`,
        urgency: job.locked ? 'high' : 'normal',
        contentEncoding: 'aes128gcm',
      },
    );
  } catch {
    return 'failed';
  }
  try {
    const headers = new Headers();
    for (const [name, value] of Object.entries(details.headers)) {
      // Fetch sets Content-Length from the encrypted body itself.
      if (name.toLowerCase() !== 'content-length') headers.set(name, String(value));
    }
    const response = await request(job.endpoint, {
      method: 'POST',
      headers,
      body: new Uint8Array(details.body ?? []),
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    if (response.ok) return 'sent';
    if (response.status === 404 || response.status === 410) return 'expired_subscription';
    if (response.status === 408 || response.status === 429 || response.status >= 500)
      return 'retry';
    return 'failed';
  } catch {
    return 'retry';
  }
}

export async function runNotificationPush(options: {
  claim: () => Promise<PushJob[]>;
  finish: (job: PushJob, result: PushResult) => Promise<boolean>;
  send: (job: PushJob) => Promise<PushResult>;
}) {
  const jobs = await options.claim();
  const summary = {
    claimed: jobs.length,
    sent: 0,
    retry: 0,
    failed: 0,
    expired_subscription: 0,
    unresolved: 0,
  };
  await Promise.all(
    jobs.map(async (job) => {
      let result: PushResult;
      try {
        result = await options.send(job);
      } catch {
        result = 'retry';
      }
      try {
        if (await options.finish(job, result)) summary[result] += 1;
        else summary.unresolved += 1;
      } catch {
        summary.unresolved += 1;
      }
    }),
  );
  return summary;
}
