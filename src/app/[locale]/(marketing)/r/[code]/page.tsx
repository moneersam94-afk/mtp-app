import { ArrowDown, Play } from 'lucide-react';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { Avatar } from '@/components/account/avatar';
import { buttonStyles, ctaButton as cta } from '@/components/ui/button-styles';
import { Link, redirect } from '@/i18n/navigation';
import { avatarUrl } from '@/lib/avatar';
import { landingMetadata } from '@/lib/landing-seo';
import { readLocale } from '@/lib/read-locale';
import { supabaseUrl } from '@/lib/supabase/env';
import { supabaseServer } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';

type Props = PageProps<'/[locale]/r/[code]'>;

/** Who invites the visitor, by chosen name and picture only (see public.get_inviter). */
async function inviter(code: string) {
  const { data } = await (await supabaseServer()).rpc('get_inviter', { p_code: code });
  return data?.[0] ?? null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = await readLocale(params);
  const { code } = await params;
  const t = await getTranslations({ locale, namespace: 'landing.invite' });
  const found = await inviter(code);
  if (!found) return {};
  const title = t('title', { username: found.username });
  return {
    ...landingMetadata(locale, `/r/${code}`, title, t('text')),
    title: { absolute: title },
    // A personal link: shared by its owner, never listed by search engines.
    robots: { index: false, follow: false },
  };
}

/**
 * An invitation (task 1.13). The sign-in rules keep its code in the referral cookie, so the
 * sign-up binds the inviter even if the visitor looks around first. An unknown code, or an
 * inviter without a chosen name, opens the landing page instead and shows nothing.
 */
export default async function Invitation({ params }: Props) {
  const locale = await readLocale(params);
  const { code } = await params;
  const found = await inviter(code);
  if (!found) return redirect({ href: '/', locale });
  const t = await getTranslations({ locale, namespace: 'landing' });

  return (
    <section className="flex flex-1 flex-col items-center justify-center gap-6 px-4 py-20 text-center">
      <Avatar username={found.username} url={avatarUrl(supabaseUrl, found.avatar_path)} size="lg" />
      <h1 className="max-w-3xl display-title text-balance">
        {t.rich('invite.titleRich', {
          username: found.username,
          name: (chunks) => (
            <bdi dir="ltr" className="text-gold">
              {chunks}
            </bdi>
          ),
        })}
      </h1>
      <p className="max-w-xl text-lg text-pretty text-muted-foreground">{t('invite.text')}</p>
      <div className="flex flex-wrap justify-center gap-3">
        <Link href="/sign-up" className={cn(buttonStyles(), cta)}>
          <Play aria-hidden="true" className="size-5 shrink-0" />
          {t('tryDemo')}
        </Link>
        <Link href="/#how" className={cn(buttonStyles({ variant: 'secondary' }), cta)}>
          <ArrowDown aria-hidden="true" className="size-5 shrink-0" />
          {t('howItWorks')}
        </Link>
      </div>
      <p className="max-w-xl text-sm text-pretty text-muted-foreground">{t('risk')}</p>
    </section>
  );
}
