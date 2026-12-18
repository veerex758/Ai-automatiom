'use client';

import { useState, type CSSProperties, type DragEvent, type ChangeEvent } from 'react';
import Image from 'next/image';
import StorefrontSectionRenderer from '@/components/storefront/section-renderer';
import { publishStorefrontThemeAction, restoreStorefrontThemeRevisionAction, saveStorefrontThemeAction } from '@/app/actions/merchant';
import {
  createStorefrontSection,
  STOREFRONT_ACCENTS,
  type StorefrontTheme,
  type StorefrontThemePreset,
  type StorefrontAccent,
  type StorefrontSection,
  type StorefrontSectionType,
  type StorefrontBlock,
  type StorefrontBlockType,
  type StorefrontPage,
  type StorefrontPageTemplate,
  type StorefrontThemeRevision
} from '@/lib/storefront-theme';

type ProductPreview = { title: string; price?: string; description?: string | null; category?: string | null; tags?: string[]; variants?: Array<{ title: string; price: string; optionValues?: Record<string, string> }>; imageUrl?: string | null };
type AiStorefrontDraft = {
  heroTitle: string;
  heroSubtitle: string;
  sections: Array<{ type: StorefrontSectionType; title: string; body: string; buttonLabel?: string; blocks?: string[] }>;
};

type Props = {
  storeId: string;
  storeName: string;
  storeSlug: string;
  workspaceSlug: string;
  storeStatus: string;
  initialTheme: StorefrontTheme;
  products: ProductPreview[];
  saved?: boolean;
  published?: boolean;
  hasDraft?: boolean;
  revisions?: StorefrontThemeRevision[];
};

const PRESETS: { id: StorefrontThemePreset; name: string; description: string }[] = [
  { id: 'atelier', name: 'Atelier', description: 'Editorial, spacious and image-led.' },
  { id: 'studio', name: 'Studio', description: 'Minimal, crisp and modern.' },
  { id: 'market', name: 'Market', description: 'Warm, expressive and energetic.' }
];

const ACCENTS: { id: StorefrontAccent; name: string }[] = [
  { id: 'forest', name: 'Forest' },
  { id: 'ocean', name: 'Ocean' },
  { id: 'clay', name: 'Terracotta' },
  { id: 'plum', name: 'Plum' },
  { id: 'ink', name: 'Ink' }
];

const SECTION_OPTIONS: { id: StorefrontSectionType; name: string }[] = [
  { id: 'hero', name: 'Hero banner' },
  { id: 'featured_products', name: 'Product collection' },
  { id: 'category_list', name: 'Categories' },
  { id: 'promo_banner', name: 'Promotion banner' },
  { id: 'benefits', name: 'Benefits / trust strip' },
  { id: 'faq', name: 'Frequently asked questions' },
  { id: 'footer', name: 'Footer' }
];

const BLOCK_OPTIONS: { id: StorefrontBlockType; name: string }[] = [
  { id: 'text', name: 'Text' },
  { id: 'button', name: 'Button link' },
  { id: 'badge', name: 'Badge' }
];

function newId(prefix: string) {
  return prefix + '-' + crypto.randomUUID().replaceAll('-', '').slice(0, 16);
}

function SectionBlocks({
  section,
  onChange
}: {
  section: StorefrontSection;
  onChange: (blocks: StorefrontBlock[]) => void;
}) {
  const [draggedBlockIndex, setDraggedBlockIndex] = useState<number | null>(null);

  function updateBlock(id: string, changes: Partial<StorefrontBlock>) {
    onChange(section.blocks.map((block) => block.id === id ? { ...block, ...changes } : block));
  }

  function moveBlock(from: number, to: number) {
    if (from < 0 || to < 0 || from >= section.blocks.length || to >= section.blocks.length || from === to) return;
    const next = [...section.blocks];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    onChange(next);
  }

  function dropBlock(event: DragEvent<HTMLElement>, targetIndex: number) {
    event.preventDefault();
    const rawSource = event.dataTransfer.getData('text/plain');
    const source = rawSource === '' ? Number.NaN : Number(rawSource);
    if (Number.isInteger(source)) moveBlock(source, targetIndex);
    setDraggedBlockIndex(null);
  }

  return (
    <div className="store-builder-blocks">
      <div className="store-builder-subheading"><strong>Content blocks</strong><small>Drag to reorder · {section.blocks.length}/8</small></div>
      {section.blocks.map((block, index) => (
        <div
          className={draggedBlockIndex === index ? 'store-builder-block is-dragging' : 'store-builder-block'}
          key={block.id}
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => dropBlock(event, index)}
        >
          <div className="store-builder-block-heading">
            <button type="button" className="store-builder-block-drag" draggable onDragStart={(event) => {
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData('text/plain', String(index));
              setDraggedBlockIndex(index);
            }} onDragEnd={() => setDraggedBlockIndex(null)} aria-label={'Drag to reorder block ' + (index + 1)}>⠿</button>
            <span>Block {index + 1}</span>
            <button type="button" className="table-action" onClick={() => moveBlock(index, index - 1)} disabled={index === 0} aria-label="Move block up">↑</button>
            <button type="button" className="table-action" onClick={() => moveBlock(index, index + 1)} disabled={index === section.blocks.length - 1} aria-label="Move block down">↓</button>
            <button type="button" className="table-action" onClick={() => onChange(section.blocks.filter((item) => item.id !== block.id))}>Remove</button>
          </div>
          <label className="store-builder-label">Block type
            <select value={block.type} onChange={(event) => {
              const type = event.target.value as StorefrontBlockType;
              updateBlock(block.id, { type, ...(type === 'button' ? { href: block.href ?? '#catalogue' } : {}) });
            }}>
              {BLOCK_OPTIONS.map((option) => <option value={option.id} key={option.id}>{option.name}</option>)}
            </select>
          </label>
          <label className="store-builder-label">Content
            <input value={block.content} maxLength={250} onChange={(event) => updateBlock(block.id, { content: event.target.value })} required />
          </label>
          {block.type === 'button' ? <label className="store-builder-label">Button destination
            <input
              value={block.href ?? '#catalogue'}
              maxLength={500}
              onChange={(event) => updateBlock(block.id, { href: event.target.value })}
              placeholder="/about or https://example.com"
              required
            />
            <small>Use a store path, an in-page anchor such as #catalogue, or a secure HTTPS URL.</small>
          </label> : null}
        </div>
      ))}
      <button type="button" className="secondary-button store-builder-add-block" disabled={section.blocks.length >= 8} onClick={() => onChange([...section.blocks, { id: newId('block'), type: 'text', content: 'Add your content here.' }])}>＋ Add content block</button>
    </div>
  );
}

