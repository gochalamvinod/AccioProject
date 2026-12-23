"use client";

import { useRouter } from "next/navigation";
import { Copy, ShoppingBag, Users } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

interface GroupView {
  code: string;
  title: string;
  status: string;
  isHost: boolean;
  restaurant: {
    id: string;
    name: string;
    city: string;
    area: string;
    isOpen: boolean;
  } | null;
  entries: Array<{
    id: string;
    participantName: string;
    dishId: string;
    dishName: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
    safeForViewer: boolean;
    unsafeReason: string | null;
  }>;
  totalAmount: number;
  menu: Array<{
    id: string;
    name: string;
    price: number;
    diet: string | null;
    spiceLevel: string;
    allergensKnown: boolean;
  }>;
}

export function GroupRoom({ initial }: { initial: GroupView }) {
  const router = useRouter();
  const [room, setRoom] = useState(initial);
  const [participantName, setParticipantName] = useState("");
  const [dishId, setDishId] = useState(initial.menu[0]?.id ?? "");
  const [quantity, setQuantity] = useState(1);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const refresh = useCallback(async () => {
    const res = await fetch(`/api/group-orders/${room.code}`, { cache: "no-store" });
    if (res.ok) setRoom(await res.json());
  }, [room.code]);

  useEffect(() => {
    const id = setInterval(() => void refresh(), 4000);
    return () => clearInterval(id);
  }, [refresh]);

  async function addItem(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/group-orders/${room.code}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ participantName, dishId, quantity }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not add item.");
        return;
      }
      setRoom((prev) => ({ ...data, isHost: prev.isHost }));
      setMessage("Added to group basket!");
    } finally {
      setBusy(false);
    }
  }

  async function importToCart() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/group-orders/${room.code}/import`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not import group order.");
        return;
      }
      if (data.skipped?.length > 0) {
        setMessage(
          `Imported ${data.addedCount} safe item(s). Skipped ${data.skipped.length} item(s) blocked by your diet/allergen guardrails. Redirecting to Genie...`
        );
        setTimeout(() => router.push("/chat"), 1500);
      } else {
        router.push("/chat");
      }
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    await navigator.clipboard.writeText(window.location.href).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-white p-5 shadow-sm">
        <div>
          <p className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent-dark)]">
            <Users className="h-3.5 w-3.5" /> Group Room #{room.code}
          </p>
          <h1 className="text-2xl font-extrabold tracking-tight">{room.title}</h1>
          <p className="text-xs text-[var(--muted)]">
            {room.restaurant?.name} · {room.restaurant?.area}, {room.restaurant?.city} · {room.status}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void copyLink()}
          className="flex items-center gap-1.5 rounded-xl border border-[var(--border)] px-3 py-2 text-xs font-semibold hover:bg-[#f5efe8]"
        >
          <Copy className="h-3.5 w-3.5" />
          {copied ? "Link copied!" : "Share link"}
        </button>
      </div>

      {room.status === "open" && (
        <form
          onSubmit={addItem}
          className="rounded-2xl border border-[var(--border)] bg-white p-5 shadow-sm"
        >
          <h2 className="mb-3 text-sm font-bold">Add your dish</h2>
          <div className="grid gap-3 sm:grid-cols-[1fr_2fr_80px]">
            <input
              required
              placeholder="Your name"
              value={participantName}
              onChange={(e) => setParticipantName(e.target.value)}
              className="rounded-lg border border-[var(--border)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
            />
            <select
              value={dishId}
              onChange={(e) => setDishId(e.target.value)}
              className="rounded-lg border border-[var(--border)] bg-white px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
            >
              {room.menu.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} — ₹{d.price} ({d.diet ?? "unknown"}
                  {!d.allergensKnown ? ", unverified allergens" : ""})
                </option>
              ))}
            </select>
            <input
              type="number"
              min={1}
              max={10}
              value={quantity}
              onChange={(e) => setQuantity(Number(e.target.value))}
              className="rounded-lg border border-[var(--border)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="mt-3 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-dark)] disabled:opacity-50"
          >
            Add to group basket
          </button>
          {message && <p className="mt-2 text-xs text-emerald-700">{message}</p>}
          {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
        </form>
      )}

      <div className="rounded-2xl border border-[var(--border)] bg-white p-5 shadow-sm">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-bold">Live Group Basket</h2>
          <span className="text-sm font-extrabold">Total: ₹{room.totalAmount}</span>
        </div>
        {room.entries.length === 0 ? (
          <p className="text-xs text-[var(--muted)]">
            Waiting for friends to add items…
          </p>
        ) : (
          <ul className="divide-y divide-[var(--border)] text-xs">
            {room.entries.map((e) => (
              <li key={e.id} className="flex items-center justify-between gap-2 py-2.5">
                <div>
                  <p className="font-semibold">
                    {e.quantity}× {e.dishName}
                  </p>
                  <p className="text-[var(--muted)]">
                    Added by {e.participantName}
                    {room.isHost && !e.safeForViewer && (
                      <span className="ml-2 text-red-600">({e.unsafeReason})</span>
                    )}
                  </p>
                </div>
                <span className="font-bold">₹{e.lineTotal}</span>
              </li>
            ))}
          </ul>
        )}

        {room.isHost && room.entries.length > 0 && room.status === "open" && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void importToCart()}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] py-2.5 text-sm font-semibold text-white hover:bg-[var(--accent-dark)] disabled:opacity-50"
          >
            <ShoppingBag className="h-4 w-4" />
            Import safe items to my cart &amp; checkout in Genie
          </button>
        )}
      </div>
    </div>
  );
}
