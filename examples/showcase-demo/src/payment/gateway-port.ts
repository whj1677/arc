import type { GatewayPaymentStatus, PaymentRequest } from '../domain/types';

// 宿主注入支付渠道。订单号也是渠道侧的幂等键。
// CLOSED 是渠道确认不会再扣款的终态，本地超时不具备该含义。
export interface PaymentGatewayTransport {
  submitCharge(payment: PaymentRequest): Promise<void>;
  lookupPayment(orderId: string): Promise<GatewayPaymentStatus>;
}
