'use client';
import { useState } from 'react';
type Props = { url: string; title: string; description?: string };
export default function ShareActions({ url, title, description }: Props) {
  const [message, setMessage] = useState('');
  const shareText = [title, description, url].filter(Boolean).join('\n');
  async function copyLink() {
    try { await navigator.clipboard.writeText(url); setMessage('Link copied.'); }
    catch { setMessage('Copy is unavailable in this browser. Select the link to copy it.'); }
  }
  async function share() {
    if (!navigator.share) return copyLink();
    try { await navigator.share({ title, text: description || title, url }); setMessage('Share sheet opened.'); }
    catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return;
      setMessage('Sharing was not completed. You can copy the link instead.');
    }
  }
  return (
    <div className="marketing-share-actions">
      <button type="button" className="secondary-button" onClick={share}>Share</button>
      <button type="button" className="secondary-button" onClick={copyLink}>Copy link</button>
      <a className="secondary-button" href={'https://wa.me/?text=' + encodeURIComponent(shareText)} target="_blank" rel="noreferrer">WhatsApp</a>
      {message ? <small role="status" aria-live="polite">{message}</small> : null}
    </div>
  );
}
