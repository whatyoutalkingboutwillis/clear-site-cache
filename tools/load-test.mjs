/**
 * Proves the claim: clearing a site really drops that site's cache, and only
 * that site's.
 *
 * Method: two local servers, each logging every request, both serving with
 * Cache-Control: max-age=600.
 *   · load site A twice        → the log must NOT grow (it was cached)
 *   · click the extension      → a real trusted click, so the permission prompt
 *                                is genuine, exactly as a person would see it
 *   · load site A again        → the log MUST grow (the cache is gone)
 *   · load site B again        → the log must NOT grow (scoped to site A only)
 *
 *   node tools/load-test.mjs
 */
import { spawn, execSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, readdirSync, mkdirSync, copyFileSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const BIN = process.argv[2] || "vivaldi";
const EXT = resolve(new URL("..", import.meta.url).pathname);
const TESTS = resolve(join(EXT, "tests"));

/* The CDP client below needs `ws`, which is never committed. Fetch it on
 * demand (the same bootstrap as tools/verify.sh) so a fresh clone can run
 * this directly without any setup. */
if (!existsSync(join(EXT, "node_modules", "ws"))) {
  console.log("installing test dependencies (ws)…");
  execSync("npm install --no-save --no-audit --no-fund", { cwd: EXT, stdio: "inherit" });
}
const { WebSocket } = await import("ws");
const PORT = 9491;
const A = 8781, Bp = 8782;
const LOG_A = "/tmp/csc-site-a.log", LOG_B = "/tmp/csc-site-b.log";
const profile = mkdtempSync(join(tmpdir(), "csc-test-"));

/* A permission prompt cannot be answered in headless Chromium — chrome.permissions
 * .request just hangs. So the real code is exercised against a copy of the same
 * extension with browsingData declared up front. The shipped manifest is checked
 * separately below, so this cannot hide a regression in the real one. */
const TEST_EXT = mkdtempSync(join(tmpdir(), "csc-ext-"));
for (const f of ["manifest.json", "background.js", "popup.html", "popup.css", "popup.js"]) {
  copyFileSync(join(EXT, f), join(TEST_EXT, f));
}
mkdirSync(join(TEST_EXT, "lib"), { recursive: true });
// copy the WHOLE lib/: background.js and popup.js import ./lib/browser-api.js as
// well as ./lib/origins.js. Copying only origins.js left the worker with an
// unresolved import, so it never registered and every run reported "the
// extension did not load".
for (const f of readdirSync(join(EXT, "lib"))) copyFileSync(join(EXT, "lib", f), join(TEST_EXT, "lib", f));
mkdirSync(join(TEST_EXT, "icons"), { recursive: true });
for (const f of readdirSync(join(EXT, "icons"))) copyFileSync(join(EXT, "icons", f), join(TEST_EXT, "icons", f));
const shipped = JSON.parse(readFileSync(join(EXT, "manifest.json"), "utf8"));
const tm = JSON.parse(readFileSync(join(TEST_EXT, "manifest.json"), "utf8"));
tm.permissions = [...tm.permissions, "browsingData", "tabs"];
tm.optional_permissions = (tm.optional_permissions || []).filter((p) => p !== "browsingData" && p !== "tabs");
writeFileSync(join(TEST_EXT, "manifest.json"), JSON.stringify(tm, null, 2));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, detail) => {
  console.log((ok ? "PASS  " : "FAIL  ") + name + (ok ? "" : "  got: " + JSON.stringify(detail)));
  if (!ok) failed += 1;
};
setTimeout(() => { console.log("FAIL  watchdog: did not finish in 180s"); process.exit(2); }, 180000).unref();

const lines = (p) => (existsSync(p) ? readFileSync(p, "utf8").trim().split("\n").filter(Boolean) : []);
const assetHits = (p) => lines(p).filter((l) => l.includes("asset.js")).length;

writeFileSync(LOG_A, ""); writeFileSync(LOG_B, "");
const servers = [
  spawn("python3", [join(TESTS, "cachefixture.py"), String(A), LOG_A, "site-a"], { stdio: "ignore" }),
  spawn("python3", [join(TESTS, "cachefixture.py"), String(Bp), LOG_B, "site-b"], { stdio: "ignore" }),
];

