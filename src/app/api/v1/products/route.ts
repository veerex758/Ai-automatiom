import { NextResponse } from 'next/server';
import { authenticateDeveloperApiRequest } from '@/lib/developer-api-auth';
import { decodeDeveloperApiCursor, encodeDeveloperApiCursor } from '@/lib/developer-api';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const auth = await authenticateDeveloperApiRequest(request, 'catalog:read');
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const params = new URL(request.url).searchParams;
  const rawLimit = params.get('limit');
  const limit = rawLimit === null ? 25 : Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    return NextResponse.json({ error: 'limit must be an integer between 1 and 100.' }, { status: 400 });
  }

  const cursor = decodeDeveloperApiCursor(params.get('cursor'));
  if (cursor === undefined) return NextResponse.json({ error: 'cursor is invalid.' }, { status: 400 });

  let query = auth.admin.from('commerce_products')
    .select('id,title,description,category,tags,status,created_at,commerce_product_variants(id,sku,title,option_values,price_minor,currency)')
    .eq('workspace_id', auth.apiKey.workspace_id)
    .eq('status', 'active')
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit + 1);

  if (cursor) {
    query = query.or('created_at.lt.' + cursor.created_at + ',and(created_at.eq.' + cursor.created_at + ',id.lt.' + cursor.id + ')');
  }

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: 'The product catalogue could not be read.' }, { status: 503 });

  const rows = (data ?? []) as Array<Record<string, unknown> & { created_at: string; id: string }>;
  const hasMore = rows.length > limit;
  const products = rows.slice(0, limit);
  const last = products[products.length - 1];

  return NextResponse.json({
    data: products,
    page: {
      limit,
      has_more: hasMore,
      next_cursor: hasMore && last ? encodeDeveloperApiCursor({ created_at: last.created_at, id: last.id }) : null
    }
  }, {
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
  });
}
