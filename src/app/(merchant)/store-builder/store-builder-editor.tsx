'use client';

import { useEffect, useRef, useState, type DragEvent, type ChangeEvent } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import StorefrontSectionRenderer from '@/components/storefront/section-renderer';
import StorefrontRenderer from '@/components/storefront/storefront-renderer';
import StorefrontProductGrid from '@/components/storefront/product-grid';
import StoreBuilderAssistant, { type StoreBuilderPreviewProduct } from './store-builder-assistant';
import {
  autosaveStorefrontThemeDraftAction,
  publishStorefrontThemeAction,
  restoreStorefrontThemeRevisionAction,
  rollbackStorefrontPublicationAction,
  saveNamedStorefrontThemeRevisionAction,
  saveStorefrontThemeAction
} from '@/app/actions/merchant';
import {
  createStorefrontSection,
  applyStorefrontStarterTemplate,
  STOREFRONT_STARTER_TEMPLATES,
  STOREFRONT_STARTER_TEMPLATE_VISUALS,
  applyStorefrontThemeVariant,
  duplicateStorefrontThemeVariant,
  removeStorefrontThemeVariant,
  saveStorefrontThemeVariant,
  STOREFRONT_ACCENTS,
  type StorefrontTheme,
  type StorefrontThemePreset,
  type StorefrontStarterTemplateId,
  type StorefrontAccent,
  type StorefrontSection,
  type StorefrontSectionType,
  type StorefrontBlock,
  type StorefrontBlockType,
  type StorefrontPage,
  type StorefrontPageTemplate,
  type StorefrontThemeRevision,
  type StorefrontThemeConcurrencyState,
  summarizeStorefrontThemeChanges,
  type StorefrontSectionLayout,
  type StorefrontSectionSpacing,
  normalizeStorefrontRedirectPath
} from '@/lib/storefront-theme';

type ProductPreview = { id?: string; status?: 'active' | 'draft'; title: string; price?: string; description?: string | null; category?: string | null; tags?: string[]; variants?: Array<{ id?: string; title: string; price: string; optionValues?: Record<string, string> }>; imageUrl?: string | null };
type StorefrontPublicationEvent = {
  id: string;
  revisionId: string;
  revisionName: string;
  changeSummary: string[];
  isRollback: boolean;
  rollbackFromPublicationId: string | null;
  publishedBy: string;
  environment: string;
  publicationStatus: string;
  deploymentStatus: string;
  publishedAt: string;
};

type Props = {
  storeId: string;
  storeName: string;
  storeSlug: string;
  workspaceSlug: string;
  workspaceName: string;
  storeStatus: string;
  publishedStoreUrl?: string;
  initialTheme: StorefrontTheme;
  initialStorefrontState: StorefrontThemeConcurrencyState;
  products: ProductPreview[];
  inventoryLocations?: Array<{ id: string; name: string }>;
  currency?: string;
  saved?: boolean;
  published?: boolean;
  hasDraft?: boolean;
  revisions?: StorefrontThemeRevision[];
  publications?: StorefrontPublicationEvent[];
};

const PRESETS: { id: StorefrontThemePreset; name: string; description: string }[] = [
  { id: 'atelier', name: 'Atelier', description: 'Editorial, spacious and image-led.' },
  { id: 'studio', name: 'Studio', description: 'Minimal, crisp and modern.' },
  { id: 'market', name: 'Market', description: 'Warm, expressive and energetic.' },
  { id: 'luxe', name: 'Luxe', description: 'Quiet luxury with refined details.' },
  { id: 'bold', name: 'Bold', description: 'High contrast and confident layouts.' },
  { id: 'nature', name: 'Nature', description: 'Organic, calm and welcoming.' }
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
  { id: 'footer', name: 'Footer' },
  { id: 'image_gallery', name: 'Image gallery' },
  { id: 'video', name: 'Video feature' },
  { id: 'testimonials', name: 'Testimonials' },
  { id: 'split_content', name: 'Split image and text' }
];

const BLOCK_OPTIONS: { id: StorefrontBlockType; name: string }[] = [
  { id: 'text', name: 'Text' },
  { id: 'button', name: 'Button link' },
  { id: 'badge', name: 'Badge' }
];

