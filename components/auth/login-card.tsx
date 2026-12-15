"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/** Full-screen sign-in. The left half is motion. The form stays on the right. */
export function LoginCard({ onDone }: { onDone?: () => void }) {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (username.trim().length < 2 || password.length < 8) {
      setError("Enter the username and a password of at least 8 characters.");
      return;
    }
    setBusy(true);
    setError("");
    const res = await fetch("/api/v1/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: username.trim(), password }),
    });
    const data = (await res.json().catch(() => ({}))) as { detail?: string; operator?: { name: string; email: string } };
    setBusy(false);
    if (!res.ok || !data.operator) {
      setError(data.detail || "Username or password is wrong.");
      return;
    }
    window.localStorage.setItem("ops-login", JSON.stringify({ name: data.operator.name, email: data.operator.email }));
    onDone?.();
    router.push("/");
  }

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#F6F7FB]">
      <section className="relative hidden w-1/2 overflow-hidden bg-[#1B1448] text-white md:block" aria-hidden>
        <div className="ops-orb ops-orb-a" />
        <div className="ops-orb ops-orb-b" />
        <div className="ops-orb ops-orb-c" />
        <div className="absolute inset-0 flex flex-col justify-between p-12">
          <div className="flex items-center gap-3">
            <span className="h-9 w-9 rounded-full" style={{ background: "conic-gradient(from 120deg, #F6A34A, #F07A3A, #E85D4C, #F6A34A)" }} />
            <div>
              <div className="text-sm font-semibold">sprouts</div>
              <div className="text-xs text-white/60">Ops Studio</div>
            </div>
          </div>
          <div>
            <p className="max-w-sm text-3xl font-semibold leading-tight">Watch every service, then act when one needs you.</p>
            <div className="mt-8 space-y-3">
              {[
                ["elasticsearch", "Healthy"],
                ["tailscale", "Healthy"],
                ["jenkins", "Checking"],
              ].map(([name, state], index) => (
                <div key={name} className="ops-card flex w-72 items-center justify-between rounded-2xl border border-white/10 bg-white/10 px-4 py-3 backdrop-blur" style={{ animationDelay: `${index * 0.4}s` }}>
                  <span className="text-sm">{name}</span>
                  <span className="text-xs text-[#C4B5FD]">{state}</span>
                </div>
              ))}
            </div>
          </div>
          <p className="text-xs text-white/50">Live checks across the fleet, with admin approval before a write.</p>
        </div>
      </section>
      <section className="flex w-full items-center justify-center px-6 md:w-1/2">
        <form onSubmit={(event) => void submit(event)} className="ops-form w-full max-w-sm">
          <div className="mb-6 md:hidden">
            <div className="text-sm font-semibold text-[#1F2430]">sprouts Ops Studio</div>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#1F2430]">Sign in</h1>
          <p className="mt-1 text-sm text-[#6B7280]">Use your username and password.</p>
          <label className="mt-6 block text-xs text-[#6B7280]">
            Username
            <input
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              className="mt-1 w-full rounded-xl border border-[#E6E8EF] bg-white px-3 py-2.5 text-sm text-[#1F2430] outline-none focus:border-[#6D5EF6]"
              autoComplete="username"
            />
          </label>
          <label className="mt-3 block text-xs text-[#6B7280]">
            Password
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="mt-1 w-full rounded-xl border border-[#E6E8EF] bg-white px-3 py-2.5 text-sm text-[#1F2430] outline-none focus:border-[#6D5EF6]"
              autoComplete="current-password"
            />
          </label>
          {error && <p className="mt-3 text-xs text-[#E5484D]">{error}</p>}
          <button type="submit" disabled={busy} className="mt-5 w-full rounded-xl bg-[#6D5EF6] py-2.5 text-sm font-medium text-white disabled:opacity-60">
            {busy ? "Signing in…" : "Sign in"}
          </button>
          <p className="mt-4 rounded-xl bg-[#F3F0FF] px-3 py-2 text-xs text-[#5B21B6]">
            Sample admin: username <span className="font-medium">admin</span>, password <span className="font-medium">sprouts-admin</span>
          </p>
        </form>
      </section>
      <style>{`
        .ops-orb { position: absolute; border-radius: 9999px; filter: blur(2px); }
        .ops-orb-a { width: 280px; height: 280px; left: -40px; top: 80px; background: radial-gradient(circle, #6D5EF6 0%, transparent 70%); animation: ops-float 9s ease-in-out infinite; }
        .ops-orb-b { width: 220px; height: 220px; right: -30px; top: 220px; background: radial-gradient(circle, #F07A3A 0%, transparent 70%); animation: ops-float 11s ease-in-out infinite reverse; }
        .ops-orb-c { width: 180px; height: 180px; left: 30%; bottom: 40px; background: radial-gradient(circle, #A78BFA 0%, transparent 70%); animation: ops-float 8s ease-in-out infinite; }
        .ops-card { animation: ops-rise 5.5s ease-in-out infinite; }
        .ops-form { animation: ops-in 0.6s ease both; }
        @keyframes ops-float { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-22px); } }
        @keyframes ops-rise { 0%, 100% { transform: translateY(0); opacity: 0.85; } 50% { transform: translateY(-8px); opacity: 1; } }
        @keyframes ops-in { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }
        @media (prefers-reduced-motion: reduce) {
          .ops-orb, .ops-card, .ops-form { animation: none; }
        }
      `}</style>
    </div>
  );
}
