"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

const links = [
  { href: "/", label: "Home", icon: "⌂" },
  { href: "/projects", label: "Projects", icon: "▦" },
];

export default function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();

  if (pathname === "/") return null;

  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
    router.refresh();
  }

  return (
    <aside className="app-sidebar" aria-label="Main navigation">
      <Link className="sidebar-brand" href="/" aria-label="Canvas home"><strong>Canvas</strong></Link>
      <nav className="sidebar-nav">
        {links.map((link) => {
          const active = link.href === "/" ? pathname === "/" : pathname.startsWith(link.href);
          return <Link className={`sidebar-link ${active ? "active" : ""}`} href={link.href} prefetch={link.href === "/projects" ? false : undefined} aria-current={active ? "page" : undefined} key={link.href}><span aria-hidden="true">{link.icon}</span>{link.label}</Link>;
        })}
      </nav>
      <div className="sidebar-footer"><span className="sidebar-caption">Workspace</span><button className="sidebar-logout" type="button" onClick={signOut}>Sign out</button></div>
    </aside>
  );
}
