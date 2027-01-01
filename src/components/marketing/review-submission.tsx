'use client';
import { useState, type FormEvent } from 'react';

type Candidate = { order_item_id: string; product_title: string; review_submitted: boolean };
type Props = { publicToken: string; candidates: Candidate[] };

export default function ReviewSubmission({ publicToken,candidates }: Props) {
  const [submitted,setSubmitted] = useState<string[]>([]);
  const [busy,setBusy] = useState('');
  const [message,setMessage] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>, item: Candidate) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(item.order_item_id);
    setMessage('');
    try {
      const response = await fetch('/api/storefront/reviews', {
        method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',
        body:JSON.stringify({
          public_token:publicToken,
          order_item_id:item.order_item_id,
          rating:Number(form.get('rating')),
          title:String(form.get('title') ?? ''),
          body:String(form.get('body') ?? '')
        })
      });
      const result = await response.json().catch(()=>({}));
      if (!response.ok || result.ok !== true) {
        setMessage(result.error || 'Your review could not be submitted.');
        return;
      }
      setSubmitted((current)=>[...current,item.order_item_id]);
      setMessage('Thank you. Your review is saved and will appear after merchant moderation.');
    } catch {
      setMessage('Review submission is temporarily unavailable. Please retry.');
    } finally {
      setBusy('');
    }
  }

  const available = candidates.filter((item)=>!item.review_submitted && !submitted.includes(item.order_item_id));
  if (!available.length) return candidates.length ? <p className="form-success">Review already submitted for this order.</p> : null;

  return (
    <section className="guest-review-section">
      <h2>Share your experience</h2>
      <p className="muted">Reviews are accepted only for paid, delivered orders and are checked by the merchant before publication.</p>
      {available.map((item)=>(
        <form className="guest-review-form" key={item.order_item_id} onSubmit={(event)=>submit(event,item)}>
          <h3>{item.product_title}</h3>
          <label>Rating
            <select name="rating" required defaultValue="5">
              <option value="5">5 — Excellent</option><option value="4">4 — Good</option>
              <option value="3">3 — Average</option><option value="2">2 — Poor</option><option value="1">1 — Very poor</option>
            </select>
          </label>
          <label>Review title (optional)<input name="title" maxLength={100} /></label>
          <label>Your review<textarea name="body" required minLength={5} maxLength={2000} rows={4} /></label>
          <button type="submit" className="primary-button" disabled={busy===item.order_item_id}>
            {busy===item.order_item_id ? 'Submitting…':'Submit review'}
          </button>
        </form>
      ))}
      {message ? <p role="status" aria-live="polite">{message}</p> : null}
    </section>
  );
}
