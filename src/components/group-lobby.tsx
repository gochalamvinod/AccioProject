"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Copy, ExternalLink, Plus, Users } from "lucide-react";
import { useState } from "react";

interface OpenRestaurantOption {
  id: string;
  name: string;
  area: string;
}

interface ExistingGroup {
  code: string;
  title: string;
  restaurantId: string;
  restaurantName: string;
  status: string;
  createdAt: string;
}

export function GroupLobby({
  restaurants,
  initialGroups,
}: {
  restaurants: OpenRestaurantOption[];
  initialGroups: ExistingGroup[];
}) {
  const router = useRouter();
  const [title, setTitle] = useState("Team Lunch");
  const [restaurantId, setRestaurantId] = useState(restaurants[0]?.id ?? "");
  const [groups, setGroups] = useState(initialGroups);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!restaurantId) return;
    setCreating(true);
    setError(null);
    try {
      const res = await fetch("/api/group-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ restaurantId, title }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to create group order.");
        return;
      }
      setGroups((prev) => [
        {
          code: data.code,
          title: data.title,
          restaurantId: data.restaurant.id,
          restaurantName: data.restaurant.name,
          status: data.status,
          createdAt: new Date().toISOString(),
        },
        ...prev,
      ]);
      router.push(`/group/${data.code}`);
    } finally {
      setCreating(false);
    }
  }

  async function copyLink(code: string) {
    const url = `${window.location.origin}/group/${code}`;
    await navigator.clipboard.writeText(url).catch(() => {});
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 1500);
  }

  return (
    <div className="space-y-6">
      <form
        onSubmit={handleCreate}
        className="rounded-2xl border border-[var(--border)] bg-white p-5 shadow-sm"
      >
        <h2 className="mb-3 flex items-center gap-2 text-base font-bold">
          <Plus className="h-4 w-4 text-[var(--accent)]" /> Start a Group Order Link
        </h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--muted)]">Order title</label>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-lg border border-[var(--border)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--muted)]">
              Open restaurant
            </label>
            <select
              value={restaurantId}
              onChange={(e) => setRestaurantId(e.target.value)}
              className="w-full rounded-lg border border-[var(--border)] bg-white px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
            >
              {restaurants.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} ({r.area})
                </option>
              ))}
            </select>
          </div>
        </div>
        {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
        <button
          type="submit"
          disabled={creating || !restaurantId}
          className="mt-4 rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--accent-dark)] disabled:opacity-50"
        >
          {creating ? "Creating..." : "Create shareable link"}
        </button>
      </form>

      <div className="rounded-2xl border border-[var(--border)] bg-white p-5 shadow-sm">
        <h2 className="mb-3 flex items-center gap-2 text-base font-bold">
          <Users className="h-4 w-4 text-[var(--accent)]" /> Your Group Rooms
        </h2>
        {groups.length === 0 ? (
          <p className="text-xs text-[var(--muted)]">No group orders yet.</p>
        ) : (
          <ul className="space-y-2">
            {groups.map((g) => (
              <li
                key={g.code}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#fcf9f5] px-3 py-2.5 text-xs"
              >
                <div>
                  <p className="font-bold">
                    {g.title} <span className="font-mono text-[var(--muted)]">#{g.code}</span>
                  </p>
                  <p className="text-[var(--muted)]">
                    {g.restaurantName} · {g.status}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void copyLink(g.code)}
                    className="flex items-center gap-1 rounded-lg border border-[var(--border)] bg-white px-2.5 py-1.5 font-medium hover:bg-[#f5efe8]"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    {copiedCode === g.code ? "Copied!" : "Copy link"}
                  </button>
                  <Link
                    href={`/group/${g.code}`}
                    className="flex items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 py-1.5 font-semibold text-white hover:bg-[var(--accent-dark)]"
                  >
                    Open <ExternalLink className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
