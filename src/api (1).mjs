// Netlify entry: stores data in Netlify Blobs. All logic lives in ../../src
import { getStore } from "@netlify/blobs";
import { configure } from "../../src/core.mjs";
import { handle } from "../../src/api.mjs";

let push = null;
try { push = (await import("web-push")).default; } catch {}
const blobs = (ns) => getStore({ name: ns, consistency: "strong" });
configure({
  push,
  storage: {
    name: "netlify-blobs",
    get: (ns, k) => blobs(ns).get(k),
    set: (ns, k, v) => blobs(ns).set(k, v),
    del: (ns, k) => blobs(ns).delete(k),
    keys: async (ns) => (await blobs(ns).list()).blobs.map((b) => b.key),
  },
});

export default (req) => handle(req);
export const config = { path: "/api/*" };
