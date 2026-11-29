import { PlaceholderScreen, screenMetadata } from '@/components/shell/placeholder-screen';

export const generateMetadata = screenMetadata('realTrades');

export default function Page({ params }: PageProps<'/[locale]/real/trades'>) {
  return <PlaceholderScreen screen="realTrades" params={params} />;
}
