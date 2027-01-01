'use client';
import { useState } from 'react';

export default function CampaignScheduleField(){
  const [localValue,setLocalValue]=useState('');
  const [utcValue,setUtcValue]=useState('');
  function update(value:string){
    setLocalValue(value);
    const date=value?new Date(value):null;
    setUtcValue(date&&!Number.isNaN(date.getTime())?date.toISOString():'');
  }
  return <label>Planned share time (optional; saved in UTC)
    <input type="datetime-local" value={localValue} onChange={event=>update(event.target.value)}/>
    <input type="hidden" name="scheduled_at_utc" value={utcValue}/>
  </label>;
}
