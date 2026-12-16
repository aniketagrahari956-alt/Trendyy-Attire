import 'server-only';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { emailLayout, sendEmail } from '@/lib/email';
import { sendWhatsAppTemplate } from '@/lib/whatsapp';
import { inr } from '@/lib/money';
import { publicEnv } from '@/lib/public-env';
import { invoiceButtonParam, invoicePath } from '@/lib/links';

type Event = 'paid' | 'dispatched' | 'delivered';

type OrderRow = {
  id: string; number: number; user_id: string; contact_name: string; contact_phone: string; contact_email: string | null;
  total_paise: number; courier: string | null; tracking_url: string | null;
};

// Sends the customer an email and (if they opted in) a WhatsApp message. Failures are logged, never thrown,
// so a slow email provider can never block a payment or a status change.
export async function notifyOrder(orderId: string, event: Event) {
  try {
    const db = supabaseAdmin();
    const { data: o } = await db.from('orders')
      .select('id, number, user_id, contact_name, contact_phone, contact_email, total_paise, courier, tracking_url')
      .eq('id', orderId).single<OrderRow>();
    if (!o) return;
    const { data: profile } = await db.from('profiles').select('whatsapp_opt_in, whatsapp_blocked, email').eq('id', o.user_id)
      .single<{ whatsapp_opt_in: boolean; whatsapp_blocked: boolean; email: string | null }>();
    if (profile?.whatsapp_blocked) profile.whatsapp_opt_in = false;
    const first = o.contact_name.split(' ')[0] ?? 'there';
    const orderUrl = `${publicEnv.siteUrl}/order/${o.number}`;
    const email = o.contact_email ?? profile?.email ?? null;
    const tasks: Promise<unknown>[] = [];
    // Order updates go out straight away (no queue) and are logged in the outbox so delivery receipts show in Admin → WhatsApp.
    const wa = (template: string, params: string[], button?: string) => tasks.push(
      sendWhatsAppTemplate(o.contact_phone, template, params, button).then(async (r) => {
        if (r.skipped) return;
        await db.from('wa_outbox').insert({
          user_id: o.user_id, phone: o.contact_phone, template, params, button_param: button ?? null, category: 'utility',
          purpose: template === 'order_confirmed' ? 'invoice' : 'order', ref: `order:${o.id}:${template}`, status: 'sent',
          wa_message_id: r.id, sent_at: new Date().toISOString(), attempts: 1,
        });
      }));

    if (event === 'paid') {
      if (email) tasks.push(sendEmail(email, `Order #${o.number} confirmed`, emailLayout('Thank you for your order',
        [`Hi ${first}, we have received your payment of ${inr(o.total_paise)}.`, `Order number: #${o.number}. We will pack it within 24–48 hours.`,
          `Your GST bill: ${publicEnv.siteUrl}${invoicePath(o.number)}`],
        { label: 'View your order', href: orderUrl })));
      // The confirmation carries a "View bill" button that opens the signed bill link.
      if (profile?.whatsapp_opt_in) wa('order_confirmed', [first, String(o.number), inr(o.total_paise)], invoiceButtonParam(o.number));
    }
    if (event === 'dispatched') {
      const track = o.tracking_url ?? orderUrl;
      if (email) tasks.push(sendEmail(email, `Order #${o.number} is on its way`, emailLayout('Your order has shipped',
        [`Hi ${first}, order #${o.number} has been handed to ${o.courier ?? 'our courier'}.`], { label: 'Track your parcel', href: track })));
      if (profile?.whatsapp_opt_in) wa('order_shipped', [String(o.number), o.courier ?? 'our courier', track]);
    }
    if (event === 'delivered') {
      if (email) tasks.push(sendEmail(email, `Order #${o.number} delivered`, emailLayout('Delivered. How does it fit?',
        [`Hi ${first}, your order #${o.number} was delivered.`, 'A short review helps other shoppers pick the right size.'],
        { label: 'Write a review', href: `${publicEnv.siteUrl}/account` })));
      if (profile?.whatsapp_opt_in) wa('order_delivered', [String(o.number), `${publicEnv.siteUrl}/account`]);
    }
    const results = await Promise.allSettled(tasks);
    results.forEach((r) => { if (r.status === 'rejected') console.error(`notify ${event} #${o.number}:`, String(r.reason)); });
  } catch (e) {
    console.error('notify failed:', String(e));
  }
}
