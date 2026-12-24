/**
 * Unit tests for lib/origins.js — which origins a "clear this site" covers.
 *   node test_origins.mjs
 */
import { planOrigins, twinHost, registrableGuess, isLiteralAddress, dataTypes } from "../lib/origins.js";

let passed = 0, failed = 0;
const check = (name, ok, detail) => {
  if (ok) { passed += 1; console.log("  ok   " + name); }
  else { failed += 1; console.log("  FAIL " + name + (detail === undefined ? "" : "  got: " + JSON.stringify(detail))); }
};

console.log("an origin covers every page on the host — that is the whole point");
const site = planOrigins("https://example.com/blog/post-1?utm=x#frag", []);
check("the path, query and fragment are gone; only the origin remains",
  site.origins.includes("https://example.com") && site.origins.includes("http://example.com"), site.origins);
check("both schemes are covered, for every host", (() => {
  const expected = new Set(["https://example.com", "http://example.com", "https://www.example.com", "http://www.example.com"]);
  return site.origins.length === 4 && site.origins.every((o) => expected.has(o));
})(), site.origins);
check("it reports the site and the hosts it will touch", site.site === "example.com" && site.hosts.includes("www.example.com"), site);

console.log("literal addresses are never twinned — one bad origin rejects the whole call");
check("127.0.0.1 is recognised as literal", isLiteralAddress("127.0.0.1") === true);
check("localhost too", isLiteralAddress("localhost") === true);
check("and IPv6", isLiteralAddress("[::1]") === true || isLiteralAddress("::1") === true);
check("a normal domain is not", isLiteralAddress("example.com") === false);
const ip = planOrigins("http://127.0.0.1:8781/", []);
check("an IP page gets its own origin and never a www twin",
  ip.origins.includes("http://127.0.0.1:8781") && !ip.origins.some((o) => o.includes("www.")), ip.origins);
check("with a port, the origin carries the port", ip.origins.some((o) => o.includes(":8781")), ip.origins);
check("every origin it returns is a URL the browser accepts",
  ip.origins.every((o) => { try { new URL(o); return true; } catch (e) { return false; } }), ip.origins);
const local = planOrigins("http://localhost:3000/", []);
check("localhost is not twinned either", !local.origins.some((o) => o.includes("www.localhost")), local.origins);

console.log("other hosts of the same site only if they are actually open");
const withTabs = planOrigins("https://www.example.com/", ["cdn.example.com", "example.com", "other.com", "static.other.com"]);
check("an open host of the same site is included", withTabs.hosts.includes("cdn.example.com"), withTabs.hosts);
check("the www twin of the page is included", withTabs.hosts.includes("example.com"), withTabs.hosts);
check("a different site's hosts are never included",
  !withTabs.hosts.some((h) => h.endsWith("other.com")), withTabs.hosts);
const noSub = planOrigins("https://www.example.com/", ["cdn.example.com"], { subdomains: false });
check("with subdomains off, only the page's own host and its twin remain",
  !noSub.hosts.includes("cdn.example.com") && noSub.hosts.includes("example.com"), noSub.hosts);
// The narrower-scope bug: a page on a SUBDOMAIN must still include an open tab on
// the site's apex. The old condition only matched ".<site>", so example.com was
// dropped and its cache survived.
const subPage = planOrigins("https://blog.example.com/post", ["example.com", "www.example.com"]);
check("a subdomain page still includes the apex host when it is open",
  subPage.hosts.includes("example.com"), subPage.hosts);
check("and clears its origins",
  subPage.origins.includes("https://example.com") && subPage.origins.includes("http://example.com"), subPage.origins);

console.log("what gets removed");
const data = dataTypes({ cookies: false });
check("cache is included — the point of the whole extension", data.cache === true && data.cacheStorage === true, data);
check("cookies are NOT touched unless asked for", !data.cookies);
check("cookies are included when asked", dataTypes({ cookies: true }).cookies === true);
check("service workers, local storage and IndexedDB go too — they hold pages as well",
  data.serviceWorkers && data.localStorage && data.indexedDB);

console.log("edge cases do not throw");
check("an unparseable page URL yields nothing to do",
  planOrigins("not a url", []).origins.length === 0 && planOrigins("", []).origins.length === 0);
check("a host with no dots still works", planOrigins("http://intranet/", []).origins.includes("http://intranet"));
check("twinHost flips both ways", twinHost("www.x.com") === "x.com" && twinHost("x.com") === "www.x.com");
console.log("a country suffix is not mistaken for a site — or another site gets cleared");
check("registrableGuess resolves bbc.co.uk to bbc.co.uk, not co.uk",
  registrableGuess("www.bbc.co.uk") === "bbc.co.uk", registrableGuess("www.bbc.co.uk"));
