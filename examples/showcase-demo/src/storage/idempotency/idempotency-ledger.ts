import type { CheckoutRequest, CheckoutResult } from '../../domain/types';

interface LedgerEntry {
  sku: string;
  quantity: number;
  result?: CheckoutResult;
}

const checkouts = new Map<string, LedgerEntry>();
const webhookEvents = new Set<string>();

// 客户之间允许使用相同的请求键。
function checkoutKey(request: CheckoutRequest): string {
  return JSON.stringify([request.customerId, request.idempotencyKey]);
}

// 首次占用返回 undefined。重复请求只读首次结果，不再预占或扣款。
export function claimCheckoutIdempotencyKey(request: CheckoutRequest): CheckoutResult | undefined {
  const key = checkoutKey(request);
  const entry = checkouts.get(key);

  if (!entry) {
    checkouts.set(key, { sku: request.sku, quantity: request.quantity });
    return undefined;
  }

  if (entry.sku !== request.sku || entry.quantity !== request.quantity) {
    return { kind: 'key_conflict' };
  }

  if (entry.result) return { ...entry.result };

  // 首次请求可能还在等待扣款响应，稍后重试即可取回原结果。
  return { kind: 'in_progress' };
}

export function saveCheckoutIdempotencyResult(
  request: CheckoutRequest,
  result: CheckoutResult,
): void {
  const entry = checkouts.get(checkoutKey(request));
  if (!entry || entry.result) throw new Error('下单请求未占用或已完成');

  entry.result = { ...result };
}

// 同一笔支付可能有多个通知 ID，事件防重之外仍需检查订单状态。
export function tryAcquireWebhookEventId(eventId: string): boolean {
  if (webhookEvents.has(eventId)) return false;
  webhookEvents.add(eventId);
  return true;
}
