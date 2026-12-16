import type { CheckoutRequest, CheckoutResult, OrderStatus } from '../../domain/types';
import type { PaymentGatewayTransport } from '../../payment/gateway-port';
import { orchestrateOrderCheckout } from '../../checkout/checkout-service';
import { findOrderRecordById } from '../../storage/orders/order-store';

interface OrderResponse {
  status: number;
  body: CheckoutResult | { error: string };
}

// 只从请求体读取商品和数量。客户身份来自登录会话，幂等键来自请求头。
export async function handleCreateOrderRequest(
  customerId: string,
  idempotencyKey: string,
  body: unknown,
  gateway: PaymentGatewayTransport,
): Promise<OrderResponse> {
  if (!customerId) {
    return { status: 401, body: { error: '请先登录' } };
  }
  if (!idempotencyKey.trim() || idempotencyKey.length > 128) {
    return { status: 400, body: { error: '缺少请求键或请求键过长' } };
  }
  if (!body || typeof body !== 'object' || !('sku' in body) || !('quantity' in body)) {
    return { status: 400, body: { error: '请指定商品编号和数量' } };
  }

  const { sku, quantity } = body;
  if (typeof sku !== 'string' || !sku.trim()) {
    return { status: 400, body: { error: '商品编号不能为空' } };
  }
  if (typeof quantity !== 'number' || !Number.isSafeInteger(quantity) || quantity < 1) {
    return { status: 400, body: { error: '购买数量必须是正整数' } };
  }

  const request: CheckoutRequest = {
    customerId,
    idempotencyKey: idempotencyKey.trim(),
    sku: sku.trim(),
    quantity,
  };
  const result = await orchestrateOrderCheckout(request, gateway);
  switch (result.kind) {
    case 'accepted':
      return { status: 202, body: result };
    case 'out_of_stock':
      return { status: 422, body: result };
    case 'in_progress':
    case 'key_conflict':
      return { status: 409, body: result };
  }
}

interface StatusSnapshot {
  orderId: string;
  sku: string;
  quantity: number;
  amountCents: number;
  status: OrderStatus;
  updatedAt: number;
}

type StatusResponse =
  | { status: 200; body: StatusSnapshot }
  | { status: 404; body: { error: string } };

// 只读本地订单快照，不向渠道发起查单，也不披露其他客户的订单。
export function handleGetOrderStatus(orderId: string, customerId: string): StatusResponse {
  const record = findOrderRecordById(orderId);
  if (!record || record.customerId !== customerId) {
    return { status: 404, body: { error: '未找到订单' } };
  }

  // 不把客户身份与内部对账截止时间暴露在查询响应中。
  return {
    status: 200,
    body: {
      orderId,
      sku: record.sku,
      quantity: record.quantity,
      amountCents: record.amountCents,
      status: record.status,
      updatedAt: record.updatedAt,
    },
  };
}
