import { PlaceholderScreen, screenMetadata } from '@/components/shell/placeholder-screen';

export const generateMetadata = screenMetadata('levels');

export default function Page({ params }: PageProps<'/[locale]/account/levels'>) {
  return <PlaceholderScreen screen="levels" params={params} />;
}