type StoreBuilderStepId = 'start' | 'brand' | 'homepage' | 'pages' | 'review';
const STORE_BUILDER_STEPS: { id: StoreBuilderStepId; label: string; caption: string }[] = [
  { id: 'start', label: 'Get started', caption: 'Choose your starting point' },
  { id: 'brand', label: 'Brand', caption: 'Style and identity' },
  { id: 'homepage', label: 'Homepage', caption: 'Sections and layout' },
  { id: 'pages', label: 'Pages & SEO', caption: 'Your store information' },
  { id: 'review', label: 'Review & publish', caption: 'Save and launch safely' }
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
  workspaceName,
  storeStatus,
  publishedStoreUrl,
  initialTheme,
  initialStorefrontState,
  products,
  inventoryLocations = [],
  currency = 'NGN',
  saved = false,
  published = false,
  hasDraft = false,
  revisions = [],
  publications = []
}: Props) {
  const router = useRouter();
  const [theme, setTheme] = useState<StorefrontTheme>(initialTheme);
  const [previewProducts, setPreviewProducts] = useState<ProductPreview[]>(products);
  useEffect(() => setPreviewProducts(products), [products]);
  const [savedThemeJson, setSavedThemeJson] = useState(() => JSON.stringify(initialTheme));
  const [storefrontState, setStorefrontState] = useState<StorefrontThemeConcurrencyState>(initialStorefrontState);
  const expectedStateRef = useRef<StorefrontThemeConcurrencyState>(initialStorefrontState);
  const serverStateJson = JSON.stringify(initialStorefrontState);
  const serverThemeJson = JSON.stringify(initialTheme);
  const lastServerStateJsonRef = useRef(serverStateJson);
  const autosaveInFlightRef = useRef(false);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'conflict' | 'error'>('saved');
  const [hasSavedDraft, setHasSavedDraft] = useState(hasDraft);
  const [saveError, setSaveError] = useState('');
  const [revisionName, setRevisionName] = useState('');
  const [publishRevisionName, setPublishRevisionName] = useState('Storefront release');
  const [comparisonRevisionId, setComparisonRevisionId] = useState('');
  const [viewport, setViewport] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [newSectionType, setNewSectionType] = useState<StorefrontSectionType>('promo_banner');
  const [uploadingAsset, setUploadingAsset] = useState(false);
  const [assetError, setAssetError] = useState('');
  const [selectedPreviewPage, setSelectedPreviewPage] = useState('home');
  const [newPageTitle, setNewPageTitle] = useState('');
  const [newPageSlug, setNewPageSlug] = useState('');
  const [newPageTemplate, setNewPageTemplate] = useState<StorefrontPageTemplate>('story');
  const [expandedPageId, setExpandedPageId] = useState<string | null>(null);
  const [newThemeName, setNewThemeName] = useState('');
  const [selectedSavedThemeId, setSelectedSavedThemeId] = useState('');
  const [themeLibraryNotice, setThemeLibraryNotice] = useState('');
  const [starterTemplateNotice, setStarterTemplateNotice] = useState('');
  const [redirectFrom, setRedirectFrom] = useState('');
  const [redirectTo, setRedirectTo] = useState('');
  const [redirectPermanent, setRedirectPermanent] = useState(true);
  const [undoStack, setUndoStack] = useState<StorefrontTheme[]>([]);
  const [redoStack, setRedoStack] = useState<StorefrontTheme[]>([]);
  const [activeStep, setActiveStep] = useState<StoreBuilderStepId>('start');
  const [startMethod, setStartMethod] = useState<'choose' | 'assistant' | 'template'>('choose');
  const [assistantApplyNotice, setAssistantApplyNotice] = useState('');
  const activeStepIndex = STORE_BUILDER_STEPS.findIndex((step) => step.id === activeStep);

  const storefrontUrl = publishedStoreUrl || '/s/' + workspaceSlug + '/' + storeSlug;
  const sections = theme.sections;
  const themeJson = JSON.stringify(theme);
  const currentPublicationId = publications[0]?.id ?? null;
  const hasUnsavedChanges = themeJson !== savedThemeJson;
  const storefrontAssetUrl = (assetId: string) => '/api/storefront/brand-media/' + encodeURIComponent(workspaceSlug) + '/' + encodeURIComponent(storeSlug) + '/' + encodeURIComponent(assetId);

  function commitTheme(update: (current: StorefrontTheme) => StorefrontTheme) {
    const next = update(theme);
    setUndoStack((current) => [...current, theme].slice(-30));
    setRedoStack([]);
    setTheme(next);
    setSaveState('saving');
    setSaveError('');
  }

  // A server action redirect or router.refresh can update the authoritative
  // draft/live state while Next.js preserves this client component instance.
  // Synchronize the editor and its compare-and-swap token as one unit.
  useEffect(() => {
    if (lastServerStateJsonRef.current === serverStateJson) return;
    lastServerStateJsonRef.current = serverStateJson;
    expectedStateRef.current = initialStorefrontState;
    setStorefrontState(initialStorefrontState);
    setTheme(initialTheme);
    setSavedThemeJson(serverThemeJson);
    setHasSavedDraft(hasDraft);
    setSaveState('saved');
    setSaveError('');
    setUndoStack([]);
    setRedoStack([]);
  }, [serverStateJson, serverThemeJson, initialStorefrontState, initialTheme, hasDraft]);

  useEffect(() => {
    if (themeJson === savedThemeJson || uploadingAsset || saveState === 'conflict') return;
    setSaveState('saving');
    const timeout = window.setTimeout(async () => {
      if (autosaveInFlightRef.current) return;
      autosaveInFlightRef.current = true;
      const snapshot = themeJson;
      try {
        const result = await autosaveStorefrontThemeDraftAction({
          storeId,
          theme: JSON.parse(snapshot) as StorefrontTheme,
          expectedState: expectedStateRef.current
        });
        if (!result.ok) {
          setSaveState(result.conflict ? 'conflict' : 'error');
          setSaveError(result.message);
          return;
        }
        const nextState = result.expectedState as StorefrontThemeConcurrencyState;
        expectedStateRef.current = nextState;
        setStorefrontState(nextState);
        setSavedThemeJson(snapshot);
        setHasSavedDraft(true);
        setSaveError('');
        setSaveState('saved');
      } catch {
        setSaveState('error');
        setSaveError('Autosave could not reach Commerce. Your last published storefront remains unchanged.');
      } finally {
        autosaveInFlightRef.current = false;
      }
    }, 900);
    return () => window.clearTimeout(timeout);
  }, [themeJson, savedThemeJson, storeId, uploadingAsset]);

  async function saveNamedRevision() {
    const name = revisionName.trim();
    if (!name || name.length > 80 || saveState !== 'saved' || hasUnsavedChanges) return;
    setSaveState('saving');
    try {
      const result = await saveNamedStorefrontThemeRevisionAction({
        storeId,
        theme,
        expectedState: expectedStateRef.current,
        revisionName: name
      });
      if (!result.ok) {
        setSaveState(result.conflict ? 'conflict' : 'error');
        setSaveError(result.message);
        return;
      }
      const nextState = result.expectedState as StorefrontThemeConcurrencyState;
      expectedStateRef.current = nextState;
      setStorefrontState(nextState);
      setSavedThemeJson(themeJson);
      setHasSavedDraft(true);
      setRevisionName('');
      setSaveError('');
      setSaveState('saved');
      router.refresh();
    } catch {
      setSaveState('error');
      setSaveError('The named revision could not be saved. Your existing draft and published storefront are unchanged.');
    }
  }

  function applyStarterTemplate(templateId: StorefrontStarterTemplateId) {
    const template = STOREFRONT_STARTER_TEMPLATES.find((item) => item.id === templateId);
    if (!template) return;
    commitTheme((current) => applyStorefrontStarterTemplate(current, templateId));
    setStarterTemplateNotice(
      template.name + ' is now your private draft. Your products, prices, inventory, customers, orders and published storefront were not changed.'
    );
    setActiveStep('brand');
  }

  function saveCurrentThemeVariant() {
    const name = newThemeName.trim();
    if (!name) return;
    const id = newId('theme');
    const next = saveStorefrontThemeVariant(theme, name, id);
    if (next === theme) {
      setThemeLibraryNotice('Theme name already exists or the eight-theme library is full.');
      return;
    }
    commitTheme(() => next);
    setSelectedSavedThemeId(id);
    setNewThemeName('');
    setThemeLibraryNotice('Your current styling is saved as a reusable theme. Page and section content was not changed.');
  }

  function duplicateSelectedThemeVariant() {
    const source = theme.savedThemes?.find((item) => item.id === selectedSavedThemeId);
    if (!source) return;
    const id = newId('theme');
    const next = duplicateStorefrontThemeVariant(theme, source.id, 'Copy of ' + source.name, id);
    if (next === theme) {
      setThemeLibraryNotice('The theme library is full. Remove a saved theme before duplicating.');
      return;
    }
    commitTheme(() => next);
    setSelectedSavedThemeId(id);
    setThemeLibraryNotice('Theme duplicated. You can customize its styling without changing page content.');
  }

  function applySavedTheme(id: string) {
    setSelectedSavedThemeId(id);
    commitTheme((current) => applyStorefrontThemeVariant(current, id));
    setThemeLibraryNotice('Theme styling switched. Your pages, sections, copy and product merchandising remain unchanged.');
  }

  function removeSelectedThemeVariant() {
    if (!selectedSavedThemeId) return;
    commitTheme((current) => removeStorefrontThemeVariant(current, selectedSavedThemeId));
    setSelectedSavedThemeId('');
    setThemeLibraryNotice('Saved theme removed. Your current design and storefront content are unchanged.');
  }

  async function uploadStorefrontGalleryAssets(sectionId: string, files: FileList) {
    if (uploadingAsset) return;
    const currentSection = theme.sections.find((section) => section.id === sectionId);
    const existing = currentSection?.galleryAssetIds ?? [];
    const selected = Array.from(files).slice(0, Math.max(0, 8 - existing.length));
    if (!selected.length) {
      setAssetError('A gallery can contain up to eight images.');
      return;
    }
    setUploadingAsset(true);
    setAssetError('');
    const uploaded: string[] = [];
    try {
      for (const file of selected) {
        const form = new FormData();
        form.set('store_id', storeId);
        form.set('file', file);
        const response = await fetch('/api/merchant/storefront-media', { method: 'POST', body: form, cache: 'no-store' });
        const result = await response.json().catch(() => ({})) as { asset_id?: string; error?: string };
        if (!response.ok || !result.asset_id) throw new Error(result.error ?? 'One gallery image could not be uploaded.');
        uploaded.push(result.asset_id);
      }
      commitTheme((current) => ({ ...current, sections: current.sections.map((section) => section.id === sectionId
        ? { ...section, galleryAssetIds: [...(section.galleryAssetIds ?? []), ...uploaded].slice(0, 8) }
        : section) }));
    } catch (error) {
      setAssetError(error instanceof Error ? error.message : 'The gallery upload failed. Already uploaded files remain private.');
    } finally {
      setUploadingAsset(false);
    }
  }

  function addStorefrontRedirect() {
    const from = normalizeStorefrontRedirectPath(redirectFrom.trim());
    const to = normalizeStorefrontRedirectPath(redirectTo.trim());
    if (!from || !to || from === to || theme.redirects.some((item) => item.from === from) || theme.redirects.length >= 100) return;
    commitTheme((current) => ({ ...current, redirects: [...current.redirects, { id: newId('redirect'), from, to, permanent: redirectPermanent }] }));
    setRedirectFrom('');
    setRedirectTo('');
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
    setExpandedPageId(page.id);
    setNewPageTitle('');
    setNewPageSlug('');
  }

  function updatePage(pageId: string, changes: Partial<StorefrontPage>) {
    if (changes.slug !== undefined && theme.pages.some((page) => page.id !== pageId && page.slug === changes.slug)) return;
    if (changes.slug !== undefined && (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(changes.slug) || changes.slug.length > 48 || changes.slug === 'home')) return;

    const selectedPage = theme.pages.find((page) => page.id === pageId);
    if (selectedPage?.slug === selectedPreviewPage) {
      if (changes.enabled === false) setSelectedPreviewPage('home');
      else if (changes.slug && changes.slug !== selectedPage.slug) setSelectedPreviewPage(changes.slug);
    }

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

  const previewCategories = [...new Set(previewProducts.map((product) => product.category).filter((category): category is string => Boolean(category)))].sort();
  const previewFeaturedContent = previewProducts.length ? <StorefrontProductGrid
    previewOnly
    products={previewProducts.map((product, index) => ({
      id: product.id ?? 'preview-product-' + index,
      status: product.status,
      title: product.title,
      description: product.description ?? null,
      category: product.category ?? null,
      tags: product.tags ?? [],
      imageUrl: product.imageUrl ?? null,
      variants: (product.variants?.length ? product.variants : [{ title: 'Default', price: product.price ?? 'Price not set' }]).map((variant, variantIndex) => ({
        id: variant.id ?? 'preview-variant-' + index + '-' + variantIndex,
        title: variant.title,
        price: variant.price,
        optionValues: variant.optionValues ?? {}
      }))
    }))}
  /> : <div className="storefront-empty"><span>◇</span><h3>Your products appear here</h3><p>Activate products and add stock to see the live catalogue design.</p></div>;

  function renderPreviewSection(section: StorefrontSection) {
    return <StorefrontSectionRenderer
      key={section.id}
      section={section}
      imageUrlForAsset={storefrontAssetUrl}
      featuredContent={previewFeaturedContent}
      featuredCountLabel={`${previewProducts.length} preview products`}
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


<nav className="store-builder-stepper" aria-label="Store setup progress">
        <div className="store-builder-stepper-heading">
          <span>Store setup</span>
          <strong>Step {activeStepIndex + 1} of {STORE_BUILDER_STEPS.length}</strong>
        </div>
        <ol>
          {STORE_BUILDER_STEPS.map((step, index) => (
            <li key={step.id}>
              <button
                type="button"
                className={activeStep === step.id ? 'is-active' : index < activeStepIndex ? 'is-complete' : ''}
                aria-current={activeStep === step.id ? 'step' : undefined}
                aria-label={"Go to step: " + step.label}
                onClick={() => setActiveStep(step.id)}
              >
                <span className="store-builder-step-number">{index < activeStepIndex ? '✓' : index + 1}</span>
                <span className="store-builder-step-copy"><strong>{step.label}</strong><small>{step.caption}</small></span>
              </button>
            </li>
          ))}
        </ol>
      </nav>

      {assistantApplyNotice ? <p className="notice-success" role="status">{assistantApplyNotice}</p> : null}

      {activeStep === 'start' ? (
        <section className="store-builder-start-step" aria-labelledby="store-builder-start-title">
          <div className="store-builder-step-intro">
            <p className="eyebrow">STEP 1 · GET STARTED</p>
            <h2 id="store-builder-start-title">How would you like to build your store?</h2>
            <p>Start with guided AI assistance or choose a professionally structured template. You can refine every detail before publishing.</p>
          </div>
          {startMethod === 'choose' ? (
            <div className="store-builder-start-choices">
              <button type="button" className="store-builder-start-choice" onClick={() => setStartMethod('assistant')}>
                <span className="store-builder-start-choice-icon" aria-hidden="true">✦</span>
                <span><strong>Build with Commerce AI</strong><small>Describe your business and let the assistant prepare a private first design.</small></span>
                <b aria-hidden="true">→</b>
              </button>
              <button type="button" className="store-builder-start-choice" onClick={() => setStartMethod('template')}>
                <span className="store-builder-start-choice-icon" aria-hidden="true">▦</span>
                <span><strong>Choose a starter template</strong><small>Select a ready-made layout and customise it with your own brand and content.</small></span>
                <b aria-hidden="true">→</b>
              </button>
              <button type="button" className="store-builder-start-skip" onClick={() => setActiveStep('brand')}>I’ll customise the current design manually</button>
            </div>
          ) : (
            <div className="store-builder-start-selected">
              <button type="button" className="back-link store-builder-start-back" onClick={() => setStartMethod('choose')}>← Choose another starting point</button>
              {startMethod === 'assistant' ? (
                <>
<StoreBuilderAssistant
        storeId={storeId}
        storeName={storeName}
        workspaceName={workspaceName}
        currentTheme={theme}
        currency={currency}
        inventoryLocations={inventoryLocations}
        onApply={(nextTheme) => {
          commitTheme(() => nextTheme);
          setAssistantApplyNotice('AI storefront design applied. You are now reviewing it in the Brand step. Review the editor save status to confirm the private draft autosaved. The live storefront remains unchanged until you publish it separately.');
          setActiveStep('brand');
        }}
        onProductConfirmed={(product: StoreBuilderPreviewProduct) =>
          setPreviewProducts((current) => [product, ...current.filter((item) => item.id !== product.id)].slice(0, 6))
        }
      />
                </>
              ) : (
                <>
<section className="surface-card store-starter-template-panel" aria-labelledby="store-starter-template-heading">
        <div className="section-heading">
          <div>
            <p className="eyebrow">START QUICKLY</p>
            <h2 id="store-starter-template-heading">Choose a storefront designed for your business</h2>
            <p className="muted">Each starting point has its own visual direction, homepage structure and category-specific guidance. Choose the closest match; you can customise every section before publishing.</p>
          </div>
        </div>
        <div className="store-starter-template-grid">
          {STOREFRONT_STARTER_TEMPLATES.map((template) => (
            <article className={theme.starterTemplateId === template.id ? 'store-starter-template is-selected' : 'store-starter-template'} key={template.id}>
              <div className={'store-starter-template-art starter-art-' + template.id} aria-hidden="true">
                <div className="starter-storefront-preview">
                  <div className="starter-storefront-preview-topbar">
                    <strong>{template.name.split(' ')[0]}</strong>
                    <div className="starter-storefront-preview-nav"><span>Shop</span><span>Collections</span></div>
                    <b className="starter-storefront-preview-bag">Bag</b>
                  </div>
                  <div
                    className="starter-storefront-preview-hero"
                    role="img"
                    aria-label={STOREFRONT_STARTER_TEMPLATE_VISUALS[template.id].imageAlt}
                  >
                    <Image
                      className="starter-storefront-preview-image"
                      src={STOREFRONT_STARTER_TEMPLATE_VISUALS[template.id].imageUrl}
                      alt=""
                      width={720}
                      height={420}
                      sizes="(max-width: 560px) 100vw, 360px"
                      unoptimized
                    />
                    <div className="starter-storefront-preview-copy">
                      <small>DESIGN PREVIEW · DEMONSTRATION IMAGE</small>
                      <strong>{STOREFRONT_STARTER_TEMPLATE_VISUALS[template.id].previewTitle}</strong>
                      <span>Preview only · upload your own image to publish</span>
                    </div>
                  </div>
                  <div className="starter-storefront-preview-lower">
                    <strong>Explore the store</strong>
                    <div><span>New in</span><span>Collections</span><span>Shop all</span></div>
                  </div>
                </div>
              </div>
              <div className="store-starter-template-copy">
                <strong>{template.name}</strong>
                <small>{template.audience}</small>
                <p>{template.description}</p>
                <span className="store-starter-template-includes">{template.sections.filter((section) => section.enabled).length} homepage sections · {template.pages.length} draft pages</span>
                <p className="store-starter-template-setup">{template.setupNote}</p>
              </div>
              <button
                type="button"
                className={theme.starterTemplateId === template.id ? 'secondary-button' : 'primary-button'}
                aria-pressed={theme.starterTemplateId === template.id}
                onClick={() => applyStarterTemplate(template.id)}
              >
                {theme.starterTemplateId === template.id ? 'Apply again' : 'Use this template'}
              </button>
            </article>
          ))}
        </div>
        <p className="store-builder-help"><strong>How to choose:</strong> Everyday Retail is the flexible starting point for multi-category shops. Specialist templates are tailored for fashion, food, beauty, electronics, home goods, jewellery and books.</p>
        <p className="store-builder-help">Applying a template replaces the current private draft&apos;s page and section layout. It never creates products, invents prices or reviews, changes inventory, or publishes the design. Delivery and returns pages stay disabled until you review their wording.</p>
        <p className="store-builder-help">Templates provide layout and styling only. Commerce does not supply reusable template photography. Upload an image you own or are licensed to use before publishing.</p>
        {starterTemplateNotice ? <p className="notice-success" role="status">{starterTemplateNotice}</p> : null}
      </section>
                </>
              )}
            </div>
          )}
        </section>
      ) : null}

      <div className={'store-builder-layout' + (activeStep === 'start' ? ' is-starting' : '')}>
        <section className="surface-card store-builder-controls" hidden={activeStep === 'start'}>
          <div className="section-heading"><div><h2>Store editor</h2><p className="muted">Editing {storeName} · private draft</p></div></div>
          <form action={saveStorefrontThemeAction} className="store-builder-form">
            <input type="hidden" name="store_id" value={storeId} />
            <input type="hidden" name="theme_json" value={themeJson} />
            <input type="hidden" name="expected_state_json" value={JSON.stringify(storefrontState)} />


<div className="store-builder-step-panel" hidden={activeStep !== 'brand'}>
              <div className="store-builder-panel-intro"><p className="eyebrow">STEP 2 · BRAND</p><h3>Give your store a recognisable identity</h3><p>Choose a visual direction, colours, logo and typography. Your changes remain a private draft.</p></div>
            <fieldset className="store-builder-fieldset">
              <legend>Visual style</legend>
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
              <legend>Saved theme library</legend>
              <label className="store-builder-label">Switch saved theme
                <select aria-label="Saved themes" value={selectedSavedThemeId} onChange={(event) => event.target.value && applySavedTheme(event.target.value)}>
                  <option value="">Choose a saved theme</option>
                  {(theme.savedThemes ?? []).map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
                </select>
              </label>
              <label className="store-builder-label">Name current styling
                <input value={newThemeName} maxLength={60} onChange={(event) => setNewThemeName(event.target.value)} placeholder="e.g. Holiday campaign" />
              </label>
              <div className="store-builder-theme-actions">
                <button type="button" className="secondary-button" onClick={saveCurrentThemeVariant} disabled={!newThemeName.trim() || (theme.savedThemes ?? []).length >= 8}>Save current theme</button>
                <button type="button" className="table-action" onClick={duplicateSelectedThemeVariant} disabled={!selectedSavedThemeId || (theme.savedThemes ?? []).length >= 8}>Duplicate selected</button>
                <button type="button" className="table-action" onClick={removeSelectedThemeVariant} disabled={!selectedSavedThemeId}>Remove selected</button>
              </div>
              {themeLibraryNotice ? <p className="store-builder-help" role="status">{themeLibraryNotice}</p> : null}
              <small>{(theme.savedThemes ?? []).length}/8 saved themes. Switching themes changes visual tokens only; content is preserved.</small>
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
              <div className="store-builder-step-actions">
                <button type="button" className="secondary-button" onClick={() => setActiveStep('start')}>Back</button>
                <button type="button" className="primary-button" onClick={() => setActiveStep('homepage')}>Continue to homepage →</button>
              </div>
            </div>

            <div className="store-builder-step-panel" hidden={activeStep !== 'homepage'}>
              <div className="store-builder-panel-intro"><p className="eyebrow">STEP 3 · HOMEPAGE</p><h3>Arrange the experience customers see first</h3><p>Keep the homepage focused. Expand a section only when you need to edit its content or layout.</p></div>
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
                    <details className="store-builder-section-disclosure" open={index === 0}>
                      <summary className="store-builder-section-summary">
                        <span><strong>{section.title}</strong><small>{SECTION_OPTIONS.find((option) => option.id === section.type)?.name ?? section.type}</small></span>
                        <small>{section.enabled ? 'Visible to customers' : 'Hidden from customers'} · Section {index + 1}</small>
                      </summary>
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
                    <label className="store-builder-label">Section layout
                      <select aria-label={'Layout for ' + section.title} value={section.layout ?? 'standard'} onChange={(event) => updateSection(section.id, { layout: event.target.value as StorefrontSectionLayout })}>
                        <option value="standard">Standard</option><option value="wide">Full width</option><option value="split">Split</option><option value="contained">Contained</option>
                      </select>
                    </label>
                    <label className="store-builder-label">Section spacing
                      <select aria-label={'Spacing for ' + section.title} value={section.spacing ?? 'normal'} onChange={(event) => updateSection(section.id, { spacing: event.target.value as StorefrontSectionSpacing })}>
                        <option value="compact">Compact</option><option value="normal">Normal</option><option value="spacious">Spacious</option>
                      </select>
                    </label>
                    <div className="store-builder-spacing-grid">
                      <label className="store-builder-label">Top margin · {section.marginTop ?? 0}px
                        <input aria-label={'Top margin for ' + section.title} type="range" min="0" max="120" step="4" value={section.marginTop ?? 0} onChange={(event) => updateSection(section.id, { marginTop: Number(event.target.value) })} />
                      </label>
                      <label className="store-builder-label">Bottom margin · {section.marginBottom ?? 0}px
                        <input aria-label={'Bottom margin for ' + section.title} type="range" min="0" max="120" step="4" value={section.marginBottom ?? 0} onChange={(event) => updateSection(section.id, { marginBottom: Number(event.target.value) })} />
                      </label>
                      <label className="store-builder-label">Top padding · {section.paddingTop ?? 0}px
                        <input aria-label={'Top padding for ' + section.title} type="range" min="0" max="120" step="4" value={section.paddingTop ?? 0} onChange={(event) => updateSection(section.id, { paddingTop: Number(event.target.value) })} />
                      </label>
                      <label className="store-builder-label">Bottom padding · {section.paddingBottom ?? 0}px
                        <input aria-label={'Bottom padding for ' + section.title} type="range" min="0" max="120" step="4" value={section.paddingBottom ?? 0} onChange={(event) => updateSection(section.id, { paddingBottom: Number(event.target.value) })} />
                      </label>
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
                    {section.type === 'image_gallery' ? <>
                      <label className="store-builder-label">Gallery images
                        <input type="file" multiple accept="image/jpeg,image/png,image/webp" disabled={uploadingAsset || (section.galleryAssetIds ?? []).length >= 8} onChange={(event) => { if (event.target.files?.length) void uploadStorefrontGalleryAssets(section.id, event.target.files); event.target.value = ''; }} />
                        <small>{(section.galleryAssetIds ?? []).length}/8 images. Each image is validated and stored in the existing private media bucket.</small>
                      </label>
                      {(section.galleryAssetIds ?? []).length ? <div className="store-builder-gallery-thumbs">{(section.galleryAssetIds ?? []).map((assetId) => <Image key={assetId} src={storefrontAssetUrl(assetId)} alt="Gallery image" width={72} height={58} unoptimized />)}
                        <button type="button" className="table-action" onClick={() => updateSection(section.id, { galleryAssetIds: [] })}>Clear gallery</button></div> : null}
                    </> : null}
                    {section.type === 'video' ? <label className="store-builder-label">YouTube or Vimeo URL
                      <input type="url" value={section.videoUrl ?? ''} maxLength={500} placeholder="https://youtu.be/..." onChange={(event) => updateSection(section.id, { videoUrl: event.target.value })} />
                      <small>Only secure YouTube and Vimeo video URLs are embedded.</small>
                    </label> : null}
                    {(section.type === 'hero' || section.type === 'promo_banner' || section.type === 'split_content') ? <label className="store-builder-label">Button label
                      <input value={section.buttonLabel} maxLength={40} onChange={(event) => updateSection(section.id, { buttonLabel: event.target.value })} />
                    </label> : null}
                    <SectionBlocks section={section} onChange={(blocks) => updateSection(section.id, { blocks })} />
                    </details>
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
              <div className="store-builder-step-actions">
                <button type="button" className="secondary-button" onClick={() => setActiveStep('brand')}>← Brand</button>
                <button type="button" className="primary-button" onClick={() => setActiveStep('pages')}>Continue to pages →</button>
              </div>
            </div>

            <div className="store-builder-step-panel" hidden={activeStep !== 'pages'}>
              <div className="store-builder-panel-intro"><p className="eyebrow">STEP 4 · PAGES & SEO</p><h3>Prepare the information customers need</h3><p>Set up your store pages, search appearance and any redirects from old URLs. Optional details can be left for later.</p></div>
            <fieldset className="store-builder-fieldset">
              <legend>SEO and discoverability</legend>
              <p className="store-builder-help">Control how your published storefront appears in search results and social previews. Changes are saved with the draft and go live only when published.</p>
              <label className="store-builder-label">Store title
                <input value={theme.seo.title} maxLength={70} placeholder={storeName + ' | Official Store'} onChange={(event) => commitTheme((current) => ({ ...current, seo: { ...current.seo, title: event.target.value } }))} />
                <small>{theme.seo.title.length}/70 characters. Leave blank to use your store name and homepage heading.</small>
              </label>
              <label className="store-builder-label">Search description
                <textarea value={theme.seo.description} maxLength={320} rows={3} placeholder="Describe your store clearly for search visitors." onChange={(event) => commitTheme((current) => ({ ...current, seo: { ...current.seo, description: event.target.value } }))} />
                <small>{theme.seo.description.length}/320 characters.</small>
              </label>
              <label className="store-builder-label">Canonical URL
                <input type="url" value={theme.seo.canonicalUrl} maxLength={2048} placeholder="https://your-domain.com/" onChange={(event) => commitTheme((current) => ({ ...current, seo: { ...current.seo, canonicalUrl: event.target.value } }))} />
                <small>Optional HTTPS URL. Leave blank to use the current published storefront URL.</small>
              </label>
              <label className="store-builder-label">Social sharing image URL
                <input type="url" value={theme.seo.openGraphImageUrl} maxLength={2048} placeholder="https://cdn.example.com/social-image.jpg" onChange={(event) => commitTheme((current) => ({ ...current, seo: { ...current.seo, openGraphImageUrl: event.target.value } }))} />
                <small>Use a public HTTPS image, ideally 1200 × 630 pixels.</small>
              </label>
              <label className="store-builder-label"><span><input type="checkbox" checked={theme.seo.indexingEnabled} onChange={(event) => commitTheme((current) => ({ ...current, seo: { ...current.seo, indexingEnabled: event.target.checked } }))} /> Allow search engines to index this storefront</span></label>
            </fieldset>

            <fieldset className="store-builder-fieldset">
              <legend>URL redirects</legend>
              <p className="store-builder-help">Redirect old storefront paths to current pages. Destinations stay inside this store; external redirect targets are not accepted.</p>
              {theme.redirects.map((item) => <article className="store-builder-page-editor" key={item.id}>
                <div className="store-builder-page-editor-heading">
                  <strong>{item.from} → {item.to}</strong>
                  <span>{item.permanent ? 'Permanent (308)' : 'Temporary (307)'}</span>
                  <button type="button" className="table-action" onClick={() => commitTheme((current) => ({ ...current, redirects: current.redirects.filter((entry) => entry.id !== item.id) }))}>Remove</button>
                </div>
              </article>)}
              <div className="store-builder-new-page">
                <label className="store-builder-label">Old path
                  <input value={redirectFrom} maxLength={180} placeholder="/old-page" onChange={(event) => setRedirectFrom(event.target.value)} />
                </label>
                <label className="store-builder-label">New path
                  <input value={redirectTo} maxLength={180} placeholder="/new-page" onChange={(event) => setRedirectTo(event.target.value)} />
                </label>
                <label className="store-builder-label"><span><input type="checkbox" checked={redirectPermanent} onChange={(event) => setRedirectPermanent(event.target.checked)} /> Permanent redirect</span></label>
                <button type="button" className="secondary-button" onClick={addStorefrontRedirect} disabled={!normalizeStorefrontRedirectPath(redirectFrom) || !normalizeStorefrontRedirectPath(redirectTo) || redirectFrom.trim() === redirectTo.trim() || theme.redirects.length >= 100 || theme.redirects.some((item) => item.from === redirectFrom.trim())}>＋ Add redirect</button>
                <small>{theme.redirects.length}/100 redirects. Use a store path such as /old-page or /about.</small>
              </div>
            </fieldset>

            <fieldset className="store-builder-fieldset">
              <legend>Pages and page templates</legend>
              <p className="store-builder-help">Create customer-facing pages with story, contact, FAQ or policy layouts. Pages remain hidden until enabled and the design is published.</p>
              {theme.pages.map((page, index) => <details className="store-builder-page-disclosure" key={page.id} open={index === 0 || expandedPageId === page.id}>
                <summary><strong>{page.title}</strong><small>/{page.slug} · {page.template.replaceAll('_', ' ')}</small></summary>
                <article className="store-builder-page-editor">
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
                <label className="store-builder-label">SEO title
                  <input value={page.seoTitle ?? ''} maxLength={70} placeholder={page.title + ' | ' + storeName} onChange={(event) => updatePage(page.id, { seoTitle: event.target.value })} />
                </label>
                <label className="store-builder-label">SEO description
                  <textarea value={page.seoDescription ?? ''} maxLength={320} rows={2} placeholder="A concise description for search results." onChange={(event) => updatePage(page.id, { seoDescription: event.target.value })} />
                </label>
                <label className="store-builder-label">Canonical URL override
                  <input type="url" value={page.canonicalUrl ?? ''} maxLength={2048} placeholder="https://your-domain.com/page" onChange={(event) => updatePage(page.id, { canonicalUrl: event.target.value })} />
                </label>
                <label className="store-builder-label">Social sharing image URL
                  <input type="url" value={page.openGraphImageUrl ?? ''} maxLength={2048} placeholder="https://cdn.example.com/page-image.jpg" onChange={(event) => updatePage(page.id, { openGraphImageUrl: event.target.value })} />
                </label>
                <label className="store-builder-label"><span><input type="checkbox" checked={page.indexingEnabled ?? theme.seo.indexingEnabled} onChange={(event) => updatePage(page.id, { indexingEnabled: event.target.checked })} /> Allow search engines to index this page</span></label>
                <label className="store-builder-label">Page background
                  <select aria-label={'Background for ' + page.title} value={page.background ?? 'inherit'} onChange={(event) => updatePage(page.id, { background: event.target.value === 'inherit' ? undefined : event.target.value as StorefrontTheme['brand']['background'] })}>
                    <option value="inherit">Inherit theme</option><option value="white">White</option><option value="paper">Soft paper</option><option value="warm">Warm cream</option><option value="cool">Cool grey</option>
                  </select>
                </label>
                <label className="store-builder-label">Page content width
                  <select aria-label={'Content width for ' + page.title} value={page.contentWidth ?? 'inherit'} onChange={(event) => updatePage(page.id, { contentWidth: event.target.value === 'inherit' ? undefined : event.target.value as StorefrontTheme['brand']['contentWidth'] })}>
                    <option value="inherit">Inherit theme</option><option value="narrow">Narrow</option><option value="standard">Standard</option><option value="wide">Wide</option>
                  </select>
                </label>
                <label className="store-builder-label">Additional content blocks (one per line)
                  <textarea value={page.blocks.map((block) => block.content).join('\n')} maxLength={6000} rows={3} onChange={(event) => updatePage(page.id, { blocks: event.target.value.split('\n').map((line) => line.trim()).filter(Boolean).slice(0, 12).map((content, index) => ({ id: page.blocks[index]?.id ?? newId('page-block'), type: 'text' as const, content: content.slice(0, 1000) })) })} />
                </label>
                </article>
              </details>)}
              <div className="store-builder-new-page">
                <label className="store-builder-label">New page title<input value={newPageTitle} maxLength={90} onChange={(event) => { setNewPageTitle(event.target.value); setNewPageSlug(event.target.value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')); }} placeholder="Our story" /></label>
                <label className="store-builder-label">Page URL slug<input value={newPageSlug} maxLength={48} onChange={(event) => setNewPageSlug(event.target.value.toLowerCase())} placeholder="our-story" /></label>
                <label className="store-builder-label">Template<select value={newPageTemplate} onChange={(event) => setNewPageTemplate(event.target.value as StorefrontPageTemplate)}><option value="story">About / story</option><option value="contact">Contact</option><option value="faq">FAQ</option><option value="policy">Policy / information</option></select></label>
                <button type="button" className="secondary-button" onClick={addPage} disabled={theme.pages.length >= 20 || !newPageTitle.trim() || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(newPageSlug) || theme.pages.some((page) => page.slug === newPageSlug)}>＋ Add page</button>
                <small>{theme.pages.length}/20 pages. New pages start hidden until you enable them.</small>
              </div>
            </fieldset>
              <div className="store-builder-step-actions">
                <button type="button" className="secondary-button" onClick={() => setActiveStep('homepage')}>← Homepage</button>
                <button type="button" className="primary-button" onClick={() => setActiveStep('review')}>Continue to review →</button>
              </div>
            </div>

            <div className="store-builder-step-panel" hidden={activeStep !== 'review'}>
              <div className="store-builder-panel-intro"><p className="eyebrow">STEP 5 · REVIEW & PUBLISH</p><h3>Review your saved design before launch</h3><p>Autosave keeps your draft private. Publishing is a separate, deliberate action and does not change products, inventory or checkout settings.</p></div>
            <div className="store-builder-save-row">
              <div className="store-builder-save-status" role="status" aria-live="polite">
                <strong>{saveState === 'saving' ? 'Saving draft…' : saveState === 'saved' ? 'All changes saved privately' : saveState === 'conflict' ? 'Editing conflict' : 'Autosave needs attention'}</strong>
                <small>{saveState === 'conflict' || saveState === 'error' ? saveError : 'Autosave keeps this draft private. Customers continue seeing the published design.'}</small>
                {saveState === 'conflict' ? <button type="button" className="table-action" onClick={() => window.location.reload()}>Reload latest version</button> : null}
              </div>
              <button className="primary-button" type="submit" disabled={saveState === 'saving' || saveState === 'conflict'}>Save draft snapshot</button>
            </div>
            <div className="store-builder-named-revision">
              <label className="store-builder-label">Name this revision
                <input value={revisionName} onChange={(event) => setRevisionName(event.target.value)} maxLength={80} placeholder="e.g. Holiday campaign launch" />
              </label>
              <button type="button" className="secondary-button" onClick={() => void saveNamedRevision()}
                disabled={!revisionName.trim() || saveState !== 'saved' || hasUnsavedChanges}>
                Save named revision
              </button>
              <small>Named revisions are retained separately from automatic draft saves.</small>
            </div>
              <div className="store-builder-step-actions">
                <button type="button" className="secondary-button" onClick={() => setActiveStep('pages')}>← Back to pages</button>
              </div>
            </div>
          </form>
          <div className="store-builder-step-panel" hidden={activeStep !== 'review'}>
          <form action={publishStorefrontThemeAction} className="store-builder-publish-form">
            <input type="hidden" name="store_id" value={storeId} />
            <input type="hidden" name="expected_state_json" value={JSON.stringify(storefrontState)} />
            <label className="store-builder-label">Publication name
              <input name="revision_name" value={publishRevisionName} onChange={(event) => setPublishRevisionName(event.target.value)} maxLength={80} />
            </label>
            {storeStatus === 'active' ? <>
              <div><strong>Publish to your storefront</strong><small>{hasUnsavedChanges ? 'Save your latest edits before publishing.' : hasSavedDraft ? 'The saved draft will replace the current published design.' : 'Save a design draft before publishing your next changes.'}</small></div>
              <button className="secondary-button" type="submit" disabled={!hasSavedDraft || hasUnsavedChanges || saveState !== 'saved'}>Publish design</button>
            </> : <p className="fine-print">This store is still a draft. Activate it under Stores & channels before publishing a customer-facing design.</p>}
          </form>
          <section className="store-builder-version-history">
            <div><strong>Version history</strong><small>Every saved or published design keeps a recoverable snapshot. Restoring creates a new draft; it never publishes automatically.</small></div>
            {revisions.length ? revisions.map((revision) => (
              <article key={revision.id}>
                <div><strong>{revision.label}</strong><small>{new Date(revision.createdAt).toLocaleString()}</small></div>
                <div className="store-builder-history-actions">
                  <button type="button" className="table-action" onClick={() => setComparisonRevisionId(current => current === revision.id ? '' : revision.id)}>
                    {comparisonRevisionId === revision.id ? 'Hide comparison' : 'Compare'}
                  </button>
                  <form action={restoreStorefrontThemeRevisionAction}>
                    <input type="hidden" name="store_id" value={storeId} />
                    <input type="hidden" name="revision_id" value={revision.id} />
                    <input type="hidden" name="expected_state_json" value={JSON.stringify(storefrontState)} />
                    <button className="table-action" type="submit">Restore as draft</button>
                  </form>
                </div>
                {comparisonRevisionId === revision.id ? (
                  <ul className="store-builder-change-summary">
                    {summarizeStorefrontThemeChanges(revision.theme, theme).length
                      ? summarizeStorefrontThemeChanges(revision.theme, theme).map((change) => <li key={change}>{change}</li>)
                      : <li>No differences between this revision and the current draft.</li>}
                  </ul>
                ) : null}
              </article>
            )) : <p className="store-builder-help">Your first named or saved revision will appear here. Draft changes autosave automatically.</p>}
            <small>{revisions.length}/20 saved versions retained.</small>
          </section>
          <section className="store-builder-publication-history">
            <div>
              <strong>Publishing history &amp; deployment status</strong>
              <small>Saved drafts remain private. These entries record each design explicitly published to the customer-facing live storefront.</small>
            </div>
            {publications.length ? publications.map((event) => (
              <article key={event.id}>
                <div>
                  <strong>{event.revisionName}</strong>
                  <small>{new Date(event.publishedAt).toLocaleString()} · {event.isRollback ? 'Rollback' : 'Published'} · Revision {event.revisionId.slice(0, 8)}{event.id === currentPublicationId ? ' · Currently live' : ''}</small>
                </div>
                <ul className="store-builder-change-summary">
                  {event.changeSummary.map((change) => <li key={change}>{change}</li>)}
                </ul>
                <div className="publication-status-details">
                  <span>Environment: {event.environment}</span>
                  <span>Content: {event.publicationStatus.replaceAll('_', ' ')}</span>
                  <span>Application deployment: {event.deploymentStatus.replaceAll('_', ' ')}</span>
                </div>
                {storeStatus === 'active' ? (
                  <form action={rollbackStorefrontPublicationAction}>
                    <input type="hidden" name="store_id" value={storeId} />
                    <input type="hidden" name="publication_id" value={event.id} />
                    <input type="hidden" name="expected_state_json" value={JSON.stringify(storefrontState)} />
                    <button className="table-action" type="submit" disabled={event.id === currentPublicationId || saveState !== 'saved' || hasUnsavedChanges}>
                      {event.id === currentPublicationId ? 'Currently live' : 'Rollback live to this version'}
                    </button>
                  </form>
                ) : null}
              </article>
            )) : <p className="store-builder-help">No live publications have been recorded for this store yet.</p>}
            <small>Publishing a theme updates storefront data atomically. It does not trigger a Vercel application deployment; the current deployed application serves the newly published content.</small>
          </section>
            </div>
      </section>

        <section className="store-builder-preview-column">
          <div className="store-builder-preview-toolbar">
            <div><strong>Draft preview</strong><small>Unpublished edits · {selectedPreviewPage === 'home' ? 'Home page' : 'Page: /' + selectedPreviewPage} · {storeName}</small></div>
            <div className="store-builder-preview-tools">
              <label className="store-builder-preview-page-select">Preview page
                <select value={selectedPreviewPage} onChange={(event) => setSelectedPreviewPage(event.target.value)}>
                  <option value="home">Home</option>
                  {theme.pages.filter((page) => page.enabled).map((page) => <option value={page.slug} key={page.id}>{page.title}</option>)}
                </select>
              </label>
              <div className="store-builder-viewport" role="group" aria-label="Preview size">
              <button type="button" className={viewport === 'desktop' ? 'is-active' : ''} aria-pressed={viewport === 'desktop'} onClick={() => setViewport('desktop')}>Desktop</button>
              <button type="button" className={viewport === 'tablet' ? 'is-active' : ''} aria-pressed={viewport === 'tablet'} onClick={() => setViewport('tablet')}>Tablet</button>
              <button type="button" className={viewport === 'mobile' ? 'is-active' : ''} aria-pressed={viewport === 'mobile'} onClick={() => setViewport('mobile')}>Mobile</button>
              </div>
            </div>
          </div>
          <div className={'store-builder-preview-frame' + (viewport === 'mobile' ? ' is-mobile' : viewport === 'tablet' ? ' is-tablet' : '')}>
            <StorefrontRenderer
              workspace={{ slug: workspaceSlug, name: workspaceName }}
              store={{ slug: storeSlug, name: storeName }}
              theme={theme}
              cartItemCount={0}
              previewOnly
              onPreviewNavigate={setSelectedPreviewPage}
              contentPage={selectedPreviewPage === 'home' ? undefined : theme.pages.find((item) => item.slug === selectedPreviewPage && item.enabled)}
              renderSection={renderPreviewSection}
              checkoutContent={selectedPreviewPage === 'home' ? (
                <>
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
                    <p className="storefront-field-hint">The checkout form is preview-only. Customers will use the live, validated checkout on their published store.</p>
                    <button type="button" className="primary-button full-width" disabled>Checkout preview</button>
                    <p className="storefront-privacy">Your payment is handled by the selected payment provider. This store never receives card details.</p>
                  </div>
                </>
              ) : undefined}
            />
          </div>
          <p className="store-builder-preview-note">The preview shows your section order and copy. Live checkout, inventory and Nigerian delivery stay connected to the same Commerce workspace.</p>
        </section>
      </div>
    </div>
  );
}
