import { PlaceholderScreen, screenMetadata } from '@/components/shell/placeholder-screen';

export const generateMetadata = screenMetadata('academy');

export default function Page({ params }: PageProps<'/[locale]/demo/academy'>) {
  return <PlaceholderScreen screen="academy" params={params} />;
}
