'use client';
import { useEffect } from 'react';

// Reports a product view after the shopper has actually looked for a moment. The server decides
// whether it may be stored (consent), so this sends nothing personal.
export function Track({ kind, productId }: { kind: 'view_product' | 'view_collection'; productId?: string }) {
  useEffect(() => {
    const t = setTimeout(() => {
      fetch('/api/track', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, product_id: productId ?? null }), keepalive: true }).catch(() => {});
    }, 1500);
    return () => clearTimeout(t);
  }, [kind, productId]);
  return null;
}
