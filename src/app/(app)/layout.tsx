import { Suspense } from "react";
import { logout } from "@/auth/actions";
import { NavLink } from "./nav-link";

const NAV = [
  { href: "/", label: "Overview" },
  { href: "/events", label: "Events" },
  { href: "/rules", label: "Rules" },
  { href: "/regions", label: "Regions & broadcasts" },
  { href: "/channels", label: "Channels" },
  { href: "/graphics", label: "Graphics" },
  { href: "/settings", label: "Settings" },
  { href: "/config", label: "Import / export" },
];

// Static shell: no request data here, so it prerenders. Each page checks the
// session inside its own <Suspense> boundary.
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-full flex-1 flex-col font-sans md:flex-row">
      <aside className="flex shrink-0 flex-col gap-1 border-b border-zinc-200 p-4 md:w-56 md:border-b-0 md:border-r dark:border-zinc-800">
        <p className="mb-3 px-3 text-sm font-semibold tracking-tight">TESN Control</p>
        <nav className="flex flex-wrap gap-1 md:flex-col">
          {NAV.map((n) => (
            // the highlight reads the URL (request time): plain link until then
            <Suspense key={n.href} fallback={<NavLink href={n.href} static>{n.label}</NavLink>}>
              <NavLink href={n.href}>{n.label}</NavLink>
            </Suspense>
          ))}
        </nav>
        <div className="mt-auto flex flex-col gap-1 pt-6">
          <Suspense fallback={<NavLink href="/account" static>Account</NavLink>}>
            <NavLink href="/account">Account</NavLink>
          </Suspense>
          <form action={logout}>
            <button
              type="submit"
              className="w-full rounded-md px-3 py-1.5 text-left text-sm text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900"
            >
              Sign out
            </button>
          </form>
        </div>
      </aside>
      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-8">{children}</main>
    </div>
  );
}
