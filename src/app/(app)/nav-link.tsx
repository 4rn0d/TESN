"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const base = "flex items-center gap-2.5 rounded-md px-3 py-1.5 text-sm";
const idle = "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100";
const current = "bg-zinc-100 font-medium text-zinc-900 dark:bg-zinc-800/80 dark:text-zinc-100";

type Props = { href: string; children: React.ReactNode; static?: boolean };

/** `static`: no highlight, no URL read (the Suspense fallback). */
export function NavLink({ static: isStatic, ...props }: Props) {
  return isStatic ? <Plain {...props} active={false} /> : <Active {...props} />;
}

function Active(props: Omit<Props, "static">) {
  const path = usePathname();
  // every entry owns the URLs under it (its tabs and items)
  const active = props.href === "/" ? path === "/" : path === props.href || path.startsWith(props.href + "/");
  return <Plain {...props} active={active} />;
}

function Plain({ href, children, active }: Omit<Props, "static"> & { active: boolean }) {
  return (
    <Link href={href} className={`${base} ${active ? current : idle}`} aria-current={active ? "page" : undefined}>
      {children}
    </Link>
  );
}
