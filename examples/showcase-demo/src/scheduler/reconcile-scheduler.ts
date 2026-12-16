import type { ReconcileReport } from '../domain/types';
import type { PaymentGatewayTransport } from '../payment/gateway-port';
import { reconcileExpiredPendingOrders } from '../reconcile/reconcile-worker';

let running = false;

// 由宿主定时触发。若上一轮尚未完成，跳过本次触发。
export async function runReconcileScheduleTick(
  gateway: PaymentGatewayTransport,
  now: number,
): Promise<ReconcileReport | undefined> {
  if (running) return undefined;

  running = true;
  try {
    return await reconcileExpiredPendingOrders(gateway, now);
  } finally {
    running = false;
  }
}
