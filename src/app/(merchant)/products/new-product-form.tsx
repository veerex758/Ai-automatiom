'use client';

import { useState } from 'react';
import { createProductAction } from '@/app/actions/merchant';

type LocationOption = { id: string; name: string };
type CategoryOption = { id: string; name: string; depth: number; is_active: boolean };
type Props = {
  currency: string;
  locations: LocationOption[];
  categories?: CategoryOption[];
};

type CatalogueDraft = {
  title: string;
  description: string;
  category: string | null;
  tags: string[];
};

export default function NewProductForm({ currency, locations, categories = [] }: Props) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('');
  const [tags, setTags] = useState('');
  const [sku, setSku] = useState('');
  const [price, setPrice] = useState('');
  const [cost, setCost] = useState('');
  const [initialStock, setInitialStock] = useState('0');
  const [shippingWeight, setShippingWeight] = useState('');
  const [locationId, setLocationId] = useState(locations[0]?.id ?? '');
  const [notes, setNotes] = useState('');
  const [draft, setDraft] = useState<CatalogueDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function generateCatalogueDraft() {
    if (title.trim().length < 2 || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    setDraft(null);
    try {
      const response = await fetch('/api/merchant/ai-assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({
          operation: 'catalogue',
          product_title: title.trim(),
          category,
          notes
        })
      });
      const result = await response.json().catch(() => ({})) as { draft?: CatalogueDraft; error?: string };
      if (!response.ok || !result.draft) {
        setError(result.error ?? 'The catalogue draft could not be generated.');
        return;
      }
      setDraft(result.draft);
    } catch {
      setError('The AI service could not be reached. No product has been created.');
    } finally {
      setBusy(false);
    }
  }

  function applyDraft() {
    if (!draft) return;
    setTitle(draft.title);
    setDescription(draft.description);
    setCategory(draft.category ?? '');
    setTags(draft.tags.join(', '));
    setDraft(null);
    setNotice('AI suggestions added to the editable product fields. Review them before saving.');
  }

  return (
    <form action={createProductAction} className="stack-form">
      <label>Product name<input name="title" value={title} onChange={(event) => setTitle(event.target.value)} required maxLength={200} placeholder="e.g. Everyday trainers" /></label>

      <section className="catalogue-ai-panel">
        <div><strong>AI catalogue assistant</strong><small>Generate a draft description, category and tags from details you provide.</small></div>
        <label>Product facts for the AI (materials, use, size, features you can verify)
          <textarea value={notes} onChange={(event) => setNotes(event.target.value)} rows={3} maxLength={1000} placeholder="Only enter details you know to be accurate." />
        </label>
        <button type="button" className="secondary-button" onClick={generateCatalogueDraft} disabled={busy || title.trim().length < 2}>
          {busy ? 'Preparing catalogue draft…' : '✦ Generate catalogue content'}
        </button>
        {error ? <p className="notice-error" role="alert">{error}</p> : null}
        {notice ? <p className="notice-success" role="status">{notice}</p> : null}
        {draft ? <div className="catalogue-ai-draft">
          <strong>Review AI suggestions</strong>
          <label>Suggested name<input value={draft.title} readOnly /></label>
          <label>Suggested description<textarea value={draft.description} rows={4} readOnly /></label>
          <p><b>Category:</b> {draft.category || 'No category suggested'}</p>
          <p><b>Tags:</b> {draft.tags.length ? draft.tags.join(', ') : 'No tags suggested'}</p>
          <small>Check that every statement is accurate for the actual product. Nothing is saved until you submit this product form.</small>
          <button type="button" className="primary-button" onClick={applyDraft}>Use suggestions in product form</button>
          <button type="button" className="table-action" onClick={() => setDraft(null)}>Discard suggestions</button>
        </div> : null}
      </section>

      <label>Description<textarea name="description" value={description} onChange={(event) => setDescription(event.target.value)} rows={3} maxLength={5000} placeholder="What should customers know?" /></label>
      {categories.length ? <label>Category<select name="category_id" defaultValue=""><option value="">No structured category</option>{categories.filter((item) => item.is_active).map((item) => <option key={item.id} value={item.id}>{'— '.repeat(item.depth)}{item.name}</option>)}</select><small>Manage category levels from Categories & collections.</small></label> : <label>Category<input name="category" value={category} onChange={(event) => setCategory(event.target.value)} maxLength={80} placeholder="e.g. Home & Living" /></label>}
      <label>Tags (comma-separated)<input name="tags" value={tags} onChange={(event) => setTags(event.target.value)} maxLength={1000} placeholder="e.g. new arrival, sale, handmade" /></label>
      <label>SKU<input name="sku" value={sku} onChange={(event) => setSku(event.target.value)} maxLength={80} placeholder="Optional stock code" /></label>
      <div className="form-row">
        <label>Price ({currency})<input name="price" value={price} onChange={(event) => setPrice(event.target.value)} inputMode="decimal" required placeholder="e.g. 12500.00" /></label>
        <label>Unit cost ({currency})<input name="cost" value={cost} onChange={(event) => setCost(event.target.value)} inputMode="decimal" required placeholder="What the business pays per unit" /><small>Used to calculate cost of goods sold and gross profit. Enter zero only when there is genuinely no acquisition cost.</small></label>
        <label>Opening stock<input name="initial_stock" value={initialStock} onChange={(event) => setInitialStock(event.target.value)} type="number" min="0" step="1" required /></label>
      </div>
      <label>Shipping weight (kg)<input name="shipping_weight_kg" value={shippingWeight} onChange={(event) => setShippingWeight(event.target.value)} type="number" min="0.001" max="1000" step="0.001" placeholder="e.g. 0.75" /><small>Required for live courier rates. Use the packed item weight.</small></label>
      <label>Stock location<select name="location_id" value={locationId} onChange={(event) => setLocationId(event.target.value)} required>
        {locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
      </select></label>
      <button className="primary-button" type="submit">Save product</button>
    </form>
  );
}
