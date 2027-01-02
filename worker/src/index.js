const OWNER = "Koranon71";
const REPO = "midi-s";
const BRANCH = "main";
const ALLOWED_FILES = new Set(["track-overrides.json", "covers.json"]);

function cookie(request, name) {
  const raw = request.headers.get("Cookie") || "";
  const item = raw.split(";").map(x => x.trim()).find(x => x.startsWith(name + "="));
  return item ? decodeURIComponent(item.slice(name.length + 1)) : null;
}
function setCookie(name, value, options = {}) {
  const parts = [name + "=" + encodeURIComponent(value), "Path=/", "Secure", "HttpOnly", "SameSite=" + (options.sameSite || "None")];
  if (options.maxAge !== undefined) parts.push("Max-Age=" + options.maxAge);
  return parts.join("; ");
}
function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const headers = { "Vary": "Origin", "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": "Content-Type, Authorization" };
  if (origin === env.ADMIN_ORIGIN) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Credentials"] = "true";
  }
  return headers;
}
function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers } });
}
function redirect(url, headers = {}) {
  const h = new Headers({ Location: url });
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === "set-cookie" && Array.isArray(value)) value.forEach(v => h.append("Set-Cookie", v));
    else h.set(key, value);
  }
  return new Response(null, { status: 302, headers: h });
}
function randomToken() { const bytes = crypto.getRandomValues(new Uint8Array(32)); return [...bytes].map(x => x.toString(16).padStart(2, "0")).join(""); }
async function github(path, token, options = {}) {
  return fetch("https://api.github.com" + path, { ...options, headers: { "Accept": "application/vnd.github+json", "Authorization": "Bearer " + token, "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "Universum-Control-Room", ...(options.headers || {}) } });
}
async function currentUser(request, env) {
  const authorization = request.headers.get("Authorization") || "";
  const sid = authorization.startsWith("Bearer ") ? authorization.slice(7) : cookie(request, "universum_session");
  if (!sid) return null;
  const token = await env.SESSIONS.get(sid);
  if (!token) return null;
  const r = await github("/user", token);
  if (!r.ok) { await env.SESSIONS.delete(sid); return null; }
  const user = await r.json();
  if (user.login !== env.ADMIN_GITHUB_LOGIN) { await env.SESSIONS.delete(sid); return null; }
  return { sid, token, user };
}
async function readRepoFile(path, token) {
  const r = await github("/repos/" + OWNER + "/" + REPO + "/contents/" + path + "?ref=" + BRANCH, token);
  if (r.status === 404) return { sha: null, content: path === "track-overrides.json" ? {} : {} };
  if (!r.ok) throw new Error("GitHub read failed for " + path + ": " + r.status);
  const data = await r.json();
  const binary = Uint8Array.from(atob(data.content.replace(/\n/g, "")), c => c.charCodeAt(0));
  return { sha: data.sha, content: JSON.parse(new TextDecoder().decode(binary)) };
}
async function writeRepoFile(path, value, token, message) {
  if (!ALLOWED_FILES.has(path)) throw new Error("File is not allowed");
  const existing = await github("/repos/" + OWNER + "/" + REPO + "/contents/" + path + "?ref=" + BRANCH, token);
  let sha;
  if (existing.ok) sha = (await existing.json()).sha;
  else if (existing.status !== 404) throw new Error("GitHub file lookup failed: " + existing.status);
  const bytes = new TextEncoder().encode(JSON.stringify(value, null, 2) + "\n");
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const body = { message, content: btoa(binary), branch: BRANCH };
  if (sha) body.sha = sha;
  const r = await github("/repos/" + OWNER + "/" + REPO + "/contents/" + path, token, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error("GitHub write failed for " + path + ": " + (await r.text()).slice(0, 300));
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    try {
      if (url.pathname === "/auth/login") {
        const state = randomToken();
        const callback = new URL("/auth/callback", url.origin).toString();
        const auth = new URL("https://github.com/login/oauth/authorize");
        auth.searchParams.set("client_id", env.GITHUB_CLIENT_ID);
        auth.searchParams.set("redirect_uri", callback);
        auth.searchParams.set("scope", "public_repo");
        auth.searchParams.set("state", state);
        return redirect(auth.toString(), { "Set-Cookie": setCookie("universum_oauth_state", state, { sameSite: "Lax", maxAge: 600 }) });
      }
      if (url.pathname === "/auth/callback") {
        const state = cookie(request, "universum_oauth_state");
        if (!state || state !== url.searchParams.get("state")) return new Response("OAuth state mismatch", { status: 400 });
        const tokenResponse = await fetch("https://github.com/login/oauth/access_token", { method: "POST", headers: { "Accept": "application/json", "Content-Type": "application/json" }, body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code: url.searchParams.get("code"), redirect_uri: new URL("/auth/callback", url.origin).toString(), state }) });
        const tokenData = await tokenResponse.json();
        if (!tokenResponse.ok || !tokenData.access_token) return new Response("GitHub token exchange failed", { status: 502 });
        const userResponse = await github("/user", tokenData.access_token);
        if (!userResponse.ok) return new Response("GitHub identity lookup failed", { status: 502 });
        const user = await userResponse.json();
        if (user.login !== env.ADMIN_GITHUB_LOGIN) return new Response("Access denied", { status: 403 });
        const sid = randomToken();
        await env.SESSIONS.put(sid, tokenData.access_token, { expirationTtl: 60 * 60 * 24 * 7 });
        return redirect(env.ADMIN_URL + "/admin/#session=" + encodeURIComponent(sid), { "Set-Cookie": setCookie("universum_oauth_state", "", { sameSite: "Lax", maxAge: 0 }) });
      }
      if (url.pathname === "/auth/logout" && request.method === "POST") {
        const session = await currentUser(request, env);
        if (session) await env.SESSIONS.delete(session.sid);
        return json({ ok: true }, 200, cors);
      }
      if (url.pathname.startsWith("/api/")) {
        const session = await currentUser(request, env);
        if (!session) return json({ error: "Требуется вход через GitHub" }, 401, cors);
        if (url.pathname === "/api/me" && request.method === "GET") return json({ login: session.user.login }, 200, cors);
        if (url.pathname === "/api/catalog" && request.method === "GET") {
          const [tracks, overrides, covers] = await Promise.all(["tracks.json", "track-overrides.json", "covers.json"].map(path => readRepoFile(path, session.token)));
          return json({ tracks: tracks.content, overrides: overrides.content, covers: covers.content }, 200, cors);
        }
        if (url.pathname === "/api/save" && request.method === "POST") {
          if (request.headers.get("Origin") !== env.ADMIN_ORIGIN) return json({ error: "Origin rejected" }, 403, cors);
          const body = await request.json();
          if (!body || !body.changes || typeof body.changes !== "object" || Array.isArray(body.changes)) return json({ error: "Invalid change set" }, 400, cors);
          const allowed = ["overrides", "covers"];
          for (const name of allowed) {
            const patch = body.changes[name] || {};
            if (typeof patch !== "object" || Array.isArray(patch)) return json({ error: "Invalid " + name + " changes" }, 400, cors);
            if (JSON.stringify(patch).length > (name === "covers" ? 500_000 : 1_000_000)) return json({ error: "Payload too large" }, 413, cors);
          }
          // Always merge a small patch into the latest GitHub version. A stale admin tab
          // can therefore never replace the complete catalogue with an old snapshot.
          const [latestOverrides, latestCovers] = await Promise.all([
            readRepoFile("track-overrides.json", session.token),
            readRepoFile("covers.json", session.token)
          ]);
          const nextOverrides = { ...latestOverrides.content };
          const nextCovers = { ...latestCovers.content };
          for (const [key, value] of Object.entries(body.changes.overrides || {})) {
            if (value === null) delete nextOverrides[key];
            else nextOverrides[key] = value;
          }
          for (const [key, value] of Object.entries(body.changes.covers || {})) {
            if (value === null) delete nextCovers[key];
            else nextCovers[key] = value;
          }
          await writeRepoFile("track-overrides.json", nextOverrides, session.token, "Update track metadata from Universum admin");
          await writeRepoFile("covers.json", nextCovers, session.token, "Update track covers from Universum admin");
          return json({ ok: true, overrides: nextOverrides, covers: nextCovers }, 200, cors);
        }
        return json({ error: "Not found" }, 404, cors);
      }
      return new Response("Universum admin API", { status: 200 });
    } catch (error) {
      return json({ error: error.message || "Internal error" }, 500, cors);
    }
  }
};
