import { api } from "../lib/browser-api.js";
/**
 * Which origins a "clear this site" action should cover.
 *
 * The important fact this rests on: an origin is scheme + host + port, with NO
 * path. Clearing https://example.com therefore clears /blog/, /contact/ and
 * every other page on that host at once — which is the whole point. The single
 * page you were looking at was never the limit; the browser's own UI just does
 * not let you aim at an origin.
 *
 * Deliberately conservative about what else to include:
 *   · both http and https, because a site can be cached under either
 *   · the www / non-www twin of the host you are on
 *   · other hosts you actually have open on the same registrable domain, but
 *     ONLY ones you have open — this never guesses at subdomains, because
 *     guessing wrong means deleting data for a site that was not asked about.
 */

/**
 * Suffixes where the last two labels are NOT the site: for these, "bbc.co.uk"
 * must resolve to "bbc.co.uk", never to "co.uk". Getting this wrong is not a
 * cosmetic bug — with "co.uk" as the site, an open tab on news.sky.co.uk looks
 * like the same site, so its cache (and cookies) would be deleted and its tab
 * reloaded. The list is short and checkable on purpose; anything not on it
 * falls back to the two-label rule, which is right for .com, .org, .net and the
 * rest. Mirrors cookie-keeper/lib/audit.js so the two extensions agree on what
 * a site is.
 */
export const MULTI_LABEL_SUFFIXES = new Set([
  "co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk", "net.uk", "sch.uk", "ltd.uk", "plc.uk",
  "com.au", "net.au", "org.au", "edu.au", "gov.au", "id.au",
  "co.nz", "net.nz", "org.nz", "ac.nz", "govt.nz",
  "co.jp", "ne.jp", "or.jp", "ac.jp", "go.jp", "com.br", "com.mx", "com.ar", "com.co", "com.pe",
  "com.tr", "com.cn", "com.tw", "com.hk", "com.sg", "com.my", "com.ph", "com.vn", "com.pk", "com.ng",
  "co.in", "net.in", "org.in", "co.za", "co.kr", "co.il", "co.id", "co.th", "com.pl", "com.ua",
  "co.at", "or.at", "com.es", "com.pt", "com.hr", "com.ro", "com.gr", "com.sa", "com.eg",
]);

/** "www.example.co.uk" -> "example.co.uk", "a.b.example.com" -> "example.com".
 *  Used only to recognise which open tabs belong to the same site; never to
 *  invent a host that is not already open. */
export function registrableGuess(host) {
  const parts = String(host || "").replace(/^\./, "").toLowerCase().split(".").filter(Boolean);
  if (parts.length <= 2) return parts.join(".");
  const take = MULTI_LABEL_SUFFIXES.has(parts.slice(-2).join(".")) ? 3 : 2;
  return parts.slice(-take).join(".");
}

/** The twin form: www.example.com <-> example.com */
export function twinHost(host) {
  const h = String(host || "").toLowerCase();
  return h.startsWith("www.") ? h.slice(4) : "www." + h;
}

/**
 * A literal address or a local name. These must never be twinned or expanded:
 * "www.127.0.0.1" is not a valid origin, and one invalid entry makes
 * browsingData.remove reject the WHOLE call — so nothing gets cleared at all.
 * A real bug, found by the end-to-end test, which is why this is its own function.
 */
export function isLiteralAddress(host) {
  const h = String(host || "").toLowerCase();
  const parts = h.split(".");
  const isIpv4 = parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255);
  return isIpv4 || h === "localhost" || h.endsWith(".localhost") || h.includes(":");
}

/**
 * @param {string}   pageUrl          the page the user is on
 * @param {string[]} openTabHosts     hosts of other open tabs (from api.tabs)
 * @param {object}   opts
 * @param {boolean}  opts.subdomains  include other hosts open on the same site
 * @returns {{hosts: string[], origins: string[], site: string}}
 */
export function planOrigins(pageUrl, openTabHosts = [], { subdomains = true } = {}) {
  let host = "", port = "";
  try {
    const u = new URL(pageUrl);
    host = u.hostname.toLowerCase();
    port = u.port;                       // "" when it is the scheme's default
  } catch (e) { return { hosts: [], origins: [], site: "" }; }
  if (!host) return { hosts: [], origins: [], site: "" };

  const site = registrableGuess(host);
  const literal = isLiteralAddress(host);
  const hosts = new Set(literal ? [host] : [host, twinHost(host)]);
  if (subdomains && !literal) {
    for (const candidate of openTabHosts) {
      const c = String(candidate || "").toLowerCase();
      // only hosts that are part of this site AND that the user actually has open.
      // The apex (c === site) is on the same registrable domain too, so it counts:
      // otherwise a page on blog.example.com would leave an open example.com tab
      // — and its cache — untouched.
      if (c && (c === host || c === site || c.endsWith("." + site)) && registrableGuess(c) === site) hosts.add(c);
    }
  }

  const origins = [];
  for (const h of hosts) {
    // a non-default port belongs in the origin: localhost:3000 and example.com:8443
    // are different origins from their scheme's defaults, and clearing the wrong
    // one leaves the cache exactly where it was
    const withPort = port && h === host ? `:${port}` : "";
    for (const scheme of ["https", "http"]) {
      const candidate = `${scheme}://${h}${withPort}`;
      // last line of defence: anything the browser would reject is dropped here
      // rather than invalidating the whole removal call
      try { new URL(candidate); origins.push(candidate); } catch (e) { /* skip */ }
    }
  }
  return { hosts: [...hosts].sort(), origins, site };
}

/** Everything this API can remove, scoped by origin. `cache` is the point. */
export function dataTypes({ cookies = false } = {}) {
  return {
    cache: true, cacheStorage: true, serviceWorkers: true,
    localStorage: true, indexedDB: true, fileSystems: true,
    ...(cookies ? { cookies: true } : {}),
  };
}

/** "3 origins · 4 tabs" — the line the popup shows after doing the work. */
export function describeResult(origins, tabs, { cookies }) {
  const o = `${origins.length} origin${origins.length === 1 ? "" : "s"}`;
  const t = tabs === 0 ? "no open tabs to reload" : `${tabs} tab${tabs === 1 ? "" : "s"} reloaded`;
  return `${o} cleared${cookies ? " (with cookies)" : ""} · ${t}`;
}
