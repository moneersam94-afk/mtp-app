import { PlaceholderScreen, screenMetadata } from '@/components/shell/placeholder-screen';

export const generateMetadata = screenMetadata('demoHome');

export default function Page({ params }: PageProps<'/[locale]/demo'>) {
  return <PlaceholderScreen screen="demoHome" params={params} />;
}
