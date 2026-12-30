'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import type { StorefrontTheme } from '@/lib/storefront-theme';

type AssistantMessage = { role: 'merchant' | 'assistant'; content: string };
type CatalogueSuggestion = {
  title: string;
  description: string;
  category: string | null;
  tags: string[];
  sourceImageAssetIds: string[];
  sourceTextEvidence: string | null;
  merchantChecks: string[];
  confirmationRequired: true;
};
type UploadedAiImage = {
  assetId: string;
  fileName: string;
  contentType: string;
  extension: string;
  sizeBytes: number;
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
};

type Props = {
  storeId: string;
  storeName: string;
  workspaceName: string;
  currentTheme: StorefrontTheme;
  onApply: (theme: StorefrontTheme) => void;
};

const WELCOME_MESSAGE = 'Tell me what kind of business you are building and how you want your store to look. I will prepare a complete private storefront draft, suggest catalogue copy and list the setup checks that still need your decision.';

export default function StoreBuilderAssistant({
  storeId,
  storeName,
  workspaceName,
  currentTheme,
  onApply
}: Props) {
  const [messages, setMessages] = useState<AssistantMessage[]>([{ role: 'assistant', content: WELCOME_MESSAGE }]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState('');
  const [message, setMessage] = useState('');
  const [result, setResult] = useState<AssistantResult | null>(null);
  const [applied, setApplied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [uploadedImages, setUploadedImages] = useState<UploadedAiImage[]>([]);
  const [uploadingImages, setUploadingImages] = useState(false);
  const [imageUploadError, setImageUploadError] = useState('');
  const [notice, setNotice] = useState('');

  const imagePreviewUrl = (assetId: string) =>
    '/api/merchant/store-builder/assistant/images/' + encodeURIComponent(assetId) + '?store_id=' + encodeURIComponent(storeId);

  async function handleImageFiles(files: FileList | null) {
    if (!files?.length || uploadingImages) return;
    setImageUploadError('');
    const availableSlots = 3 - uploadedImages.length;
    if (availableSlots <= 0) {
      setImageUploadError('You can attach up to three product images to one AI request. Remove an image before adding another.');
      return;
    }
    const selected = Array.from(files).slice(0, availableSlots);
    const added: UploadedAiImage[] = [];
    setUploadingImages(true);
    try {
      for (const file of selected) {
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size < 24 || file.size > 4 * 1024 * 1024) {
          setImageUploadError(file.name + ' is not a supported image. Use JPEG, PNG or WebP up to 4 MB.');
          break;
        }
        const formData = new FormData();
        formData.append('store_id', storeId);
        formData.append('file', file, file.name);
        const response = await fetch('/api/merchant/store-builder/assistant/images', {
          method: 'POST',
          body: formData,
          cache: 'no-store'
        });
        const payload = await response.json().catch(() => ({})) as {
          asset_id?: unknown; content_type?: unknown; extension?: unknown; size_bytes?: unknown; error?: string
        };
        if (!response.ok || typeof payload.asset_id !== 'string'
          || typeof payload.content_type !== 'string' || typeof payload.extension !== 'string'
          || typeof payload.size_bytes !== 'number') {
          setImageUploadError(payload.error ?? 'The image could not be uploaded privately.');
          break;
        }
        added.push({
          assetId: payload.asset_id,
          fileName: file.name,
          contentType: payload.content_type,
          extension: payload.extension,
          sizeBytes: payload.size_bytes
        });
        setUploadedImages(current => [...current, ...added.filter(image => !current.some(existing => existing.assetId === image.assetId))]);
      }
      if (files.length > selected.length) {
        setImageUploadError('Only three images can be analysed per request. The first available images were uploaded.');
      }
    } catch {
      setImageUploadError('The private image upload could not be reached. Your existing store draft is unchanged.');
    } finally {
      setUploadingImages(false);
    }
  }

  async function removeUploadedImage(image: UploadedAiImage) {
    if (uploadingImages) return;
    setImageUploadError('');
    try {
      const response = await fetch(
        '/api/merchant/store-builder/assistant/images/' + encodeURIComponent(image.assetId) + '?store_id=' + encodeURIComponent(storeId),
        { method: 'DELETE', cache: 'no-store' }
      );
      const payload = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) {
        setImageUploadError(payload.error ?? 'The staged image could not be removed.');
        return;
      }
      setUploadedImages(current => current.filter(item => item.assetId !== image.assetId));
    } catch {
      setImageUploadError('The staged image could not be removed. Try again.');
    }
  }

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

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const prompt = message.trim();
    if (prompt.length < 5 || prompt.length > 1500 || busy || historyLoading || historyError) return;
    setBusy(true);
    setError('');
    setValidationErrors([]);
    setNotice('');
    try {
      const response = await fetch('/api/merchant/store-builder/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({
          store_id: storeId,
          message: prompt,
          ...(conversationId ? { conversation_id: conversationId } : {}),
          business_profile: result?.businessProfile,
          base_theme: applied ? currentTheme : result?.draftTheme ?? currentTheme,
          image_asset_ids: uploadedImages.map(image => image.assetId)
        })
      });
      const payload = await response.json().catch(() => ({})) as Partial<AssistantResult> & { error?: string; validation_errors?: unknown };
      if (!response.ok || typeof payload.conversationId !== 'string' || !payload.draftTheme || !payload.message || !payload.businessProfile
        || !Array.isArray(payload.catalogueSuggestions) || !Array.isArray(payload.setupChecklist)
        || payload.publicationChanged !== false || payload.actionsExecuted !== 0) {
        setError(payload.error ?? 'The assistant could not prepare a valid storefront draft. Your current design is unchanged.');
        setValidationErrors(Array.isArray(payload.validation_errors)
          ? payload.validation_errors.filter((item): item is string => typeof item === 'string').slice(0, 10)
          : []);
        return;
      }
      const next = payload as AssistantResult;
      setConversationId(next.conversationId);
      setResult(next);
      setApplied(false);
      setMessages((current) => [...current, { role: 'merchant' as const, content: prompt }, { role: 'assistant' as const, content: next.message }].slice(-20));
      setMessage('');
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
    setNotice('Applied to the Store Builder editor. Review the editor save status to confirm the private draft autosaved. The live storefront remains unchanged until you publish it separately.');
  }

  return (
    <section className="surface-card store-builder-ai" aria-labelledby="store-builder-assistant-title">
      <div className="section-heading">
        <div>
          <p className="eyebrow">CONVERSATIONAL STORE BUILDER</p>
          <h2 id="store-builder-assistant-title">Build your store with AI</h2>
          <p className="muted">Describe the business, audience and experience you want. Continue refining the draft in plain language.</p>
        </div>
        <span className="status-pill status-draft">Private draft only</span>
      </div>

      <div className="store-builder-assistant-context">
        <strong>{storeName}</strong>
        <span>{workspaceName}</span>
        <span>Upload product photos and describe your business in one prompt. AI product drafts are grounded in visible evidence and remain uncreated until you review them.</span>
      </div>

      {historyLoading ? <p className="muted" role="status">Restoring your saved conversation…</p> : null}
      {historyError ? <p className="notice-error" role="alert">{historyError} Sending is disabled until Commerce can safely restore the saved conversation.</p> : null}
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
        <label className="store-builder-label" htmlFor="store-builder-assistant-images">Product photos
          <input
            id="store-builder-assistant-images"
            type="file"
            aria-label="Product photos"
            accept="image/jpeg,image/png,image/webp"
            multiple
            disabled={busy || uploadingImages || uploadedImages.length >= 3}
            onChange={(event) => { void handleImageFiles(event.target.files); event.target.value = ''; }}
          />
          <small>JPEG, PNG or WebP · maximum 4 MB each · up to three images per request. Photos stay private and are sent to the configured vision model only when you submit your prompt.</small>
        </label>
        {uploadedImages.length ? (
          <div className="store-builder-ai-image-list" aria-label="Uploaded product photos">
            {uploadedImages.map(image => (
              <article key={image.assetId} className="store-builder-ai-image-item">
                <Image src={imagePreviewUrl(image.assetId)} alt={'Uploaded product photo: ' + image.fileName} width={112} height={92} unoptimized />
                <div><strong>{image.fileName}</strong><small>{Math.ceil(image.sizeBytes / 1024)} KB · private staging</small></div>
                <button type="button" className="table-action" onClick={() => void removeUploadedImage(image)} disabled={busy || uploadingImages}>Remove</button>
              </article>
            ))}
          </div>
        ) : null}
        {uploadingImages ? <p className="muted" role="status">Securing product photos…</p> : null}
        {imageUploadError ? <p className="notice-error" role="alert">{imageUploadError}</p> : null}
        <textarea
          id="store-builder-assistant-prompt"
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          maxLength={1500}
          rows={4}
          minLength={5}
          placeholder="Example: Build a modern Nigerian skincare store for students and young professionals. Use warm neutral colours, create the homepage and all five information pages, and prepare product drafts from the photos I uploaded. Do not invent ingredients, prices, stock or delivery promises."
        />
        <div className="store-builder-assistant-actions">
          <span className="muted">{message.trim().length}/1,500 characters</span>
          <button className="primary-button" type="submit" disabled={busy || uploadingImages || historyLoading || Boolean(historyError) || message.trim().length < 5}>
            {uploadingImages ? 'Securing images…' : busy ? 'Preparing storefront…' : 'Build my store'}
          </button>
        </div>
      </form>

      {error ? (
        <div className="notice-error" role="alert">
          <p>{error}</p>
          {validationErrors.length ? (
            <ul className="fine-print">
              {validationErrors.map((issue, index) => <li key={index}>{issue}</li>)}
            </ul>
          ) : null}
        </div>
      ) : null}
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
            <strong>Pages prepared</strong>
            <div>{result.draftTheme.pages.filter((page) => page.enabled).map((page) => <span key={page.slug}>{page.title}</span>)}</div>
          </div>
          {result.catalogueSuggestions.length ? (
            <div className="store-builder-assistant-catalogue">
              <strong>Proposed product drafts — not created</strong>
              {result.catalogueSuggestions.map((item, index) => (
                <article key={item.title + '-' + index} className="store-builder-ai-product-draft">
                  {item.sourceImageAssetIds[0] ? (
                    <Image
                      src={imagePreviewUrl(item.sourceImageAssetIds[0])}
                      alt={'Source photo for ' + item.title}
                      width={144}
                      height={120}
                      unoptimized
                    />
                  ) : null}
                  <div>
                    <b>{item.title}</b><p>{item.description}</p>
                    <small>{item.category || 'Category to confirm'}{item.tags.length ? ' · ' + item.tags.join(', ') : ''}</small>
                    {item.sourceTextEvidence ? <small>Based on your prompt: “{item.sourceTextEvidence}”</small> : null}
                    <strong>Confirm before creating</strong>
                    <ul>{item.merchantChecks.map((check, checkIndex) => <li key={checkIndex}>{check}</li>)}</ul>
                    <Link
                      className="secondary-button store-builder-agent-handoff"
                      href={'/products/new?' + new URLSearchParams({
                        ai_product_draft: '1',
                        title: item.title,
                        description: item.description,
                        ...(item.category ? { category: item.category } : {}),
                        tags: item.tags.join(', '),
                        ...(item.sourceTextEvidence ? { ai_source_evidence: item.sourceTextEvidence } : {}),
                        ai_merchant_checks: JSON.stringify(item.merchantChecks),
                        ...(item.sourceImageAssetIds[0] ? { ai_image_asset_id: item.sourceImageAssetIds[0], ai_store_id: storeId } : {})
                      }).toString()}
                    >
                      Review product details
                    </Link>
                  </div>
                </article>
              ))}
              <p className="muted">The AI does not set selling price, cost, SKU, variants or opening stock. Enter and verify them before saving each product. AI-assisted products are saved as drafts, not active listings. The first source photo becomes the private primary image for that product after you submit the product form. Add any additional product photos from the product editor after saving.</p>

            </div>
          ) : null}
          <div className="store-builder-assistant-checklist">
            <strong>Before launch</strong>
            <ul>{result.setupChecklist.map((item, index) => <li key={index}>{item}</li>)}</ul>
          </div>
          <div className="store-builder-ai-actions">
            <button type="button" className="primary-button" onClick={applyDraft}>Apply design to editor</button>
            <span className="muted">This cannot publish the store or change checkout, prices, stock or delivery settings.</span>
          </div>
          {notice ? <p className="notice-success" role="status">{notice}</p> : null}
        </div>
      ) : null}
    </section>
  );
}
