function isLovablePreview(hostname: string): boolean {
  const firstLabel = hostname.split(".")[0] ?? "";
  return (
    (hostname.endsWith(".lovable.app") &&
      /^(?:id-preview|preview)(?:-[a-z0-9]+)?--.+$/.test(firstLabel)) ||
    hostname === "repo-to-workspace-welcome.lovable.app" ||
    hostname === "project--e600c4e5-a315-42af-bdb4-70d5bc3d3dff-dev.lovable.app"
  );
}

function shouldRefuseRegistration(): boolean {
  const hostname = window.location.hostname.toLowerCase();
  return (
    !import.meta.env.PROD ||
    window.self !== window.top ||
    isLovablePreview(hostname) ||
    hostname === "lovableproject.com" ||
    hostname.endsWith(".lovableproject.com") ||
    hostname === "lovableproject-dev.com" ||
    hostname.endsWith(".lovableproject-dev.com") ||
    hostname === "beta.lovable.dev" ||
    hostname.endsWith(".beta.lovable.dev") ||
    new URLSearchParams(window.location.search).get("sw") === "off"
  );
}

async function unregisterPortalServiceWorker(): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  try {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(
      registrations
        .filter((registration) =>
          [registration.active, registration.waiting, registration.installing].some((worker) =>
            worker?.scriptURL.endsWith("/sw.js"),
          ),
        )
        .map((registration) => registration.unregister()),
    );
  } catch {
    // Registration cleanup is best-effort in restricted browsers.
  }
}

export async function registerPortalServiceWorker(): Promise<void> {
  if (typeof window === "undefined") return;
  if (shouldRefuseRegistration()) {
    await unregisterPortalServiceWorker();
    return;
  }

  try {
    const { registerSW } = await import("virtual:pwa-register");
    await registerSW({ immediate: true });
    if (!("serviceWorker" in navigator) || !("caches" in window)) return;
    const registration = await navigator.serviceWorker.ready;

    const cacheName = `workbox-runtime-${registration.scope}`;
    const cache = await caches.open(cacheName);
    if (!(await cache.match(window.location.pathname))) {
      await cache.add(window.location.pathname);
    }
  } catch {
    // The online portal remains usable when offline installation is unavailable.
  }
}
