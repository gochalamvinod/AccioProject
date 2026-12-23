import Link from "next/link";
import { notFound } from "next/navigation";
import { AppNav } from "@/components/app-nav";
import { GroupRoom } from "@/components/group-room";
import { getSessionUser } from "@/lib/auth";
import { GuardrailError } from "@/lib/guardrails";
import { getGroupOrderView } from "@/lib/services/group-orders";

export const dynamic = "force-dynamic";

export default async function GroupCodePage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const user = process.env.DATABASE_URL ? await getSessionUser() : null;

  let view;
  try {
    view = await getGroupOrderView(code, user);
  } catch (err) {
    if (err instanceof GuardrailError && err.status === 404) {
      notFound();
    }
    throw err;
  }

  return (
    <div className="min-h-screen bg-[var(--surface)]">
      {user ? (
        <AppNav userName={user.name} city={user.city} diet={user.diet} budget={user.defaultBudget} />
      ) : (
        <header className="border-b border-[var(--border)] bg-white px-4 py-3">
          <div className="mx-auto flex max-w-3xl items-center justify-between">
            <Link href="/" className="text-lg font-extrabold tracking-tight">
              Twiggy <span className="text-[var(--accent)]">Genie</span>
            </Link>
            <Link href="/" className="text-xs font-semibold text-[var(--accent-dark)]">
              Log in
            </Link>
          </div>
        </header>
      )}
      <main className="mx-auto max-w-3xl px-4 py-8">
        <GroupRoom initial={view} />
      </main>
    </div>
  );
}
