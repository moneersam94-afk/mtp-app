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

type Section = { key: string; title: string; body: string };

/**
 * Terms and privacy (task 1.13): the owner's pre-launch text, written by Claude on
 * 2026-12-22 at the owner's request. The lawyer's final wording replaces it (task 1.19).
 */
export function LegalDocument({
  title,
  updated,
  draft,
  intro,
  sections,
}: {
  title: string;
  updated: string;
  draft: string;
  intro: string;
  sections: readonly Section[];
}) {
  return (
    <TrustPage title={title}>
      <p className="text-sm text-muted-foreground">
        {updated}. {draft}
      </p>
      <p className="text-lg text-pretty text-muted-foreground">{intro}</p>
      {sections.map(({ key, ...section }) => (
        <section key={key} aria-labelledby={`legal-${key}`} className="flex flex-col gap-2">
          <h2 id={`legal-${key}`} className="text-xl font-semibold">
            {section.title}
          </h2>
          <p className="text-pretty text-muted-foreground">{section.body}</p>
        </section>
      ))}
    </TrustPage>
  );
}
