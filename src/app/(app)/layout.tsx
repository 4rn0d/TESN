import Image from "next/image";
import { Suspense } from "react";
import logo from "../tesn-logo.png";
import { logout } from "@/auth/actions";
import { BuildBadge } from "../ui";
import { NavLink } from "./nav-link";
import { NavIcon, type IconName } from "./nav-icons";

type Link = { href: string; label: string; icon: IconName };

/**
 * Daily work first (what's on, what's live), then what feeds the plan, what the
 * channels air, and the plumbing. Each entry owns every URL under it (its tabs).
 */
const NAV: { group?: string; links: Link[] }[] = [
  {
    links: [
      { href: "/", label: "Overview", icon: "overview" },
      { href: "/timeline", label: "Timeline", icon: "timeline" },
    ],
  },
  {
    group: "Live sources",
    links: [
      { href: "/events", label: "Events", icon: "events" },
      { href: "/broadcasts", label: "Broadcasts", icon: "broadcasts" },
    ],
  },
  {
    group: "Programming",
    links: [
      { href: "/channels", label: "Channels", icon: "channels" },
      { href: "/library", label: "Library", icon: "library" },
    ],
  },
  {
    group: "System",
    links: [
      { href: "/ersatztv", label: "ErsatzTV", icon: "ersatztv" },
      { href: "/settings", label: "Settings", icon: "settings" },
    ],
  },
];

function Item({ href, label, icon }: Link) {
  const body = (
    <>
      <NavIcon name={icon} />
      <span>{label}</span>
    </>
  );
  // the highlight reads the URL (request time): plain link until then
  return (
    <Suspense fallback={<NavLink href={href} static>{body}</NavLink>}>
      <NavLink href={href}>{body}</NavLink>
    </Suspense>
  );
}

// Static shell: no request data here, so it prerenders. Each page checks the
// session inside its own <Suspense> boundary.
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-full flex-1 flex-col bg-zinc-50 font-sans md:flex-row dark:bg-zinc-950">
      <aside className="flex shrink-0 flex-col gap-1 border-b border-zinc-200 bg-white p-3 md:sticky md:top-0 md:h-screen md:w-56 md:overflow-y-auto md:border-b-0 md:border-r dark:border-zinc-800 dark:bg-black">
        <div className="mb-4 flex items-center gap-2 px-3 pt-2">
          <Image src={logo} alt="TESN" className="h-6 w-auto" loading="eager" />
          <span className="text-sm font-semibold leading-none tracking-tight">Control</span>
          <BuildBadge />
        </div>
        <nav className="flex flex-wrap gap-x-1 gap-y-4 md:flex-col">
          {NAV.map((g, i) => (
            <div key={i} className="flex flex-wrap gap-0.5 md:flex-col">
              {g.group && (
                <p className="hidden px-3 pb-1 text-[11px] font-medium uppercase tracking-wider text-zinc-400 md:block">
                  {g.group}
                </p>
              )}
              {g.links.map((n) => (
                <Item key={n.href} {...n} />
              ))}
            </div>
          ))}
        </nav>
        <div className="mt-auto flex flex-col gap-0.5 border-t border-zinc-200 pt-3 md:mt-auto dark:border-zinc-800">
          <Item href="/account" label="Account" icon="account" />
          <form action={logout}>
            <button
              type="submit"
              className="flex w-full items-center gap-2.5 rounded-md px-3 py-1.5 text-left text-sm text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900"
            >
              <NavIcon name="logout" />
              Sign out
            </button>
          </form>
          <p className="truncate px-3 pt-2 font-mono text-[11px] text-zinc-400" title="Version">
            v{process.env.TESN_VERSION}
          </p>
        </div>
      </aside>
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-8">{children}</main>
    </div>
  );
}
