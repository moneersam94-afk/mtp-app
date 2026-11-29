import { useTranslations } from 'next-intl';

import { ButtonLink } from '@/components/shell/button-link';

export default function NotFound() {
  const t = useTranslations('notFound');

  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col items-start justify-center gap-4 p-6">
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      <p className="text-muted-foreground">{t('text')}</p>
      <ButtonLink href="/">{t('home')}</ButtonLink>
    </main>
  );
}
