import type { StockReservation } from '../domain/types';

// 价格与可售库存由服务端维护，客户端只能指定商品和数量。
const catalog = new Map([
  ['MUG', { priceCents: 3900, available: 20 }],
  ['BAG', { priceCents: 8900, available: 8 }],
]);

const reservations = new Map<string, StockReservation>();

export function reserveInventoryStock(
  orderId: string,
  sku: string,
  quantity: number,
): StockReservation | undefined {
  if (!Number.isSafeInteger(quantity) || quantity < 1) {
    throw new RangeError('预占数量必须是正整数');
  }
  if (reservations.has(orderId)) {
    throw new Error('订单已预占库存');
  }

  const stock = catalog.get(sku);
  if (!stock || stock.available < quantity) return undefined;

  const reservation = {
    orderId,
    sku,
    quantity,
    amountCents: stock.priceCents * quantity,
  };

  stock.available -= quantity;
  reservations.set(orderId, reservation);
  return { ...reservation };
}

// 可售数量已在预占时扣除，确认时只需核销预占记录。
export function confirmInventoryReservation(orderId: string): void {
  if (!reservations.delete(orderId)) throw new Error('找不到待确认的预占记录');
}

export function releaseInventoryReservation(orderId: string): void {
  const reservation = reservations.get(orderId);
  if (!reservation) return;

  const stock = catalog.get(reservation.sku)!;
  stock.available += reservation.quantity;
  reservations.delete(orderId);
}
