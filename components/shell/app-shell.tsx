"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { api } from "@/lib/core";
import {
  Bell,
  BellOff,
  FolderKanban,
  HeartPulse,
  LogOut,
  Menu,
  Plus,
  Server,
  ShieldAlert,
  SlidersHorizontal,
} from "lucide-react";
import { ReactNode, useEffect, useState } from "react";
import { MeProvider, useMe } from "@/lib/me-context";
import { StageProvider } from "@/lib/stage-context";
import { readJson } from "@/lib/api";
import { Toaster } from "sonner";
import { SproutsBars } from "@/components/sprouts/bars";
import { LoginCard } from "@/components/auth/login-card";

const RAIL = [
  { href: "/", icon: Plus, label: "New chat", admin: false, plus: true },
  { href: "/projects", icon: FolderKanban, label: "Projects", admin: false },
  { href: "/health", icon: HeartPulse, label: "Health", admin: false },
  { href: "/inbox", icon: ShieldAlert, label: "Approvals", admin: false },
  { href: "/fleet", icon: Server, label: "Fleet", admin: false },
];

const ACCENT = "#6D5EF6";

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <MeProvider>
      <StageProvider>
        <ShellFrame>{children}</ShellFrame>
      </StageProvider>
    </MeProvider>
  );
}

