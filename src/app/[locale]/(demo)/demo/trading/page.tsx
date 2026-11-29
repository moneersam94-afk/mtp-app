import { PlaceholderScreen, screenMetadata } from '@/components/shell/placeholder-screen';

export const generateMetadata = screenMetadata('demoTrading');

export default function Page({ params }: PageProps<'/[locale]/demo/trading'>) {
  return <PlaceholderScreen screen="demoTrading" params={params} />;
}
