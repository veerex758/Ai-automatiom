import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import './globals.css';
import './commerce-design-system.css';
import './commerce-growth.css';

const inter = Inter({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-inter'
});

export const metadata: Metadata = {
  title: {
    default: 'Commerce | Your business, in one place',
    template: '%s | Commerce'
  },
  description: 'Manage products, stock, customers, orders and sales channels in one workspace.',
  applicationName: 'Commerce',
  // Preview URLs are test environments and must not appear as public search results.
  robots: process.env.VERCEL_ENV === 'production'
    ? { index: true, follow: true }
    : { index: false, follow: false }
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en" className={inter.variable}><body>{children}</body></html>;
}
