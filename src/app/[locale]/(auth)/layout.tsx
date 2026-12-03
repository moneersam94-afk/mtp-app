import { readLocale } from '@/lib/read-locale';

/** Pages before signing in: no spaces, no tabs, just the task at hand. */
export default async function AuthLayout({ children, params }: LayoutProps<'/[locale]'>) {
  await readLocale(params);
  return (
    <main
      id="content"
      className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-6 px-4 py-10"
    >
      {children}
    </main>
  );
}
