import path from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
  // Interactive console: session cookies, live SSE and role-aware APIs must stay dynamic.
  cacheComponents: false,
  // ssh2 loads a compiled add-on when the machine can build one; bundling it fails the production build.
  serverExternalPackages: ["nodemailer", "ssh2"],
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
