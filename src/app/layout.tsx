import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';

import messages from '../../messages/ar.json';

import './globals.css';

// Temporary single-locale shell. Task 0.3 replaces it with next-intl and [locale] routes.
export const metadata: Metadata = {
  title: messages.placeholder.title,
  description: messages.placeholder.description,
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="ar" dir="rtl">
      <body>{children}</body>
    </html>
  );
}
