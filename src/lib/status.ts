export const STATUS_LABEL: Record<string, string> = {
  pending_payment: 'Waiting for payment', paid: 'Confirmed', packed: 'Packed', dispatched: 'Shipped', out_for_delivery: 'Out for delivery',
  delivered: 'Delivered', cancelled: 'Cancelled', expired: 'Not paid', return_requested: 'Return requested', returned: 'Returned', refunded: 'Refunded',
};
export const TRACK_STEPS = ['paid', 'packed', 'dispatched', 'out_for_delivery', 'delivered'] as const;
