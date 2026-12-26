'use server';

import { createHash, randomBytes } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getMerchantContext } from '@/lib/merchant';
import { canManageTeam } from '@/lib/merchant-permissions';
import { getCommerceSiteUrl } from '@/lib/site-url';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export type InvitationFormState = {
  error?: string;
  invitationUrl?: string;
  expiresAt?: string;
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function createStaffInvitationAction(
  _previousState: InvitationFormState,
  formData: FormData
): Promise<InvitationFormState> {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canManageTeam(role)) {
    return { error: 'Only workspace owners and admins can invite team members.' };
  }

  const email = String(formData.get('email') ?? '').trim().toLowerCase();
  const invitedRole = String(formData.get('role') ?? '');
  if (email.length > 254 || !EMAIL_PATTERN.test(email)
    || !['manager','cashier','staff','warehouse_operator','inventory_clerk','purchasing_agent','purchasing_manager','finance_manager','accountant','sales_agent','customer_support','analyst'].includes(invitedRole)) {
    return { error: 'Enter a valid email address and choose an operational role.' };
  }

  let siteUrl: string;
  try {
    // Resolve the public origin before writing an invitation so a configuration
    // error cannot leave a pending record whose one-time link was never returned.
    siteUrl = getCommerceSiteUrl();
  } catch {
    return { error: 'The Commerce site URL is not configured for invitation links.' };
  }

  // The raw bearer token is returned once as a link. Only its SHA-256 hash is stored.
  const token = randomBytes(32).toString('hex');
  const tokenHash = createHash('sha256').update(token, 'utf8').digest('hex');
  const { data, error } = await supabase.rpc('create_commerce_workspace_invitation', {
    p_workspace_id: workspace.id,
    p_email: email,
    p_role: invitedRole,
    p_token_hash: tokenHash
  });

  if (error) {
    if (error.code === '23505') {
      return { error: 'This email already belongs to a Commerce workspace or has a pending invitation.' };
    }
    if (error.code === '42501') {
      return { error: 'Your role does not permit team invitations.' };
    }
    return { error: 'The invitation could not be created. Check the email and try again.' };
  }

  const invitation = Array.isArray(data) ? data[0] : data;
  if (!invitation?.id || !invitation?.expires_at) {
    return { error: 'The invitation could not be confirmed. Please retry.' };
  }

  const invitationUrl = new URL('/invite/accept', siteUrl);
  invitationUrl.searchParams.set('token', token);
  revalidatePath('/team');

  return {
    invitationUrl: invitationUrl.toString(),
    expiresAt: invitation.expires_at
  };
}

export async function revokeStaffInvitationAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canManageTeam(role)) {
    redirect('/team?error=permission');
  }

  const invitationId = String(formData.get('invitation_id') ?? '').trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(invitationId)) {
    redirect('/team?error=revoke');
  }

  const { error } = await supabase.rpc('revoke_commerce_workspace_invitation', {
    p_workspace_id: workspace.id,
    p_invitation_id: invitationId
  });

  if (error) redirect('/team?error=revoke');
  revalidatePath('/team');
  redirect('/team?revoked=1');
}

export async function acceptStaffInvitationAction(formData: FormData) {
  const token = String(formData.get('token') ?? '').trim();
  if (!/^[0-9a-f]{64}$/.test(token)) {
    redirect('/invite/accept?error=invalid');
  }

  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) {
    redirect('/login');
  }

  const tokenHash = createHash('sha256').update(token, 'utf8').digest('hex');
  const { error } = await supabase.rpc('accept_commerce_workspace_invitation', {
    p_token_hash: tokenHash
  });

  if (error) {
    // Preserve the link so the user can retry after signing in with the invited address.
    redirect('/invite/accept?token=' + encodeURIComponent(token) + '&error=accept');
  }

  redirect('/dashboard?joined=1');
}
