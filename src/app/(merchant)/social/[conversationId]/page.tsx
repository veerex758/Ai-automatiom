import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getMerchantContext } from '@/lib/merchant';
import SocialMessageComposer from './social-message-composer';

export const dynamic = 'force-dynamic';

type SocialConversation = {
  id: string;
  status: string;
  unread_count: number;
  provider_conversation_id: string;
  last_message_at: string | null;
  commerce_social_contacts: {
    id: string;
    display_name: string | null;
    phone_e164: string | null;
    legacy_whatsapp_contact_id: string | null;
  } | null;
  commerce_social_channels: {
    provider: string;
    display_name: string;
  } | null;
};

type SocialMessage = {
  id: string;
  direction: 'inbound' | 'outbound';
  message_type: string;
  body: string | null;
  delivery_status: string;
  failure_code: string | null;
  provider_created_at: string | null;
  created_at: string;
};

const providerLabels: Record<string,string> = {
  whatsapp_business: 'WhatsApp Business',
  instagram: 'Instagram',
  facebook_messenger: 'Facebook Messenger',
  tiktok: 'TikTok'
};

export default async function SocialConversationPage({
  params
}: {
  params: Promise<{ conversationId: string }>
}) {
  const { conversationId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(conversationId)) notFound();

  const { supabase, workspace } = await getMerchantContext();
  const { data: rawConversation, error: conversationError } = await supabase
    .from('commerce_social_conversations')
    .select('id,status,unread_count,provider_conversation_id,last_message_at,commerce_social_contacts(id,display_name,phone_e164,legacy_whatsapp_contact_id),commerce_social_channels(provider,display_name)')
    .eq('id', conversationId)
    .eq('workspace_id', workspace.id)
    .maybeSingle();

  if (conversationError || !rawConversation) notFound();
  const conversation = rawConversation as unknown as SocialConversation;

  const { data: rawMessages, error: messageError } = await supabase
    .from('commerce_social_messages')
    .select('id,direction,message_type,body,delivery_status,failure_code,provider_created_at,created_at')
    .eq('workspace_id', workspace.id)
    .eq('conversation_id', conversation.id)
    .order('created_at', { ascending: true })
    .limit(200);

  const messages = (rawMessages ?? []) as SocialMessage[];
  const contact = conversation.commerce_social_contacts;
  const channel = conversation.commerce_social_channels;
  const customerName = contact?.display_name || contact?.phone_e164 || 'Social customer';
  const provider = channel?.provider ?? '';
  const canReply = provider === 'whatsapp_business' && Boolean(contact?.legacy_whatsapp_contact_id);

  return <main className="merchant-page">
    <header className="page-header">
      <div>
        <p className="eyebrow">SOCIAL COMMERCE · UNIFIED INBOX</p>
        <h1>{customerName}</h1>
        <p>{providerLabels[provider] ?? (provider || 'Social channel')}{contact?.phone_e164 ? ' · ' + contact.phone_e164 : ''}</p>
      </div>
      <Link className="button" href="/social">Back to inbox</Link>
    </header>

    <section className="panel">
      <div className="section-heading">
        <div><h2>Conversation</h2><p>Status: {conversation.status.replaceAll('_',' ')} · {conversation.unread_count} unread</p></div>
      </div>
      {messageError ? <p role="alert">Messages could not be loaded. Check this workspace’s CRM permissions.</p> :
        messages.length === 0 ? <div className="empty-state"><h3>No messages yet</h3><p>Signed provider messages will appear here when received.</p></div> :
        <ol className="social-message-list" aria-label="Conversation messages">
          {messages.map((message) => <li key={message.id} className={message.direction === 'outbound' ? 'social-message social-message-outbound' : 'social-message social-message-inbound'}>
            <div className="social-message-bubble">
              <p className="social-message-direction">{message.direction === 'outbound' ? 'Business' : customerName}</p>
              <p>{message.body || '[' + message.message_type + ']'}</p>
              <small>{new Date(message.provider_created_at ?? message.created_at).toLocaleString()} · {message.delivery_status.replaceAll('_',' ')}</small>
              {message.failure_code ? <small role="alert">Provider error: {message.failure_code}</small> : null}
            </div>
          </li>)}
        </ol>}
    </section>

    {canReply ? <SocialMessageComposer contactId={contact!.legacy_whatsapp_contact_id!} /> :
      <section className="panel"><p>Replies are not enabled for this channel yet. WhatsApp replies are available through a verified WhatsApp Business connection.</p></section>}
  </main>;
}
