"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/core";
import { SproutsBars } from "@/components/sprouts/bars";

const CARDS = [
  { title: "Health", detail: "Services in view", tone: "#7C5CFC", x: "6%", y: "16%", delay: "0s" },
  { title: "Fleet", detail: "Hosts online", tone: "#22A06B", x: "62%", y: "10%", delay: "0.6s" },
  { title: "Jenkins", detail: "Builds moving", tone: "#E09A2B", x: "8%", y: "58%", delay: "1.1s" },
  { title: "Approvals", detail: "Admin review", tone: "#3B82F6", x: "64%", y: "52%", delay: "0.4s" },
  { title: "Logs", detail: "Fresh readings", tone: "#E05A8A", x: "34%", y: "74%", delay: "1.4s" },
];

/** Sign-in screen. The left half is a soft network. The form stays on the right. */
export function LoginCard({ onDone }: { onDone?: () => void }) {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (username.trim().length < 2 || password.length < 8) {
      setError("Enter the username and a password of at least 8 characters.");
      setShake(true);
      window.setTimeout(() => setShake(false), 450);
      return;
    }
    // Stay on the loader until the login endpoint accepts or rejects the password.
    setBusy(true);
    setError("");
    const res = await api("login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: username.trim(), password }),
    });
    const data = (await res.json().catch(() => ({}))) as { detail?: string; operator?: { name: string; email: string } };
    if (!res.ok || !data.operator) {
      setBusy(false);
      setError(data.detail || "Username or password is wrong.");
      setShake(true);
      window.setTimeout(() => setShake(false), 450);
      return;
    }
    window.localStorage.setItem("ops-login", JSON.stringify({ name: data.operator.name, email: data.operator.email }));
    onDone?.();
    // Someone who opened a link, such as a shared chat, gets that page after signing in.
    if (window.location.pathname === "/login") router.push("/");
  }

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[color-mix(in_srgb,var(--paper)_55%,white)]">
      <section className="relative hidden w-[58%] overflow-hidden md:block" aria-hidden>
        <div className="ops-wash absolute inset-0" />
        <svg className="ops-dots absolute inset-0 h-full w-full" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <pattern id="ops-grid" width="28" height="28" patternUnits="userSpaceOnUse">
              <circle cx="1" cy="1" r="1" fill="rgba(99,102,241,0.28)" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#ops-grid)" />
          <path className="ops-line" d="M120 160 C 220 120, 280 220, 360 180 S 520 140, 620 220" />
          <path className="ops-line ops-line-b" d="M160 420 C 260 360, 340 460, 460 400 S 620 360, 700 440" />
        </svg>
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="relative h-[520px] w-[560px]">
            <div className="ops-hub">S</div>
            {CARDS.map((card) => (
              <article key={card.title} className="ops-float-card" style={{ left: card.x, top: card.y, animationDelay: card.delay, borderColor: card.tone }}>
                <span className="ops-dot" style={{ background: card.tone }} />
                <div>
                  <div className="text-sm font-semibold text-[var(--ink)]">{card.title}</div>
                  <div className="text-xs text-[var(--quiet)]">{card.detail}</div>
                </div>
              </article>
            ))}
          </div>
        </div>
        <div className="absolute left-8 top-8 flex items-center gap-3">
          <span className="h-9 w-9 rounded-full" style={{ background: "conic-gradient(from 120deg, #F6A34A, #F07A3A, #E85D4C, #F6A34A)" }} />
          <div>
            <div className="text-sm font-semibold text-[var(--ink)]">sprouts</div>
            <div className="text-xs text-[var(--quiet)]">Ops Studio</div>
          </div>
        </div>
      </section>
      <section className="relative flex w-full items-center justify-center px-8 md:w-[42%]">
        <form onSubmit={(event) => void submit(event)} className={`ops-form relative w-full max-w-sm ${shake ? "ops-shake" : ""}`}>
          <div className="mb-8 flex items-center gap-2 md:hidden">
            <span className="h-8 w-8 rounded-full" style={{ background: "conic-gradient(from 120deg, #F6A34A, #F07A3A, #E85D4C, #F6A34A)" }} />
            <span className="text-sm font-semibold text-[var(--ink)]">sprouts Ops Studio</span>
          </div>
          <div className="mb-2 text-sm font-semibold tracking-tight text-[var(--signal)]">Sprouts Ops</div>
          <h1 className="text-[28px] font-semibold tracking-tight text-[var(--ink)]">Welcome back</h1>
          <p className="mt-1 text-sm text-[var(--quiet)]">Enter your username and password.</p>
          <label className="ops-field mt-8 block text-xs font-medium text-[var(--quiet)]">
            Username
            <input
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              disabled={busy}
              className="ops-input mt-1.5 w-full rounded-lg border border-[var(--rule)] bg-[color-mix(in_srgb,var(--paper)_55%,white)] px-3 py-2.5 text-sm text-[var(--ink)] outline-none disabled:opacity-60"
              autoComplete="username"
              placeholder="Username"
            />
          </label>
          <label className="ops-field mt-4 block text-xs font-medium text-[var(--quiet)]" style={{ animationDelay: "0.08s" }}>
            Password
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={busy}
              className="ops-input mt-1.5 w-full rounded-lg border border-[var(--rule)] bg-[color-mix(in_srgb,var(--paper)_55%,white)] px-3 py-2.5 text-sm text-[var(--ink)] outline-none disabled:opacity-60"
              autoComplete="current-password"
              placeholder="Password"
            />
          </label>
          {error && <p className="mt-3 text-xs text-[var(--bad)]">{error}</p>}
          <button type="submit" disabled={busy} className={`ops-submit mt-6 flex w-full items-center justify-center gap-2 rounded-lg py-2.5 text-sm font-medium text-white ${busy ? "ops-busy" : ""}`}>
            {busy && <SproutsBars className="scale-75" />}
            <span>{busy ? "Signing in" : "Sign in"}</span>
          </button>
          {busy && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-white/80">
              <SproutsBars />
              <p className="text-sm text-[var(--quiet)]">Signing in</p>
            </div>
          )}
        </form>
      </section>
      <style>{`
        .ops-wash {
          background:
            radial-gradient(circle at 18% 20%, rgba(196, 181, 253, 0.85), transparent 42%),
            radial-gradient(circle at 78% 16%, rgba(253, 186, 216, 0.7), transparent 36%),
            radial-gradient(circle at 70% 78%, rgba(167, 243, 208, 0.75), transparent 40%),
            radial-gradient(circle at 30% 80%, rgba(191, 219, 254, 0.8), transparent 42%),
            linear-gradient(160deg, #f4f0ff 0%, #eefbf6 48%, #fff7ed 100%);
          animation: ops-wash 14s ease-in-out infinite;
        }
        .ops-line {
          fill: none;
          stroke: rgba(124, 92, 252, 0.35);
          stroke-width: 1.4;
          stroke-dasharray: 8 10;
          animation: ops-dash 18s linear infinite;
        }
        .ops-line-b { stroke: rgba(34, 160, 107, 0.4); animation-duration: 22s; }
        .ops-hub {
          position: absolute;
          left: 46%;
          top: 42%;
          width: 72px;
          height: 72px;
          margin: -36px 0 0 -36px;
          border-radius: 9999px;
          display: flex;
          align-items: center;
          justify-content: center;
          font-weight: 700;
          color: #5B4BDB;
          background: radial-gradient(circle at 35% 30%, #fff, #ddd6fe 55%, #c4b5fd);
          box-shadow: 0 0 0 10px rgba(255,255,255,0.55), 0 12px 40px rgba(91, 75, 219, 0.2);
          animation: ops-hub 5s ease-in-out infinite;
        }
        .ops-float-card {
          position: absolute;
          display: flex;
          align-items: center;
          gap: 10px;
          width: 180px;
          padding: 12px 14px;
          border-radius: 16px;
          border: 1px solid;
          background: rgba(255,255,255,0.86);
          box-shadow: 0 10px 30px rgba(79, 70, 229, 0.08);
          animation: ops-float 6s ease-in-out infinite;
        }
        .ops-dot { width: 10px; height: 10px; border-radius: 9999px; flex: none; }
        .ops-form { animation: ops-in 0.55s ease both; }
        .ops-field { animation: ops-in 0.7s ease both; }
        .ops-input { transition: border-color 0.2s ease, box-shadow 0.2s ease, transform 0.2s ease; }
        .ops-input:focus {
          border-color: #5B4BDB;
          box-shadow: 0 0 0 4px rgba(91, 75, 219, 0.14);
          transform: translateY(-1px);
        }
        .ops-submit {
          position: relative;
          overflow: hidden;
          background: #5B4BDB;
          transition: transform 0.15s ease, box-shadow 0.2s ease, background 0.2s ease;
          box-shadow: 0 8px 20px rgba(91, 75, 219, 0.28);
        }
        .ops-submit:hover:not(:disabled) { transform: translateY(-1px); box-shadow: 0 12px 24px rgba(91, 75, 219, 0.34); }
        .ops-submit:active:not(:disabled) { transform: scale(0.98); }
        .ops-submit::after {
          content: "";
          position: absolute;
          inset: 0;
          background: linear-gradient(110deg, transparent 30%, rgba(255,255,255,0.35), transparent 70%);
          transform: translateX(-120%);
        }
        .ops-submit:hover:not(:disabled)::after { animation: ops-sheen 0.8s ease; }
        .ops-busy { opacity: 0.85; }
        .ops-busy span { display: inline-block; animation: ops-pulse 1s ease-in-out infinite; }
        .ops-shake { animation: ops-shake 0.4s ease; }
        @keyframes ops-wash { 0%, 100% { filter: hue-rotate(0deg); } 50% { filter: hue-rotate(12deg); } }
        @keyframes ops-dash { to { stroke-dashoffset: -240; } }
        @keyframes ops-float { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-10px); } }
        @keyframes ops-hub { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.06); } }
        @keyframes ops-in { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }
        @keyframes ops-sheen { from { transform: translateX(-120%); } to { transform: translateX(120%); } }
        @keyframes ops-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.55; } }
        @keyframes ops-shake { 0%, 100% { transform: translateX(0); } 25% { transform: translateX(-6px); } 75% { transform: translateX(6px); } }
        @media (prefers-reduced-motion: reduce) {
          .ops-wash, .ops-line, .ops-hub, .ops-float-card, .ops-form, .ops-field, .ops-busy span, .ops-shake { animation: none; }
        }
      `}</style>
    </div>
  );
}
