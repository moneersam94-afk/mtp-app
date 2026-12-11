import { ImageResponse } from 'next/og';

import { themeColors } from '@/design/theme-colors';
import { formatCertificateCode, isLatinName } from '@/lib/academy';

import { loadCertificate } from '../load';

/** The preview picture's size, as chat apps expect it. */
const certificateImageSize = { width: 1200, height: 630 };

/**
 * The picture a chat app shows for a shared certificate link, at /certificate/<code>/image.
 * It is drawn on the server from the certificate alone, in English: the image renderer
 * cannot join Arabic letters, so a name in another script is left off and the code stands
 * in. The renderer reads no CSS, so this file styles in place (tokens.test.ts allows it
 * here only), and the colors still come from the theme.
 */
export async function GET(
  _request: Request,
  { params }: RouteContext<'/[locale]/certificate/[code]/image'>,
) {
  const { certificate } = await loadCertificate((await params).code);
  const name = certificate && isLatinName(certificate.name) ? certificate.name : null;

  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 24,
        padding: 64,
        background: themeColors.background,
        color: themeColors.dark,
      }}
    >
      <div style={{ fontSize: 32, fontWeight: 600, opacity: 0.6 }}>King4Trade Academy</div>
      <div style={{ fontSize: 64, fontWeight: 700 }}>
        {certificate ? 'Certificate of completion' : 'Certificate not found'}
      </div>
      {certificate && name && <div style={{ fontSize: 56, fontWeight: 600 }}>{name}</div>}
      {certificate && <div style={{ fontSize: 40, opacity: 0.8 }}>{certificate.path_title_en}</div>}
      {certificate && (
        <div style={{ fontSize: 28, opacity: 0.6 }}>
          {`Check code ${formatCertificateCode(certificate.code)}`}
        </div>
      )}
    </div>,
    { ...certificateImageSize, headers: { 'cache-control': 'public, max-age=3600' } },
  );
}
