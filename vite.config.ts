// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// Never set ssr.external or resolve.external: the Worker has no runtime module resolution, so
// the build fails. Never add compression (compressPublicAssets, vite-plugin-compression):
// hosting already compresses at the edge.
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
  vite: {
    plugins: [
      VitePWA({
        registerType: "autoUpdate",
        injectRegister: null,
        filename: "sw.js",
        outDir: "dist/client",
        includeAssets: [
          "success-allies-logo.jpg",
          "pwa-192x192.png",
          "pwa-512x512.png",
          "pwa-maskable-512x512.png",
          "apple-touch-icon.png",
          "favicon.png",
          "robots.txt",
          "sitemap.xml",
        ],
        manifest: {
          id: "/",
          name: "Success Allies — Group Management Portal",
          short_name: "SuccessAlly",
          description:
            "Cooperative savings, meeting governance, digital receipts, and ledger accounting portal for Success Allies (KES).",
          theme_color: "#0E6B38",
          background_color: "#FAFAF8",
          display: "standalone",
          orientation: "portrait-primary",
          start_url: "/",
          scope: "/",
          icons: [
            { src: "/pwa-192x192.png", sizes: "192x192", type: "image/png", purpose: "any" },
            { src: "/pwa-512x512.png", sizes: "512x512", type: "image/png", purpose: "any" },
            {
              src: "/pwa-maskable-512x512.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "maskable",
            },
          ],
          share_target: {
            action: "/share-mpesa",
            method: "GET",
            enctype: "application/x-www-form-urlencoded",
            params: { title: "title", text: "text", url: "url" },
          },
        },
        workbox: {
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          globPatterns: ["**/*.{js,css,html,ico,png,jpg,svg,woff,woff2}"],
          globIgnores: ["**/assets/aistudio/**", "**/Success-Allies-User-Manual.pdf", "**/*.apk"],
          navigateFallback: null,
          runtimeCaching: [
            {
              urlPattern: ({ request, url }) =>
                request.mode === "navigate" && url.pathname !== "/~oauth",
              handler: "NetworkFirst",
            },
            {
              urlPattern: ({ request, url }) =>
                request.destination === "script" ||
                request.destination === "style" ||
                (url.origin === self.location.origin && /\/assets\/.+-[A-Za-z0-9_-]{8,}\./.test(url.pathname)),
              handler: "CacheFirst",
              options: { cacheName: "success-allies-hashed-assets" },
            },
          ],
        },
        devOptions: { enabled: false },
      }),
    ],
  },
});
