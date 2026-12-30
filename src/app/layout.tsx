import type { Metadata, Viewport } from 'next';
import { isDemo } from '@/lib/demo/mode';
import './globals.css';

export const metadata: Metadata = {
  title: 'Fuhrpark QR',
  description: 'QR-Code Verwaltung und Landingpages für den Fuhrpark',
  ...(isDemo() ? { robots: { index: false, follow: false } } : {}),
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  themeColor: '#e2001a',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="de">
      <body>{children}</body>
    </html>
  );
}
