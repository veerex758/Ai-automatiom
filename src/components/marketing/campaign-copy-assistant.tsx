'use client';

import { useState } from 'react';

type Store={id:string;name:string};
type Product={id:string;title:string};
type Props={stores:Store[];products:Product[]};

export default function CampaignCopyAssistant({stores,products}:Props){
  const [storeId,setStoreId]=useState(stores[0]?.id??'');
  const [productId,setProductId]=useState('');
  const [channel,setChannel]=useState('whatsapp');
  const [goal,setGoal]=useState('');
  const [tone,setTone]=useState('friendly and professional');
  const [draft,setDraft]=useState('');
  const [error,setError]=useState('');
  const [loading,setLoading]=useState(false);
  async function generate(){
    if(loading||!storeId||goal.trim().length<5)return;
    setLoading(true);setError('');setDraft('');
    try{
      const response=await fetch('/api/growth/campaign-assist',{
        method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',
        body:JSON.stringify({store_id:storeId,product_id:productId||undefined,channel,goal,tone})
      });
      const result=await response.json().catch(()=>({})) as {draft?:string;error?:string};
      if(!response.ok||typeof result.draft!=='string')throw new Error(result.error||'Campaign copy could not be generated.');
      setDraft(result.draft);
    }catch(err){
      setError(err instanceof Error?err.message:'Campaign copy could not be generated.');
    }finally{setLoading(false);}
  }
  async function copy(){
    try{await navigator.clipboard.writeText(draft);setError('Copy text copied. Paste it into the campaign draft form below.');}
    catch{setError('Clipboard is unavailable. Select and copy the draft text.');}
  }
  return <section className="marketing-ai-assistant">
    <div><p className="eyebrow">AI CAMPAIGN ASSISTANT</p><h3>Prepare a campaign message</h3>
      <p className="muted">AI prepares copy from your campaign goal and optional product facts. It never sends or publishes.</p></div>
    <div className="marketing-form">
      <label>Store<select value={storeId} onChange={e=>setStoreId(e.target.value)}>{stores.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label>Product context (optional)<select value={productId} onChange={e=>setProductId(e.target.value)}><option value="">No product selected</option>{products.map(p=><option key={p.id} value={p.id}>{p.title}</option>)}</select></label>
      <label>Channel<select value={channel} onChange={e=>setChannel(e.target.value)}><option value="whatsapp">WhatsApp</option><option value="instagram">Instagram</option><option value="facebook">Facebook</option><option value="tiktok">TikTok</option><option value="creator">Creator</option><option value="email">Email</option><option value="offline">Offline</option></select></label>
      <label>Tone<input value={tone} onChange={e=>setTone(e.target.value.slice(0,60))} maxLength={60}/></label>
      <label className="marketing-form-wide">Campaign goal<textarea value={goal} onChange={e=>setGoal(e.target.value.slice(0,500))} rows={3} maxLength={500} placeholder="Example: introduce our new collection and invite customers to view the products."/></label>
      <button type="button" className="primary-button" disabled={loading||!storeId||goal.trim().length<5} onClick={generate}>{loading?'Preparing draft…':'Generate campaign copy'}</button>
    </div>
    {draft?<div className="marketing-ai-draft"><label htmlFor="marketing-ai-draft">AI-generated draft — review before use</label><textarea id="marketing-ai-draft" rows={7} value={draft} onChange={e=>setDraft(e.target.value)} maxLength={5000}/><button type="button" className="secondary-button" onClick={copy}>Copy draft text</button><p className="fine-print">This is draft copy only. Check prices, product claims and policies before saving or sharing.</p></div>:null}
    {error?<p role="status" aria-live="polite" className="fine-print">{error}</p>:null}
  </section>;
}
