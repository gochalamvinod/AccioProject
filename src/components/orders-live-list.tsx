"use client";

import { CheckCircle2, Clock, Radio, XCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { ORDER_STAGES } from "@/lib/status";

interface OrderItemSummary {
  dishId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface LiveOrder {
  orderId: string;
  restaurantId: string;
  restaurantName: string;
  deliveryAddress: string;
  deliveryCity: string;
  totalAmount: number;
  estimatedMins: number;
  placedAt: string;
  cancelledAt: string | null;
  status: string;
  stageIndex: number;
  elapsedSeconds: number;
  nextTransitionInSeconds: number | null;
  canCancel: boolean;
  items: OrderItemSummary[];
}

function OrderLiveCard({
  initial,
  onUpdated,
}: {
  initial: LiveOrder;
  onUpdated: (order: LiveOrder) => void;
}) {
  const [order, setOrder] = useState<LiveOrder>(initial);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isTerminal = order.status === "DELIVERED" || order.status === "CANCELLED";

  useEffect(() => {
    setOrder(initial);
  }, [initial]);

  // G3: Live SSE tracking pushed from /api/orders/[id]/stream.
  useEffect(() => {
    if (isTerminal) return;
    const es = new EventSource(`/api/orders/${order.orderId}/stream`);
    es.addEventListener("status", (event) => {
      try {
        const next = JSON.parse((event as MessageEvent).data) as LiveOrder;
        setOrder(next);
        onUpdated(next);
        if (next.status === "DELIVERED" || next.status === "CANCELLED") {
          es.close();
        }
      } catch {
        // Ignore malformed SSE chunk.
      }
    });
    return () => es.close();
  }, [order.orderId, isTerminal, onUpdated]);

  async function handleCancel() {
    setCancelling(true);
    setError(null);
    try {
      const res = await fetch(`/api/orders/${order.orderId}/cancel`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not cancel order.");
        return;
      }
      setOrder(data);
      onUpdated(data);
    } finally {
      setCancelling(false);
    }
  }

  return (
    <div className="rounded-2xl border border-[var(--border)] bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold">{order.restaurantName}</h2>
          <p className="text-xs text-[var(--muted)]">
            {order.deliveryAddress} · {new Date(order.placedAt).toLocaleString("en-IN")}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${
              order.status === "CANCELLED"
                ? "bg-red-100 text-red-700"
                : order.status === "DELIVERED"
                  ? "bg-emerald-100 text-emerald-700"
                  : "bg-orange-100 text-[var(--accent-dark)]"
            }`}
          >
            {order.status === "CANCELLED" ? (
              <XCircle className="h-3.5 w-3.5" />
            ) : order.status === "DELIVERED" ? (
              <CheckCircle2 className="h-3.5 w-3.5" />
            ) : (
              <Radio className="h-3.5 w-3.5 animate-pulse" />
            )}
            {order.status.replace(/_/g, " ")}
          </span>
        </div>
      </div>

      {/* 5-Stage Progress Stepper */}
      {order.status !== "CANCELLED" && (
        <div className="mt-4">
          <div className="grid grid-cols-5 gap-1.5">
            {ORDER_STAGES.map((stage, idx) => {
              const reached = idx <= order.stageIndex;
              return (
                <div key={stage} className="space-y-1">
                  <div
                    className={`h-2 rounded-full transition-colors ${
                      reached ? "bg-[var(--accent)]" : "bg-[#f0e8df]"
                    }`}
                  />
                  <p
                    className={`text-[10px] font-medium ${
                      reached ? "text-[var(--ink)]" : "text-[var(--muted)]"
                    }`}
                  >
                    {stage.replace(/_/g, " ")}
                  </p>
                </div>
              );
            })}
          </div>
          {order.nextTransitionInSeconds !== null && (
            <p className="mt-2 flex items-center gap-1 text-xs text-[var(--muted)]">
              <Clock className="h-3.5 w-3.5" /> Next stage in ~{order.nextTransitionInSeconds}s (live SSE)
            </p>
          )}
        </div>
      )}

      <ul className="mt-4 divide-y divide-[var(--border)] border-t border-[var(--border)] text-xs">
        {order.items.map((item) => (
          <li key={item.dishId} className="flex justify-between py-2">
            <span>
              {item.quantity}× {item.name}
            </span>
            <span className="font-semibold">₹{item.lineTotal}</span>
          </li>
        ))}
      </ul>

      <div className="mt-3 flex items-center justify-between border-t border-[var(--border)] pt-3">
        <p className="text-sm font-bold">Total: ₹{order.totalAmount}</p>
        {order.canCancel && (
          <button
            type="button"
            disabled={cancelling}
            onClick={() => void handleCancel()}
            className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
          >
            {cancelling ? "Cancelling..." : "Cancel order"}
          </button>
        )}
      </div>

      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
    </div>
  );
}

export function OrdersLiveList({ initialOrders }: { initialOrders: LiveOrder[] }) {
  const [orders, setOrders] = useState<LiveOrder[]>(initialOrders);

  const handleUpdated = useCallback((next: LiveOrder) => {
    setOrders((prev) => prev.map((o) => (o.orderId === next.orderId ? next : o)));
  }, []);

  if (orders.length === 0) {
    return (
      <div className="rounded-2xl border border-[var(--border)] bg-white p-8 text-center text-sm text-[var(--muted)]">
        No orders yet. Chat with Genie to place your first safe order!
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {orders.map((o) => (
        <OrderLiveCard key={o.orderId} initial={o} onUpdated={handleUpdated} />
      ))}
    </div>
  );
}