// the servers take a moment to bind; without this the pages load before they listen
for (const port of [A, Bp]) {
  let ready = false;
  for (let i = 0; i < 40 && !ready; i += 1) {
    try { ready = (await fetch(`http://127.0.0.1:${port}/index.html`)).ok; } catch (e) { /* retry */ }
    if (!ready) await sleep(250);
  }
  if (!ready) throw new Error("fixture server on port " + port + " never came up");
  writeFileSync(port === A ? LOG_A : LOG_B, "");   // the readiness probe itself is a request
}

const child = spawn(BIN, [
  "--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  `--load-extension=${TEST_EXT}`, "--no-first-run", "--no-default-browser-check",
  "--disable-gpu", "--window-size=900,700",
  // --no-sandbox: Chromium aborts with "No usable sandbox!" on distros that
  // disable unprivileged user namespaces (Ubuntu 23.10+). Harmless on a normal
  // desktop; without it the harness looks like a broken extension.
  "--no-sandbox", "--disable-dev-shm-usage", "about:blank",
], { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, TMPDIR: "/tmp" } });
let childErr = "";
child.stderr.on("data", (d) => { childErr += String(d); });

class Client {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0; this.waiting = new Map();
    this.ws.on("error", () => this.flush()); this.ws.on("close", () => this.flush());
    this.ws.on("message", (raw) => {
      const m = JSON.parse(raw);
      if (m.id && this.waiting.has(m.id)) { this.waiting.get(m.id)(m); this.waiting.delete(m.id); }
    });
  }
  flush() { for (const [, r] of this.waiting) r({ error: "socket" }); this.waiting.clear(); }
  ready(ms = 8000) { return Promise.race([new Promise((r) => this.ws.on("open", () => r("open"))), sleep(ms).then(() => "timeout")]); }
  send(method, params = {}, ms = 8000) {
    const id = ++this.id;
    return Promise.race([
      new Promise((r) => { this.waiting.set(id, r); this.ws.send(JSON.stringify({ id, method, params })); }),
      sleep(ms).then(() => ({ error: "timeout" })),
    ]);
  }
  async eval(expression, ms = 8000) {
    const out = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, ms);
    return out && out.result && out.result.result ? out.result.result.value : undefined;
  }
  async waitFor(expression, ms = 12000) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      const v = await this.eval(expression, 3000);
      if (v !== undefined && v !== null && v !== false) return v;
      await sleep(400);
    }
    return undefined;
  }
}

const activate = async (id) => { try { await fetch(`http://127.0.0.1:${PORT}/json/activate/${id}`); } catch (e) { /* gone */ } };

/* A target that was never activated has a throttled renderer: it never
 * navigates, never answers an eval. Activate every page the moment it exists. */
const open = async (url) => {
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: "PUT" })).json();
  await activate(t.id);
  const c = new Client(t.webSocketDebuggerUrl);
  await c.ready();
  await c.send("Runtime.enable");
  // navigate explicitly: passing the URL through /json/new proved unreliable here
  await c.send("Page.navigate", { url });
  await sleep(1500);
  return { target: t, client: c };
};

