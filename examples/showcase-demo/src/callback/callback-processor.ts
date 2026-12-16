import type { WebhookPayload, WebhookResult } from '../domain/types';
import { confirmInventoryReservation } from '../inventory/inventory-service';
import { tryAcquireWebhookEventId } from '../storage/idempotency/idempotency-ledger';
import { findOrderRecordById, transitionOrderRecordStatus } from '../storage/orders/order-store';
import { enqueueOrderFulfillmentEvent } from '../storage/outbox/event-outbox';

export function processPaymentWebhook(payload: WebhookPayload): WebhookResult {
  const { orderId, amountCents, eventId } = payload;
  const order = findOrderRecordById(orderId);
  if (!order || order.amountCents !== amountCents) return 'invalid_order';

  // 先核对订单和金额，避免错误通知占用有效事件号。
  if (!tryAcquireWebhookEventId(eventId)) return 'duplicate';

  const now = Date.now();
  if (order.status === 'CANCELLED') {
    // 预占已释放，不能承诺发货。保留冲突状态供人工核查。
    transitionOrderRecordStatus(orderId, {
      from: 'CANCELLED',
      to: 'MANUAL_REVIEW',
    }, now);
    return 'manual_review';
  }

  const paid = transitionOrderRecordStatus(orderId, {
    from: 'PAYMENT_PENDING',
    to: 'PAID',
  }, now);

  // 另一条事件或更早的对账已处理本单，无需再次核销库存。
  if (!paid) return 'duplicate';

  confirmInventoryReservation(orderId);
  enqueueOrderFulfillmentEvent(paid);
  return 'fulfilled';
}
