import type { OrderRecord, ReconcileReport } from '../domain/types';
import {
  confirmInventoryReservation,
  releaseInventoryReservation,
} from '../inventory/inventory-service';
import type { PaymentGatewayTransport } from '../payment/gateway-port';
import { queryExternalPaymentStatus } from '../payment/payment-client';
import {
  listExpiredPendingOrderRecords,
  transitionOrderRecordStatus,
} from '../storage/orders/order-store';
import { enqueueOrderFulfillmentEvent } from '../storage/outbox/event-outbox';

type ReconcileOutcome = 'paid' | 'cancelled' | 'deferred' | 'superseded';

// 用同一截止时间选取本轮订单，逐笔查单，按处理结果记录订单号。
export async function reconcileExpiredPendingOrders(
  gateway: PaymentGatewayTransport,
  now: number,
): Promise<ReconcileReport> {
  const expired = listExpiredPendingOrderRecords(now);
  const report: ReconcileReport = {
    scannedAt: now,
    paid: [],
    cancelled: [],
    deferred: [],
    superseded: [],
  };

  for (const order of expired) {
    const outcome = await reconcileSinglePendingOrder(order, gateway);
    report[outcome].push(order.orderId);
  }

  return report;
}

export async function reconcileSinglePendingOrder(
  order: OrderRecord,
  gateway: PaymentGatewayTransport,
): Promise<ReconcileOutcome> {
  const { orderId } = order;
  const status = await queryExternalPaymentStatus(gateway, orderId);

  // 支付仍在处理或渠道不可用时继续保留预占，等待下轮扫描。
  if (status === 'PENDING' || status === 'UNKNOWN') return 'deferred';

  // 查单期间回调可能先完成。以存储中的当前状态为准，不覆盖已支付订单。
  const updated = transitionOrderRecordStatus(orderId, {
    from: 'PAYMENT_PENDING',
    to: status === 'PAID' ? 'PAID' : 'CANCELLED',
  }, Date.now());
  if (!updated) return 'superseded';

  if (status === 'CLOSED') {
    releaseInventoryReservation(orderId);
    return 'cancelled';
  }

  confirmInventoryReservation(orderId);
  enqueueOrderFulfillmentEvent(updated);
  return 'paid';
}
