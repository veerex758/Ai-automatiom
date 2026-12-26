import type { StorefrontPage } from '@/lib/storefront-theme';

type Props = {
  page: StorefrontPage;
  storeName: string;
  storeHref: string;
};

/** Canonical page body shared by the editor preview and published custom pages. */
export default function StorefrontContentPageRenderer({
  page, storeName, storeHref
}: Props) {
  return (
    <article className={['storefront-content-article storefront-page-template-' + page.template, page.background ? 'storefront-page-background-' + page.background : '', page.contentWidth ? 'storefront-page-width-' + page.contentWidth : ''].filter(Boolean).join(' ')}>
      <p className="eyebrow">{page.template === 'policy' ? 'CUSTOMER INFORMATION' : page.template === 'contact' ? 'GET IN TOUCH' : page.template === 'faq' ? 'HELP & INFORMATION' : 'OUR STORY'}</p>
      <h1>{page.title}</h1>
      <p className="storefront-content-body">{page.body}</p>
      <div className="storefront-content-blocks">
        {page.blocks.map((block) => block.type === 'button'
          ? <a className="storefront-block-link" href={block.href ?? '#'} key={block.id}>{block.content} ↗</a>
          : block.type === 'badge'
            ? <span className="storefront-block-badge" key={block.id}>{block.content}</span>
            : page.template === 'faq'
              ? <details key={block.id}><summary>{block.content.split('?')[0].slice(0, 110)}?</summary><p>{block.content.includes('?') ? block.content.slice(block.content.indexOf('?') + 1).trim() : block.content}</p></details>
              : <p key={block.id}>{block.content}</p>)}
      </div>
      <a className="primary-button" href={storeHref}>Return to {storeName}</a>
    </article>
  );
}