check("and a deeper subdomain keeps three labels under a multi-label suffix",
  registrableGuess("sub.deep.example.co.uk") === "example.co.uk", registrableGuess("sub.deep.example.co.uk"));
check("a plain two-label host is unchanged",
  registrableGuess("example.com") === "example.com" && registrableGuess("www.example.com") === "example.com");
check("a .com.au suffix is handled too", registrableGuess("shop.example.com.au") === "example.com.au");
// The bug this pins: with the old two-label rule site === "co.uk", so a tab open
// on news.sky.co.uk looked like part of www.bbc.co.uk and its cache was deleted.
const bbc = planOrigins("https://www.bbc.co.uk/news", ["news.sky.co.uk", "www.bbc.co.uk", "other.co.uk"]);
check("an open tab on a DIFFERENT site that shares a public suffix is NOT swept in",
  !bbc.hosts.some((h) => h.endsWith("sky.co.uk") || h === "other.co.uk"), bbc.hosts);
check("but the site's own hosts still are",
  bbc.hosts.includes("www.bbc.co.uk") && bbc.hosts.includes("bbc.co.uk"), bbc.hosts);
check("so no origin for the other site is produced",
  !bbc.origins.some((o) => /sky\.co\.uk|other\.co\.uk/.test(o)), bbc.origins);
check("registrableGuess keeps the last two labels for ordinary domains",
  registrableGuess("a.b.example.com") === "example.com");

console.log("the popup asks for the whole permission set it needs, not a subset (jsdom)");
{
  const { JSDOM } = await import("jsdom");
  const { readFileSync } = await import("node:fs");
  const html = readFileSync(new URL("../popup.html", import.meta.url), "utf8");
  const dom = new JSDOM(html, { url: "https://popup.example/popup.html" });
  // A PARTIAL grant: browsingData is held, tabs is not. The old popup checked
  // only browsingData, so it skipped the request — and the worker, which needs
  // both, then refused to clear with no way for the user to recover.
  const granted = new Set(["browsingData"]);
  const asked = [];
  const ok = () => granted.has("browsingData") && granted.has("tabs");
  const stub = {
    runtime: { sendMessage(msg, cb) {
      if (msg && msg.type === "state") {
        cb({ ok: true, host: "example.com", site: "example.com",
             origins: ["https://example.com", "http://example.com"], granted: ok(), tabCount: ok() ? 1 : 0 });
      } else if (msg && msg.type === "clear") {
        cb(ok()
          ? { ok: true, host: "example.com", site: "example.com",
              origins: ["https://example.com", "http://example.com"], reloaded: 1, cookies: !!msg.cookies }
          : { ok: false, reason: "permission", error: "Clearing needs the browsingData permission, which was declined." });
      } else cb({ ok: false, error: "unknown message" });
    } },
    permissions: {
      contains: async (q) => (q.permissions || []).every((p) => granted.has(p)),
      request: async (q) => { asked.push((q.permissions || []).slice()); (q.permissions || []).forEach((p) => granted.add(p)); return true; },
    },
  };
  const savedChrome = globalThis.chrome, savedDoc = globalThis.document;
  globalThis.chrome = stub;
  globalThis.document = dom.window.document;
  try {
    await import("../popup.js");
    await new Promise((r) => setTimeout(r, 40));                 // the initial state render
    dom.window.document.getElementById("go").click();
    await new Promise((r) => setTimeout(r, 150));                // let the handler's awaits settle
    const status = dom.window.document.getElementById("status").textContent;
    check("the popup requests browsingData AND tabs when it holds only browsingData",
      asked.some((p) => p.includes("browsingData") && p.includes("tabs")), asked);
    check("and then reports the site cleared, instead of dead-ending on the missing grant",
      /cleared/i.test(status), status);
  } finally {
    globalThis.chrome = savedChrome;
    globalThis.document = savedDoc;
    dom.window.close();
  }
}

console.log("the cookie checkbox says only what it does");
{
  const { readFileSync } = await import("node:fs");
  const html = readFileSync(new URL("../popup.html", import.meta.url), "utf8");
  const label = (html.match(/id="cookies"[\s\S]*?<b>([^<]+)<\/b>/) || [])[1] || "";
  // dataTypes() clears localStorage/IndexedDB/cacheStorage/serviceWorkers by
  // DEFAULT, so the checkbox only ever adds cookies. A label claiming it
  // controls "site data" would misstate the destructive scope.
  check("storage is already cleared without the checkbox",
    dataTypes({ cookies: false }).localStorage && dataTypes({ cookies: false }).indexedDB);
  check("so the checkbox label does not claim it controls 'site data'",
    !/site data/i.test(label), label);
  check("it names cookies, which is what it actually adds", /cookie/i.test(label), label);
}

