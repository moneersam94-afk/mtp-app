import { PlaceholderScreen, screenMetadata } from '@/components/shell/placeholder-screen';

export const generateMetadata = screenMetadata('results');

export default function Page({ params }: PageProps<'/[locale]/real/results'>) {
  return <PlaceholderScreen screen="results" params={params} />;
}
