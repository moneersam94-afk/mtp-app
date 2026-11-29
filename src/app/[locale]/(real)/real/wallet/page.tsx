import { PlaceholderScreen, screenMetadata } from '@/components/shell/placeholder-screen';

export const generateMetadata = screenMetadata('wallet');

export default function Page({ params }: PageProps<'/[locale]/real/wallet'>) {
  return <PlaceholderScreen screen="wallet" params={params} />;
}
