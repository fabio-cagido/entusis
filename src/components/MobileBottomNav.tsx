"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarDays, KanbanSquare, Network, Sparkles, Sunrise } from "lucide-react";
import { useStore } from "@/lib/store";

export default function MobileBottomNav() {
  const pathname = usePathname();
  const copilotOpen = useStore((s) => s.copilotOpen);
  const openCopilot = useStore((s) => s.openCopilot);

  const navItems = [
    {
      href: "/today",
      label: "Hoje",
      icon: <Sunrise size={19} />,
      active: pathname === "/today" || pathname === "/",
    },
    {
      href: "/board",
      label: "Kanban",
      icon: <KanbanSquare size={19} />,
      active: pathname === "/board",
    },
    {
      href: "/canvas",
      label: "Mapas",
      icon: <Network size={19} />,
      active: pathname.startsWith("/canvas"),
    },
    {
      href: "/calendar",
      label: "Agenda",
      icon: <CalendarDays size={19} />,
      active: pathname === "/calendar",
    },
  ];

  return (
    <nav className="mobile-bottom-nav" aria-label="Navegação principal mobile">
      {navItems.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          className={`mobile-nav-item ${item.active && !copilotOpen ? "is-active" : ""}`}
        >
          {item.icon}
          <span>{item.label}</span>
        </Link>
      ))}
      <button
        type="button"
        className={`mobile-nav-item is-ayo ${copilotOpen ? "is-active" : ""}`}
        onClick={() => openCopilot(!copilotOpen)}
        aria-label="Abrir Ayo"
      >
        <Sparkles size={19} />
        <span>Ayo</span>
      </button>
    </nav>
  );
}
