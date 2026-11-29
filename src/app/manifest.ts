import type { MetadataRoute } from 'next';

import { themeColors } from '@/design/theme-colors';

import messages from '../../messages/ar.json';

// Name and icon are neutral placeholders until the brand exists.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: messages.app.name,
    short_name: messages.app.name,
    description: messages.app.description,
    lang: 'ar',
    dir: 'rtl',
    start_url: '/',
    display: 'standalone',
    background_color: themeColors.background,
    theme_color: themeColors.light,
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
