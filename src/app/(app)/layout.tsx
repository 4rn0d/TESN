import Image from "next/image";
import { Suspense } from "react";
import logo from "../tesn-logo.png";
import { logout } from "@/auth/actions";
import { BuildBadge } from "../ui";
import { NavLink } from "./nav-link";

const NAV: { group?: string; links: { href: string; label: string }[] }[] = [
  { links: [{ href: "/", label: "Overview" }] },
  {
    group: "Programming",
    links: [
      { href: "/timeline", label: "Timeline" },
      { href: "/events", label: "Events" },
      { href: "/regions", label: "Broadcasts" },
      { href: "/channels", label: "Channels" },
      { href: "/pools", label: "Pools" },
      { href: "/shows", label: "Shows" },
      { href: "/graphics", label: "Graphics" },
    ],
  },
  {
    group: "Setup",
    links: [
      { href: "/rules", label: "Classification rules" },
      { href: "/settings", label: "Settings" },
      { href: "/ersatztv", label: "ErsatzTV" },
      { href: "/config", label: "Import / export" },
    ],
  },
];

// Static shell: no request data here, so it prerenders. Each page checks the
// session inside its own <Suspense> boundary.
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-full flex-1 flex-col font-sans md:flex-row">
      <aside className="flex shrink-0 flex-col gap-1 border-b border-zinc-200 p-4 md:sticky md:top-0 md:h-screen md:w-56 md:overflow-y-auto md:border-b-0 md:border-r dark:border-zinc-800">
        <div className="mb-3 flex items-end gap-2 px-3">
          <Image src={logo} alt="TESN" className="h-6 w-auto" loading="eager" />
          <span className="text-sm font-semibold leading-none tracking-tight">Control</span>
          <BuildBadge />
        </div>
        <p className="-mt-2 mb-3 truncate px-3 font-mono text-[11px] text-zinc-400" title="Version">
          v{process.env.TESN_VERSION}
        </p>
        <nav className="flex flex-wrap gap-x-1 gap-y-4 md:flex-col">
          {NAV.map((g, i) => (
            <div key={i} className="flex flex-wrap gap-1 md:flex-col">
              {g.group && (
                <p className="hidden px-3 pb-1 text-xs font-medium uppercase tracking-wider text-zinc-400 md:block">
                  {g.group}
                </p>
              )}
              {g.links.map((n) => (
                // the highlight reads the URL (request time): plain link until then
                <Suspense key={n.href} fallback={<NavLink href={n.href} static>{n.label}</NavLink>}>
                  <NavLink href={n.href}>{n.label}</NavLink>
                </Suspense>
              ))}
            </div>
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
