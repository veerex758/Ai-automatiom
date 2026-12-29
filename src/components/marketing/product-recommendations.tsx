import Image from 'next/image';
import Link from 'next/link';
import { formatMinorAmount } from '@/lib/money';

type Recommendation={
  product_id:string;product_slug:string;product_title:string;product_description:string|null;
  product_category:string|null;product_image_url:string|null;price_minor:number;currency:string;
  store_name:string;store_slug:string;workspace_name:string;workspace_slug:string;
};
type Props={items:Recommendation[];referralCode?:string};

export default function ProductRecommendations({items,referralCode}:Props){
  if(!items.length)return null;
  const referral=referralCode?'?referral_code='+encodeURIComponent(referralCode):'';
  return <section className="public-product-recommendations">
    <p className="eyebrow">MORE FROM THIS STORE</p>
    <h2>You may also like</h2>
    <div className="discover-grid">
      {items.map(item=>{
        const href='/p/'+encodeURIComponent(item.workspace_slug)+'/'+encodeURIComponent(item.store_slug)+'/'+encodeURIComponent(item.product_slug)+referral;
        return <article className="discover-product-card" key={item.product_id}>
          <Link href={href} className="discover-product-image">
            {item.product_image_url
              ?<Image src={item.product_image_url} alt={item.product_title} width={640} height={480} sizes="(max-width: 600px) 50vw, 25vw"/>
              :<span aria-hidden="true">{item.product_title.slice(0,1).toUpperCase()}</span>}
          </Link>
          <div className="discover-product-copy">
            {item.product_category?<small>{item.product_category}</small>:null}
            <h3><Link href={href}>{item.product_title}</Link></h3>
            <strong>{formatMinorAmount(Number(item.price_minor),item.currency)}</strong>
            <Link className="discover-store-link" href={'/s/'+encodeURIComponent(item.workspace_slug)+'/'+encodeURIComponent(item.store_slug)+referral}>{item.store_name}</Link>
          </div>
        </article>;
      })}
    </div>
  </section>;
}
