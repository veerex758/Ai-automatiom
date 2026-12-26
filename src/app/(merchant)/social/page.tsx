import Link from 'next/link';
import { getMerchantContext } from '@/lib/merchant';

export const dynamic = 'force-dynamic';

type SocialChannel = {
  id: string; provider: string; display_name: string; account_handle: string | null;
  connection_status: string; last_sync_at: string | null;
};
type Conversation = {
  id: string; status: string; unread_count: number; last_message_at: string | null;
  last_message_preview: string | null; provider_conversation_id: string;
  commerce_social_contacts: { display_name: string | null; phone_e164: string | null } | null;
  commerce_social_channels: { provider: string; display_name: string } | null;
};

const providerLabels: Record<string,string> = {
  whatsapp_business: 'WhatsApp Business', instagram: 'Instagram',
  facebook_messenger: 'Facebook Messenger', tiktok: 'TikTok'
};

export default async function SocialCommercePage() {
  const { supabase, workspace } = await getMerchantContext();
  const [{ data: channels, error: channelError }, { data: conversations, error: inboxError }] = await Promise.all([
    supabase.from('commerce_social_channels')
      .select('id,provider,display_name,account_handle,connection_status,last_sync_at')
      .eq('workspace_id', workspace.id).order('created_at', { ascending: false }),
    supabase.from('commerce_social_conversations')
      .select('id,status,unread_count,last_message_at,last_message_preview,provider_conversation_id,commerce_social_contacts(display_name,phone_e164),commerce_social_channels(provider,display_name)')
      .eq('workspace_id', workspace.id).neq('status','archived')
      .order('last_message_at', { ascending: false }).limit(50)
  ]);
  const connected = (channels ?? []).filter((channel) => channel.connection_status === 'connected').length;
  const unread = (conversations ?? []).reduce((sum, conversation) => sum + Number(conversation.unread_count || 0), 0);

  return <main className="merchant-page">
    <header className="page-header">
      <div><p className="eyebrow">SELL · CUSTOMER CONVERSATIONS</p><h1>Social commerce</h1>
        <p>Bring supported social channels, customer conversations and order capture into one workspace.</p></div>
      <Link className="button button-primary" href="/integrations">Manage connections</Link>
    </header>

    <section className="stats-grid" aria-label="Social commerce overview">
      <article className="stat-card"><span>Connected channels</span><strong>{connected}</strong></article>
      <article className="stat-card"><span>Open conversations</span><strong>{(conversations ?? []).filter(c => c.status === 'open').length}</strong></article>
      <article className="stat-card"><span>Unread messages</span><strong>{unread}</strong></article>
    </section>

    <section className="panel">
      <div className="section-heading"><div><h2>Connected channels</h2><p>Only verified provider connections can send or receive messages.</p></div></div>
      {channelError ? <p role="alert">Channel records could not be loaded. Check workspace permissions and database migration status.</p> :
        (channels ?? []).length === 0 ? <div className="empty-state"><h3>No social accounts connected</h3><p>Connect a supported provider through the Integrations page. This workspace does not yet have a verified social connection.</p><Link href="/integrations">Review integrations</Link></div> :
        <div className="table-wrap"><table><thead><tr><th>Channel</th><th>Account</th><th>Status</th><th>Last sync</th></tr></thead><tbody>
          {(channels as SocialChannel[]).map(channel => <tr key={channel.id}><td>{providerLabels[channel.provider] ?? channel.provider}</td><td>{channel.display_name}{channel.account_handle ? ' · '+channel.account_handle : ''}</td><td><span className="status-pill">{channel.connection_status.replaceAll('_',' ')}</span></td><td>{channel.last_sync_at ? new Date(channel.last_sync_at).toLocaleString() : 'Not synced'}</td></tr>)}
        </tbody></table></div>}
    </section>

    <section className="panel">
      <div className="section-heading"><div><h2>Unified inbox</h2><p>Customer conversations from connected channels, newest activity first.</p></div></div>
      {inboxError ? <p role="alert">The inbox could not be loaded. No messages have been fabricated.</p> :
        (conversations ?? []).length === 0 ? <div className="empty-state"><h3>Your inbox is empty</h3><p>Messages will appear here after a provider connection is verified and signed webhook events are received.</p></div> :
        <div className="table-wrap"><table><thead><tr><th>Customer</th><th>Channel</th><th>Latest message</th><th>Unread</th><th>Status</th></tr></thead><tbody>
          {(conversations as unknown as Conversation[]).map(item => <tr key={item.id}><td><Link href={`/social/${item.id}`}>{item.commerce_social_contacts?.display_name || item.commerce_social_contacts?.phone_e164 || 'Social customer'}</Link></td><td>{providerLabels[item.commerce_social_channels?.provider ?? ''] ?? item.commerce_social_channels?.provider ?? 'Channel'}</td><td>{item.last_message_preview || 'No message preview'}<small>{item.last_message_at ? new Date(item.last_message_at).toLocaleString() : ''}</small></td><td>{item.unread_count}</td><td>{item.status}</td></tr>)}
        </tbody></table></div>}
    </section>
    <p className="muted">WhatsApp conversations and replies use the verified Meta connection and signed webhook path. Instagram, Facebook Messenger and TikTok messaging, product publishing, social order conversion and automation are not yet operational.</p>
  </main>;
}
