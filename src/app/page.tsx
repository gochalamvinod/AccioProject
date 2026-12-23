import { redirect } from "next/navigation";
import { AuthCard } from "@/components/auth-card";
import { getSessionUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = process.env.DATABASE_URL ? await getSessionUser() : null;
  if (user) {
    redirect("/chat");
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col items-center justify-center gap-10 px-6 py-12 md:flex-row md:justify-between">
      <div className="max-w-lg space-y-4">
        <span className="inline-block rounded-full bg-orange-100 px-3 py-1 text-xs font-semibold text-[var(--accent-dark)]">
          6 Cities · MCP-Ready · Guardrails in Code
        </span>
        <h1 className="text-4xl font-extrabold tracking-tight sm:text-5xl">
          Twiggy <span className="text-[var(--accent)]">Genie</span>
        </h1>
        <p className="text-base leading-relaxed text-[var(--muted)]">
          Order spicy, fast, budget-safe meals across Bengaluru, Mumbai, Delhi, Hyderabad, Pune,
          and Chennai — from Twiggy&apos;s web agent or any MCP client. Allergens, diet rules,
          budget caps, and single-use confirmations are enforced in code.
        </p>
        <div className="grid grid-cols-3 gap-3 pt-2 text-center">
          <div className="rounded-xl border border-[var(--border)] bg-white p-3">
            <p className="text-xl font-bold text-[var(--ink)]">120</p>
            <p className="text-xs text-[var(--muted)]">Restaurants</p>
          </div>
          <div className="rounded-xl border border-[var(--border)] bg-white p-3">
            <p className="text-xl font-bold text-[var(--ink)]">3,000</p>
            <p className="text-xs text-[var(--muted)]">Dishes</p>
          </div>
          <div className="rounded-xl border border-[var(--border)] bg-white p-3">
            <p className="text-xl font-bold text-[var(--ink)]">8</p>
            <p className="text-xs text-[var(--muted)]">MCP Tools</p>
          </div>
        </div>
      </div>

      <AuthCard />
    </main>
  );
}
