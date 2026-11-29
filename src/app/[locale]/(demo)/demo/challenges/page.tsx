import { PlaceholderScreen, screenMetadata } from '@/components/shell/placeholder-screen';

export const generateMetadata = screenMetadata('challenges');

export default function Page({ params }: PageProps<'/[locale]/demo/challenges'>) {
  return <PlaceholderScreen screen="challenges" params={params} />;
}
