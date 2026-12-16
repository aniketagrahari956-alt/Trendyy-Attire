import Link from 'next/link';
import Image from 'next/image';
import type { Product, Rating } from '@/lib/catalog';
import { priceRange, inStock } from '@/lib/catalog';
import { inr, percentOff } from '@/lib/money';
import { productImageUrl } from '@/lib/storage';

export function ProductCard({ p, rating, priority = false }: { p: Product; rating?: Rating; priority?: boolean }) {
  const { price, mrp } = priceRange(p);
  const img = p.product_images[0];
  const badge = p.tag === 'soon' ? 'Coming soon' : !inStock(p) ? 'Sold out'
    : p.auto_badge === 'price_drop' ? 'Price drop' : p.auto_badge === 'trending' ? 'Trending'
    : p.tag === 'new' ? 'New' : p.tag === 'best' ? 'Bestseller' : null;
  const tone = p.auto_badge === 'price_drop' && inStock(p) ? ' drop' : p.auto_badge === 'trending' && inStock(p) ? ' hot' : '';
  return (
    <Link href={`/product/${p.slug}`} className="card">
      <div className="media">
        <Image src={productImageUrl(img?.path)} alt={img?.alt || p.name} fill sizes="(max-width: 640px) 50vw, (max-width: 980px) 33vw, 25vw" priority={priority} />
        {badge && <span className={`bdg${tone}`}>{badge}</span>}
      </div>
      <h3>{p.name}</h3>
      <div className="price">
        <b>{inr(price)}</b>
        {mrp > price && <><s>{inr(mrp)}</s><span className="off">{percentOff(price, mrp)}% off</span></>}
      </div>
      {rating && rating.total > 0 && <div className="stars" aria-label={`Rated ${rating.average} out of 5`}>{'★'.repeat(Math.round(rating.average))}<span className="muted"> ({rating.total})</span></div>}
    </Link>
  );
}
