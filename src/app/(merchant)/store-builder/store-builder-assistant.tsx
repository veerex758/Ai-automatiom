'use client';

import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import type { StorefrontTheme } from '@/lib/storefront-theme';

type AssistantMessage = { role: 'merchant' | 'assistant'; content: string };
type CatalogueSuggestion = {
  title: string;
  description: string;
  category: string | null;
  tags: string[];
  imageIndex?: number;
  merchantChecks: string[];
};
type EditableProductReviewField = 'title' | 'variantTitle' | 'description' | 'category' | 'tags' | 'price' | 'cost' | 'sku' | 'initialStock' | 'locationId' | 'imageIndex';
type ProductReview = {
  title: string;
  variantTitle: string;
  description: string;
  category: string;
  tags: string;
  price: string;
  cost: string;
  sku: string;
  initialStock: string;
  locationId: string;
  imageIndex: string;
  merchantChecks: string[];
  confirmedChecks: string[];
  busy?: boolean;
  saved?: boolean;
  error?: string;
};
export type StoreBuilderPreviewProduct = {
  id: string;
  status: 'draft';
  title: string;
  description: string;
  category: string | null;
  tags: string[];
  imageUrl: string | null;
  variants: Array<{
    id: string;
    title: string;
    price: string;
    optionValues: Record<string, string>;
  }>;
};
type AssistantResult = {
  conversationId: string;
  message: string;
  businessProfile: { industry: string; targetCustomers: string; brandVoice: string; valueProposition?: string };
  draftTheme: StorefrontTheme;
  catalogueSuggestions: CatalogueSuggestion[];
  setupChecklist: string[];
  actionsExecuted: 0;
  publicationChanged: false;
  analyzedImageCount?: number;
};
type Props = {
  storeId: string;
  storeName: string;
  workspaceName: string;
  currentTheme: StorefrontTheme;
  currency: string;
  inventoryLocations: Array<{ id: string; name: string }>;
  onApply: (theme: StorefrontTheme) => void;
  onProductConfirmed: (product: StoreBuilderPreviewProduct) => void;
};

const WELCOME_MESSAGE = 'Describe your business and the store you want. Upload product photos and I will prepare a private storefront design plus product drafts for you to review. I will ask you to confirm any missing commercial information before saving a product.';
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

