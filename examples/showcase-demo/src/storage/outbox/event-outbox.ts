import type { OrderRecord, OutboxEvent } from '../../domain/types';

const pending = new Map<string, OutboxEvent>();

// 回调和对账使用同一个事件键。此处只写入待投递事件。
export function enqueueOrderFulfillmentEvent(order: OrderRecord): OutboxEvent {
  if (order.status !== 'PAID') throw new Error('仅已支付订单可进入履约队列');

  const id = 'order.paid:' + order.orderId;
  const existing = pending.get(id);
  if (existing) return { ...existing };

  const event: OutboxEvent = {
    id,
    type: 'order.paid',
    orderId: order.orderId,
    sku: order.sku,
    quantity: order.quantity,
    createdAt: order.updatedAt,
  };
  pending.set(id, event);
  return { ...event };
}

export function listPendingFulfillmentEvents(): OutboxEvent[] {
  return Array.from(pending.values(), event => ({ ...event }));
}
