"use client";

import { LoginCard } from "@/components/auth/login-card";

export default function LoginPage() {
  return (
    <div className="flex flex-1 items-center justify-center bg-[color-mix(in_srgb,var(--ink)_4%,transparent)] p-6">
      <LoginCard />
    </div>
  );
}