export default function StoreBuilderAssistant({
  storeId,
  storeName,
  workspaceName,
  currentTheme,
  currency,
  inventoryLocations,
  onApply,
  onProductConfirmed
}: Props) {
  const [messages, setMessages] = useState<AssistantMessage[]>([{ role: 'assistant', content: WELCOME_MESSAGE }]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState('');
  const [message, setMessage] = useState('');
  const [photos, setPhotos] = useState<File[]>([]);
  const [photoUrls, setPhotoUrls] = useState<string[]>([]);
  const [result, setResult] = useState<AssistantResult | null>(null);
  const [productReviews, setProductReviews] = useState<ProductReview[]>([]);
  const [applied, setApplied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => () => photoUrls.forEach((url) => URL.revokeObjectURL(url)), [photoUrls]);

  useEffect(() => {
    const controller = new AbortController();
    async function restoreConversation() {
      setHistoryLoading(true);
      setHistoryError('');
      try {
        const response = await fetch(
          '/api/merchant/store-builder/assistant?store_id=' + encodeURIComponent(storeId),
          { method: 'GET', cache: 'no-store', signal: controller.signal }
        );
        const payload = await response.json().catch(() => ({})) as {
          conversationId?: unknown;
          messages?: unknown;
          error?: string;
        };
        if (!response.ok || !Array.isArray(payload.messages)) {
          throw new Error(payload.error ?? 'Saved Store Builder history could not be restored.');
        }
        if (typeof payload.conversationId === 'string') setConversationId(payload.conversationId);
        const restored = payload.messages.flatMap((entry): AssistantMessage[] => {
          if (!entry || typeof entry !== 'object') return [];
          const item = entry as { role?: unknown; content?: unknown };
          if ((item.role !== 'merchant' && item.role !== 'assistant')
            || typeof item.content !== 'string' || !item.content.trim()) return [];
          return [{ role: item.role, content: item.content }];
        });
        if (restored.length) setMessages([{ role: 'assistant', content: WELCOME_MESSAGE }, ...restored.slice(-20)]);
      } catch (restoreError) {
        if (!controller.signal.aborted) {
          setHistoryError(restoreError instanceof Error
            ? restoreError.message
            : 'Saved Store Builder history could not be restored.');
        }
      } finally {
        if (!controller.signal.aborted) setHistoryLoading(false);
      }
    }
    void restoreConversation();
    return () => controller.abort();
  }, [storeId]);

  function selectPhotos(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (selected.length > 3) {
      setError('Choose no more than three product photos at a time.');
      return;
    }
    if (selected.some((file) => !['image/jpeg', 'image/png', 'image/webp'].includes(file.type))) {
      setError('Use JPEG, PNG or WebP product photos.');
      return;
    }
    if (selected.reduce((total, file) => total + file.size, 0) > MAX_IMAGE_BYTES) {
      setError('The combined size of your product photos must not exceed 4 MB.');
      return;
    }
    setPhotos(selected);
    setPhotoUrls(selected.map((file) => URL.createObjectURL(file)));
    setError('');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const prompt = message.trim();
    if (prompt.length < 5 || prompt.length > 1500 || busy || historyLoading || historyError) return;
    setBusy(true);
    setError('');
    setNotice('');
    setMessages((current) => [...current, { role: 'merchant' as const, content: prompt }].slice(-20));
    setMessage('');
    try {
      let requestBody: BodyInit;
      const headers: HeadersInit = {};
      if (photos.length) {
        const form = new FormData();
        form.set('store_id', storeId);
        form.set('message', prompt);
        form.set('base_theme', JSON.stringify(applied ? currentTheme : result?.draftTheme ?? currentTheme));
        if (result?.businessProfile) form.set('business_profile', JSON.stringify(result.businessProfile));
        if (conversationId) form.set('conversation_id', conversationId);
        photos.forEach((photo) => form.append('images', photo));
        requestBody = form;
      } else {
        headers['Content-Type'] = 'application/json';
        requestBody = JSON.stringify({
          store_id: storeId,
          message: prompt,
          ...(conversationId ? { conversation_id: conversationId } : {}),
          business_profile: result?.businessProfile,
          base_theme: applied ? currentTheme : result?.draftTheme ?? currentTheme
        });
      }
      const response = await fetch('/api/merchant/store-builder/assistant', {
        method: 'POST',
        headers,
        cache: 'no-store',
        body: requestBody
      });
      const payload = await response.json().catch(() => ({})) as Partial<AssistantResult> & { error?: string };
      if (!response.ok || typeof payload.conversationId !== 'string' || !payload.draftTheme || !payload.message || !payload.businessProfile
        || !Array.isArray(payload.catalogueSuggestions) || !Array.isArray(payload.setupChecklist)
        || payload.publicationChanged !== false || payload.actionsExecuted !== 0) {
        setError(payload.error ?? 'The assistant could not prepare a valid storefront draft. Your current design is unchanged.');
        return;
      }
      const next = payload as AssistantResult;
      setConversationId(next.conversationId);
      setResult(next);
      setProductReviews(next.catalogueSuggestions.map((item) => ({
        title: item.title,
        variantTitle: 'Default',
        description: item.description,
        category: item.category ?? '',
        tags: item.tags.join(', '),
        price: '',
        cost: '',
        sku: '',
        initialStock: '',
        locationId: '',
        imageIndex: typeof item.imageIndex === 'number' ? String(item.imageIndex) : '',
        merchantChecks: item.merchantChecks,
        confirmedChecks: []
      })));
      setApplied(false);
      setMessages((current) => [...current, { role: 'assistant' as const, content: next.message }].slice(-20));
    } catch {
      setError('The Store Builder assistant could not be reached. Your current design is unchanged.');
    } finally {
      setBusy(false);
    }
  }

  function applyDraft() {
    if (!result) return;
    onApply(result.draftTheme);
    setApplied(true);
    setNotice('Applied to the Store Builder editor. Confirm the editor save status to verify the private draft autosaved. The live storefront remains unchanged until you publish it separately.');
  }

  function updateProductReview(index: number, field: EditableProductReviewField, value: string) {
    setProductReviews((current) => current.map((item, itemIndex) =>
      itemIndex === index ? { ...item, [field]: value, error: undefined } : item
    ));
  }

  function toggleProductReviewCheck(index: number, check: string, checked: boolean) {
    setProductReviews((current) => current.map((item, itemIndex) => itemIndex !== index ? item : {
      ...item,
      confirmedChecks: checked
        ? [...new Set([...item.confirmedChecks, check])]
        : item.confirmedChecks.filter((entry) => entry !== check),
      error: undefined
    }));
  }

  async function confirmProductDraft(index: number) {
    const review = productReviews[index];
    if (!review || review.busy || review.saved) return;
    if (review.confirmedChecks.length !== review.merchantChecks.length) {
      setProductReviews((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, error: 'Confirm each product detail that you have personally verified before saving this private draft.' } : item));
      return;
    }
    if (!review.price.trim() || !review.cost.trim() || !review.initialStock.trim() || !review.locationId) {
      setProductReviews((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, error: 'Enter the selling price, unit cost, opening stock and stock location before saving this draft.' } : item));
      return;
    }
    if (!/^(0|[1-9]\d*)(\.\d{1,2})?$/.test(review.price.trim())
      || !/^(0|[1-9]\d*)(\.\d{1,2})?$/.test(review.cost.trim())
      || !/^(0|[1-9]\d*)$/.test(review.initialStock.trim())) {
      setProductReviews((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, error: 'Check the price, unit cost and opening stock values.' } : item));
      return;
    }
    setProductReviews((current) => current.map((item, itemIndex) =>
      itemIndex === index ? { ...item, busy: true, error: undefined } : item
    ));
    try {
      const form = new FormData();
      form.set('store_id', storeId);
      form.set('title', review.title);
      form.set('variant_title', review.variantTitle);
      form.set('description', review.description);
      form.set('category', review.category);
      form.set('tags', review.tags);
      form.set('sku', review.sku);
      form.set('price', review.price);
      form.set('cost', review.cost);
      form.set('initial_stock', review.initialStock);
      form.set('location_id', review.locationId);
      const imageIndex = review.imageIndex === '' ? -1 : Number(review.imageIndex);
      if (Number.isInteger(imageIndex) && imageIndex >= 0 && photos[imageIndex]) {
        form.set('image', photos[imageIndex]);
      }
      const response = await fetch('/api/merchant/store-builder/product-drafts', {
        method: 'POST',
        cache: 'no-store',
        body: form
      });
      const payload = await response.json().catch(() => ({})) as {
        product?: StoreBuilderPreviewProduct;
        error?: string;
        message?: string;
      };
      if (!response.ok || !payload.product || payload.product.status !== 'draft') {
        throw new Error(payload.error ?? 'The private product draft could not be created.');
      }
      onProductConfirmed(payload.product);
      setProductReviews((current) => current.map((item, itemIndex) =>
        itemIndex === index ? { ...item, busy: false, saved: true } : item
      ));
      setNotice('Product draft saved privately and added to the storefront preview. It is not an active listing.');
    } catch (saveError) {
      const message = saveError instanceof Error ? saveError.message : 'The product draft could not be saved.';
      setProductReviews((current) => current.map((item, itemIndex) =>
        itemIndex === index ? { ...item, busy: false, error: message } : item
      ));
    }
  }

  return (
    <section className="surface-card store-builder-ai" aria-labelledby="store-builder-assistant-title">
      <div className="section-heading">
        <div>
          <p className="eyebrow">CONVERSATIONAL STORE BUILDER</p>
          <h2 id="store-builder-assistant-title">Build your store with AI</h2>
          <p className="muted">Describe the business, upload product photos and receive a complete private storefront draft with reviewable product proposals.</p>
        </div>
        <span className="status-pill status-draft">Private draft only</span>
      </div>

      <div className="store-builder-assistant-context">
        <strong>{storeName}</strong>
        <span>{workspaceName}</span>
        <span>AI proposals are validated against Commerce&apos;s supported theme, page and product schemas.</span>
      </div>

      {historyLoading ? <p className="muted" role="status">Restoring your saved conversation…</p> : null}
      {historyError ? <p className="notice-error" role="alert">{historyError} Refresh the page before continuing so an older conversation is not overwritten.</p> : null}
      <div className="store-builder-assistant-thread" aria-live="polite" aria-label="Store Builder conversation">
        {messages.map((entry, index) => (
          <article className={'store-builder-assistant-message is-' + entry.role} key={entry.role + '-' + index}>
            <strong>{entry.role === 'merchant' ? 'You' : 'Commerce AI'}</strong>
            <p>{entry.content}</p>
          </article>
        ))}
      </div>

      <form onSubmit={submit} className="store-builder-assistant-form">
        <label className="store-builder-label" htmlFor="store-builder-assistant-prompt">What should I build or change?</label>
        <textarea
          id="store-builder-assistant-prompt"
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          maxLength={1500}
          rows={4}
          minLength={5}
          placeholder="Example: Build a premium Nigerian skincare store for students and young professionals. Use warm neutral colours, write all five information pages and prepare product drafts from my uploaded photos. Do not invent ingredients, prices, stock or delivery promises."
        />
        <label className="store-builder-label" htmlFor="store-builder-product-photos">Product photos (up to 3, combined size up to 4 MB)
          <input
            id="store-builder-product-photos"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            onChange={selectPhotos}
            disabled={busy}
          />
        </label>
        {photos.length ? <div className="store-builder-ai-photo-list" aria-label="Selected product photos">
          {photos.map((photo, index) => (
            <article key={photo.name + '-' + index}>
              <img src={photoUrls[index]} alt={'Selected product photo ' + (index + 1)} />
              <span><strong>Photo {index + 1}</strong><small>{photo.name}</small></span>
            </article>
          ))}
          <button type="button" className="table-action" onClick={() => { setPhotoUrls([]); setPhotos([]); }}>Remove photos</button>
        </div> : null}
        <div className="store-builder-assistant-actions">
          <span className="muted">{message.trim().length}/1,500 characters · {photos.length} photos selected</span>
          <button className="primary-button" type="submit" disabled={busy || historyLoading || Boolean(historyError) || message.trim().length < 5}>
            {busy ? 'Preparing storefront…' : 'Build my store'}
          </button>
        </div>
      </form>

      {error ? <p className="notice-error" role="alert">{error}</p> : null}
      {result ? (
        <div className="store-builder-assistant-result">
          <div className="section-heading">
            <div><h3>Your proposed store direction</h3><p className="muted">Review the plan before applying it to the editor.</p></div>
          </div>
          <dl className="store-builder-assistant-profile">
            <div><dt>Industry</dt><dd>{result.businessProfile.industry}</dd></div>
            <div><dt>Target customers</dt><dd>{result.businessProfile.targetCustomers}</dd></div>
            <div><dt>Brand voice</dt><dd>{result.businessProfile.brandVoice}</dd></div>
            {result.businessProfile.valueProposition ? <div><dt>Positioning</dt><dd>{result.businessProfile.valueProposition}</dd></div> : null}
          </dl>
          <div className="store-builder-assistant-preview">
            <div><small>HOMEPAGE</small><h3>{result.draftTheme.heroTitle}</h3><p>{result.draftTheme.heroSubtitle}</p></div>
            <div><strong>{result.draftTheme.preset} theme · {result.draftTheme.accent} accent</strong><span>{result.draftTheme.sections.filter((section) => section.enabled).length} enabled homepage sections</span></div>
          </div>
          <div className="store-builder-assistant-pages">
            <strong>Five information pages prepared</strong>
            {result.draftTheme.pages.filter((page) => ['about', 'contact', 'faq', 'shipping', 'returns'].includes(page.slug)).map((page) => (
              <article key={page.slug}>
                <b>{page.title}</b>
                <p>{page.body}</p>
                {page.blocks.length ? <small>{page.blocks.length} supporting content blocks</small> : null}
              </article>
            ))}
            <small>Review contact details, delivery terms and returns conditions before publishing.</small>
          </div>
          {result.catalogueSuggestions.length ? (
            <div className="store-builder-assistant-catalogue">
              <div>
                <strong>Product drafts for review</strong>
                <p>Nothing is created until you confirm the details below. AI does not guess prices, costs, SKUs, variants or opening stock.</p>
              </div>
              {result.catalogueSuggestions.map((item, index) => {
                const review = productReviews[index];
                if (!review) return null;
                const selectedImageIndex = review.imageIndex === '' ? -1 : Number(review.imageIndex);
                return <article className="store-builder-product-review" key={index}>
                  {review.merchantChecks.length ? <fieldset className="store-builder-product-review-checks">
                    <legend>Confirm product details</legend>
                    {review.merchantChecks.map((check, checkIndex) => <label key={checkIndex}>
                      <input type="checkbox" checked={review.confirmedChecks.includes(check)} disabled={review.saved || review.busy}
                        onChange={(event) => toggleProductReviewCheck(index, check, event.target.checked)} />
                      <span>{check}</span>
                    </label>)}
                  </fieldset> : null}
                  <div className="store-builder-product-review-heading">
                    {selectedImageIndex >= 0 && photoUrls[selectedImageIndex]
                      ? <img src={photoUrls[selectedImageIndex]} alt={'Photo for ' + review.title} />
                      : null}
                    <div><b>Product proposal {index + 1}</b><small>{review.saved ? 'Saved as private draft' : 'Not created yet'}</small></div>
                  </div>
                  <label>Product name<input value={review.title} maxLength={200} onChange={(event) => updateProductReview(index, 'title', event.target.value)} disabled={review.saved || review.busy} /></label>
                  <label>Primary variant name<input value={review.variantTitle} maxLength={120} onChange={(event) => updateProductReview(index, 'variantTitle', event.target.value)} placeholder="For example: 250 ml or Medium" disabled={review.saved || review.busy} /></label>
                  <label>Product description<textarea value={review.description} rows={4} maxLength={5000} onChange={(event) => updateProductReview(index, 'description', event.target.value)} disabled={review.saved || review.busy} /></label>
                  <div className="form-row">
                    <label>Category (optional)<input value={review.category} maxLength={80} onChange={(event) => updateProductReview(index, 'category', event.target.value)} disabled={review.saved || review.busy} /></label>
                    <label>Tags (optional)<input value={review.tags} maxLength={1000} onChange={(event) => updateProductReview(index, 'tags', event.target.value)} disabled={review.saved || review.busy} /></label>
                  </div>
                  <label>Product photo
                    <select value={review.imageIndex} onChange={(event) => updateProductReview(index, 'imageIndex', event.target.value)} disabled={review.saved || review.busy}>
                      <option value="">No product photo</option>
                      {photos.map((photo, photoIndex) => <option key={photoIndex} value={String(photoIndex)}>Photo {photoIndex + 1} — {photo.name}</option>)}
                    </select>
                  </label>
                  <div className="form-row">
                    <label>Selling price ({currency})<input value={review.price} onChange={(event) => updateProductReview(index, 'price', event.target.value)} inputMode="decimal" placeholder="Enter confirmed price" required disabled={review.saved || review.busy} /></label>
                    <label>Unit cost ({currency})<input value={review.cost} onChange={(event) => updateProductReview(index, 'cost', event.target.value)} inputMode="decimal" placeholder="Enter confirmed unit cost" required disabled={review.saved || review.busy} /></label>
                    <label>Opening stock<input type="number" min="0" step="1" value={review.initialStock} onChange={(event) => updateProductReview(index, 'initialStock', event.target.value)} placeholder="Enter quantity" required disabled={review.saved || review.busy} /></label>
                  </div>
                  <div className="form-row">
                    <label>SKU (optional)<input value={review.sku} maxLength={80} onChange={(event) => updateProductReview(index, 'sku', event.target.value)} placeholder="Only enter a verified SKU" disabled={review.saved || review.busy} /></label>
                    <label>Opening stock location<select value={review.locationId} onChange={(event) => updateProductReview(index, 'locationId', event.target.value)} required disabled={review.saved || review.busy}>
                      <option value="">Choose a stock location</option>
                      {inventoryLocations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
                    </select></label>
                  </div>
                  <p className="store-builder-help">This saves the named primary variant. Add additional verified sizes, colours or other variants from Products after reviewing this draft.</p>
                  {review.error ? <p className="notice-error" role="alert">{review.error}</p> : null}
                  <button type="button" className="primary-button" onClick={() => void confirmProductDraft(index)} disabled={review.saved || review.busy}>
                    {review.saved ? 'Product draft saved' : review.busy ? 'Saving private draft…' : 'Confirm and save private draft'}
                  </button>
                </article>;
              })}
            </div>
          ) : null}
          <div className="store-builder-assistant-checklist">
            <strong>Before launch</strong>
            <ul>{result.setupChecklist.map((item, index) => <li key={index}>{item}</li>)}</ul>
          </div>
          <div className="store-builder-ai-actions">
            <button type="button" className="primary-button" onClick={applyDraft} disabled={applied}>Apply design to editor</button>
            <span className="muted">Applies homepage and information-page content to a private editor draft only. It cannot publish your store or change existing payment and delivery settings.</span>
          </div>
          {notice ? <p className="notice-success" role="status">{notice}</p> : null}
        </div>
      ) : null}
    </section>
  );
}
