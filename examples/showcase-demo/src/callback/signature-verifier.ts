import { Buffer } from 'node:buffer';
import { webcrypto } from 'node:crypto';

// 渠道使用共享密钥对原始 UTF-8 报文签名，请求头携带十六进制摘要。
export async function verifyPaymentWebhookSignature(
  rawBody: string,
  signature: string,
  secret: string,
): Promise<boolean> {
  if (!secret || !/^[a-f0-9]{64}$/i.test(signature)) return false;

  const key = await webcrypto.subtle.importKey(
    'raw',
    Buffer.from(secret, 'utf8'),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  );

  return webcrypto.subtle.verify(
    'HMAC',
    key,
    Buffer.from(signature, 'hex'),
    Buffer.from(rawBody, 'utf8'),
  );
}
