import type { Metadata } from 'next';
import './globals.css';
export const metadata: Metadata = {
  title: 'Commerce Platform | Merchant workspace',
  description: 'One workspace to manage products, orders, inventory and sales channels.',
};
export default function RootLayout({children}:{children:React.ReactNode}) {
  return <html lang="en"><body>{children}</body></html>;
}
