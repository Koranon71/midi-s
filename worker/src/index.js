const OWNER = "Koranon71";
const REPO = "midi-s";
const BRANCH = "main";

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
async function readRepoFile(path, token, ref = BRANCH) {
  const r = await github("/repos/" + OWNER + "/" + REPO + "/contents/" + path + "?ref=" + encodeURIComponent(ref), token);
  if (r.status === 404) return { sha: null, content: path === "track-overrides.json" ? {} : {} };
  if (!r.ok) throw new Error("GitHub read failed for " + path + ": " + r.status);
  const data = await r.json();
  const binary = Uint8Array.from(atob(data.content.replace(/\n/g, "")), c => c.charCodeAt(0));
  return { sha: data.sha, content: JSON.parse(new TextDecoder().decode(binary)) };
}
function canonicalKey(key) {
  try {
    return encodeURIComponent(decodeURIComponent(key)).replace(/[!'()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  } catch { return key.replace(/%2f/ig, "%2F"); }
}
function normalizeMap(source) {
  const result = {};
  for (const [key, value] of Object.entries(source || {})) {
    const canonical = canonicalKey(key);
    if (Object.prototype.hasOwnProperty.call(result, canonical) && JSON.stringify(result[canonical]) !== JSON.stringify(value)) {
      throw new Error("Conflicting duplicate catalogue key: " + canonical);
    }
    result[canonical] = value;
  }
  return result;
}
function applyPatch(source, patch) {
  const result = normalizeMap(source);
  for (const [rawKey, value] of Object.entries(patch || {})) {
    const key = canonicalKey(rawKey);
    if (value === null) delete result[key];
    else result[key] = value;
  }
  return result;
}
async function saveCatalogueChanges(changes, token) {
  const files = ["track-overrides.json", "covers.json"];
  for (let attempt = 1; attempt <= 3; attempt++) {
    const refResponse = await github("/repos/" + OWNER + "/" + REPO + "/git/ref/heads/" + BRANCH, token);
    if (!refResponse.ok) throw new Error("GitHub branch lookup failed: " + refResponse.status);
    const head = (await refResponse.json()).object.sha;
    const [latestOverrides, latestCovers] = await Promise.all([
      readRepoFile(files[0], token, head),
      readRepoFile(files[1], token, head)
    ]);
    const values = {
      "track-overrides.json": applyPatch(latestOverrides.content, changes.overrides),
      "covers.json": applyPatch(latestCovers.content, changes.covers)
    };
    const originals = {
      "track-overrides.json": normalizeMap(latestOverrides.content),
      "covers.json": normalizeMap(latestCovers.content)
    };
    const changed = files.filter(path => JSON.stringify(values[path]) !== JSON.stringify(originals[path]));
    if (!changed.length) return { overrides: values[files[0]], covers: values[files[1]] };
    const commitResponse = await github("/repos/" + OWNER + "/" + REPO + "/git/commits/" + head, token);
    if (!commitResponse.ok) throw new Error("GitHub commit lookup failed: " + commitResponse.status);
    const baseTree = (await commitResponse.json()).tree.sha;
    const treeEntries = [];
    for (const path of changed) {
      const blobResponse = await github("/repos/" + OWNER + "/" + REPO + "/git/blobs", token, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: JSON.stringify(values[path], null, 2) + "\n", encoding: "utf-8" })
      });
      if (!blobResponse.ok) throw new Error("GitHub blob creation failed: " + (await blobResponse.text()).slice(0, 250));
      const blob = await blobResponse.json();
      treeEntries.push({ path, mode: "100644", type: "blob", sha: blob.sha });
    }
    const treeResponse = await github("/repos/" + OWNER + "/" + REPO + "/git/trees", token, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ base_tree: baseTree, tree: treeEntries })
    });
    if (!treeResponse.ok) throw new Error("GitHub tree creation failed: " + (await treeResponse.text()).slice(0, 250));
    const tree = await treeResponse.json();
    const newCommitResponse = await github("/repos/" + OWNER + "/" + REPO + "/git/commits", token, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "Update catalogue from Universum admin", tree: tree.sha, parents: [head] })
    });
    if (!newCommitResponse.ok) throw new Error("GitHub commit creation failed: " + (await newCommitResponse.text()).slice(0, 250));
    const newCommit = await newCommitResponse.json();
    const updateResponse = await github("/repos/" + OWNER + "/" + REPO + "/git/refs/heads/" + BRANCH, token, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sha: newCommit.sha, force: false })
    });
    if (updateResponse.ok) return { overrides: values[files[0]], covers: values[files[1]] };
    const errorText = await updateResponse.text();
    if ((updateResponse.status === 409 || updateResponse.status === 422) && attempt < 3) continue;
    if (updateResponse.status === 409 || updateResponse.status === 422) throw new Error("Catalogue changed concurrently. Please retry save.");
    throw new Error("GitHub branch update failed: " + updateResponse.status + " " + errorText.slice(0, 250));
  }
  throw new Error("Could not save catalogue after concurrent updates. Please retry.");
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
          const [tracksResponse, overrides, covers] = await Promise.all([
            fetch("https://koranon71.github.io/midi-s/tracks.json?v=" + Date.now(), { cache: "no-store" }),
            readRepoFile("track-overrides.json", session.token),
            readRepoFile("covers.json", session.token)
          ]);
          if (!tracksResponse.ok) throw new Error("Published catalogue unavailable: " + tracksResponse.status);
          const tracks = await tracksResponse.json();
          if (!Array.isArray(tracks)) throw new Error("Published catalogue has invalid format: expected a JSON array");
          return json({ tracks, overrides: normalizeMap(overrides.content), covers: normalizeMap(covers.content) }, 200, cors);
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
          const saved = await saveCatalogueChanges(body.changes, session.token);
          return json({ ok: true, overrides: saved.overrides, covers: saved.covers }, 200, cors);
        }
        return json({ error: "Not found" }, 404, cors);
      }
      return new Response("Universum admin API", { status: 200 });
    } catch (error) {
      return json({ error: error.message || "Internal error" }, 500, cors);
    }
  }
};
