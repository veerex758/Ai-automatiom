import { redirect } from 'next/navigation';

type Props = { searchParams: Promise<{ token?: string }> };

export default async function GuestPaymentReturnPage({ searchParams }: Props) {
  const { token } = await searchParams;
  if (!token || !/^[0-9a-f]{32}$/.test(token)) {
    redirect('/');
  }
  redirect('/order-status/' + token);
}
