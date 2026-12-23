import { redirect } from "next/navigation";
import { AppNav } from "@/components/app-nav";
import { GroupLobby } from "@/components/group-lobby";
import { getSessionUser } from "@/lib/auth";
import { listHostGroupOrders } from "@/lib/services/group-orders";
import { searchRestaurants } from "@/lib/services/restaurants";

export const dynamic = "force-dynamic";

export default async function GroupPage() {
  if (!process.env.DATABASE_URL) redirect("/");
  const user = await getSessionUser();
  if (!user) redirect("/");

  const [found, groups] = await Promise.all([
    searchRestaurants(user, { city: user.city, openOnly: true, limit: 15 }),
    listHostGroupOrders(user),
  ]);

  return (
    <div className="min-h-screen bg-[var(--surface)]">
      <AppNav userName={user.name} city={user.city} diet={user.diet} budget={user.defaultBudget} />
      <main className="mx-auto max-w-3xl px-4 py-8">
        <div className="mb-6">
          <h1 className="text-2xl font-extrabold tracking-tight">Group Orders</h1>
          <p className="text-xs text-[var(--muted)]">
            Share a link so friends can add their dishes without signing up — then import safe items into your cart for guarded checkout.
          </p>
        </div>
        <GroupLobby
          restaurants={found.restaurants.map((r) => ({ id: r.id, name: r.name, area: r.area }))}
          initialGroups={groups}
        />
      </main>
    </div>
  );
}
