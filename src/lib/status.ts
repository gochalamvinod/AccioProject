export const ORDER_STAGES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
] as const;

export type ActiveOrderStatus = (typeof ORDER_STAGES)[number];
export type OrderStatus = ActiveOrderStatus | "CANCELLED";

export const CANCELLABLE_STATUSES: ReadonlySet<OrderStatus> = new Set([
  "PLACED",
  "ACCEPTED",
  "PREPARING",
]);

export interface DerivedOrderStatus {
  status: OrderStatus;
  stageIndex: number; // -1 when cancelled
  elapsedSeconds: number;
  nextTransitionInSeconds: number | null;
  canCancel: boolean;
}

// Pure timestamp-derived lifecycle so serverless deployments need no cron jobs.
export function deriveOrderStatus(
  placedAt: Date,
  cancelledAt: Date | null,
  now: Date = new Date(),
  stageSeconds = 60
): DerivedOrderStatus {
  const safeStageSeconds = Math.max(1, stageSeconds);
  const elapsedSeconds = Math.max(0, Math.floor((now.getTime() - placedAt.getTime()) / 1000));

  if (cancelledAt) {
    return {
      status: "CANCELLED",
      stageIndex: -1,
      elapsedSeconds,
      nextTransitionInSeconds: null,
      canCancel: false,
    };
  }

  const rawIndex = Math.floor(elapsedSeconds / safeStageSeconds);
  const stageIndex = Math.min(rawIndex, ORDER_STAGES.length - 1);
  const status = ORDER_STAGES[stageIndex];
  const nextTransitionInSeconds =
    stageIndex < ORDER_STAGES.length - 1
      ? (stageIndex + 1) * safeStageSeconds - elapsedSeconds
      : null;

  return {
    status,
    stageIndex,
    elapsedSeconds,
    nextTransitionInSeconds,
    canCancel: CANCELLABLE_STATUSES.has(status),
  };
}