export default function StoreBuilderEditor({
  storeId,
  storeName,
  storeSlug,
  workspaceSlug,
  storeStatus,
  initialTheme,
  products,
  saved = false,
  published = false,
  hasDraft = false,
  revisions = []
}: Props) {
  const [theme, setTheme] = useState<StorefrontTheme>(initialTheme);
  const [viewport, setViewport] = useState<'desktop' | 'mobile'>('desktop');
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [newSectionType, setNewSectionType] = useState<StorefrontSectionType>('promo_banner');
  const [aiBrief, setAiBrief] = useState('');
  const [aiDraft, setAiDraft] = useState<AiStorefrontDraft | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiNotice, setAiNotice] = useState('');
  const [uploadingAsset, setUploadingAsset] = useState(false);
  const [assetError, setAssetError] = useState('');
  const [selectedPreviewPage, setSelectedPreviewPage] = useState('home');
  const [newPageTitle, setNewPageTitle] = useState('');
  const [newPageSlug, setNewPageSlug] = useState('');
  const [newPageTemplate, setNewPageTemplate] = useState<StorefrontPageTemplate>('story');
  const [undoStack, setUndoStack] = useState<StorefrontTheme[]>([]);
  const [redoStack, setRedoStack] = useState<StorefrontTheme[]>([]);

  const accent = STOREFRONT_ACCENTS[theme.accent];
  const previewStyle = { '--storefront-accent': accent } as CSSProperties;
  const previewThemeClass = 'storefront-theme-' + theme.preset + ' storefront-font-heading-' + theme.brand.headingFont + ' storefront-font-body-' + theme.brand.bodyFont + ' storefront-buttons-' + theme.brand.buttonStyle + ' storefront-width-' + theme.brand.contentWidth + ' storefront-background-' + theme.brand.background;
  const storefrontUrl = '/s/' + workspaceSlug + '/' + storeSlug;
  const sections = theme.sections;
  const hasUnsavedChanges = JSON.stringify(theme) !== JSON.stringify(initialTheme);
  const storefrontAssetUrl = (assetId: string) => '/api/storefront/brand-media/' + encodeURIComponent(workspaceSlug) + '/' + encodeURIComponent(storeSlug) + '/' + encodeURIComponent(assetId);

  function commitTheme(update: (current: StorefrontTheme) => StorefrontTheme) {
    const next = update(theme);
    setUndoStack((current) => [...current, theme].slice(-30));
    setRedoStack([]);
    setTheme(next);
  }

  function undoTheme() {
    if (!undoStack.length) return;
    const previous = undoStack[undoStack.length - 1];
    setRedoStack((current) => [...current, theme].slice(-30));
    setUndoStack((current) => current.slice(0, -1));
    setTheme(previous);
  }

  function redoTheme() {
    if (!redoStack.length) return;
    const next = redoStack[redoStack.length - 1];
    setUndoStack((current) => [...current, theme].slice(-30));
    setRedoStack((current) => current.slice(0, -1));
    setTheme(next);
  }

  async function uploadStorefrontAsset(file: File, target: 'logo' | string) {
    if (uploadingAsset) return;
    setUploadingAsset(true);
    setAssetError('');
    const form = new FormData();
    form.set('store_id', storeId);
    form.set('file', file);
    try {
      const response = await fetch('/api/merchant/storefront-media', { method: 'POST', body: form, cache: 'no-store' });
      const result = await response.json().catch(() => ({})) as { asset_id?: string; error?: string };
      if (!response.ok || !result.asset_id) {
        setAssetError(result.error ?? 'The image could not be uploaded.');
        return;
      }
      commitTheme((current) => target === 'logo'
        ? { ...current, brand: { ...current.brand, logoAssetId: result.asset_id! } }
        : { ...current, sections: current.sections.map((section) => section.id === target
            ? { ...section, imageAssetId: result.asset_id!, imageAlt: section.imageAlt || section.title }
            : section) });
    } catch {
      setAssetError('The image service could not be reached. Your design has not changed.');
    } finally {
      setUploadingAsset(false);
    }
  }

  function handleAssetInput(event: ChangeEvent<HTMLInputElement>, target: 'logo' | string) {
    const file = event.target.files?.[0];
    if (file) void uploadStorefrontAsset(file, target);
    event.target.value = '';
  }

  function addPage() {
    const title = newPageTitle.trim();
    const slug = newPageSlug.trim().toLowerCase();
    if (!title || title.length > 90 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 48
      || slug === 'home' || theme.pages.some((page) => page.slug === slug) || theme.pages.length >= 20) return;
    const page: StorefrontPage = {
      id: newId('page'), slug, title, body: 'Add helpful information for your customers.',
      template: newPageTemplate, enabled: false, blocks: []
    };
    commitTheme((current) => ({ ...current, pages: [...current.pages, page] }));
    setNewPageTitle('');
    setNewPageSlug('');
  }

  function updatePage(pageId: string, changes: Partial<StorefrontPage>) {
    if (changes.slug !== undefined && theme.pages.some((page) => page.id !== pageId && page.slug === changes.slug)) return;
    if (changes.slug !== undefined && (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(changes.slug) || changes.slug.length > 48 || changes.slug === 'home')) return;
    commitTheme((current) => ({ ...current, pages: current.pages.map((page) => page.id === pageId ? { ...page, ...changes } : page) }));
  }

  function updateSection(sectionId: string, changes: Partial<StorefrontSection>) {
    commitTheme((current) => {
      const nextSections = current.sections.map((section) => section.id === sectionId ? { ...section, ...changes } : section);
      const edited = nextSections.find((section) => section.id === sectionId);
      return {
        ...current,
        sections: nextSections,
        heroTitle: edited?.type === 'hero' && typeof changes.title === 'string' ? changes.title : current.heroTitle,
        heroSubtitle: edited?.type === 'hero' && typeof changes.body === 'string' ? changes.body : current.heroSubtitle
      };
    });
  }

  function moveSection(from: number, to: number) {
    if (from < 0 || to < 0 || from >= sections.length || to >= sections.length || from === to) return;
    commitTheme((current) => {
      const next = [...current.sections];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return { ...current, sections: next };
    });
  }

  function addSection() {
    if (sections.length >= 12) return;
    const id = newId('section');
    commitTheme((current) => ({
      ...current,
      sections: [...current.sections, createStorefrontSection(newSectionType, id)]
    }));
  }

  function removeSection(section: StorefrontSection) {
    if (section.type === 'featured_products') return;
    commitTheme((current) => ({
      ...current,
      sections: current.sections.filter((item) => item.id !== section.id)
    }));
  }

  function handleDragStart(event: DragEvent<HTMLButtonElement>, index: number) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', String(index));
    setDraggedIndex(index);
  }

  function handleDrop(event: DragEvent<HTMLElement>, targetIndex: number) {
    event.preventDefault();
    const rawSource = event.dataTransfer.getData('text/plain');
    const source = rawSource === '' ? Number.NaN : Number(rawSource);
    if (Number.isInteger(source)) moveSection(source, targetIndex);
    setDraggedIndex(null);
  }

  async function generateStorefrontDraft() {
    if (aiBrief.trim().length < 10 || aiBusy) return;
    setAiBusy(true);
    setAiError('');
    setAiNotice('');
    setAiDraft(null);
    try {
      const response = await fetch('/api/merchant/ai-assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ operation: 'storefront', brief: aiBrief.trim(), store_name: storeName })
      });
      const result = await response.json().catch(() => ({})) as { draft?: AiStorefrontDraft; error?: string };
      if (!response.ok || !result.draft) {
        setAiError(result.error ?? 'The AI draft could not be generated.');
        return;
      }
      setAiDraft(result.draft);
    } catch {
      setAiError('The AI service could not be reached. Your current design has not changed.');
    } finally {
      setAiBusy(false);
    }
  }

  function applyAiDraft() {
    if (!aiDraft) return;
    commitTheme((current) => {
      const nextSections = [...current.sections];

      for (const suggestion of aiDraft.sections) {
        const existingIndex = nextSections.findIndex((section) => section.type === suggestion.type);
        const section = existingIndex >= 0
          ? nextSections[existingIndex]
          : createStorefrontSection(suggestion.type, newId('ai-section'));
        const blocks = suggestion.blocks?.length
          ? suggestion.blocks.slice(0, 8).map((content, index) => ({
              id: section.blocks[index]?.id ?? newId('ai-block'),
              type: suggestion.type === 'benefits' ? 'badge' as const : 'text' as const,
              content
            }))
          : section.blocks;
        const updated: StorefrontSection = {
          ...section,
          enabled: true,
          title: suggestion.title || section.title,
          body: suggestion.body || section.body,
          buttonLabel: suggestion.buttonLabel ?? section.buttonLabel,
          blocks
        };

        if (existingIndex >= 0) {
          nextSections[existingIndex] = updated;
        } else if (nextSections.length < 12) {
          nextSections.push(updated);
        }
      }

      return {
        ...current,
        heroTitle: aiDraft.heroTitle,
        heroSubtitle: aiDraft.heroSubtitle,
        sections: nextSections.map((section) => section.type === 'hero'
          ? { ...section, title: aiDraft.heroTitle, body: aiDraft.heroSubtitle }
          : section)
      };
    });
    setAiDraft(null);
    setAiNotice('AI suggestions are now in your editor. Review every section and save when ready.');
  }

  function renderPreviewPage(page: StorefrontPage) {
    return <article className="store-builder-preview-page">
      <small>{page.template.toUpperCase()} PAGE · /{page.slug}</small>
      <h2>{page.title}</h2>
      <p>{page.body}</p>
      {page.blocks.map((block) => block.type === 'button'
        ? <span className="store-builder-preview-cta" key={block.id}>{block.content} ↗</span>
        : block.type === 'badge'
          ? <span className="store-builder-preview-badge" key={block.id}>{block.content}</span>
          : <p className="store-builder-preview-block" key={block.id}>{block.content}</p>)}
    </article>;
  }

  const previewCategories = [...new Set(products.map((product) => product.category).filter((category): category is string => Boolean(category)))].sort();
  const previewFeaturedContent = products.length ? <div className="storefront-product-grid">
    {products.map((product, index) => (
      <article className="storefront-product-card" key={product.title + index}>
        {product.imageUrl
          ? <div className="storefront-product-art"><Image src={product.imageUrl} alt={product.title + ' product image'} width={640} height={360} unoptimized className="storefront-product-image" /></div>
          : <div className="storefront-product-art"><span>{product.title.slice(0, 1).toUpperCase()}</span></div>}
        <div className="storefront-product-copy">
          <h3>{product.title}</h3>
          <p>{product.description || 'Quality selected by the store.'}</p>
          {(product.category || product.tags?.length) ? <div className="storefront-taxonomy">
            {product.category ? <span className="storefront-category-label">{product.category}</span> : null}
            {(product.tags ?? []).map((tag) => <span key={tag}>{tag}</span>)}
          </div> : null}
          <div className="storefront-variants">
            {(product.variants?.length ? product.variants : [{ title: 'Default', price: product.price ?? 'Price not set' }]).map((variant, variantIndex) => (
              <div className="storefront-variant" key={variant.title + variantIndex}>
                <div><strong>{variant.title}</strong><b>{variant.price}</b></div>
                {Object.entries(variant.optionValues ?? {}).length ? <div className="storefront-variant-options">{Object.entries(variant.optionValues ?? {}).map(([name, value]) => <span key={name}>{name}: {value}</span>)}</div> : null}
                <button type="button" className="secondary-button" disabled>Preview only</button>
              </div>
            ))}
          </div>
        </div>
      </article>
    ))}
  </div> : <div className="storefront-empty"><span>◇</span><h3>Your products appear here</h3><p>Activate products and add stock to see the live catalogue design.</p></div>;

  function renderPreviewSection(section: StorefrontSection) {
    return <StorefrontSectionRenderer
      key={section.id}
      section={section}
      imageUrlForAsset={storefrontAssetUrl}
      featuredContent={previewFeaturedContent}
      featuredCountLabel={`${products.length} preview products`}
      categories={previewCategories}
      showCategories={theme.showCategories}
      categoryControlsDisabled
    />;
  }

  return (
    <div className="store-builder-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">ONLINE STORE</p>
          <h1>Store Builder</h1>
          <p className="muted">Arrange sections and content blocks. Your live catalogue, inventory and checkout remain connected.</p>
        </div>
        <div className="store-builder-history-actions">
          <button type="button" className="secondary-button" onClick={undoTheme} disabled={!undoStack.length}>↶ Undo</button>
          <button type="button" className="secondary-button" onClick={redoTheme} disabled={!redoStack.length}>↷ Redo</button>
          {storeStatus === 'active'
            ? <a className="secondary-button" href={storefrontUrl} target="_blank" rel="noreferrer">Open published store ↗</a>
            : <span className="status-pill status-draft">Draft store</span>}
        </div>
      </div>

      {saved ? <p className="notice-success">Your design draft has been saved. Customers still see the currently published design.</p> : null}
      {published ? <p className="notice-success">Your new storefront design is published.</p> : null}

      <section className="surface-card store-builder-ai">
        <div className="section-heading"><div><h2>Generate a first draft with AI</h2><p className="muted">Describe your business and ideal customers. AI only prepares a draft; it never publishes your store.</p></div></div>
        <label className="store-builder-label">Tell us about your products, brand and customers
          <textarea value={aiBrief} onChange={(event) => setAiBrief(event.target.value)} maxLength={1200} rows={3} placeholder="Example: A Nigerian fashion brand selling everyday modest clothing to young professionals. Premium but welcoming, with simple product browsing." />
        </label>
        <div className="store-builder-ai-actions">
          <button type="button" className="secondary-button" onClick={generateStorefrontDraft} disabled={aiBusy || aiBrief.trim().length < 10}>{aiBusy ? 'Creating your draft…' : '✦ Generate store content'}</button>
          {aiError ? <p className="notice-error" role="alert">{aiError}</p> : null}
          {aiNotice ? <p className="notice-success" role="status">{aiNotice}</p> : null}
        </div>
        {aiDraft ? <div className="store-builder-ai-draft">
          <div><strong>Review your AI-generated draft</strong><small>These suggestions are not saved yet.</small></div>
          <h3>{aiDraft.heroTitle}</h3><p>{aiDraft.heroSubtitle}</p>
          {aiDraft.sections.map((section) => <article key={section.type}><strong>{SECTION_OPTIONS.find((option) => option.id === section.type)?.name ?? section.type}</strong><b>{section.title}</b><p>{section.body}</p></article>)}
          <div className="store-builder-ai-actions"><button className="primary-button" type="button" onClick={applyAiDraft}>Apply draft to editor</button><button className="table-action" type="button" onClick={() => setAiDraft(null)}>Discard</button></div>
        </div> : null}
      </section>

      <div className="store-builder-layout">
        <section className="surface-card store-builder-controls">
          <div className="section-heading"><div><h2>Design settings</h2><p className="muted">Editing {storeName}</p></div></div>
          <form action={saveStorefrontThemeAction} className="store-builder-form">
            <input type="hidden" name="store_id" value={storeId} />
            <input type="hidden" name="theme_json" value={JSON.stringify(theme)} />

            <fieldset className="store-builder-fieldset">
              <legend>Starting design</legend>
              <div className="store-builder-presets">
                {PRESETS.map((preset) => (
                  <label className={theme.preset === preset.id ? 'store-builder-preset is-selected' : 'store-builder-preset'} key={preset.id}>
                    <input type="radio" name="design-preview" value={preset.id} checked={theme.preset === preset.id} onChange={() => commitTheme((current) => ({ ...current, preset: preset.id }))} />
                    <span className={'store-builder-preset-art preset-art-' + preset.id}><i /><b /><em /></span>
                    <strong>{preset.name}</strong><small>{preset.description}</small>
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset className="store-builder-fieldset">
              <legend>Brand colour</legend>
              <div className="store-builder-colours">
                {ACCENTS.map((item) => (
                  <label className={theme.accent === item.id ? 'store-builder-colour is-selected' : 'store-builder-colour'} key={item.id}>
                    <input type="radio" name="accent-preview" value={item.id} checked={theme.accent === item.id} onChange={() => commitTheme((current) => ({ ...current, accent: item.id }))} />
                    <span style={{ backgroundColor: STOREFRONT_ACCENTS[item.id] }} />{item.name}
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset className="store-builder-fieldset">
              <legend>Brand identity and typography</legend>
              <label className="store-builder-label">Store logo
                <input type="file" accept="image/jpeg,image/png,image/webp" disabled={uploadingAsset} onChange={(event) => handleAssetInput(event, 'logo')} />
                <small>JPEG, PNG or WebP · up to 4 MB · maximum 4096 × 4096 pixels.</small>
              </label>
              {theme.brand.logoAssetId ? <div className="store-builder-logo-preview"><Image src={storefrontAssetUrl(theme.brand.logoAssetId)} alt="Current store logo" width={76} height={76} unoptimized /><button type="button" className="table-action" onClick={() => commitTheme((current) => ({ ...current, brand: { ...current.brand, logoAssetId: null } }))}>Remove logo</button></div> : null}
              <div className="store-builder-brand-grid">
                <label className="store-builder-label">Heading font
                  <select value={theme.brand.headingFont} onChange={(event) => commitTheme((current) => ({ ...current, brand: { ...current.brand, headingFont: event.target.value as StorefrontTheme['brand']['headingFont'] } }))}>
                    <option value="sans">Modern sans</option><option value="serif">Editorial serif</option><option value="rounded">Rounded</option>
                  </select>
                </label>
                <label className="store-builder-label">Body font
                  <select value={theme.brand.bodyFont} onChange={(event) => commitTheme((current) => ({ ...current, brand: { ...current.brand, bodyFont: event.target.value as StorefrontTheme['brand']['bodyFont'] } }))}>
                    <option value="sans">Modern sans</option><option value="serif">Editorial serif</option><option value="rounded">Rounded</option>
                  </select>
                </label>
                <label className="store-builder-label">Button shape
                  <select value={theme.brand.buttonStyle} onChange={(event) => commitTheme((current) => ({ ...current, brand: { ...current.brand, buttonStyle: event.target.value as StorefrontTheme['brand']['buttonStyle'] } }))}>
                    <option value="solid">Solid</option><option value="outline">Outline</option><option value="pill">Pill</option>
                  </select>
                </label>
                <label className="store-builder-label">Content width
                  <select value={theme.brand.contentWidth} onChange={(event) => commitTheme((current) => ({ ...current, brand: { ...current.brand, contentWidth: event.target.value as StorefrontTheme['brand']['contentWidth'] } }))}>
                    <option value="narrow">Narrow</option><option value="standard">Standard</option><option value="wide">Wide</option>
                  </select>
                </label>
                <label className="store-builder-label">Store background
                  <select value={theme.brand.background} onChange={(event) => commitTheme((current) => ({ ...current, brand: { ...current.brand, background: event.target.value as StorefrontTheme['brand']['background'] } }))}>
                    <option value="white">White</option><option value="paper">Soft paper</option><option value="warm">Warm cream</option><option value="cool">Cool grey</option>
                  </select>
                </label>
              </div>
              {assetError ? <p className="notice-error" role="alert">{assetError}</p> : null}
              {uploadingAsset ? <p className="store-builder-help" role="status">Uploading and checking image…</p> : null}
            </fieldset>

            <fieldset className="store-builder-fieldset">
              <legend>Show product category filters</legend>
              <label className="store-builder-toggle"><input type="checkbox" checked={theme.showCategories} onChange={(event) => commitTheme((current) => ({ ...current, showCategories: event.target.checked }))} /><span><strong>Enable category filters</strong><small>Customers can narrow down the live catalogue.</small></span></label>
            </fieldset>

            <fieldset className="store-builder-fieldset">
              <legend>Page sections</legend>
              <p className="store-builder-help">Drag sections to reorder them. Use the arrows for keyboard and touch-friendly movement. Changes appear in the preview immediately.</p>
              <div className="store-builder-section-list">
                {sections.map((section, index) => (
                  <article
                    className={draggedIndex === index ? 'store-builder-section is-dragging' : 'store-builder-section'}
                    key={section.id}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={(event) => handleDrop(event, index)}
                  >
                    <div className="store-builder-section-header">
                      <button type="button" className="store-builder-drag-handle" draggable onDragStart={(event) => handleDragStart(event, index)} onDragEnd={() => setDraggedIndex(null)} aria-label={'Drag to reorder ' + section.title}>⠿</button>
                      <div><strong>{SECTION_OPTIONS.find((option) => option.id === section.type)?.name ?? section.type}</strong><small>Section {index + 1} of {sections.length}</small></div>
                      <div className="store-builder-section-actions">
                        <button type="button" className="table-action" onClick={() => moveSection(index, index - 1)} disabled={index === 0} aria-label="Move section up">↑</button>
                        <button type="button" className="table-action" onClick={() => moveSection(index, index + 1)} disabled={index === sections.length - 1} aria-label="Move section down">↓</button>
                        <button type="button" className="table-action" onClick={() => updateSection(section.id, { enabled: !section.enabled })} disabled={section.type === 'featured_products' && section.enabled} title={section.type === 'featured_products' ? 'Keep the live product collection visible to shoppers.' : undefined}>{section.enabled ? 'Hide' : 'Show'}</button>
                        <button type="button" className="table-action" onClick={() => removeSection(section)} disabled={section.type === 'featured_products'} aria-label="Remove section">×</button>
                      </div>
                    </div>
                    <label className="store-builder-label">Section heading
                      <input value={section.title} maxLength={90} onChange={(event) => updateSection(section.id, { title: event.target.value })} required />
                    </label>
                    <label className="store-builder-label">Supporting text
                      <textarea value={section.body} maxLength={300} rows={2} onChange={(event) => updateSection(section.id, { body: event.target.value })} />
                    </label>
                    <label className="store-builder-label">Section image
                      <input type="file" accept="image/jpeg,image/png,image/webp" disabled={uploadingAsset} onChange={(event) => handleAssetInput(event, section.id)} />
                      <small>Optional image for this section. Images are stripped of embedded metadata before storage.</small>
                    </label>
                    {section.imageAssetId ? <div className="store-builder-section-image-preview">
                      <Image src={storefrontAssetUrl(section.imageAssetId)} alt={section.imageAlt || section.title} width={520} height={300} unoptimized />
                      <label className="store-builder-label">Image description
                        <input value={section.imageAlt ?? ''} maxLength={160} onChange={(event) => updateSection(section.id, { imageAlt: event.target.value })} />
                      </label>
                      <button type="button" className="table-action" onClick={() => updateSection(section.id, { imageAssetId: null, imageAlt: '' })}>Remove image</button>
                    </div> : null}
                    {(section.type === 'hero' || section.type === 'promo_banner') ? <label className="store-builder-label">Button label
                      <input value={section.buttonLabel} maxLength={40} onChange={(event) => updateSection(section.id, { buttonLabel: event.target.value })} />
                    </label> : null}
                    <SectionBlocks section={section} onChange={(blocks) => updateSection(section.id, { blocks })} />
                  </article>
                ))}
              </div>

              <div className="store-builder-add-section">
                <label className="store-builder-label">Add a section
                  <select value={newSectionType} onChange={(event) => setNewSectionType(event.target.value as StorefrontSectionType)}>
                    {SECTION_OPTIONS.map((option) => <option value={option.id} key={option.id}>{option.name}</option>)}
                  </select>
                </label>
                <button type="button" className="secondary-button" onClick={addSection} disabled={sections.length >= 12}>＋ Add section</button>
                <small>{sections.length}/12 sections. The product collection is kept available in the page structure.</small>
              </div>
            </fieldset>

            <fieldset className="store-builder-fieldset">
              <legend>Pages and page templates</legend>
              <p className="store-builder-help">Create customer-facing pages with story, contact, FAQ or policy layouts. Pages remain hidden until enabled and the design is published.</p>
              {theme.pages.map((page) => <article className="store-builder-page-editor" key={page.id}>
                <div className="store-builder-page-editor-heading">
                  <strong>{page.title}</strong><span>/{page.slug}</span>
                  <label><input type="checkbox" checked={page.enabled} onChange={(event) => updatePage(page.id, { enabled: event.target.checked })} /> Visible</label>
                  <button type="button" className="table-action" onClick={() => commitTheme((current) => ({ ...current, pages: current.pages.filter((item) => item.id !== page.id) }))}>Remove</button>
                </div>
                <label className="store-builder-label">Page title
                  <input value={page.title} maxLength={90} onChange={(event) => updatePage(page.id, { title: event.target.value })} />
                </label>
                <label className="store-builder-label">Page URL
                  <input value={page.slug} maxLength={48} pattern="[a-z0-9]+(?:-[a-z0-9]+)*" onChange={(event) => updatePage(page.id, { slug: event.target.value.toLowerCase() })} />
                </label>
                <label className="store-builder-label">Page template
                  <select value={page.template} onChange={(event) => updatePage(page.id, { template: event.target.value as StorefrontPageTemplate })}>
                    <option value="story">About / story</option><option value="contact">Contact</option><option value="faq">FAQ</option><option value="policy">Policy / information</option>
                  </select>
                </label>
                <label className="store-builder-label">Page content
                  <textarea value={page.body} maxLength={3000} rows={4} onChange={(event) => updatePage(page.id, { body: event.target.value })} />
                </label>
                <label className="store-builder-label">Additional content blocks (one per line)
                  <textarea value={page.blocks.map((block) => block.content).join('\n')} maxLength={6000} rows={3} onChange={(event) => updatePage(page.id, { blocks: event.target.value.split('\n').map((line) => line.trim()).filter(Boolean).slice(0, 12).map((content, index) => ({ id: page.blocks[index]?.id ?? newId('page-block'), type: 'text' as const, content: content.slice(0, 1000) })) })} />
                </label>
              </article>)}
              <div className="store-builder-new-page">
                <label className="store-builder-label">New page title<input value={newPageTitle} maxLength={90} onChange={(event) => { setNewPageTitle(event.target.value); setNewPageSlug(event.target.value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')); }} placeholder="Our story" /></label>
                <label className="store-builder-label">Page URL slug<input value={newPageSlug} maxLength={48} onChange={(event) => setNewPageSlug(event.target.value.toLowerCase())} placeholder="our-story" /></label>
                <label className="store-builder-label">Template<select value={newPageTemplate} onChange={(event) => setNewPageTemplate(event.target.value as StorefrontPageTemplate)}><option value="story">About / story</option><option value="contact">Contact</option><option value="faq">FAQ</option><option value="policy">Policy / information</option></select></label>
                <button type="button" className="secondary-button" onClick={addPage} disabled={theme.pages.length >= 20 || !newPageTitle.trim() || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(newPageSlug) || theme.pages.some((page) => page.slug === newPageSlug)}>＋ Add page</button>
                <small>{theme.pages.length}/20 pages. New pages start hidden until you enable them.</small>
              </div>
            </fieldset>

            <div className="store-builder-save-row">
              <span className="fine-print">Save stores a private draft. Customers continue seeing the published design until you publish this draft.</span>
              <button className="primary-button" type="submit">Save design draft</button>
            </div>
          </form>
          <form action={publishStorefrontThemeAction} className="store-builder-publish-form">
            <input type="hidden" name="store_id" value={storeId} />
            {storeStatus === 'active' ? <>
              <div><strong>Publish to your storefront</strong><small>{hasUnsavedChanges ? 'Save your latest edits before publishing.' : hasDraft ? 'The saved draft will replace the current published design.' : 'Save a design draft before publishing your next changes.'}</small></div>
              <button className="secondary-button" type="submit" disabled={!hasDraft || hasUnsavedChanges}>Publish design</button>
            </> : <p className="fine-print">This store is still a draft. Activate it under Stores & channels before publishing a customer-facing design.</p>}
          </form>
          <section className="store-builder-version-history">
            <div><strong>Version history</strong><small>Every saved or published design keeps a recoverable snapshot. Restoring creates a new draft; it never publishes automatically.</small></div>
            {revisions.length ? revisions.map((revision) => <article key={revision.id}>
              <div><strong>{revision.label}</strong><small>{new Date(revision.createdAt).toLocaleString()}</small></div>
              <form action={restoreStorefrontThemeRevisionAction}>
                <input type="hidden" name="store_id" value={storeId} />
                <input type="hidden" name="revision_id" value={revision.id} />
                <button className="table-action" type="submit">Restore as draft</button>
              </form>
            </article>) : <p className="store-builder-help">Your first saved change will create a version snapshot.</p>}
            <small>{revisions.length}/20 saved versions retained.</small>
          </section>
        </section>

        <section className="store-builder-preview-column">
          <div className="store-builder-preview-toolbar">
            <div><strong>Live preview</strong><small>{selectedPreviewPage === 'home' ? 'Home page' : 'Page: /' + selectedPreviewPage} · {storeName}</small></div>
            <div className="store-builder-preview-tools">
              <label className="store-builder-preview-page-select">Preview page
                <select value={selectedPreviewPage} onChange={(event) => setSelectedPreviewPage(event.target.value)}>
                  <option value="home">Home</option>
                  {theme.pages.filter((page) => page.enabled).map((page) => <option value={page.slug} key={page.id}>{page.title}</option>)}
                </select>
              </label>
              <div className="store-builder-viewport" role="group" aria-label="Preview size">
              <button type="button" className={viewport === 'desktop' ? 'is-active' : ''} aria-pressed={viewport === 'desktop'} onClick={() => setViewport('desktop')}>Desktop</button>
              <button type="button" className={viewport === 'mobile' ? 'is-active' : ''} aria-pressed={viewport === 'mobile'} onClick={() => setViewport('mobile')}>Mobile</button>
              </div>
            </div>
          </div>
          <div className={viewport === 'mobile' ? 'store-builder-preview-frame is-mobile' : 'store-builder-preview-frame'}>
            <main className={'storefront-shell store-builder-preview-shell ' + previewThemeClass} style={previewStyle}>
              <header className="storefront-nav">
                <a className="brand" href="#catalogue">
                  {theme.brand.logoAssetId ? <Image className="storefront-brand-logo" src={storefrontAssetUrl(theme.brand.logoAssetId)} alt={storeName + ' logo'} width={34} height={34} unoptimized /> : <span className="brandMark">{storeName.slice(0, 1).toUpperCase()}</span>}
                  <span>{storeName}<span className="brandDot">.</span></span>
                </a>
                <nav className="storefront-page-nav" aria-label="Store pages">
                  {theme.pages.filter((page) => page.enabled).map((page) => <a href={'#page-' + page.slug} key={page.id}>{page.title}</a>)}
                </nav>
                <span className="storefront-workspace">Store preview</span>
                <a className="storefront-cart-link" href="#preview-cart">Your cart · 0</a>
              </header>
              {selectedPreviewPage === 'home'
                ? <section className="storefront-body">
                    <div className="storefront-page-sections" id="catalogue">
                      {sections.filter((section) => section.enabled).map(renderPreviewSection)}
                    </div>
                    <aside className="storefront-checkout" id="preview-cart">
                      <div className="storefront-section-heading">
                        <div><p className="eyebrow">READY WHEN YOU ARE</p><h2>Your cart</h2></div>
                        <span>0 lines</span>
                      </div>
                      <div className="storefront-cart-empty"><span>＋</span><p>Your cart is empty.</p><small>Add a product to begin checkout.</small></div>
                      <div className="storefront-form">
                        <h3>Delivery contact</h3>
                        <label>Your name<input disabled placeholder="Customer name" /></label>
                        <label>Email address<input disabled placeholder="you@example.com" /></label>
                        <label>Phone number<input disabled placeholder="0801 234 5678" /></label>
                        <p className="storefront-field-hint">The checkout form is preview-only. Customers will use the live, validated checkout on your published store.</p>
                        <button type="button" className="primary-button full-width" disabled>Checkout preview</button>
                        <p className="storefront-privacy">Your payment is handled by the selected payment provider. This store never receives card details.</p>
                      </div>
                    </aside>
                  </section>
                : (() => { const page = theme.pages.find((item) => item.slug === selectedPreviewPage && item.enabled); return page ? renderPreviewPage(page) : <p className="store-builder-help">Enable this page to preview it.</p>; })()}
            </main>          </div>
          <p className="store-builder-preview-note">The preview shows your section order and copy. Live checkout, inventory and Nigerian delivery stay connected to the same Commerce workspace.</p>
        </section>
      </div>
    </div>
  );
}
