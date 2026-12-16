import type { WebhookPayload } from '../../domain/types';
import { verifyPaymentWebhookSignature } from '../../callback/signature-verifier';
import { processPaymentWebhook } from '../../callback/callback-processor';

function isSuccessNotification(value: unknown): value is WebhookPayload {
  if (!value || typeof value !== 'object') return false;
  const event = value as Partial<WebhookPayload>;
  if (event.type !== 'payment.succeeded') return false;
  if (typeof event.eventId !== 'string' || !event.eventId.trim()) return false;
  if (typeof event.orderId !== 'string' || !event.orderId.trim()) return false;

  return typeof event.amountCents === 'number'
    && Number.isSafeInteger(event.amountCents)
    && event.amountCents > 0;
}

// 返回 HTTP 状态码。验签前不解析或改写渠道发来的原文。
export async function handlePaymentWebhookRequest(
  rawBody: string,
  signature: string,
  secret: string,
): Promise<number> {
  const verified = await verifyPaymentWebhookSignature(rawBody, signature, secret);
  if (!verified) return 401;

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return 400;
  }

  if (!isSuccessNotification(payload)) return 400;

  const result = processPaymentWebhook(payload);
  // 已处理和转人工的事件都无需渠道重发。
  return result === 'invalid_order' ? 422 : 204;
}
