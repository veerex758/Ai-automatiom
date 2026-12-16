import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: {
    default: 'Commerce | Your business, in one place',
    template: '%s | Commerce'
  },
  description: 'Manage products, stock, customers, orders and sales channels in one workspace.',
  applicationName: 'Commerce'
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
