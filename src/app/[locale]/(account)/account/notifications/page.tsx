import { PlaceholderScreen, screenMetadata } from '@/components/shell/placeholder-screen';

export const generateMetadata = screenMetadata('notifications');

export default function Page({ params }: PageProps<'/[locale]/account/notifications'>) {
  return <PlaceholderScreen screen="notifications" params={params} />;
}
