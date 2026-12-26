'use client';

import { useState, type FormEvent } from 'react';

type Props = { currency: string };

export default function BusinessAssistant({ currency }: Props) {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError('');
    setAnswer('');
    try {
      const response = await fetch('/api/merchant/business-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ question: question.trim() })
      });
      const payload = await response.json() as { answer?: string; error?: string };
      if (!response.ok || typeof payload.answer !== 'string') {
        throw new Error(payload.error || 'The Business Assistant could not answer.');
      }
      setAnswer(payload.answer);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The Business Assistant could not answer.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="surface-card business-assistant" aria-labelledby="business-assistant-title">
      <div className="section-heading">
        <div>
          <p className="eyebrow">READ-ONLY AI ASSISTANT</p>
          <h2 id="business-assistant-title">Ask about your business</h2>
          <p className="muted">Ask about sales, product demand, stock, repeat customers or profitability. Answers use workspace aggregates and respect financial permissions.</p>
        </div>
      </div>
      <form onSubmit={ask} className="agent-prompt-form">
        <label htmlFor="business-assistant-question">What would you like to understand?</label>
        <textarea id="business-assistant-question" value={question} onChange={event => setQuestion(event.target.value)}
          maxLength={1500} rows={3} placeholder="Which products are most likely to run out, and what should I review first?" />
        <div className="agent-prompt-footer">
          <small>Currency: {currency}. The assistant cannot make changes or send messages.</small>
          <button className="primary-button" type="submit" disabled={loading || question.trim().length < 5}>
            {loading ? 'Reviewing business data…' : 'Ask Business Assistant'}
          </button>
        </div>
      </form>
      {error ? <p className="notice-error" role="alert">{error}</p> : null}
      {answer ? <div className="agent-response" role="status"><strong>Business Assistant</strong><p>{answer}</p></div> : null}
    </section>
  );
}
