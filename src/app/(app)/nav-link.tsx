"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const base = "rounded-md px-3 py-1.5 text-sm";
const idle = "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900";
const current = "bg-zinc-200 font-medium text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100";

type Props = { href: string; children: React.ReactNode; static?: boolean };

/** `static`: no highlight, no URL read (the Suspense fallback). */
export function NavLink({ static: isStatic, ...props }: Props) {
  return isStatic ? <Plain {...props} active={false} /> : <Active {...props} />;
}

function Active(props: Omit<Props, "static">) {
  const path = usePathname();
  // a broadcast's own page belongs to Broadcasts
  const here = path.startsWith("/broadcasts/") ? "/regions" : path;
  const active = props.href === "/" ? here === "/" : here === props.href || here.startsWith(props.href + "/");
  return <Plain {...props} active={active} />;
}

function Plain({ href, children, active }: Omit<Props, "static"> & { active: boolean }) {
  return (
    <Link href={href} className={`${base} ${active ? current : idle}`} aria-current={active ? "page" : undefined}>
      {children}
    </Link>
  );
}
