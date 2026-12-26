'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getMerchantContext } from '@/lib/merchant';
import { canReadReports } from '@/lib/merchant-permissions';

function field(formData: FormData, name: string) {
  return String(formData.get(name) ?? '').trim();
}

export async function resolveBusinessRecommendationAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canReadReports(role)) redirect('/dashboard');
  const recommendationId = field(formData, 'recommendation_id');
  const decision = field(formData, 'decision');
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(recommendationId) || !['accepted','dismissed','completed'].includes(decision)) {
    redirect('/business-intelligence?error=invalid');
  }
  const { data, error } = await supabase.rpc('resolve_commerce_business_recommendation', {
    p_workspace_id: workspace.id,
    p_recommendation_id: recommendationId,
    p_decision: decision
  });
  if (error || data !== true) redirect('/business-intelligence?error=resolve');
  revalidatePath('/business-intelligence');
  revalidatePath('/automation');
  redirect('/business-intelligence?resolved=1');
}
