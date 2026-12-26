'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { ACTIVE_WORKSPACE_COOKIE } from '@/lib/merchant-workspace';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function setActiveWorkspaceAction(formData: FormData) {
  const workspaceId = String(formData.get('workspace_id') ?? '').trim();
  if (!UUID_PATTERN.test(workspaceId)) redirect('/dashboard?workspace_error=invalid');

  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) redirect('/login');

  // Authorization is checked against the signed-in user's live membership;
  // the submitted workspace ID and the browser cookie are never trusted.
  const { data: membership, error } = await supabase
    .from('commerce_workspace_members')
    .select('workspace_id')
    .eq('user_id', user.id)
    .eq('workspace_id', workspaceId)
    .maybeSingle();

  if (error || !membership) redirect('/dashboard?workspace_error=unavailable');

  const cookieStore = await cookies();
  cookieStore.set(ACTIVE_WORKSPACE_COOKIE, membership.workspace_id, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 30
  });

  redirect('/dashboard');
}
