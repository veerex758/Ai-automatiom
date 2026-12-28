'use client';

import { useState } from 'react';

type Props={publicToken:string;storeName:string};

export default function CustomerReferralCode({publicToken,storeName}:Props){
  const [code,setCode]=useState('');
  const [message,setMessage]=useState('');
  const [loading,setLoading]=useState(false);
  async function createCode(){
    if(loading)return;
    setLoading(true);setMessage('');
    try{
      const response=await fetch('/api/growth/referral-codes',{
        method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',
        body:JSON.stringify({public_token:publicToken})
      });
      const result=await response.json().catch(()=>({})) as {ok?:boolean;code?:string;error?:string};
      if(!response.ok||result.ok!==true||typeof result.code!=='string'){
        setMessage(result.error??'Your referral code is not available yet.');
        return;
      }
      setCode(result.code);
      setMessage('Your referral code is ready. Share it with someone who has not ordered from this store.');
    }catch{
      setMessage('Referral code service is temporarily unavailable.');
    }finally{setLoading(false);}
  }
  async function copy(){
    const url=new URL('/r/'+encodeURIComponent(code),window.location.origin).toString();
    try{await navigator.clipboard.writeText(url);setMessage('Referral link copied.');}
    catch{setMessage('Select this link to copy it: '+url);}
  }
  async function share(){
    const url=new URL('/r/'+encodeURIComponent(code),window.location.origin).toString();
    if(!navigator.share)return copy();
    try{await navigator.share({title:'A store recommendation',text:'Shop at '+storeName+' using my referral code '+code,url});setMessage('Share sheet opened.');}
    catch(error){if(error instanceof Error&&error.name==='AbortError')return;setMessage('Sharing was not completed. Copy the link instead.');}
  }
  return <section className="guest-review-section">
    <p className="eyebrow">REFERRAL PROGRAMME</p>
    <h2>Recommend this store</h2>
    <p className="muted">After a delivered order, you can invite a new customer to shop at {storeName}. Any reward is subject to the store&apos;s programme, delivery and return checks.</p>
    {code?<div className="customer-referral-code">
      <strong>{code}</strong>
      <div className="marketing-share-actions">
        <button type="button" className="secondary-button" onClick={copy}>Copy referral link</button>
        <button type="button" className="primary-button" onClick={share}>Share referral</button>
      </div>
    </div>:<button type="button" className="primary-button" onClick={createCode} disabled={loading}>{loading?'Preparing your code…':'Create my referral code'}</button>}
    {message?<p role="status" aria-live="polite" className="fine-print">{message}</p>:null}
  </section>;
}
