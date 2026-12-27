import Image from 'next/image';
import type { CSSProperties, ReactNode } from 'react';
import { normalizeStorefrontVideoUrl, STOREFRONT_STARTER_TEMPLATE_VISUALS, type StorefrontSection, type StorefrontStarterTemplateId } from '@/lib/storefront-theme';

type Props = {
  section: StorefrontSection;
  imageUrlForAsset: (assetId: string) => string;
  starterTemplateId?: StorefrontStarterTemplateId | null;
  featuredContent?: ReactNode;
  featuredCountLabel?: string;
  categories?: string[];
  showCategories?: boolean;
  activeCategory?: string;
  onCategoryChange?: (category: string) => void;
  categoryControlsDisabled?: boolean;
  optimizeImages?: boolean;
};

/**
 * The canonical storefront section renderer. Both the public storefront and
 * the merchant's visual editor use this component so design previews cannot
 * silently drift into a separate, approximate implementation.
 */
export default function StorefrontSectionRenderer({
  section,
  imageUrlForAsset,
  starterTemplateId,
  featuredContent,
  featuredCountLabel,
  categories = [],
  showCategories = true,
  activeCategory = '',
  onCategoryChange,
  categoryControlsDisabled = false,
  optimizeImages = false
}: Props) {
  const blocks = section.blocks.filter((block) => block.content.trim());
  const sectionClass = (base: string) => [base, 'storefront-section-layout-' + (section.layout ?? 'standard'), 'storefront-section-spacing-' + (section.spacing ?? 'normal')].join(' ');
  const sectionStyle: CSSProperties = {
    ...(section.marginTop !== undefined ? { marginTop: section.marginTop } : {}),
    ...(section.marginBottom !== undefined ? { marginBottom: section.marginBottom } : {}),
    ...(section.paddingTop !== undefined ? { paddingTop: section.paddingTop } : {}),
    ...(section.paddingBottom !== undefined ? { paddingBottom: section.paddingBottom } : {})
  };
  const starterVisual = starterTemplateId
    ? STOREFRONT_STARTER_TEMPLATE_VISUALS[starterTemplateId]
    : null;
  const image = (className = 'storefront-section-image') => {
    if (section.imageAssetId) {
      return <Image
        className={className}
        src={imageUrlForAsset(section.imageAssetId)}
        alt={section.imageAlt || section.title}
        width={1200}
        height={500}
        sizes={className.includes('hero') ? '100vw' : '(max-width: 760px) calc(100vw - 28px), (max-width: 1200px) 90vw, 1200px'}
        quality={75}
        priority={optimizeImages && section.type === 'hero' ? true : undefined}
        loading={optimizeImages && section.type === 'hero' ? undefined : 'lazy'}
        unoptimized={!optimizeImages}
      />;
    }

    if (section.type === 'hero' && starterVisual) {
      return <div
        className={className + ' storefront-template-hero-image'}
        aria-hidden="true"
        style={{
          backgroundImage: `linear-gradient(95deg, rgba(10, 20, 14, .74) 0%, rgba(10, 20, 14, .32) 54%, rgba(10, 20, 14, .08) 100%), url("${starterVisual.imageUrl}")`
        }}
      />;
    }

    return null;
  };
  const blockLink = (block: typeof blocks[number]) =>
    <a className="storefront-block-link" href={block.href ?? '#catalogue'} key={block.id}>{block.content} ↗</a>;

  if (section.type === 'hero') {
    return <section className={sectionClass('storefront-hero')} key={section.id} style={sectionStyle}>
      {image('storefront-section-image storefront-hero-image')}
      <p className="eyebrow">THE OFFICIAL STORE</p>
      <h1>{section.title}</h1>
      <p>{section.body}</p>
      <a className="primary-button" href="#catalogue">{section.buttonLabel || 'Explore the catalogue'} <span>↓</span></a>
      {blocks.map((block) => block.type === 'button'
        ? blockLink(block)
        : block.type === 'badge'
          ? <span className="storefront-block-badge" key={block.id}>{block.content}</span>
          : <p className="storefront-section-block" key={block.id}>{block.content}</p>)}
    </section>;
  }

  if (section.type === 'featured_products') {
    return <section className={sectionClass('storefront-catalogue storefront-page-section')} key={section.id} style={sectionStyle}>
      {image()}
      <div className="storefront-section-heading">
        <div><p className="eyebrow">THE COLLECTION</p><h2>{section.title}</h2><p className="storefront-section-description">{section.body}</p></div>
        <span>{featuredCountLabel ?? 'Preview products'}</span>
      </div>
      {featuredContent ?? <div className="storefront-empty"><span>◇</span><h3>Products are being prepared</h3><p>This store has not published any in-stock products yet. Please check back soon.</p></div>}
      {blocks.map((block) => block.type === 'button'
        ? blockLink(block)
        : block.type === 'badge'
          ? <span className="storefront-block-badge" key={block.id}>{block.content}</span>
          : <p className="storefront-section-block" key={block.id}>{block.content}</p>)}
    </section>;
  }

  if (section.type === 'category_list') {
    if (!showCategories || !categories.length) return null;
    return <section className={sectionClass('storefront-category-section storefront-page-section')} key={section.id} style={sectionStyle}>
      {image()}
      <div><p className="eyebrow">BROWSE THE STORE</p><h2>{section.title}</h2><p>{section.body}</p></div>
      <div className="storefront-category-filter" role="group" aria-label="Filter by category">
        <button type="button" className={activeCategory ? 'secondary-button' : 'primary-button'} aria-pressed={!activeCategory}
          disabled={categoryControlsDisabled} onClick={() => onCategoryChange?.('')}>All categories</button>
        {categories.map((category) => <button type="button" key={category}
          className={activeCategory === category ? 'primary-button' : 'secondary-button'}
          aria-pressed={activeCategory === category} disabled={categoryControlsDisabled}
          onClick={() => onCategoryChange?.(category)}>{category}</button>)}
      </div>
      {blocks.map((block) => block.type === 'button'
        ? blockLink(block)
        : block.type === 'badge'
          ? <span className="storefront-block-badge" key={block.id}>{block.content}</span>
          : <p className="storefront-section-block" key={block.id}>{block.content}</p>)}
    </section>;
  }

  if (section.type === 'promo_banner') {
    return <section className={sectionClass('storefront-promo-section storefront-page-section')} key={section.id} style={sectionStyle}>
      {image()}
      <div><p className="eyebrow">FROM OUR STORE</p><h2>{section.title}</h2><p>{section.body}</p></div>
      {section.buttonLabel ? <a className="primary-button" href="#catalogue">{section.buttonLabel} ↗</a> : null}
      <div className="storefront-promo-blocks">{blocks.map((block) => block.type === 'button'
        ? blockLink(block)
        : <span className={block.type === 'badge' ? 'storefront-block-badge' : ''} key={block.id}>{block.content}</span>)}</div>
    </section>;
  }

  if (section.type === 'benefits') {
    return <section className={sectionClass('storefront-benefits-section storefront-page-section')} key={section.id} style={sectionStyle}>
      {image()}
      <div><h2>{section.title}</h2><p>{section.body}</p></div>
      <div className="storefront-benefits-list">{blocks.map((block) => block.type === 'button'
        ? blockLink(block)
        : <span key={block.id}>{block.content}</span>)}</div>
    </section>;
  }

  if (section.type === 'faq') {
    return <section className={sectionClass('storefront-faq-section storefront-page-section')} key={section.id} style={sectionStyle}>
      {image()}
      <div><p className="eyebrow">HELP & INFORMATION</p><h2>{section.title}</h2><p>{section.body}</p></div>
      <div>{blocks.map((block) => block.type === 'text'
        ? <details key={block.id}><summary>{block.content.split('?')[0].slice(0, 110)}?</summary><p>{block.content.includes('?') ? block.content.slice(block.content.indexOf('?') + 1).trim() : block.content}</p></details>
        : block.type === 'button'
          ? blockLink(block)
          : <span className="storefront-block-badge" key={block.id}>{block.content}</span>)}</div>
    </section>;
  }

  if (section.type === 'image_gallery') {
    return <section className={sectionClass('storefront-gallery-section storefront-page-section')} key={section.id} style={sectionStyle}>
      <div><p className="eyebrow">GALLERY</p><h2>{section.title}</h2><p>{section.body}</p></div>
      <div className="storefront-image-gallery">
        {(section.galleryAssetIds ?? []).map((assetId) => <Image key={assetId} src={imageUrlForAsset(assetId)} alt={section.imageAlt || section.title} width={800} height={600} sizes="(max-width: 760px) 50vw, 33vw" quality={75} loading="lazy" unoptimized={!optimizeImages} />)}
        {!(section.galleryAssetIds ?? []).length && image()}
      </div>
    </section>;
  }

  if (section.type === 'video') {
    const embedUrl = section.videoUrl ? normalizeStorefrontVideoUrl(section.videoUrl) : null;
    return <section className={sectionClass('storefront-video-section storefront-page-section')} key={section.id} style={sectionStyle}>
      <div><p className="eyebrow">WATCH</p><h2>{section.title}</h2><p>{section.body}</p></div>
      {embedUrl ? <div className="storefront-video-frame"><iframe src={embedUrl} title={section.title} loading="lazy" sandbox="allow-scripts allow-same-origin allow-presentation" allow="accelerometer; encrypted-media; picture-in-picture" referrerPolicy="strict-origin-when-cross-origin" allowFullScreen /></div> : <p className="storefront-video-placeholder">Add a valid YouTube or Vimeo link to show your video.</p>}
    </section>;
  }

  if (section.type === 'testimonials') {
    return <section className={sectionClass('storefront-testimonials-section storefront-page-section')} key={section.id} style={sectionStyle}>
      <div><p className="eyebrow">CUSTOMER STORIES</p><h2>{section.title}</h2><p>{section.body}</p></div>
      <div className="storefront-testimonial-grid">{blocks.map((block) => <blockquote key={block.id}>{block.content}</blockquote>)}</div>
    </section>;
  }

  if (section.type === 'split_content') {
    return <section className={sectionClass('storefront-split-section storefront-page-section')} key={section.id} style={sectionStyle}>
      {image('storefront-section-image storefront-split-image')}
      <div><p className="eyebrow">OUR APPROACH</p><h2>{section.title}</h2><p>{section.body}</p>{section.buttonLabel ? <a className="primary-button" href="#catalogue">{section.buttonLabel} ↗</a> : null}
        {blocks.map((block) => block.type === 'button' ? blockLink(block) : <p className="storefront-section-block" key={block.id}>{block.content}</p>)}
      </div>
    </section>;
  }

  return <footer className={sectionClass('storefront-custom-footer')} key={section.id} style={sectionStyle}>
    {image()}
    <strong>{section.title}</strong><p>{section.body}</p>
    <div>{blocks.map((block) => block.type === 'button'
      ? blockLink(block)
      : <span key={block.id}>{block.content}</span>)}</div>
  </footer>;
}
