import type { ReactNode } from 'react';

/** The frame of a trust page (task 1.13): a title and a narrow column of text. */
export function TrustPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <article className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-16">
      <h1 className="display-title text-balance">{title}</h1>
      {children}
    </article>
  );
}

/** Terms and privacy wait for the lawyer's text (task 1.19). */
export function PendingDocument({
  title,
  body,
  ask,
}: {
  title: string;
  body: string;
  ask: string;
}) {
  return (
    <TrustPage title={title}>
      <p className="text-lg text-pretty text-muted-foreground">{body}</p>
      <p>
        {ask}{' '}
        <a href="mailto:support@king4trade.com" className="underline underline-offset-4">
          support@king4trade.com
        </a>
      </p>
    </TrustPage>
  );
}
