/* KoboDesk on Cloudflare Workers: static site from ./public (assets) + /api handled here.
   Database: bind a D1 database named DB (recommended) or a KV namespace named KV. See README. */
import { configure, d1Storage, kvStorage, restStorage } from "./src/core.mjs";
import { handle } from "./src/api.mjs";
import { runReminders } from "./src/remind.mjs";

function setup(env) {
  const storage = env.DB ? d1Storage(env.DB)
    : env.KV ? kvStorage(env.KV)
    : env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN ? restStorage(env.UPSTASH_REDIS_REST_URL, env.UPSTASH_REDIS_REST_TOKEN)
    : null;
  configure({ env, storage });   // env also carries secrets such as JWT_SECRET, PAYSTACK_SECRET_KEY
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/api" || pathname.startsWith("/api/")) { setup(env); return handle(request); }
    return env.ASSETS ? env.ASSETS.fetch(request) : new Response("Not found", { status: 404 });
  },
  async scheduled(_event, env, ctx) { setup(env); ctx.waitUntil(runReminders()); },
};
