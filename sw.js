const VERSION = "universum-cache-v2";
const SHELL = VERSION + "-shell";
const DATA = VERSION + "-data";
const MEDIA = VERSION + "-media";
const IMAGES = VERSION + "-images";

const SHELL_FILES = [
  "./",
  "./index.html",
  "./style.css",
  "./app.js",
  "./terminal.js",
  "./synth-worker.js",
  "./favicon.svg"
];

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    await Promise.all(SHELL_FILES.map(async path => {
      try {
        const response = await fetch(path, { cache: "reload" });
        if (response.ok) await cache.put(path, response);
      } catch (error) {
        // A single optional asset must not prevent the app shell from installing.
        console.warn("Universum: shell asset was not cached:", path, error);
      }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL, DATA, MEDIA, IMAGES]);
    const names = await caches.keys();
    await Promise.all(names
      .filter(name => name.startsWith("universum-cache-") && !keep.has(name))
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

async function networkFirst(request, cacheName, key) {
  const cache = await caches.open(cacheName);
  const cacheKey = key || request;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6500);

  try {
    const networkRequest = new Request(request, {
      cache: "no-store",
      signal: controller.signal
    });
    const response = await fetch(networkRequest);
    if (response.ok) {
      await cache.put(cacheKey, response.clone());
      return response;
    }
    const saved = await cache.match(cacheKey);
    return saved || response;
  } catch (error) {
    const saved = await cache.match(cacheKey);
    if (saved) return saved;
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function staleWhileRevalidate(event, cacheName) {
  const request = event.request;
  const cachePromise = caches.open(cacheName);
  const updatePromise = cachePromise.then(cache =>
    fetch(new Request(request, { cache: "no-store" })).then(response => {
      if (!response.ok) return response;
      return cache.put(request, response.clone()).then(() => response);
    })
  );

  // Keep the background refresh alive after returning a cached response.
  event.waitUntil(updatePromise.then(() => undefined).catch(() => undefined));
  event.respondWith(cachePromise.then(async cache => {
    const saved = await cache.match(request, { ignoreSearch: true });
    return saved || updatePromise;
  }));
}

async function cacheFirst(request, cacheName, limit) {
  const cache = await caches.open(cacheName);
  const saved = await cache.match(request, { ignoreSearch: cacheName === SHELL });
  if (saved) return saved;

  const response = await fetch(request);
  if (response.ok || response.type === "opaque") {
    try {
      await cache.put(request, response.clone());
    } catch (error) {
      // Quota pressure must never break a successful file or image request.
      console.warn("Universum: browser cache is full:", error);
    }
    const keys = await cache.keys();
    while (keys.length > limit) {
      await cache.delete(keys.shift());
    }
  }
  return response;
}

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  const ownOrigin = url.origin === self.location.origin;
  const path = url.pathname;

  if (ownOrigin && path.endsWith(".json")) {
    // JSON is refreshed online, but the last successful copy survives outages.
    const key = new Request(url.origin + path);
    event.respondWith(networkFirst(request, DATA, key));
    return;
  }

  if (ownOrigin && path.endsWith(".mid")) {
    // MIDI files are cached only after the listener actually selects them.
    event.respondWith(cacheFirst(request, MEDIA, 220));
    return;
  }

  if (request.destination === "script" && url.hostname === "esm.sh") {
    // Keep the bundled MIDI engine available for repeat visits.
    event.respondWith(cacheFirst(request, SHELL, 40));
    return;
  }

  if (url.hostname === "raw.githubusercontent.com" && path.endsWith(".sf2")) {
    // The SoundFont is cached only after the listener has chosen to load the player.
    event.respondWith(cacheFirst(request, MEDIA, 220));
    return;
  }

  if (request.destination === "image") {
    // Album art is cached on demand; keep the cache bounded.
    event.respondWith(cacheFirst(request, IMAGES, 140));
    return;
  }

  if (request.mode === "navigate" && ownOrigin) {
    const cacheKey = new Request(new URL("./index.html", self.registration.scope));
    event.respondWith(networkFirst(request, SHELL, cacheKey));
    return;
  }

  if (ownOrigin && /\.(?:js|css|svg)$/i.test(path)) {
    // The shell cache is versioned with this worker and available offline.
    staleWhileRevalidate(event, SHELL);
  }
});
