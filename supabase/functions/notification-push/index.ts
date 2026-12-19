import {
  runNotificationPush,
  sendNotificationPush,
  type PushJob,
  type PushResult,
} from '../_shared/notification-push.ts';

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
  for (let index = 0; index < a.length; index++)
    difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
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
  const token = Deno.env.get('NOTIFICATION_PUSH_TOKEN') ?? '';
  if (token.length < 32 || !sameText(request.headers.get('x-notification-token') ?? '', token)) {
    return new Response('Unauthorized', { status: 401 });
  }
  try {
    const vapid = {
      subject: required('VAPID_SUBJECT'),
      publicKey: required('VAPID_PUBLIC_KEY'),
      privateKey: required('VAPID_PRIVATE_KEY'),
    };
    const summary = await runNotificationPush({
      claim: () => call<PushJob[]>('claim_notification_push', { p_limit: 10 }),
      finish: (job: PushJob, result: PushResult) =>
        call<boolean>('finish_notification_push', {
          p_id: job.id,
          p_token: job.token,
          p_result: result,
        }),
      send: (job) => sendNotificationPush(job, vapid),
    });
    if (summary.failed || summary.unresolved)
      console.error('Notification push delivery needs attention', summary);
    return Response.json(summary);
  } catch {
    console.error('Notification push worker failed');
    return Response.json({ error: 'Notification worker failed' }, { status: 500 });
  }
});
