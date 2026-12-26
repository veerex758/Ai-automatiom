import { NextResponse } from 'next/server';
import { createCommercePaymentService } from '@/lib/payments/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ token: string }> };

export async function GET(request: Request, { params }: Props) {
  const { token } = await params;
  if (!/^[a-f0-9]{48}$/.test(token)) return new NextResponse('This link is unavailable.', { status: 404 });
  try {
    const supabase = createCommercePaymentService();
    const { data, error } = await supabase.rpc('resolve_commerce_share_link', { p_token: token });
    if (error || !data || data.ok !== true) return new NextResponse('This link is unavailable.', { status: 404 });
    const destination = data.target_type === 'product'
      ? \`/p/\${encodeURIComponent(data.workspace_slug)}/\${encodeURIComponent(data.store_slug)}/\${encodeURIComponent(data.product_slug)}\`
      : \`/s/\${encodeURIComponent(data.workspace_slug)}/\${encodeURIComponent(data.store_slug)}\`;
    const url = new URL(destination, new URL(request.url).origin);
    url.searchParams.set('commerce_ref', token);
    if (typeof data.source === 'string') url.searchParams.set('utm_source', data.source);
    if (typeof data.medium === 'string') url.searchParams.set('utm_medium', data.medium);
    if (typeof data.campaign === 'string') url.searchParams.set('utm_campaign', data.campaign);
    if (typeof data.content === 'string') url.searchParams.set('utm_content', data.content);
    return NextResponse.redirect(url, 302);
  } catch {
    return new NextResponse('This link is temporarily unavailable.', { status: 503 });
  }
}
