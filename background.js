/**
 * Clear the cache for a site, properly:
 *
 *   1. browsingData.remove with `origins` — this is the API detail that makes
 *      the whole thing work. `cache` IS origin-scoped (cookies and storage too),
 *      unlike the browser's own clear-data dialog, which is all or nothing.
 *      An origin has no path, so every page on the host is covered at once.
 *   2. Reload the site's open tabs bypassing the cache, because a page already
 *      in memory can keep serving subresources from the memory cache until it
 *      navigates.
 *
 * No network requests. No storage of URLs. Nothing leaves the machine.
 */
import { planOrigins, dataTypes } from "./lib/origins.js";
import { api } from "./lib/browser-api.js";

const NEEDED = { permissions: ["browsingData", "tabs"] };

async function havePermissions() {
  try { return await api.permissions.contains(NEEDED); } catch (e) { return false; }
}

/** The hosts of everything open, for same-site matching. Needs the tabs grant;
 *  without it this returns [] and the site's own origin is still cleared. */
async function openTabHosts() {
  try {
    const tabs = await api.tabs.query({});
    return tabs.map((t) => { try { return new URL(t.url).hostname; } catch (e) { return ""; } }).filter(Boolean);
  } catch (e) { return []; }
}

async function tabsForHosts(hosts) {
  try {
    const tabs = await api.tabs.query({});
    const set = new Set(hosts);
    return tabs.filter((t) => { try { return set.has(new URL(t.url).hostname); } catch (e) { return false; } });
  } catch (e) { return []; }
}

/** The page to act on: the active tab, or — when the extension's own page is the
 *  active tab, which happens when popup.html is opened directly — the most
 *  recently used real page. */
async function targetTab() {
  const [active] = await api.tabs.query({ active: true, currentWindow: true });
  if (active && /^https?:/i.test(active.url || "")) return active;
  const usable = (await api.tabs.query({})).filter((t) => /^https?:/i.test(t.url || ""));
  usable.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  return usable[0] || active || null;
}

async function plan() {
  const tab = await targetTab();
  const url = (tab && tab.url) || "";
  if (!/^https?:\/\//i.test(url)) return { ok: false, error: "This page has no address — there is nothing to clear for it." };
  const granted = await havePermissions();
  const hosts = granted ? await openTabHosts() : [];
  const { hosts: siteHosts, origins, site } = planOrigins(url, hosts, { subdomains: true });
  const tabs = granted ? await tabsForHosts(siteHosts) : [];
  return { ok: true, url, host: new URL(url).hostname, site, hosts: siteHosts, origins, granted, tabCount: tabs.length, tabIds: tabs.map((t) => t.id) };
}

async function clear({ cookies = false } = {}) {
  // The popup asks for this before messaging us, because a worker has no user
  // gesture. Kept as a guard in case something calls clear() directly.
  if (!(await havePermissions())) {
    return { ok: false, reason: "permission", error: "Clearing needs the browsingData permission, which was declined." };
  }
  const p = await plan();
  if (!p.ok) return p;

  await api.browsingData.remove({ origins: p.origins, since: 0 }, dataTypes({ cookies }));

  let reloaded = 0;
  for (const id of p.tabIds) {
    try { await api.tabs.reload(id, { bypassCache: true }); reloaded += 1; } catch (e) { /* tab gone */ }
  }
  await flash(reloaded);
  return { ok: true, hosts: p.hosts, origins: p.origins, site: p.site, host: p.host, reloaded, cookies };
}

async function flash(count) {
  try {
    await api.action.setBadgeText({ text: count ? String(count) : "OK" });
    await api.action.setBadgeBackgroundColor({ color: "#16a34a" });
    setTimeout(() => { api.action.setBadgeText({ text: "" }).catch(() => {}); }, 1800);
  } catch (e) { /* no toolbar */ }
}

api.runtime.onMessage.addListener((msg, sender, reply) => {
  (async () => {
    try {
      switch (msg && msg.type) {
        case "state": reply({ ok: true, ...(await plan()) }); return;
        case "clear": reply(await clear({ cookies: !!msg.cookies })); return;
        case "theme": await rememberTheme(msg.dark); reply({ ok: true, dark: darkTheme }); return;
        /* There is deliberately NO "grant" case: chrome.permissions.request must run in
         * the document that took the user's click. Called from this worker it is silently
         * declined (a service worker has no gesture) and the button only looks broken —
         * the popup asks for the permission itself, before it messages us. */
        default: reply({ ok: false, error: "unknown message" });
      }
    } catch (e) {
      reply({ ok: false, error: String((e && e.message) || e) });
    }
  })();
  return true;
});

/* white on dark toolbars, black on light — same as the other two extensions */
const ICONS = { white: {}, black: {} };
for (const variant of ["white", "black"]) for (const size of [16, 48, 128]) ICONS[variant][size] = `icons/${variant}-${size}.png`;
/** What a page told us the toolbar looks like. A service worker cannot see it itself. */
const THEME_KEY = "darkTheme";
let darkTheme = null;                                  // null = no page has reported yet
async function rememberTheme(dark) {
  darkTheme = !!dark;
  try { await api.storage.local.set({ [THEME_KEY]: darkTheme }); } catch (e) { /* storage off */ }
  await applyThemeIcon();
}
async function loadTheme() {
  try { const r = await api.storage.local.get(THEME_KEY); darkTheme = typeof r[THEME_KEY] === "boolean" ? r[THEME_KEY] : null; }
  catch (e) { darkTheme = null; }
}

/** The engine's own theme query, where one exists. A Chrome MV3 service worker has
 *  neither `window` nor `matchMedia`, so this is usually null and a page must report. */
function themeQuery() {
  try {
    if (typeof matchMedia === "function") return matchMedia("(prefers-color-scheme: dark)");
    if (typeof self !== "undefined" && typeof self.matchMedia === "function") return self.matchMedia("(prefers-color-scheme: dark)");
  } catch (e) { /* no theme API in this context */ }
  return null;
}

async function applyThemeIcon() {
  // A worker is killed when idle and always starts with darkTheme === null, so a browser
  // restart used to forget a dark toolbar and paint the black (light) icon until the popup
  // happened to open again — persisting the value bought nothing. Read the remembered value
  // first; only then fall back to the engine's own query, and last to the light default
  // (which is what the manifest icon already declares).
  if (darkTheme === null) await loadTheme();
  let dark = darkTheme;
  if (dark === null) { const mm = themeQuery(); try { if (mm) dark = mm.matches; } catch (e) { /* nothing to read */ } }
  const useDark = dark === true;
  try { await api.action.setIcon({ path: useDark ? ICONS.white : ICONS.black }); } catch (e) { /* manifest icon stays */ }
}
api.runtime.onInstalled.addListener(applyThemeIcon);
api.runtime.onStartup.addListener(applyThemeIcon);