function ShellFrame({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { me, loading, error, refresh } = useMe();
  const [mobileNav, setMobileNav] = useState(false);
  const [unread, setUnread] = useState(0);
  const [notesOpen, setNotesOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [sources, setSources] = useState("");
  const [signedIn, setSignedIn] = useState<boolean | null>(null);

  useEffect(() => {
    let gone = false;
    // The page stays on the sign-in screen until the username and password cookie is valid.
    void api("me", { cache: "no-store" })
      .then(async (res) => {
        if (gone) return;
        const data = res.ok ? ((await res.json()) as { session?: boolean }) : {};
        if (!data.session) window.localStorage.removeItem("ops-login");
        setSignedIn(Boolean(data.session));
      })
      .catch(() => {
        if (!gone) setSignedIn(false);
      });
    return () => {
      gone = true;
    };
  }, [path]);

  useEffect(() => {
    function loadUnread() {
      void readJson<{ unread?: number }>("/api/v1/notifications").then((d) => setUnread(Number(d?.unread || 0)));
    }
    loadUnread();
    // The notifications page fires this after Mark all as read so the bell dot clears without a navigation.
    window.addEventListener("ops-notifications", loadUnread);
    // The count is sources whose last probe answered, out of the full catalogue.
    function loadSources() {
      void readJson<{ connectors?: { id?: string; name?: string; status?: string; configured?: boolean }[] }>("/api/v1/connectors").then((d) => {
        const list = (d?.connectors || []).filter((item) => item.id !== "vm" && !/amaara|amara/i.test(item.name || ""));
        if (!list.length) return;
        const connected = list.filter((item) => item.status === "ok" || item.status === "connected" || item.configured).length;
        setSources(`${connected} of ${list.length} sources`);
      });
    }
    loadSources();
    const timer = setInterval(loadSources, 60 * 1000);
    return () => {
      clearInterval(timer);
      window.removeEventListener("ops-notifications", loadUnread);
    };
  }, [path, me?.kill_switch, notesOpen]);

  const role = me?.user.role ?? "admin";
  const items = RAIL.filter((i) => !i.admin || role === "admin");
  const nameParts = (me?.user.name || "S").split(" ").filter(Boolean);
  const initial = (nameParts.length > 1 ? `${nameParts[0][0]}${nameParts[1][0]}` : nameParts[0]?.slice(0, 2) || "S").toUpperCase();

  // A blank frame is the gap between a valid login and the dashboard data.
  if (signedIn && !me && !loading) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-3 bg-[#F6F7FB]">
        <p className="text-sm text-[#6B7280]">{error || "Could not load the dashboard."}</p>
        <button type="button" className="rounded-lg bg-[#5B4BDB] px-4 py-2 text-sm text-white" onClick={() => void refresh()}>
          Try again
        </button>
      </div>
    );
  }
  if (signedIn === null || (signedIn && !me)) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-3 bg-[#F6F7FB]">
        <SproutsBars />
        <p className="text-sm text-[#6B7280]">{signedIn ? "Loading the dashboard" : "Loading"}</p>
      </div>
    );
  }
  if (!signedIn) return <LoginCard onDone={() => { setSignedIn(true); void refresh(); }} />;

  return (
    <div className="flex h-screen overflow-hidden bg-[#F6F7FB] text-[#1F2937] dark:bg-[#0F1219] dark:text-[#E5E7EB]">
      {mobileNav && (
        <button type="button" className="fixed inset-0 z-40 bg-black/30 md:hidden" aria-label="Close menu" onClick={() => setMobileNav(false)} />
      )}
      <nav
        className={`fixed inset-y-0 left-0 z-50 flex w-14 flex-col items-center border-r border-[#E6E8EF] bg-white py-3 transition-transform md:static md:translate-x-0 dark:border-white/10 dark:bg-[#141821] ${
          mobileNav ? "translate-x-0" : "-translate-x-full md:translate-x-0"
        }`}
      >
        <div className="flex flex-1 flex-col items-center gap-1">
          {items.map((item) => {
            const active = item.href === "/" ? path === "/" : path.startsWith(item.href);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                title={item.label}
                onClick={() => setMobileNav(false)}
                className={`relative flex h-10 w-10 items-center justify-center rounded-xl ${
                  item.plus ? "text-white" : active ? "bg-[#F3F0FF] text-[#6D5EF6] dark:bg-[#2A2448]" : "text-[#6B7280] hover:bg-[#F4F6FA] dark:hover:bg-white/5"
                }`}
                style={item.plus ? { background: ACCENT } : undefined}
              >
                <Icon className="h-4 w-4" />
                {item.href === "/health" && unread > 0 && (
                  <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-[#E5484D]" />
                )}
              </Link>
            );
          })}
        </div>
        <div className="mt-auto flex flex-col items-center gap-1">
          <button
            type="button"
            title="Notifications"
            onClick={() => {
              setNotesOpen((v) => !v);
              setProfileOpen(false);
            }}
            className="relative flex h-10 w-10 items-center justify-center rounded-xl text-[#6B7280] hover:bg-[#F4F6FA] dark:hover:bg-white/5"
          >
            <Bell className="h-4 w-4" />
            {unread > 0 && <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-[#E5484D]" />}
          </button>
          <button
            type="button"
            title={`${me?.user.name || "Operator"} · ${role}`}
            onClick={() => {
              setProfileOpen((v) => !v);
              setNotesOpen(false);
            }}
            className="mt-1 flex h-9 w-9 items-center justify-center rounded-full bg-[#6D5EF6] text-xs font-semibold text-white hover:bg-[#6D5EF6]"
          >
            {initial}
          </button>
        </div>
      </nav>

      <div className="relative flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center gap-3 border-b border-[#E6E8EF] bg-white px-4 dark:border-white/10 dark:bg-[#141821]">
          <button type="button" className="rounded-lg p-2 md:hidden" onClick={() => setMobileNav(true)} aria-label="Open menu">
            <Menu className="h-5 w-5" />
          </button>
          <Link href="/" className="flex items-center gap-2">
            <span className="h-7 w-7 rounded-full" style={{ background: "conic-gradient(from 120deg, #F6A34A, #F07A3A, #E85D4C, #F6A34A)" }} aria-hidden />
            <span className="text-[15px] font-semibold tracking-tight">sprouts</span>
            <span className="text-sm text-[#9CA3AF]">Ops Studio</span>
          </Link>
          {sources && <span className="ml-auto hidden text-xs text-[#9CA3AF] sm:inline">{sources}</span>}
        </header>
        {error && !loading && !me && <div className="m-4 rounded-xl border border-[#E3E7EE] bg-white p-6 text-sm">{error}</div>}
        {loading && !me && (
          <div className="flex flex-1 items-center justify-center">
            <SproutsBars />
          </div>
        )}
        {me && <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>}

        {notesOpen && (
          <NotificationsPopover
            onClose={() => setNotesOpen(false)}
            onChanged={(count) => setUnread(count)}
          />
        )}
        {profileOpen && <ProfilePopover onClose={() => setProfileOpen(false)} />}
      </div>
      <Toaster position="top-right" richColors closeButton duration={6000} offset={{ top: "4.5rem", right: "1rem" }} />
    </div>
  );
}

type Note = {
  id: string;
  title: string;
  summary?: string;
  body: string;
  href?: string;
  read?: boolean;
};

function shortLine(note: Note) {
  const text = (note.summary || note.body || "").replace(/\s+/g, " ").trim();
  return text.length > 90 ? `${text.slice(0, 87)}…` : text;
}

function NotificationsPopover({ onClose, onChanged }: { onClose: () => void; onChanged: (unread: number) => void }) {
  const [items, setItems] = useState<Note[]>([]);

  async function load() {
    const data = (await readJson<{ notifications?: Note[]; unread?: number }>("/api/v1/notifications")) || {};
    // The bell lists unread notes only. Read ones stay on the notification page.
    const unread = (data.notifications || []).filter((note) => !note.read);
    setItems(unread.slice(0, 12));
    onChanged(typeof data.unread === "number" ? data.unread : unread.length);
  }

  useEffect(() => {
    // Loaded after the first paint; the state updates come from the response, not from the effect body.
    queueMicrotask(() => void load());
  }, []);

  async function mark(id: string) {
    // Drop the row immediately. A failed save puts it back on the next load.
    setItems((current) => current.filter((note) => note.id !== id));
    await api(`notifications/${id}/read`, { method: "POST", cache: "no-store" });
    await load();
  }

  return (
    <>
      <button type="button" className="absolute inset-0 z-30" aria-label="Close" onClick={onClose} />
      <div className="absolute bottom-20 left-2 z-40 flex max-h-80 w-80 flex-col overflow-hidden rounded-2xl border border-[#E3E7EE] bg-white shadow-xl" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-[#E6E8EF] px-4 py-3">
          <h2 className="text-sm font-semibold">Notifications</h2>
          <Link href="/notifications" className="text-xs text-[#6D5EF6]" onClick={onClose}>
            See all
          </Link>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {items.length === 0 && (
            <div className="py-8 text-center">
              <BellOff className="mx-auto mb-2 h-10 w-10 text-[#D1D5DB]" />
              <p className="text-sm font-medium">No unread notifications</p>
            </div>
          )}
          {items.map((note) => (
            <div key={note.id} className="mb-1 rounded-lg p-2 hover:bg-[#F4F6FA]">
              <Link href={`/notifications/${note.id}`} onClick={onClose} className="block">
                <div className="truncate text-sm font-medium">{note.title}</div>
                <div className="line-clamp-2 text-xs text-[#6B7280]">{shortLine(note)}</div>
              </Link>
              <button
                type="button"
                className="mt-2 rounded-lg border border-[#E6E8EF] bg-white px-2.5 py-1 text-[11px] font-medium text-[#374151] shadow-sm"
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  void mark(note.id);
                }}
              >
                Mark as read
              </button>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

function ProfilePopover({ onClose }: { onClose: () => void }) {
  const { me } = useMe();
  const name = me?.user.name || "Operator";
  const parts = name.split(" ").filter(Boolean);
  const initials = (parts.length > 1 ? `${parts[0][0]}${parts[1][0]}` : name.slice(0, 2)).toUpperCase();
  return (
    <>
      <button type="button" className="absolute inset-0 z-30" aria-label="Close" onClick={onClose} />
      <div className="absolute bottom-4 left-2 z-40 w-72 rounded-2xl border border-[#E6E8EF] bg-white p-3 shadow-xl dark:border-white/10 dark:bg-[#1C2230]" onClick={(event) => event.stopPropagation()}>
        <div className="mb-2 flex items-center gap-3 px-2 py-1">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#EDE9FE] text-xs font-semibold text-[#6D5EF6]">
            {initials}
          </span>
          <div className="min-w-0">
            <div className="text-sm font-semibold">{name}</div>
            <div className="text-xs text-[#6B7280]">
              {me?.user.email} · <span className="capitalize">{me?.user.role}</span>
            </div>
          </div>
        </div>
        <Link href="/settings" onClick={onClose} className="mt-1 flex items-center gap-3 rounded-lg px-2 py-2.5 text-sm text-[#1F2430] hover:bg-[#F4F6FA]">
          <SlidersHorizontal className="h-4 w-4 text-[#6B7280]" /> Settings
        </Link>
        <button
          type="button"
          className="flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-sm text-[#E5484D] hover:bg-[#F4F6FA]"
          onClick={() => {
            void api("logout", { method: "POST" }).finally(() => {
              window.localStorage.removeItem("ops-login");
              window.location.href = "/";
            });
          }}
        >
          <LogOut className="h-4 w-4" /> Log out
        </button>
      </div>
    </>
  );
}

