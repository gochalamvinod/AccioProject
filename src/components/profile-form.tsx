"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { SUPPORTED_CITY_NAMES } from "@/lib/cities";
import type { SafeUser } from "@/lib/auth";

const COMMON_ALLERGENS = [
  "peanuts",
  "dairy",
  "gluten",
  "soy",
  "tree_nuts",
  "shellfish",
  "eggs",
  "sesame",
];

export function ProfileForm({ initialUser }: { initialUser: SafeUser }) {
  const router = useRouter();
  const [name, setName] = useState(initialUser.name);
  const [city, setCity] = useState(initialUser.city);
  const [address, setAddress] = useState(initialUser.address);
  const [diet, setDiet] = useState(initialUser.diet);
  const [allergens, setAllergens] = useState<string[]>(initialUser.allergens);
  const [defaultBudget, setDefaultBudget] = useState(initialUser.defaultBudget);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function toggleAllergen(item: string) {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item]
    );
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setStatus(null);
    setError(null);
    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          city,
          address,
          diet,
          allergens,
          defaultBudget: Number(defaultBudget),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to update profile");
        return;
      }
      setCity(data.user.city);
      setAddress(data.user.address);
      setStatus("Saved! Future orders and MCP guardrails will use these settings.");
      router.refresh();
    } catch {
      setError("Network error while saving.");
    } finally {
      setSaving(false);
    }
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/");
    router.refresh();
  }

  return (
    <div className="w-full max-w-xl rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 shadow-sm">
      <div className="mb-6 flex items-center justify-between gap-4 border-b border-[var(--border)] pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Your Profile & Safety Rules</h1>
          <p className="text-xs text-[var(--muted)]">{initialUser.email}</p>
        </div>
        <button
          type="button"
          onClick={handleLogout}
          className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--muted)] hover:bg-[#f5efe8]"
        >
          Log out
        </button>
      </div>

      <form onSubmit={handleSave} className="space-y-4">
        <div>
          <label className="mb-1 block text-xs font-medium text-[var(--muted)]">Name</label>
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-lg border border-[var(--border)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--muted)]">City</label>
            <select
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="w-full rounded-lg border border-[var(--border)] bg-white px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
            >
              {SUPPORTED_CITY_NAMES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--muted)]">Diet</label>
            <select
              value={diet}
              onChange={(e) =>
                setDiet(e.target.value as "veg" | "jain" | "eggetarian" | "nonveg")
              }
              className="w-full rounded-lg border border-[var(--border)] bg-white px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
            >
              <option value="veg">Veg</option>
              <option value="jain">Jain</option>
              <option value="eggetarian">Eggetarian</option>
              <option value="nonveg">Non-veg</option>
            </select>
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-[var(--muted)]">
            Delivery address
          </label>
          <input
            required
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            className="w-full rounded-lg border border-[var(--border)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-[var(--muted)]">
            Default order budget (₹)
          </label>
          <input
            type="number"
            min={50}
            max={50000}
            value={defaultBudget}
            onChange={(e) => setDefaultBudget(Number(e.target.value))}
            className="w-full rounded-lg border border-[var(--border)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
          />
        </div>

        <div>
          <p className="mb-2 text-xs font-medium text-[var(--muted)]">Blocked allergens</p>
          <div className="flex flex-wrap gap-2">
            {COMMON_ALLERGENS.map((item) => {
              const active = allergens.includes(item);
              return (
                <button
                  key={item}
                  type="button"
                  onClick={() => toggleAllergen(item)}
                  className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                    active
                      ? "border-[var(--accent)] bg-orange-50 text-[var(--accent-dark)]"
                      : "border-[var(--border)] bg-white text-[var(--muted)]"
                  }`}
                >
                  {item.replace("_", " ")}
                </button>
              );
            })}
          </div>
        </div>

        {status && (
          <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
            {status}
          </p>
        )}
        {error && (
          <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </p>
        )}

        <button
          disabled={saving}
          type="submit"
          className="w-full rounded-xl bg-[var(--accent)] py-2.5 text-sm font-semibold text-white transition hover:bg-[var(--accent-dark)] disabled:opacity-60"
        >
          {saving ? "Saving..." : "Save profile"}
        </button>
      </form>

      <div className="mt-6 rounded-xl bg-[#f5efe8] p-3 text-xs text-[var(--muted)]">
        <p className="font-semibold text-[var(--ink)]">How safety settings apply</p>
        <p className="mt-1">
          Every REST call, <code className="font-mono">/mcp</code> tool call, and Genie chat turn
          re-loads your diet, blocked allergens, and default budget directly from Postgres.
        </p>
      </div>
    </div>
  );
}
