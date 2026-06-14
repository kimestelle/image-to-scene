import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'image to scene',
  description: 'Depth-aware parallax from a single image',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
