import { redirect } from "next/navigation";
import { AppNav } from "@/components/app-nav";
import { OrdersLiveList } from "@/components/orders-live-list";
import { getSessionUser } from "@/lib/auth";
import { listOrders } from "@/lib/services/orders";

export const dynamic = "force-dynamic";

export default async function OrdersPage() {
  if (!process.env.DATABASE_URL) redirect("/");
  const user = await getSessionUser();
  if (!user) redirect("/");

  const initialOrders = await listOrders(user);

  return (
    <div className="min-h-screen bg-[var(--surface)]">
      <AppNav userName={user.name} city={user.city} diet={user.diet} budget={user.defaultBudget} />
      <main className="mx-auto max-w-3xl px-4 py-8">
        <div className="mb-6">
          <h1 className="text-2xl font-extrabold tracking-tight">Your Orders</h1>
          <p className="text-xs text-[var(--muted)]">
            Live status streams over Server-Sent Events (PLACED → ACCEPTED → PREPARING → OUT FOR DELIVERY → DELIVERED).
          </p>
        </div>
        <OrdersLiveList initialOrders={initialOrders} />
      </main>
    </div>
  );
}
