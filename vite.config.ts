import { defineConfig } from "vite";

const previewSecurityHeaders: Record<string, string> = {
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' https://api.pwnedpasswords.com; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self';",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
};

export default defineConfig({
  plugins: [
    {
      // The CSP meta blocks Vite's injected dev styles and HMR socket; keep it for builds only.
      name: "strip-csp-meta-in-dev",
      apply: "serve",
      transformIndexHtml(html) {
        return html.replace(/\s*<meta\s+http-equiv="Content-Security-Policy"[^>]*\/?>/i, "");
      },
    },
    {
      name: "vercel-preview-headers",
      configurePreviewServer(server) {
        server.middlewares.use((req, res, next) => {
          const pathname = (req.url || "/").split("?")[0];
          for (const [k, v] of Object.entries(previewSecurityHeaders)) {
            res.setHeader(k, v);
          }
          if (pathname === "/sw.js") {
            res.setHeader("Service-Worker-Allowed", "/");
            res.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
            res.setHeader("Content-Type", "application/javascript; charset=utf-8");
          } else if (pathname === "/site.webmanifest") {
            res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
          } else if (
            pathname === "/llms.txt" ||
            pathname === "/llms-full.txt" ||
            pathname === "/humans.txt" ||
            pathname === "/robots.txt" ||
            pathname === "/.well-known/security.txt"
          ) {
            res.setHeader("Content-Type", "text/plain; charset=utf-8");
          } else if (pathname === "/sitemap.xml") {
            res.setHeader("Content-Type", "application/xml; charset=utf-8");
          }
          next();
        });
      },
    },
  ],
  preview: {
    host: "127.0.0.1",
    port: 4173,
  },
  build: {
    target: "es2023",
    sourcemap: false,
    assetsInlineLimit: 0,
  },
});
