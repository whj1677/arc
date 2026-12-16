import { randomUUID } from 'node:crypto';
import type { CheckoutRequest, CheckoutResult } from '../domain/types';
import { reserveInventoryStock } from '../inventory/inventory-service';
import { requestExternalPaymentCharge } from '../payment/payment-client';
import type { PaymentGatewayTransport } from '../payment/gateway-port';
import {
  claimCheckoutIdempotencyKey,
  saveCheckoutIdempotencyResult,
} from '../storage/idempotency/idempotency-ledger';
import { insertPendingOrder } from '../storage/orders/order-store';

export async function orchestrateOrderCheckout(
  request: CheckoutRequest,
  gateway: PaymentGatewayTransport,
): Promise<CheckoutResult> {
  const previous = claimCheckoutIdempotencyKey(request);
  if (previous) return previous;

  const orderId = randomUUID();
  const reservation = reserveInventoryStock(orderId, request.sku, request.quantity);
  if (!reservation) {
    const rejected: CheckoutResult = { kind: 'out_of_stock' };
    saveCheckoutIdempotencyResult(request, rejected);
    return rejected;
  }

  // 先落单再请求支付，确保即刻到达的回调能按订单号找到记录。
  const order = insertPendingOrder(reservation, request.customerId, Date.now());
  const payment = await requestExternalPaymentCharge(gateway, {
    orderId,
    amountCents: order.amountCents,
  });

  // 即使支付请求超时也返回订单号。订单保持待支付，等待回调或对账。
  const result: CheckoutResult = { kind: 'accepted', orderId, payment };
  saveCheckoutIdempotencyResult(request, result);
  return result;
}
