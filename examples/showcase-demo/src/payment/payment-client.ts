import type { GatewayChargeResult, GatewayPaymentStatus, PaymentRequest } from '../domain/types';
import type { PaymentGatewayTransport } from './gateway-port';

export async function requestExternalPaymentCharge(
  gateway: PaymentGatewayTransport,
  payment: PaymentRequest,
): Promise<GatewayChargeResult> {
  try {
    await gateway.submitCharge(payment);
    return 'ACCEPTED';
  } catch {
    // 超时可能发生在渠道已受理之后，不在请求链路内重复扣款。
    return 'UNKNOWN';
  }
}

export async function queryExternalPaymentStatus(
  gateway: PaymentGatewayTransport,
  orderId: string,
): Promise<GatewayPaymentStatus> {
  try {
    return await gateway.lookupPayment(orderId);
  } catch {
    // 下轮定时扫描会重试，失败时不能据此释放库存。
    return 'UNKNOWN';
  }
}
