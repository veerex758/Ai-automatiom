'use client';

import { useState, type FormEvent } from 'react';

type Endpoint = { id:string;label:string;url:string;event_types:string[];is_active:boolean;created_at:string };
type Delivery = { id:string;endpoint_id:string;event_key:string;event_type:string;status:string;attempt_count:number;next_attempt_at:string;last_http_status:number|null;last_error_code:string|null;delivered_at:string|null;created_at:string };
type Props = { initialEndpoints:Endpoint[];initialDeliveries:Delivery[];supportedEvents:string[];setupError:string };

export default function WebhookManager({initialEndpoints,initialDeliveries,supportedEvents,setupError}:Props) {
  const [endpoints,setEndpoints]=useState(initialEndpoints);
  const [deliveries,setDeliveries]=useState(initialDeliveries);
  const [label,setLabel]=useState('');
  const [url,setUrl]=useState('');
  const [events,setEvents]=useState<string[]>(['orders.created']);
  const [secret,setSecret]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(setupError);
  const [notice,setNotice]=useState('');

  async function createEndpoint(event:FormEvent<HTMLFormElement>) {
    event.preventDefault(); if(busy)return;
    setBusy(true);setError('');setNotice('');setSecret('');
    try {
      const response=await fetch('/api/merchant/webhook-endpoints',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',
        body:JSON.stringify({label,url,event_types:events})});
      const result=await response.json().catch(()=>({})) as {data?:Endpoint;secret?:string;error?:string;message?:string};
      if(!response.ok||!result.data||!result.secret){setError(result.error??'The endpoint could not be created.');return;}
      setEndpoints(current=>[result.data!,...current]);
      setSecret(result.secret);
      setNotice(result.message??'Copy the signing secret now.');
      setLabel('');setUrl('');
    } catch {setError('Commerce could not reach webhook management.');}
    finally {setBusy(false);}
  }

  async function endpointAction(id:string,action:'enable'|'disable') {
    if(busy)return;setBusy(true);setError('');setNotice('');
    try {
      const response=await fetch('/api/merchant/webhook-endpoints',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',
        body:JSON.stringify({id,action})});
      const result=await response.json().catch(()=>({})) as {data?:Endpoint;error?:string};
      if(!response.ok||!result.data){setError(result.error??'Endpoint state could not be updated.');return;}
      setEndpoints(current=>current.map(item=>item.id===id?result.data!:item));
      setNotice(action==='enable'?'Endpoint enabled.':'Endpoint disabled.');
    } catch {setError('Commerce could not reach webhook management.');}
    finally {setBusy(false);}
  }

  async function loadDeliveries(endpointId?:string) {
    const query=endpointId?'?endpoint_id='+encodeURIComponent(endpointId):'';
    const response=await fetch('/api/merchant/webhook-deliveries'+query,{cache:'no-store'});
    const result=await response.json().catch(()=>({})) as {data?:Delivery[];error?:string};
    if(!response.ok||!result.data){setError(result.error??'Delivery history could not be loaded.');return;}
    setDeliveries(result.data);
  }

  async function retryDelivery(id:string) {
    if(busy)return;setBusy(true);setError('');setNotice('');
    try {
      const response=await fetch('/api/merchant/webhook-deliveries',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify({id})});
      const result=await response.json().catch(()=>({})) as {data?:{id:string;status:string};error?:string};
      if(!response.ok||!result.data){setError(result.error??'Delivery could not be replayed.');return;}
      await loadDeliveries();
      setNotice('Dead-lettered delivery placed back into the queue.');
    } catch {setError('Commerce could not replay the delivery.');}
    finally {setBusy(false);}
  }

  function toggleEvent(value:string,checked:boolean) {
    setEvents(current=>checked?[...current,value]:current.filter(item=>item!==value));
  }

  return <div className="webhook-manager-layout">
    <section className="surface-card">
      <h2>Create endpoint</h2>
      <p className="muted">Use a public HTTPS endpoint you control. New endpoints start disabled until you save the signing secret securely.</p>
      <form className="stack-form" onSubmit={createEndpoint}>
        <label>Endpoint name<input value={label} onChange={event=>setLabel(event.target.value)} minLength={2} maxLength={80} required placeholder="Inventory synchronisation"/></label>
        <label>HTTPS destination<input type="url" value={url} onChange={event=>setUrl(event.target.value)} required maxLength={2048} placeholder="https://integrations.example.com/commerce"/></label>
        <fieldset className="store-builder-fieldset">
          <legend>Events to send</legend>
          {supportedEvents.map(value=><label className="store-builder-toggle" key={value}>
            <input type="checkbox" checked={events.includes(value)} onChange={event=>toggleEvent(value,event.target.checked)}/>
            <span><strong>{value}</strong></span>
          </label>)}
        </fieldset>
        <button className="primary-button" type="submit" disabled={busy||!label.trim()||!url.trim()||!events.length}>{busy?'Creating…':'Create webhook endpoint'}</button>
      </form>
      {secret?<div className="surface-card" aria-live="polite"><strong>Copy the signing secret now</strong><p className="muted">This is the only time Commerce displays it. Store it in your receiving service&apos;s secret manager.</p><code className="developer-key-secret">{secret}</code><button type="button" className="secondary-button" onClick={()=>{void navigator.clipboard?.writeText(secret);setNotice('Signing secret copied.');}}>Copy secret</button></div>:null}
      {error?<p className="notice-error" role="alert">{error}</p>:null}
      {notice?<p className="notice-success" role="status">{notice}</p>:null}
    </section>

    <section className="surface-card">
      <div className="section-heading"><div><h2>Webhook endpoints</h2><p className="muted">{endpoints.length} endpoints</p></div></div>
      {endpoints.length?endpoints.map(item=><article className="webhook-endpoint-card" key={item.id}>
        <div className="section-heading"><div><strong>{item.label}</strong><small>{item.url}</small></div><span className={'status-pill '+(item.is_active?'status-active':'status-disabled')}>{item.is_active?'Active':'Disabled'}</span></div>
        <small>{item.event_types.join(' · ')}</small>
        <button type="button" className="table-action" disabled={busy} onClick={()=>void endpointAction(item.id,item.is_active?'disable':'enable')}>{item.is_active?'Disable endpoint':'Enable endpoint'}</button>
        <button type="button" className="secondary-button" onClick={()=>void loadDeliveries(item.id)}>View deliveries</button>
      </article>):<div className="empty-state"><strong>No webhook endpoints</strong><p>Create an endpoint to receive Commerce order and catalogue events.</p></div>}
    </section>

    <section className="surface-card webhook-deliveries-panel">
      <div className="section-heading"><div><h2>Recent deliveries</h2><p className="muted">The durable delivery ledger retains retry and dead-letter status.</p></div><button className="table-action" type="button" onClick={()=>void loadDeliveries()}>Show all</button></div>
      {deliveries.length?<div className="table-wrap"><table><thead><tr><th>Event</th><th>Status</th><th>Attempts</th><th>Last HTTP</th><th>Created</th><th>Action</th></tr></thead><tbody>
        {deliveries.map(item=><tr key={item.id}><td><strong>{item.event_type}</strong><small>{item.event_key}</small></td><td><span className={'status-pill status-'+item.status}>{item.status.replaceAll('_',' ')}</span>{item.last_error_code?<small>{item.last_error_code}</small>:null}</td><td>{item.attempt_count}</td><td>{item.last_http_status??'—'}</td><td>{new Date(item.created_at).toLocaleString()}</td><td>{item.status==='dead_letter'?<button type="button" className="table-action" disabled={busy} onClick={()=>void retryDelivery(item.id)}>Replay</button>:'—'}</td></tr>)}
      </tbody></table></div>:<div className="empty-state"><strong>No deliveries yet</strong><p>Events are queued when a subscribed order or product changes. Enable an endpoint to receive them.</p></div>}
    </section>
  </div>;
}
