import { PlaceholderScreen, screenMetadata } from '@/components/shell/placeholder-screen';

export const generateMetadata = screenMetadata('support');

export default function Page({ params }: PageProps<'/[locale]/account/support'>) {
  return <PlaceholderScreen screen="support" params={params} />;
}
