import { redirect } from 'next/navigation';
import {
  createCrmCustomerAction,
  updateCrmCustomerAction,
  addCustomerActivityAction,
  createCustomerSegmentAction,
  addCustomerToSegmentAction
} from '@/app/actions/business-operations';
import { getMerchantContext } from '@/lib/merchant';
import { canAccessCrm } from '@/lib/merchant-permissions';

type Props = { searchParams: Promise<{ error?: string; customer?: string; activity?: string; segment?: string; q?: string; stage?: string; selected?: string }> };
type Customer = {
  id: string; full_name: string | null; email: string | null; phone: string | null;
  lifecycle_stage: string; tags: string[]; source: string | null; last_contact_at: string | null;
  created_at: string;
};
type Activity = {
  id: string; customer_id: string; activity_type: string; subject: string;
  details: string | null; occurred_at: string; created_by: string | null;
};
type Segment = { id: string; name: string; description: string | null; match_mode: string; match_value: string | null };
type SegmentMember = { segment_id: string; customer_id: string };
type CustomerOrder = { order_id: string; order_number: string; order_status: string; payment_status: string; currency: string; total_minor: number; created_at: string; item_count: number };

export default async function CrmPage({ searchParams }: Props) {
  const params = await searchParams;
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canAccessCrm(role)) redirect('/dashboard');

  const searchTerm = (params.q ?? '').trim().slice(0, 80);
  const stageFilter = ['all','lead','prospect','customer','vip','at_risk','inactive'].includes(params.stage ?? 'all') ? (params.stage ?? 'all') : 'all';
  const selectedCustomerId = params.selected ?? '';
  let customerQuery = supabase.from('commerce_customers')
    .select('id,full_name,email,phone,lifecycle_stage,tags,source,last_contact_at,created_at')
    .eq('workspace_id', workspace.id).order('updated_at', { ascending: false }).limit(100);
  if (searchTerm) {
    const escapedSearch = searchTerm
      .replace(/[(),"]/g, ' ')
      .replace(/[\\%_]/g, (character) => '\\' + character)
      .trim();
    const pattern = '%' + escapedSearch + '%';
    customerQuery = customerQuery.or(
      'full_name.ilike.' + pattern + ',email.ilike.' + pattern + ',phone.ilike.' + pattern
    );
  }
  if (stageFilter !== 'all') customerQuery = customerQuery.eq('lifecycle_stage', stageFilter);

  const [customerResult, activityResult, segmentResult, membershipResult] = await Promise.all([
    customerQuery,
    supabase.from('commerce_customer_activities')
      .select('id,customer_id,activity_type,subject,details,occurred_at,created_by')
      .eq('workspace_id', workspace.id).order('occurred_at', { ascending: false }).limit(100),
    supabase.from('commerce_customer_segments')
      .select('id,name,description,match_mode,match_value')
      .eq('workspace_id', workspace.id).order('name'),
    supabase.from('commerce_customer_segment_members')
      .select('segment_id,customer_id').eq('workspace_id', workspace.id)
  ]);

  const customers = (customerResult.data ?? []) as Customer[];
  const activities = (activityResult.data ?? []) as Activity[];
  const segments = (segmentResult.data ?? []) as Segment[];
  const memberships = (membershipResult.data ?? []) as SegmentMember[];
  const selectedCustomer = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(selectedCustomerId)
    ? selectedCustomerId : '';
  const historyResult = selectedCustomer
    ? await supabase.rpc('get_commerce_customer_order_history', {
        p_workspace_id: workspace.id, p_customer_id: selectedCustomer
      })
    : { data: [], error: null };
  const orderHistory = (historyResult.data ?? []) as CustomerOrder[];
  const selectedCustomerRecord = customers.find((customer) => customer.id === selectedCustomer);
  const customerName = (id: string) => {
    const customer = customers.find((c) => c.id === id);
    return customer?.full_name || customer?.email || customer?.phone || 'Customer';
  };

  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">CUSTOMER RELATIONSHIPS</p>
          <h1>CRM & relationships</h1>
          <p className="muted">Keep customer profiles, lifecycle stages, notes, calls, follow-ups and segments in one workspace history.</p>
        </div>
      </div>
      {params.customer ? <p className="notice-success">Customer profile updated.</p> : null}
      {params.activity ? <p className="notice-success">Customer activity added to the relationship history.</p> : null}
      {params.segment ? <p className="notice-success">Customer segment updated.</p> : null}
      {params.error ? <p className="notice-error">The CRM change could not be completed. Check the customer, segment and permissions.</p> : null}

      <div className="content-columns">
        <details className="surface-card workflow-disclosure">
          <summary><span><strong>Add customer or lead</strong><small>Create a relationship record for a new prospect or customer.</small></span><b>Open section ⌄</b></summary><div className="workflow-disclosure-body">
          <form action={createCrmCustomerAction} className="stack-form">
            <label>Full name<input name="full_name" maxLength={160} placeholder="Customer name" /></label>
            <label>Email<input name="email" type="email" maxLength={254} placeholder="name@example.com" /></label>
            <label>Phone<input name="phone" type="tel" maxLength={40} placeholder="+234 ..." /></label>
            <label>Lifecycle stage<select name="lifecycle_stage" defaultValue="lead">
              <option value="lead">Lead</option><option value="prospect">Prospect</option>
              <option value="customer">Customer</option><option value="vip">VIP</option>
              <option value="at_risk">At risk</option><option value="inactive">Inactive</option>
            </select></label>
            <label>Tags (comma-separated)<input name="tags" placeholder="wholesale, vip, repeat-buyer" /></label>
            <label>Acquisition source<input name="source" maxLength={120} placeholder="Instagram, referral, store..." /></label>
            <button className="primary-button" type="submit">Save CRM profile</button>
          </form>
        </div></details>

        <details className="surface-card workflow-disclosure">
          <summary><span><strong>Create customer segment</strong><small>Save a group using a tag, lifecycle rule or manual membership.</small></span><b>Open section ⌄</b></summary><div className="workflow-disclosure-body">
          <form action={createCustomerSegmentAction} className="stack-form">
            <label>Segment name<input name="name" minLength={2} maxLength={100} required placeholder="VIP wholesale customers" /></label>
            <label>Description<input name="description" maxLength={300} /></label>
            <label>Membership rule<select name="match_mode" defaultValue="manual">
              <option value="manual">Manual membership</option><option value="tags">Match tag</option><option value="lifecycle_stage">Match lifecycle stage</option>
            </select></label>
            <label>Rule value<input name="match_value" maxLength={100} placeholder="vip or customer" /></label>
            <button className="primary-button" type="submit">Create segment</button>
          </form>
        </div></details>
      </div>

      <section className="surface-card">
        <div className="section-heading">
          <div><h2>Customer portfolio</h2><p className="muted">{customers.length} customer and prospect profiles with lifecycle status.</p></div>
        </div>
        <form method="get" action="/crm" className="catalogue-filter-form">
          <label>Search by customer name<input name="q" type="search" maxLength={80} defaultValue={searchTerm} placeholder="Search customers" /></label>
          <label>Lifecycle stage<select name="stage" defaultValue={stageFilter}>
            <option value="all">All stages</option><option value="lead">Lead</option><option value="prospect">Prospect</option><option value="customer">Customer</option><option value="vip">VIP</option><option value="at_risk">At risk</option><option value="inactive">Inactive</option>
          </select></label>
          <button className="secondary-button" type="submit">Filter customers</button>
          {searchTerm || stageFilter !== 'all' ? <a className="table-action" href="/crm">Clear</a> : null}
        </form>
        {customers.length ? (
          <div className="invitation-list">
            {customers.map((customer) => (
              <article className="invitation-row" key={customer.id}>
                <div className="invitation-details">
                  <strong>{customer.full_name || 'Unnamed customer'}</strong>
                  <small>{customer.email || 'No email'} · {customer.phone || 'No phone'}</small>
                  <small>{customer.lifecycle_stage.replaceAll('_',' ')} · {customer.source || 'Source not recorded'}</small>
                  <small>Tags: {customer.tags?.join(', ') || 'none'} · Last contact: {customer.last_contact_at ? new Date(customer.last_contact_at).toLocaleDateString() : 'not recorded'}</small>
                  <a className="table-action" href={'/crm?selected=' + encodeURIComponent(customer.id)}>View order history</a>
                </div>
                <details>
                  <summary>Update profile</summary>
                  <form action={updateCrmCustomerAction} className="stack-form">
                    <input type="hidden" name="customer_id" value={customer.id} />
                    <label>Name<input name="full_name" defaultValue={customer.full_name ?? ''} /></label>
                    <label>Email<input name="email" type="email" defaultValue={customer.email ?? ''} /></label>
                    <label>Phone<input name="phone" defaultValue={customer.phone ?? ''} /></label>
                    <label>Lifecycle<select name="lifecycle_stage" defaultValue={customer.lifecycle_stage}>
                      <option value="lead">Lead</option><option value="prospect">Prospect</option><option value="customer">Customer</option><option value="vip">VIP</option><option value="at_risk">At risk</option><option value="inactive">Inactive</option>
                    </select></label>
                    <label>Tags<input name="tags" defaultValue={customer.tags?.join(', ') ?? ''} /></label>
                    <button className="table-action" type="submit">Update customer</button>
                  </form>
                </details>
                <details>
                  <summary>Add activity or note</summary>
                  <form action={addCustomerActivityAction} className="stack-form">
                    <input type="hidden" name="customer_id" value={customer.id} />
                    <label>Activity type<select name="activity_type" defaultValue="note">
                      <option value="note">Note</option><option value="call">Call</option><option value="email">Email</option><option value="meeting">Meeting</option><option value="support">Support</option><option value="follow_up">Follow-up</option><option value="status_change">Status change</option>
                    </select></label>
                    <label>Subject<input name="subject" required maxLength={160} /></label>
                    <label>Details<textarea name="details" rows={3} maxLength={5000} /></label>
                    <button className="table-action" type="submit">Save activity</button>
                  </form>
                </details>
                {segments.filter((segment) => segment.match_mode === 'manual').length ? (
                  <form action={addCustomerToSegmentAction} className="inline-form">
                    <input type="hidden" name="customer_id" value={customer.id} />
                    <select name="segment_id" aria-label="Manual segment">
                      {segments.filter((segment) => segment.match_mode === 'manual').map((segment) => <option key={segment.id} value={segment.id}>{segment.name}</option>)}
                    </select>
                    <button className="table-action" type="submit">Add to segment</button>
                  </form>
                ) : null}
              </article>
            ))}
          </div>
        ) : <div className="empty-state"><strong>No CRM contacts yet</strong><p>Add a lead or customer to start the relationship history.</p></div>}
      </section>

      {selectedCustomer ? <section className="surface-card">
        <div className="section-heading">
          <div><h2>Order history · {selectedCustomerRecord?.full_name || selectedCustomerRecord?.email || 'Selected customer'}</h2><p className="muted">Orders linked to this customer in this workspace, including payment status and line counts.</p></div>
          <a className="table-action" href="/crm">Close history</a>
        </div>
        {historyResult.error ? <p className="notice-error">Order history could not be loaded for this customer.</p> : orderHistory.length ? (
          <div className="table-wrap"><table><thead><tr><th>Order</th><th>Placed</th><th>Order status</th><th>Payment</th><th>Items</th><th>Total</th></tr></thead>
            <tbody>{orderHistory.map((order) => <tr key={order.order_id}>
              <td><strong>{order.order_number}</strong></td><td>{new Date(order.created_at).toLocaleDateString()}</td>
              <td>{order.order_status.replaceAll('_',' ')}</td><td>{order.payment_status}</td><td>{order.item_count}</td>
              <td>{new Intl.NumberFormat('en-NG',{style:'currency',currency:order.currency,maximumFractionDigits:2}).format(order.total_minor/100)}</td>
            </tr>)}</tbody>
          </table></div>
        ) : <div className="empty-state"><strong>No orders linked to this customer</strong><p>New orders attached to this customer profile will appear here.</p></div>}
      </section> : null}

      <div className="content-columns">
        <section className="surface-card">
          <div className="section-heading"><div><h2>Relationship activity</h2><p className="muted">Latest notes, contacts and follow-ups recorded by the team.</p></div></div>
          {activities.length ? (
            <div className="invitation-list">
              {activities.map((activity) => (
                <article className="invitation-row" key={activity.id}>
                  <div className="invitation-details">
                    <strong>{activity.subject}</strong>
                    <small>{customerName(activity.customer_id)} · {activity.activity_type.replaceAll('_',' ')} · {new Date(activity.occurred_at).toLocaleString()}</small>
                    {activity.details ? <small>{activity.details}</small> : null}
                  </div>
                </article>
              ))}
            </div>
          ) : <div className="empty-state"><strong>No customer activities yet</strong><p>Notes and contact history will appear here.</p></div>}
        </section>

        <section className="surface-card">
          <div className="section-heading"><div><h2>Segments</h2><p className="muted">Customer groups available to the workspace.</p></div></div>
          {segments.length ? (
            <div className="invitation-list">
              {segments.map((segment) => (
                <article className="invitation-row" key={segment.id}>
                  <div className="invitation-details">
                    <strong>{segment.name}</strong>
                    <small>{segment.description || 'No description'} · {segment.match_mode.replaceAll('_',' ')}</small>
                    <small>{segment.match_value || 'Manual'} · {memberships.filter((member) => member.segment_id === segment.id).length} members</small>
                  </div>
                </article>
              ))}
            </div>
          ) : <div className="empty-state"><strong>No segments created</strong><p>Create a manual list or a tag/lifecycle rule.</p></div>}
        </section>
      </div>
    </>
  );
}
