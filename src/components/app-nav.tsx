"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { LogOut, Package, Sparkles, User, Users } from "lucide-react";

interface NavProps {
  userName: string;
  city: string;
  diet: string;
  budget: number;
}

const LINKS = [
  { href: "/chat", label: "Genie", icon: Sparkles },
  { href: "/orders", label: "Orders", icon: Package },
  { href: "/group", label: "Group", icon: Users },
  { href: "/profile", label: "Profile", icon: User },
];

export function AppNav({ userName, city, diet, budget }: NavProps) {
  const pathname = usePathname();
  const router = useRouter();

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/");
    router.refresh();
  }

  return (
    <header className="sticky top-0 z-20 border-b border-[var(--border)] bg-white/90 backdrop-blur">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3">
        <div className="flex items-center gap-5">
          <Link href="/chat" className="text-lg font-extrabold tracking-tight">
            Twiggy <span className="text-[var(--accent)]">Genie</span>
          </Link>
          <nav className="flex items-center gap-1">
            {LINKS.map(({ href, label, icon: Icon }) => {
              const active = pathname === href || (href !== "/chat" && pathname.startsWith(href));
              return (
                <Link
                  key={href}
                  href={href}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                    active
                      ? "bg-orange-50 text-[var(--accent-dark)]"
                      : "text-[var(--muted)] hover:bg-[#f5efe8] hover:text-[var(--ink)]"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span className="hidden sm:inline">{label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2">
          <span className="hidden rounded-full border border-[var(--border)] bg-[#fcf9f5] px-2.5 py-1 text-xs font-medium text-[var(--muted)] md:inline-block">
            {userName.split(" ")[0]} · {city} · {diet} · ₹{budget}
          </span>
          <button
            type="button"
            onClick={handleLogout}
            title="Log out"
            className="flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs font-medium text-[var(--muted)] hover:bg-[#f5efe8]"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Logout</span>
          </button>
        </div>
      </div>
    </header>
  );
}
