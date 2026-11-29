import { PlaceholderScreen, screenMetadata } from '@/components/shell/placeholder-screen';

export const generateMetadata = screenMetadata('realHome');

export default function Page({ params }: PageProps<'/[locale]/real'>) {
  return <PlaceholderScreen screen="realHome" params={params} />;
}
