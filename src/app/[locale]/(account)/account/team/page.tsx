import { PlaceholderScreen, screenMetadata } from '@/components/shell/placeholder-screen';

export const generateMetadata = screenMetadata('team');

export default function Page({ params }: PageProps<'/[locale]/account/team'>) {
  return <PlaceholderScreen screen="team" params={params} />;
}
