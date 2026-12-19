import {
  runNotificationEmail,
  runNotificationDigest,
  type DigestJob,
  sendNotificationEmail,
  type EmailJob,
  type EmailResult,
} from '../_shared/notification-email.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

function required(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i += 1) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const key = required('SUPABASE_SERVICE_ROLE_KEY');
  const response = await fetch(`${required('SUPABASE_URL')}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
  return (await response.json()) as T;
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const token = Deno.env.get('NOTIFICATION_EMAIL_TOKEN') ?? '';
  if (token.length < 32 || !sameText(request.headers.get('x-notification-token') ?? '', token)) {
    return new Response('Unauthorized', { status: 401 });
  }
  try {
    const siteUrl = required('NOTIFICATION_SITE_URL');
    if (new URL(siteUrl).protocol !== 'https:') throw new Error('Invalid notification site URL');
    const apiKey = required('RESEND_API_KEY');
    const from = required('NOTIFICATION_EMAIL_FROM');
    const project = new URL(required('SUPABASE_URL')).hostname;
    const summary = await runNotificationEmail({
      siteUrl,
      claim: () => call<EmailJob[]>('claim_notification_email', { p_limit: 10 }),
      finish: (job: EmailJob, result: EmailResult) =>
        call<boolean>('finish_notification_email', {
          p_id: job.id,
          p_token: job.token,
          p_result: result.status,
          ...(result.status === 'sent' ? { p_provider_id: result.providerId } : {}),
        }),
      send: (job, message) => sendNotificationEmail({ job, message, apiKey, from, project }),
    });
    if (summary.failed || summary.unresolved)
      console.error('Notification email delivery needs attention', summary);
    // The same scheduled worker and Resend sender deliver daily summaries, after urgent emails.
    // Deployments can update the function before the migration; a missing RPC is surfaced separately.
    const digest = await runNotificationDigest({
      siteUrl,
      claim: () => call<DigestJob[]>('claim_notification_digest', { p_limit: 3 }),
      finish: (job, result) =>
        call<boolean>('finish_notification_digest', {
          p_id: job.id,
          p_token: job.token,
          p_result: result.status,
          ...(result.status === 'sent' ? { p_provider_id: result.providerId } : {}),
        }),
      send: (job, message) =>
        sendNotificationEmail({
          job,
          message,
          apiKey,
          from,
          project,
          keyPrefix: 'notification-digest',
        }),
    });
    if (digest.failed || digest.unresolved)
      console.error('Notification digest delivery needs attention', digest);
    return Response.json({ ...summary, digest });
  } catch {
    console.error('Notification email worker failed');
    return Response.json({ error: 'Notification worker failed' }, { status: 500 });
  }
});