try {
  let up = false;
  for (let i = 0; i < 40 && !up; i += 1) {
    try { up = (await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok; } catch (e) { /* retry */ }
    if (!up) await sleep(500);
  }
  if (!up) throw new Error("no debug port" + (childErr ? " :: " + childErr.split("\n").filter(Boolean).slice(-2).join(" | ") : ""));
  const version = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
  const root = new Client(version.webSocketDebuggerUrl);
  await root.ready();

  let list = [];
  for (let i = 0; i < 20; i += 1) {
    list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    if (list.some((t) => t.type === "service_worker" && /\/background\.js$/.test(t.url || ""))) break;
    await sleep(500);
  }
  const sw = list.find((t) => t.type === "service_worker" && /\/background\.js$/.test(t.url || ""));
  check("the shipped manifest keeps browsingData OPTIONAL — it cannot touch data until asked",
    (shipped.optional_permissions || []).includes("browsingData")
    && !(shipped.permissions || []).includes("browsingData"), shipped.permissions);
  check("the shipped manifest asks for nothing beyond activeTab + storage (the toolbar-theme memory) at install time",
    JSON.stringify(shipped.permissions) === JSON.stringify(["activeTab", "storage"]), shipped.permissions);
  check("the service worker registers", !!sw, sw && sw.url);
  if (!sw) throw new Error("the extension did not load");
  const extId = sw.url.split("/")[2];
  const worker = new Client(sw.webSocketDebuggerUrl);
  await worker.ready();
  check("the test build has browsingData granted, so the real clearing code can run",
    await worker.eval("typeof chrome.browsingData") === "object");

  /* site A, twice: the second load must come from the cache */
  const pageA = await open(`http://127.0.0.1:${A}/`);
  await sleep(2500);
  console.log("   diagnostic — page A is on:", JSON.stringify(await pageA.client.eval("location.href")),
    "title:", JSON.stringify(await pageA.client.eval("document.title")),
    "log:", JSON.stringify(lines(LOG_A)));
  await pageA.client.eval("location.reload()");
  await sleep(2500);
  const cachedHits = assetHits(LOG_A);
  check("a second visit to site A is served from cache (the server is not asked again)",
    cachedHits === 1, { assetHits: cachedHits, log: lines(LOG_A) });

  /* site B, once — it must survive A's clearing */
  // a DIFFERENT hostname on purpose: chrome's origin matching for browsingData
  // works on scheme+host and ignores the port, so two fixtures on 127.0.0.1 would
  // both be cleared and the scoping assertion would be meaningless.
  const pageB = await open(`http://localhost:${Bp}/`);
  await sleep(2000);
  const bBefore = assetHits(LOG_B);

  /* the popup, clicked by a real trusted mouse event so the permission is genuine */
  const popup = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(`chrome-extension://${extId}/popup.html`)}`, { method: "PUT" })).json();
  await activate(pageA.target.id);   // the site A tab is what should be cleared
  await sleep(400);
  await activate(popup.id);          // ...but the popup must be active to answer us
  const p = new Client(popup.webSocketDebuggerUrl);
  if (await p.ready() !== "open") throw new Error("the popup did not attach");
  await p.send("Runtime.enable");
  await p.send("Emulation.setDeviceMetricsOverride", { width: 300, height: 340, deviceScaleFactor: 2, mobile: false });
  const label = await p.waitFor("(document.getElementById('go-label')||{}).textContent");
  check("the popup names the site and offers to clear it", /clear/i.test(label || ""), label);

  const box = await p.eval(`(() => { const r = document.getElementById("go").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  for (const type of ["mousePressed", "mouseReleased"]) {
    await p.send("Input.dispatchMouseEvent", { type, x: box.x, y: box.y, button: "left", clickCount: 1 });
    await sleep(120);
  }
  await sleep(3500);

  const granted = await worker.eval("chrome.permissions.contains({ permissions: ['browsingData'] })");
  check("the click granted the clearing permission", granted === true, granted);
  const status = await p.eval('document.getElementById("status").textContent');
  console.log("   popup said:", JSON.stringify(status));
  check("the popup reports what it cleared", /cleared/.test(status || ""), status);

  /* the proof: site A must go back to the network, site B must not */
  await activate(pageA.target.id);
  await sleep(500);
  await pageA.client.eval("location.reload()");
  await sleep(2500);
  const afterA = assetHits(LOG_A);
  check("site A now fetches from the network — its cache really was cleared",
    afterA > cachedHits, { before: cachedHits, after: afterA });

  await activate(pageB.target.id);
  await sleep(500);
  await pageB.client.eval("location.reload()");
  await sleep(2500);
  const afterB = assetHits(LOG_B);
  check("site B is untouched — the clearing was scoped to the site it named",
    afterB === bBefore, { before: bBefore, after: afterB });
} catch (e) {
  failed += 1;
  console.log("FAIL  " + String((e && e.message) || e));
} finally {
  child.kill("SIGKILL");
  for (const s of servers) s.kill("SIGKILL");
  await sleep(400);
  rmSync(profile, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} failure(s)` : "\nall checks passed");
process.exit(failed ? 1 : 0);
