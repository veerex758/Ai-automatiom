'use client';

import { useEffect,useState } from 'react';

type Props={
  workspaceSlug:string;
  storeSlug:string;
  eventType:'store_view'|'product_view';
  productSlug?:string;
};

export default function MarketingEventTracker({workspaceSlug,storeSlug,eventType,productSlug}:Props){
  const [consented,setConsented]=useState(false);

  useEffect(()=>{
    const readConsent=()=>{
      try{
        const allowed=window.localStorage.getItem('commerce-analytics-consent')==='granted';
        setConsented(allowed);
        if(!allowed)window.sessionStorage.removeItem(`commerce-ref:${workspaceSlug}:${storeSlug}`);
      }catch{setConsented(false);}
    };
    readConsent();
    window.addEventListener('commerce-analytics-consent-changed',readConsent);
    return ()=>window.removeEventListener('commerce-analytics-consent-changed',readConsent);
  },[workspaceSlug,storeSlug]);

  useEffect(()=>{
    if(!consented)return;
    let visitorId:string;
    try{
      const key='commerce-marketing-session';
      visitorId=window.sessionStorage.getItem(key)||crypto.randomUUID();
      window.sessionStorage.setItem(key,visitorId);
    }catch{return;}
    let shareToken:string|undefined;
    try{
      const params=new URLSearchParams(window.location.search);
      shareToken=params.get('commerce_ref')||undefined;
      if(shareToken&&/^[a-f0-9]{48}$/.test(shareToken)){
        window.sessionStorage.setItem(`commerce-ref:${workspaceSlug}:${storeSlug}`,shareToken);
      }
    }catch{
      // Analytics must not interrupt a customer visit.
    }
    const baseEvent={
      workspace_slug:workspaceSlug,store_slug:storeSlug,visitor_id:visitorId,
      ...(productSlug?{product_slug:productSlug}:{}),
      ...(shareToken?{share_token:shareToken}:{})
    };
    if(shareToken){
      void fetch('/api/growth/events',{
        method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',keepalive:true,
        body:JSON.stringify({...baseEvent,event_type:'share_link_clicked'})
      }).catch(()=>undefined);
    }
    void fetch('/api/growth/events',{
      method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',keepalive:true,
      body:JSON.stringify({...baseEvent,event_type:eventType})
    }).catch(()=>undefined);
  },[consented,workspaceSlug,storeSlug,eventType,productSlug]);

  return null;
}
