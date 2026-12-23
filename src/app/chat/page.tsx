import { redirect } from "next/navigation";
import { AppNav } from "@/components/app-nav";
import { GenieWorkspace } from "@/components/genie-workspace";
import { getSessionUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function ChatPage() {
  if (!process.env.DATABASE_URL) redirect("/");
  const user = await getSessionUser();
  if (!user) redirect("/");

  return (
    <div className="min-h-screen bg-[var(--surface)]">
      <AppNav userName={user.name} city={user.city} diet={user.diet} budget={user.defaultBudget} />
      <GenieWorkspace user={user} />
    </div>
  );
}
