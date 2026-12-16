import type { OrderRecord, StockReservation } from '../../domain/types';

const orders = new Map<string, OrderRecord>();
const paymentWindow = 15 * 60 * 1000;

export function insertPendingOrder(
  reservation: StockReservation,
  customerId: string,
  now: number,
): OrderRecord {
  if (orders.has(reservation.orderId)) {
    throw new Error('不能覆盖已有订单');
  }

  const record: OrderRecord = {
    ...reservation,
    customerId,
    status: 'PAYMENT_PENDING',
    expiresAt: now + paymentWindow,
    updatedAt: now,
  };

  orders.set(record.orderId, record);
  return { ...record };
}

// 返回独立快照，调用者不能绕过条件更新直接改写订单。
export function findOrderRecordById(orderId: string): OrderRecord | undefined {
  const record = orders.get(orderId);
  return record && { ...record };
}

type StatusChange =
  | { from: 'PAYMENT_PENDING'; to: 'PAID' | 'CANCELLED' }
  | { from: 'CANCELLED'; to: 'MANUAL_REVIEW' };

// 当回调和对账同时到达时，只有成功修改状态的一方可以处理库存。
export function transitionOrderRecordStatus(
  orderId: string,
  change: StatusChange,
  now: number,
): OrderRecord | undefined {
  const current = orders.get(orderId);
  if (!current || current.status !== change.from) return undefined;

  const updated = { ...current, status: change.to, updatedAt: now };
  orders.set(orderId, updated);
  return { ...updated };
}

export function listExpiredPendingOrderRecords(now: number): OrderRecord[] {
  const expired: OrderRecord[] = [];
  for (const order of orders.values()) {
    if (order.status === 'PAYMENT_PENDING' && order.expiresAt <= now) {
      expired.push({ ...order });
    }
  }
  return expired;
}
