// The WhatsApp templates this shop uses. Create each one in Meta Business Manager → WhatsApp Manager →
// Message templates, with exactly this name, category and language "English" (en). Replace YOUR-DOMAIN.
// Meta reviews each template (usually minutes, up to 48 hours) and may move a Utility template to Marketing.

export type WaTemplate = {
  name: string; category: 'UTILITY' | 'MARKETING'; use: string; body: string;
  button?: { text: string; url: string }; footer?: string; sample: string[]; buttonSample?: string;
};

export const WA_TEMPLATES: WaTemplate[] = [
  { name: 'order_confirmed', category: 'UTILITY', use: 'Sent automatically when payment is received (includes the bill button)',
    body: 'Hi {{1}}, thank you for shopping with Trendyy Attire. Your order #{{2}} for {{3}} is confirmed and will be packed within 24 to 48 hours.',
    button: { text: 'View bill', url: 'https://YOUR-DOMAIN/invoice/{{1}}' }, sample: ['Asha', '10001', '₹1,299'], buttonSample: '10001?t=3f9a0c' },
  { name: 'order_shipped', category: 'UTILITY', use: 'Sent when the parcel is dispatched',
    body: 'Your Trendyy Attire order #{{1}} is on its way with {{2}}. Track it here: {{3}}', sample: ['10001', 'Delhivery', 'https://YOUR-DOMAIN/order/10001'] },
  { name: 'order_delivered', category: 'UTILITY', use: 'Sent when the courier marks it delivered',
    body: 'Your Trendyy Attire order #{{1}} was delivered. Tell us how it fits: {{2}}', sample: ['10001', 'https://YOUR-DOMAIN/account'] },
  { name: 'order_invoice', category: 'UTILITY', use: '“Send bill on WhatsApp” button on an order',
    body: 'Hi {{1}}, here is your bill {{2}} for Trendyy Attire order #{{3}}.',
    button: { text: 'View bill', url: 'https://YOUR-DOMAIN/invoice/{{1}}' }, sample: ['Asha', 'TA/26-27/000001', '10001'], buttonSample: '10001?t=3f9a0c' },
  { name: 'back_in_stock', category: 'MARKETING', use: 'Automatic, when a size someone asked about is restocked',
    body: 'Hi {{1}}, good news: {{2}} is back in stock at Trendyy Attire. Popular sizes go quickly.',
    button: { text: 'Shop now', url: 'https://YOUR-DOMAIN/product/{{1}}' }, footer: 'Reply STOP to stop these messages', sample: ['Asha', 'Sand Oversized Hoodie (size M)'], buttonSample: 'sand-hoodie' },
  { name: 'new_arrival', category: 'MARKETING', use: 'Tell people who like a category about a new product',
    body: 'Hi {{1}}, {{2}} just landed in our {{3}} collection. Take a look before your size sells out.',
    button: { text: 'See it', url: 'https://YOUR-DOMAIN/product/{{1}}' }, footer: 'Reply STOP to stop these messages', sample: ['Asha', 'Rust Linen Kurta', 'Ethnic'], buttonSample: 'rust-linen-kurta' },
  { name: 'festive_offer', category: 'MARKETING', use: 'Broadcasts for a festival or season theme',
    body: 'Hi {{1}}, our {{2}} is live: {{3}}. Shop the collection before it ends.',
    button: { text: 'Shop the edit', url: 'https://YOUR-DOMAIN/collections/{{1}}' }, footer: 'Reply STOP to stop these messages', sample: ['Asha', 'Diwali edit', 'festive kurtas from ₹999'], buttonSample: 'diwali-2026' },
  { name: 'catalogue_update', category: 'MARKETING', use: 'Broadcasts about new drops or restocks across the shop',
    body: 'Hi {{1}}, {{2}} Tap below to see what is new at Trendyy Attire.',
    button: { text: 'See what’s new', url: 'https://YOUR-DOMAIN/{{1}}' }, footer: 'Reply STOP to stop these messages', sample: ['Asha', 'Our winter jackets and hoodies are back in all sizes.'], buttonSample: 'shop?sort=new' },
  { name: 'cart_reminder', category: 'MARKETING', use: 'Agent: someone left items in their bag',
    body: 'Hi {{1}}, you left {{2}} in your bag. It is still available in your size. Want us to help you check out?',
    button: { text: 'Open product', url: 'https://YOUR-DOMAIN/product/{{1}}' }, footer: 'Reply STOP to stop these messages', sample: ['Asha', 'Mid-Wash Slim Jeans'], buttonSample: 'mid-jeans' },
  { name: 'browse_followup', category: 'MARKETING', use: 'Agent: someone looked at products but did not add to bag',
    body: 'Hi {{1}}, still thinking about {{2}}? We picked a few similar styles you might like too.',
    button: { text: 'Take a look', url: 'https://YOUR-DOMAIN/product/{{1}}' }, footer: 'Reply STOP to stop these messages', sample: ['Asha', 'the Sand Oversized Hoodie'], buttonSample: 'sand-hoodie' },
  { name: 'personal_offer', category: 'MARKETING', use: 'Agent: one-time personal coupon',
    body: 'Hi {{1}}, here is {{2}}% off just for you on {{3}}. Use code {{4}} before {{5}}.',
    button: { text: 'Shop now', url: 'https://YOUR-DOMAIN/product/{{1}}' }, footer: 'Reply STOP to stop these messages', sample: ['Asha', '10', 'Mid-Wash Slim Jeans', 'TA4F2A91C0', '17 Dec'], buttonSample: 'mid-jeans' },
];

export const templateByName = (n: string) => WA_TEMPLATES.find((t) => t.name === n) ?? null;
export const paramCount = (body: string) => new Set(body.match(/\{\{\d+\}\}/g) ?? []).size;

// Rough cost guide only. Meta's India rates (per delivered message, before 18% GST) change from time to time:
// check business.whatsapp.com/products/platform-pricing before budgeting.
export const APPROX_INR = { MARKETING: 0.9, UTILITY: 0.12 } as const;
