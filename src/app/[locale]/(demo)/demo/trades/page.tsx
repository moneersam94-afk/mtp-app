import { PlaceholderScreen, screenMetadata } from '@/components/shell/placeholder-screen';

export const generateMetadata = screenMetadata('demoTrades');

export default function Page({ params }: PageProps<'/[locale]/demo/trades'>) {
  return <PlaceholderScreen screen="demoTrades" params={params} />;
}
