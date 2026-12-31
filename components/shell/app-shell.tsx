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
import { StageProvider, useStage } from "@/lib/stage-context";
import { readJson } from "@/lib/api";
import { Toaster } from "sonner";
import { SproutsBars } from "@/components/sprouts/bars";
import { LoginCard } from "@/components/auth/login-card";

const RAIL = [
  { href: "/", icon: Plus, label: "New question", admin: false, plus: true },
  { href: "/projects", icon: FolderKanban, label: "Projects", admin: false },
  { href: "/health", icon: HeartPulse, label: "Health", admin: false },
  { href: "/inbox", icon: ShieldAlert, label: "Approvals", admin: false },
  { href: "/fleet", icon: Server, label: "Fleet", admin: false },
];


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
  const { me, loading, error, signedOut, refresh } = useMe();
  const { problems } = useStage();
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
        // Only a 401 means signed out. A backend that restarts must not close the page of a signed-in person.
        if (!res.ok && res.status !== 401) return setSignedIn((before) => before ?? false);
        const data = res.ok ? ((await res.json()) as { session?: boolean }) : {};
        if (!data.session) window.localStorage.removeItem("ops-login");
        setSignedIn(Boolean(data.session));
      })
      .catch(() => {
        if (!gone) setSignedIn((before) => before ?? false);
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

  const signIn = <LoginCard onDone={() => { setSignedIn(true); void refresh(); }} />;
  if (signedOut) return signIn;
  // A blank frame is the gap between a valid login and the dashboard data.
  if (signedIn && !me && !loading) {
    return (
      <div className="paper flex h-screen flex-col items-center justify-center gap-3">
        <p className="text-sm text-[var(--quiet)]">{error || "Could not load the dashboard."}</p>
        <button type="button" className="rounded-[3px] bg-[var(--ink)] px-4 py-2 text-sm text-[var(--paper)]" onClick={() => void refresh()}>
          Try again
        </button>
      </div>
    );
  }
  if (signedIn === null || (signedIn && !me)) {
    return (
      <div className="paper flex h-screen flex-col items-center justify-center gap-3">
        <SproutsBars />
        <p className="display text-base italic text-[var(--quiet)]">{signedIn ? "Loading the dashboard" : "Loading"}</p>
      </div>
    );
  }
  if (!signedIn) return signIn;

  const today = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

  return (
    <div className="paper flex h-screen overflow-hidden text-[var(--ink)]">
      {mobileNav && (
        <button type="button" className="fixed inset-0 z-40 bg-black/30 md:hidden" aria-label="Close menu" onClick={() => setMobileNav(false)} />
      )}
      <nav
        className={`paper fixed inset-y-0 left-0 z-50 flex w-56 flex-col border-r border-[var(--rule)] px-5 pt-6 pb-5 transition-transform md:static md:translate-x-0 ${
          mobileNav ? "translate-x-0" : "-translate-x-full md:translate-x-0"
        }`}
      >
        <Link href="/" className="block" onClick={() => setMobileNav(false)}>
          <span className="display block text-[1.7rem] leading-none font-[520] tracking-[-0.03em]">sprouts</span>
          <span className="smallcaps mt-1 block">Ops Studio</span>
        </Link>
        <div className="mt-8 border-t border-[var(--ink)] pt-3">
          <p className="smallcaps mb-2">Contents</p>
          <ol className="space-y-0.5">
            {items.map((item, index) => {
              const active = item.href === "/" ? path === "/" : path.startsWith(item.href);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={() => setMobileNav(false)}
                    aria-current={active ? "page" : undefined}
                    className={`group relative flex items-baseline gap-3 py-1.5 text-[15px] ${active ? "font-semibold text-[var(--ink)]" : "text-[var(--quiet)] hover:text-[var(--ink)]"}`}
                  >
                    <span className="figure w-5 text-[13px] text-[var(--quiet)]">{String(index + 1).padStart(2, "0")}</span>
                    <span className={active ? "underline decoration-1 underline-offset-[5px]" : "ink-link"}>{item.label}</span>
                    {/* The same servers carry this dot in the Health page's list. Unread notices have their own count below. */}
                    {item.href === "/health" && problems.length > 0 && (
                      <span className="ml-auto h-1.5 w-1.5 self-center rounded-full bg-[var(--bad)]" role="img" aria-label={`Problems on ${problems.length} ${problems.length === 1 ? "server" : "servers"}`} />
                    )}
                  </Link>
                </li>
              );
            })}
          </ol>
        </div>
        <div className="mt-auto space-y-3 border-t border-[var(--rule)] pt-4">
          <button
            type="button"
            onClick={() => {
              setNotesOpen((v) => !v);
              setProfileOpen(false);
              setMobileNav(false);
            }}
            className="flex w-full items-center gap-2 text-left text-[14px] text-[var(--quiet)] hover:text-[var(--ink)]"
          >
            <Bell className="h-3.5 w-3.5" strokeWidth={1.6} />
            Notices
            {unread > 0 && <span className="figure ml-auto text-[13px] text-[var(--bad)]">{unread}</span>}
          </button>
          <button
            type="button"
            title={`${me?.user.name || "Operator"} · ${role}`}
            onClick={() => {
              setProfileOpen((v) => !v);
              setNotesOpen(false);
              setMobileNav(false);
            }}
            className="flex w-full items-center gap-2.5 text-left"
          >
            <span className="display flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--ink)] text-[13px]">{initial}</span>
            <span className="min-w-0">
              <span className="block truncate text-[13.5px] font-medium">{me?.user.name || "Operator"}</span>
              <span className="smallcaps block !text-[9.5px]">{role}</span>
            </span>
          </button>
        </div>
      </nav>

      <div className="relative flex min-w-0 flex-1 flex-col">
        <header className="flex h-10 items-center gap-3 border-b border-[var(--rule)] px-6 text-[12.5px] text-[var(--quiet)] lg:px-10">
          <button type="button" className="-ml-2 p-2 md:hidden" onClick={() => setMobileNav(true)} aria-label="Open menu">
            <Menu className="h-4 w-4" />
          </button>
          <span className="hidden sm:inline">{today}</span>
          {sources && (
            <Link href="/settings?tab=integration" className="ink-link ml-auto">
              {sources} answering
            </Link>
          )}
        </header>
        {error && !loading && !me && <div className="m-6 border-l-2 border-[var(--bad)] pl-4 text-sm">{error}</div>}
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

/** Close on Escape, like the outside click does. */
function useEscape(onClose: () => void) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
}

function NotificationsPopover({ onClose, onChanged }: { onClose: () => void; onChanged: (unread: number) => void }) {
  useEscape(onClose);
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
      <button type="button" className="fixed inset-0 z-[55] cursor-default" aria-label="Close" onClick={onClose} />
      <div className="paper fixed bottom-[4.5rem] left-4 z-[60] flex max-h-[min(26rem,calc(100vh-6rem))] w-80 max-w-[calc(100vw-2rem)] flex-col overflow-hidden border border-[var(--ink)] shadow-[6px_6px_0_rgba(28,26,22,0.12)] md:left-[14.75rem]" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-baseline justify-between border-b border-[var(--rule)] px-4 py-3">
          <h2 className="display text-lg">Notices</h2>
          <Link href="/notifications" className="ink-link text-xs" onClick={onClose}>
            See all
          </Link>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {items.length === 0 && (
            <div className="py-8 text-center">
              <BellOff className="mx-auto mb-2 h-6 w-6 text-[var(--quiet)]" strokeWidth={1.4} />
              <p className="display text-base italic">Nothing unread.</p>
            </div>
          )}
          {items.map((note) => (
            <div key={note.id} className="border-b border-[var(--rule)] p-2 last:border-0">
              <Link href={`/notifications/${note.id}`} onClick={onClose} className="block">
                <div className="truncate text-sm font-medium">{note.title}</div>
                <div className="line-clamp-2 text-xs text-[var(--quiet)]">{shortLine(note)}</div>
              </Link>
              <button
                type="button"
                className="ink-link mt-1.5 text-[11.5px] font-medium text-[var(--quiet)] hover:text-[var(--ink)]"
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
  useEscape(onClose);
  const { me } = useMe();
  const name = me?.user.name || "Operator";
  const parts = name.split(" ").filter(Boolean);
  const initials = (parts.length > 1 ? `${parts[0][0]}${parts[1][0]}` : name.slice(0, 2)).toUpperCase();
  return (
    <>
      <button type="button" className="fixed inset-0 z-[55] cursor-default" aria-label="Close" onClick={onClose} />
      <div className="paper fixed bottom-3 left-4 z-[60] w-72 max-w-[calc(100vw-2rem)] border border-[var(--ink)] p-3 shadow-[6px_6px_0_rgba(28,26,22,0.12)] md:left-[14.75rem]" onClick={(event) => event.stopPropagation()}>
        <div className="mb-2 flex items-center gap-3 px-2 py-1">
          <span className="display flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--ink)] text-sm">
            {initials}
          </span>
          <div className="min-w-0">
            <div className="text-sm font-semibold">{name}</div>
            <div className="text-xs text-[var(--quiet)]">
              {me?.user.email} · <span className="capitalize">{me?.user.role}</span>
            </div>
          </div>
        </div>
        <Link href="/settings" onClick={onClose} className="mt-1 flex items-center gap-3 border-t border-[var(--rule)] px-2 py-2.5 text-sm hover:text-[var(--signal)]">
          <SlidersHorizontal className="h-4 w-4" strokeWidth={1.5} /> Settings
        </Link>
        <button
          type="button"
          className="flex w-full items-center gap-3 border-t border-[var(--rule)] px-2 py-2.5 text-sm text-[var(--bad)]"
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

