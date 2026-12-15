import path from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Interactive console: session cookies, live SSE and role-aware APIs must stay dynamic.
  cacheComponents: false,
  serverExternalPackages: ["@electric-sql/pglite", "pg", "nodemailer", "mongodb"],
  // Hide the Next.js "N" badge so it cannot cover Home tiles or the inbox in preview.
  devIndicators: false,
  turbopack: {
    // A package-lock.json in the home directory was making Turbopack treat ~ as the app root.
    root: path.dirname(fileURLToPath(import.meta.url)),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
