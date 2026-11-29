import { PlaceholderScreen, screenMetadata } from '@/components/shell/placeholder-screen';

export const generateMetadata = screenMetadata('settings');

export default function Page({ params }: PageProps<'/[locale]/account/settings'>) {
  return <PlaceholderScreen screen="settings" params={params} />;
}