console.log("the toolbar theme survives a browser restart (the worker re-reads the remembered value)");
{
  // A Chrome MV3 worker is killed when idle and starts fresh with no page report. The stored
  // theme must be read back on startup, or a dark-toolbar user gets the black (light) icon
  // after every restart. These tests drive background.js against a stubbed chrome.
  const makeChromeStub = ({ store = {} } = {}) => {
    const listeners = { onMessage: [], onInstalled: [], onStartup: [] };
    const calls = { setIcon: [], request: 0 };
    const chrome = {
      runtime: {
        onMessage: { addListener: (fn) => listeners.onMessage.push(fn) },
        onInstalled: { addListener: (fn) => listeners.onInstalled.push(fn) },
        onStartup: { addListener: (fn) => listeners.onStartup.push(fn) },
      },
      storage: { local: {
        get: async (k) => (typeof k === "string" ? { [k]: store[k] } : { ...store }),
        set: async (obj) => { Object.assign(store, obj); },
      } },
      action: { setIcon: async (o) => { calls.setIcon.push(o); }, setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
      tabs: { query: async () => [] },
      permissions: { contains: async () => true, request: async () => { calls.request += 1; return true; } },
      browsingData: { remove: async () => {} },
    };
    return { chrome, listeners, calls, store };
  };
  const lastIcon = (calls) => { const o = calls.setIcon[calls.setIcon.length - 1]; return (o && o.path && o.path[16]) || ""; };
  const fire = (fns) => Promise.all(fns.map((fn) => fn()));   // the browser fires listeners without awaiting them
  const savedChrome = globalThis.chrome;

  // A dark toolbar was remembered in a previous session; a fresh worker must honour it.
  const s1 = makeChromeStub({ store: { darkTheme: true } });
  globalThis.chrome = s1.chrome;
  try {
    await import(`../background.js?restart=${Date.now()}`);
    await fire(s1.listeners.onStartup);
    check("a remembered dark toolbar is re-applied on startup, not forgotten",
      /white-/.test(lastIcon(s1.calls)), { icon: lastIcon(s1.calls), setIconCalls: s1.calls.setIcon.length });
    await fire(s1.listeners.onInstalled);
    check("and on install/update too — the stored value wins over the null default",
      /white-/.test(lastIcon(s1.calls)), { icon: lastIcon(s1.calls) });
  } finally { globalThis.chrome = savedChrome; }

  // Nothing reported and nothing stored: the light-toolbar default (the manifest icon) stands.
  const s2 = makeChromeStub({ store: {} });
  globalThis.chrome = s2.chrome;
  try {
    await import(`../background.js?fresh=${Date.now()}`);
    await fire(s2.listeners.onStartup);
    check("with nothing remembered, the black (light-toolbar) default is used",
      /black-/.test(lastIcon(s2.calls)), { icon: lastIcon(s2.calls) });
  } finally { globalThis.chrome = savedChrome; }

  // A page reporting the theme (the worker cannot see it) flips the icon and persists it.
  const s3 = makeChromeStub({ store: {} });
  globalThis.chrome = s3.chrome;
  try {
    await import(`../background.js?report=${Date.now()}`);
    const [onMessage] = s3.listeners.onMessage;
    await new Promise((resolve) => onMessage({ type: "theme", dark: true }, {}, resolve));
    check("a page reporting a dark toolbar flips the icon to the white variant",
      /white-/.test(lastIcon(s3.calls)), { icon: lastIcon(s3.calls) });
    check("and the choice is written to storage so the next worker start can read it",
      s3.store.darkTheme === true, s3.store);
  } finally { globalThis.chrome = savedChrome; }

  // A service worker has no user gesture, so a permission request from it is silently
  // declined — the worker must never attempt one; the popup does it in the click handler.
  const s4 = makeChromeStub({ store: {} });
  globalThis.chrome = s4.chrome;
  try {
    await import(`../background.js?grant=${Date.now()}`);
    const [onMessage] = s4.listeners.onMessage;
    await new Promise((resolve) => onMessage({ type: "grant" }, {}, resolve));
    check("the worker never asks for a permission itself (a worker request is silently declined)",
      s4.calls.request === 0, s4.calls.request);
  } finally { globalThis.chrome = savedChrome; }
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
