import { api } from "./lib/browser-api.js";
const $ = (id) => document.getElementById(id);
const send = (msg) => new Promise((resolve) => api.runtime.sendMessage(msg, resolve));
const say = (text, tone = "") => { $("status").textContent = text; $("status").className = "status " + tone; };

// The permissions this extension needs, asked for together — one prompt, not
// two. `contains` must check the SAME set the request asks for: checking only
// browsingData would let a user who holds it but not tabs skip the request
// forever, and the worker (which needs both) would then refuse to clear with no
// way to recover.
const NEEDED = { permissions: ["browsingData", "tabs"] };

function render(state) {
  if (!state || !state.ok) {
    // No readable address yet is normal before the permission is granted — the
    // click is what unlocks both. So the button stays live and says what it does.
    $("site").textContent = "Allow clearing first";
    $("scope").textContent = "";
    $("go-label").textContent = "Allow clearing, then clear";
    $("go-note").textContent = "Chrome asks once; then the site is read from your active tab";
    $("hint").textContent = state && state.error ? state.error : "";
    return;
  }
  $("site").textContent = state.host;
  $("scope").textContent = `${state.origins.length} origin${state.origins.length === 1 ? "" : "s"} — every page on this site`;
  $("cookie-row").hidden = false;

  if (!state.granted) {
    $("go-label").textContent = "Allow clearing, then clear";
    $("go-note").textContent = "the first time, Chrome asks for permission";
    $("hint").textContent = "The permission is what lets this extension touch cache and cookies at all. It is asked for once, on your click, and can be withdrawn in vivaldi://extensions.";
  } else {
    $("go-label").textContent = "Clear this site's cache";
    $("go-note").textContent = state.tabCount
      ? `${state.origins.length} origins · ${state.tabCount} open tab${state.tabCount === 1 ? "" : "s"} will reload`
      : `${state.origins.length} origins · no open tabs to reload`;
    $("hint").textContent = state.tabCount === 0
      ? "Nothing of this site is open in a tab right now — the cache still goes, so the next visit fetches fresh."
      : "";
  }
}

$("go").addEventListener("click", async () => {
  $("go").disabled = true;
  say("clearing…");
  // The permission request MUST happen here, in the page that received the
  // click: a service worker has no user gesture, so a request made from there
  // is silently declined. That was a real bug — the button looked broken.
  let allowed = true;
  try {
    allowed = await api.permissions.contains(NEEDED);
    if (!allowed) allowed = await api.permissions.request(NEEDED);
  } catch (e) { allowed = false; }
  if (!allowed) {
    $("go").disabled = false;
    say("Permission declined — the extension cannot clear anything without it.", "bad");
    render(await send({ type: "state" }));
    return;
  }
  const res = await send({ type: "clear", cookies: $("cookies").checked });
  $("go").disabled = false;
  if (res && res.ok) {
    say(`${res.origins.length} origin${res.origins.length === 1 ? "" : "s"} cleared${$("cookies").checked ? " with cookies" : ""} · ${res.reloaded} tab${res.reloaded === 1 ? "" : "s"} reloaded`, "ok");
    render({ ...res, granted: true, tabCount: res.reloaded });
  } else if (res && res.reason === "permission") {
    say(res.error, "bad");
    render(await send({ type: "state" }));
  } else {
    say((res && res.error) || "Clearing failed.", "bad");
  }
});

(async () => {
  const state = await send({ type: "state" });
  render(state);
})();


/* The worker cannot see the toolbar theme — a Chrome service worker has no `window` and
   no matchMedia — so this page reports it, on load and whenever it changes. That is how
   the black ring reaches a light toolbar. */
function reportTheme() {
  let mq = null;
  try { mq = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)"); } catch (e) { return; }
  if (!mq) return;
  try {
    const sent = api.runtime.sendMessage({ type: "theme", dark: !!mq.matches });
    if (sent && typeof sent.catch === "function") sent.catch(() => { /* worker asleep */ });
  } catch (e) { /* worker asleep */ }
}
reportTheme();
try {
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  if (mq.addEventListener) mq.addEventListener("change", reportTheme);
  else if (mq.addListener) mq.addListener(reportTheme);
} catch (e) { /* no media query support */ }

/* The version comes from the manifest rather than being typed here: a hard-coded string goes
   stale, which is exactly how this extension ended up behind its own changelog. */
(function stampVersion() {
  try {
    const v = api.runtime.getManifest().version;
    const el = document.createElement("div");
    el.className = "muted small";
    el.style.cssText = "margin-top:10px;opacity:.75";
    el.textContent = "v" + v + " · local only, no accounts, no telemetry";
    (document.querySelector("footer") || document.body).append(el);
  } catch (e) { /* no manifest access: leave it unstamped rather than lie */ }
})();
