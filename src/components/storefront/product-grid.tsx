import Image from 'next/image';

export type StorefrontProductGridVariant = {
  id: string;
  title: string;
  price: string;
  optionValues?: Record<string, string>;
  inStock?: boolean;
  availableQuantity?: number;
};

export type StorefrontProductGridItem = {
  id: string;
  title: string;
  description: string | null;
  category: string | null;
  tags: string[];
  status?: 'active' | 'draft';
  imageUrl?: string | null;
  variants: StorefrontProductGridVariant[];
};

type Props = {
  products: StorefrontProductGridItem[];
  onAddToCart?: (variantId: string) => void;
  previewOnly?: boolean;
};

/**
 * Shared product-card renderer for both the merchant editor and customer storefront.
 * Differences are limited to the interactive action: preview-only in the editor,
 * stock-aware add-to-cart on the published storefront.
 */
export default function StorefrontProductGrid({
  products,
  onAddToCart,
  previewOnly = false
}: Props) {
  return (
    <div className="storefront-product-grid">
      {products.map((product) => (
        <article className="storefront-product-card" key={product.id}>
          {product.imageUrl
            ? <div className="storefront-product-art"><Image src={product.imageUrl} alt={product.title + ' product image'} width={640} height={360} sizes="(max-width: 600px) calc(100vw - 56px), (max-width: 900px) 50vw, 33vw" quality={75} loading="lazy" unoptimized={previewOnly} className="storefront-product-image" /></div>
            : <div className="storefront-product-art"><span>{product.title.slice(0, 1).toUpperCase()}</span></div>}
          <div className="storefront-product-copy">
            {previewOnly && product.status === 'draft' ? <span className="storefront-product-state">Private draft · not live</span> : null}
            <h3>{product.title}</h3>
            <p>{product.description || 'Quality selected by the store.'}</p>
            {(product.category || product.tags.length) ? <div className="storefront-taxonomy">
              {product.category ? <span className="storefront-category-label">{product.category}</span> : null}
              {product.tags.map((tag) => <span key={tag}>{tag}</span>)}
            </div> : null}
            <div className="storefront-variants">
              {product.variants.map((variant) => (
                <div className="storefront-variant" key={variant.id}>
                  <div><strong>{variant.title}</strong><b>{variant.price}</b></div>
                  {!previewOnly ? <p className="storefront-variant-availability">
                    {variant.inStock
                      ? `In stock · ${Number.isSafeInteger(variant.availableQuantity) ? variant.availableQuantity : 'Available'}`
                      : 'Currently unavailable'}
                  </p> : null}
                  {Object.entries(variant.optionValues ?? {}).length
                    ? <div className="storefront-variant-options">{Object.entries(variant.optionValues ?? {}).map(([name, value]) => <span key={name}>{name}: {value}</span>)}</div>
                    : null}
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={previewOnly || !variant.inStock}
                    onClick={() => onAddToCart?.(variant.id)}
                  >
                    {previewOnly ? 'Preview only' : variant.inStock ? 'Add +' : 'Out of stock'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </article>
      ))}
    </div>
  );
}
