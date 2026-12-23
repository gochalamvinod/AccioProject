import { redirect } from "next/navigation";
import { AppNav } from "@/components/app-nav";
import { ProfileForm } from "@/components/profile-form";
import { getSessionUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  if (!process.env.DATABASE_URL) {
    redirect("/");
  }
  const user = await getSessionUser();
  if (!user) {
    redirect("/");
  }

  return (
    <div className="min-h-screen bg-[var(--surface)]">
      <AppNav userName={user.name} city={user.city} diet={user.diet} budget={user.defaultBudget} />
      <main className="mx-auto flex max-w-4xl flex-col items-center justify-center px-6 py-10">
        <ProfileForm initialUser={user} />
      </main>
    </div>
  );
}
