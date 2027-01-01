'use client';
import { useEffect,useState } from 'react';

export default function MarketingConsent(){
  const [visible,setVisible]=useState(false);
  useEffect(()=>{
    try{setVisible(window.localStorage.getItem('commerce-analytics-consent')===null);}
    catch{setVisible(false);}
  },[]);
  function choose(value:'granted'|'denied'){
    try{window.localStorage.setItem('commerce-analytics-consent',value);}
    catch{/* Storage failure means analytics remains disabled. */}
    setVisible(false);
    window.dispatchEvent(new Event('commerce-analytics-consent-changed'));
  }
  if(!visible)return null;
  return <aside className="marketing-consent" aria-label="Analytics preferences">
    <div><strong>Help improve shopping</strong><p>Allow optional, privacy-limited analytics so merchants can understand store visits and campaign performance. Shopping and checkout work either way.</p><a href="/privacy">Privacy information</a></div>
    <div className="marketing-consent-actions">
      <button type="button" className="secondary-button" onClick={()=>choose('denied')}>Decline</button>
      <button type="button" className="primary-button" onClick={()=>choose('granted')}>Allow analytics</button>
    </div>
  </aside>;
}
