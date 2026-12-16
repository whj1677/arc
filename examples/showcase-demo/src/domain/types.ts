// 单商品订单，金额统一用人民币分，所有时间均为 Unix 毫秒。
export interface CheckoutRequest {
  customerId: string;
  idempotencyKey: string;
  sku: string;
  quantity: number;
}

export type CheckoutResult =
  | { kind: 'accepted'; orderId: string; payment: GatewayChargeResult }
  | { kind: 'out_of_stock' }
  | { kind: 'in_progress' }
  | { kind: 'key_conflict' };

export interface StockReservation {
  orderId: string;
  sku: string;
  quantity: number;
  amountCents: number;
}

export type OrderStatus =
  | 'PAYMENT_PENDING'
  | 'PAID'
  | 'CANCELLED'
  | 'MANUAL_REVIEW';

export interface OrderRecord extends StockReservation {
  customerId: string;
  status: OrderStatus;
  expiresAt: number;
  updatedAt: number;
}

export interface PaymentRequest {
  orderId: string;
  amountCents: number;
}

// 受理扣款不代表到账。只有成功回调或主动查单能确认支付。
export type GatewayChargeResult = 'ACCEPTED' | 'UNKNOWN';
export type GatewayPaymentStatus = 'PENDING' | 'PAID' | 'CLOSED' | 'UNKNOWN';

export interface WebhookPayload extends PaymentRequest {
  eventId: string;
  type: 'payment.succeeded';
}

export type WebhookResult =
  | 'invalid_order'
  | 'duplicate'
  | 'manual_review'
  | 'fulfilled';

// 对账报告将需要下轮重试的订单与并发回调已处理的订单分开。
export interface ReconcileReport {
  scannedAt: number;
  paid: string[];
  cancelled: string[];
  deferred: string[];
  superseded: string[];
}

export interface OutboxEvent {
  id: string;
  type: 'order.paid';
  orderId: string;
  sku: string;
  quantity: number;
  createdAt: number;
}
