import { getStore } from "@netlify/blobs";
import { configure } from "../../src/core.mjs";
import { runReminders } from "../../src/remind.mjs";

let push = null;
try { push = (await import("web-push")).default; } catch {}
const blobs = (ns) => getStore({ name: ns, consistency: "strong" });
configure({ push, storage: { name: "netlify-blobs", get: (ns, k) => blobs(ns).get(k), set: (ns, k, v) => blobs(ns).set(k, v), del: (ns, k) => blobs(ns).delete(k), keys: async (ns) => (await blobs(ns).list()).blobs.map((b) => b.key) } });

// Runs every day at 17:30 UTC = 6:30 PM Nigerian time
export default async () => { console.log("reminders", await runReminders()); };
export const config = { schedule: "30 17 * * *" };
