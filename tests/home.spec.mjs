// Checks for the home page. Usage: node tests/home.spec.mjs <built-site-dir> [check-name ...]
// Serves the built site itself, so nothing else needs to be running.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); }
catch { ({ chromium } = require("/opt/npm-tools/node_modules/playwright")); }

const root = path.resolve(process.argv[2] || "public");
const only = process.argv.slice(3);
const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml",
  ".webp": "image/webp", ".jpg": "image/jpeg", ".png": "image/png", ".woff2": "font/woff2", ".xml": "text/xml", ".json": "application/json" };

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  let f = path.join(root, p);
  if (!f.startsWith(root)) { res.writeHead(403).end(); return; }
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, "index.html");
  if (!fs.existsSync(f)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { "content-type": types[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();

async function open(url = "/", opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...opts });
  const page = await ctx.newPage();
  await page.goto(base + url, { waitUntil: "load" });
  return page;
}
const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
const settle = (page) => page.evaluate(() => new Promise((r) => {
  const t = document.activeViewTransition;
  (t ? t.finished.catch(() => {}) : Promise.resolve()).then(() => setTimeout(r, 60));
}));
const wall = (page) => page.evaluate(() => {
  const cards = [...document.querySelectorAll(".post")];
  const shown = cards.filter((c) => !c.hidden);
  return { total: cards.length, shown: shown.length, layers: [...new Set(shown.map((c) => c.dataset.layer))],
    pressed: [...document.querySelectorAll('.chip[aria-pressed="true"]')].map((c) => c.dataset.layer || ""),
    count: document.querySelector(".wall__count").textContent };
});

async function filterCounts(page) {
  await page.click('.chip[data-layer="nsx"]');
  await settle(page);
  const w = await wall(page);
  assert(w.shown > 0 && w.shown < w.total, `expected a subset, got ${w.shown}/${w.total}`);
  assert(w.layers.length === 1 && w.layers[0] === "nsx", `visible layers: ${w.layers}`);
  assert(w.pressed.length === 1 && w.pressed[0] === "nsx", `pressed: ${w.pressed}`);
  assert(w.count.includes(String(w.shown)) && w.count.includes(String(w.total)), `count text: ${w.count}`);
  await page.click('.chip[data-layer=""]');
  await settle(page);
  const all = await wall(page);
  assert(all.shown === all.total, `"all" shows ${all.shown}/${all.total}`);
}

const checks = {
  async filter_counts() { const p = await open(); await filterCounts(p); },

  async plain_list() {
    const p = await open();
    const o = await p.evaluate(() => ({ rows: document.querySelectorAll("#posts .post").length,
      pics: document.querySelectorAll("#posts img, #posts .card__pic").length,
      stat: parseInt(document.querySelector(".stats b").textContent, 10),
      title: document.querySelector(".wall__title").textContent, cta: document.querySelector(".hero__cta .btn:not(.btn--main)").textContent,
      text: document.querySelector("#posts .post").innerText }));
    assert(o.rows > 0 && o.rows === o.stat, `${o.rows} rows for ${o.stat} posts`);
    assert(o.pics === 0, `${o.pics} pictures still in the post list`);
    assert(!/diagram/i.test(o.title + o.cta), `still says diagram: "${o.title}" / "${o.cta}"`);
    const fr = await open("/fr/");
    const f = await fr.evaluate(() => document.querySelector(".wall__title").textContent + " / " + document.querySelector(".hero__cta .btn:not(.btn--main)").textContent);
    assert(!/sch[ée]ma/i.test(f), `French still says schémas: ${f}`);
  },

  async filter_last_wins() {
    const p = await open();
    await p.evaluate(() => { for (const l of ["nsx", "vks", "ops"]) document.querySelector(`.chip[data-layer="${l}"]`).click(); });
    await settle(p); await p.waitForTimeout(700);
    const w = await wall(p);
    assert(w.layers.length === 1 && w.layers[0] === "ops", `visible layers: ${w.layers}`);
    assert(w.pressed.join() === "ops", `pressed: ${w.pressed}`);
  },

  async vt_fallback() {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx.addInitScript(() => { delete Document.prototype.startViewTransition; });
    const p = await ctx.newPage(); await p.goto(base + "/", { waitUntil: "load" });
    assert(await p.evaluate(() => !document.startViewTransition), "startViewTransition still present");
    await filterCounts(p);
  },

  async no_js_visible() {
    const p = await open("/", { javaScriptEnabled: false });
    await p.waitForTimeout(900); // the hero's CSS-only arrival
    const bad = await p.evaluate(() => [...document.querySelectorAll(".hero__copy, .stack, .stats, .feature, .wall__head, .post")]
      .filter((e) => getComputedStyle(e).opacity !== "1" || getComputedStyle(e).visibility !== "visible").length);
    assert(bad === 0, `${bad} elements not visible with JavaScript off`);
  },

  async js_fail_visible() {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx.route("**/home/home.js", (r) => r.abort());
    const p = await ctx.newPage(); await p.goto(base + "/", { waitUntil: "load" });
    await p.waitForTimeout(2800);
    const bad = await p.evaluate(() => [...document.querySelectorAll(".stats, .feature, .wall__head, .post")].filter((e) => getComputedStyle(e).opacity !== "1").length);
    assert(bad === 0, `${bad} blocks stay invisible when home.js fails to load`);
  },

  async reduced_motion_static() {
    const p = await open("/", { reducedMotion: "reduce" });
    await p.waitForTimeout(150);
    let n = await p.evaluate(() => document.getAnimations().length);
    assert(n === 0, `${n} animations running after load`);
    await p.click('.chip[data-layer="nsx"]');
    n = await p.evaluate(() => document.getAnimations().length);
    assert(n === 0, `${n} animations running after a chip tap`);
    await p.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await p.waitForTimeout(100);
    const hidden = await p.evaluate(() => [...document.querySelectorAll(".post:not([hidden]), .stats, .feature")].filter((e) => getComputedStyle(e).opacity !== "1").length);
    assert(hidden === 0, `${hidden} elements not shown under reduced motion`);
  },

  async no_overflow_360() {
    for (const url of ["/", "/fr/"]) {
      const p = await open(url, { viewport: { width: 360, height: 740 } });
      await p.evaluate(() => scrollTo(0, document.body.scrollHeight)); await p.waitForTimeout(700);
      const d = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert(d <= 0, `${url} overflows by ${d}px at 360`);
    }
  },

  async hash_posts_visible() {
    const p = await open("/#posts");
    // the page scrolls smoothly to the anchor (html { scroll-behavior: smooth }); wait for it to stop
    await p.evaluate(() => new Promise((r) => { let last = -1, still = 0; const t = setInterval(() => {
      still = scrollY === last ? still + 1 : 0; last = scrollY; if (still >= 3) { clearInterval(t); r(); } }, 80); }));
    const o = await p.evaluate(() => ({ head: getComputedStyle(document.querySelector(".wall__head")).opacity,
      top: document.querySelector(".wall").getBoundingClientRect().top }));
    assert(o.top < 400, `wall is ${o.top}px from the top`);
    await p.waitForTimeout(700);
    const dim = await p.evaluate(() => [...document.querySelectorAll(".post")].filter((c) => { const r = c.getBoundingClientRect();
      return r.top < innerHeight * 0.92 && r.bottom > 0 && getComputedStyle(c).opacity !== "1"; }).length); // 0.92: the reveal line
    assert(dim === 0, `${dim} on-screen cards still dim after landing on #posts`);
  },

  async filter_animates() {
    const p = await open();
    await p.locator("#posts").scrollIntoViewIfNeeded(); await p.waitForTimeout(800);
    await p.click('.chip[data-layer="nsx"]');
    await p.evaluate(() => document.activeViewTransition && document.activeViewTransition.ready);
    const n = await p.evaluate(() => document.getAnimations().filter((a) => a.effect && a.effect.pseudoElement && a.effect.pseudoElement.startsWith("::view-transition")).length);
    assert(n > 0, "no view-transition animation after a chip tap");
    const moving = await p.evaluate(() => document.getAnimations().filter((a) => a.effect && /group\(post-/.test(a.effect.pseudoElement || "")).length);
    assert(moving > 0, "no card travels to a new place");
  },

  async arrival_once() {
    const p = await open();
    const sel = ".list .post:last-child";
    const op = () => p.evaluate((s) => getComputedStyle(document.querySelector(s)).opacity, sel);
    assert((await op()) === "0", `below-fold card opacity before scroll: ${await op()}`);
    await p.locator(sel).scrollIntoViewIfNeeded(); await p.waitForTimeout(900);
    assert((await op()) === "1", `card opacity after scrolling to it: ${await op()}`);
    await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(200);
    assert((await op()) === "1", "card faded back out after scrolling away");
    const hero = await p.evaluate(() => getComputedStyle(document.querySelector(".hero__copy")).opacity);
    assert(hero === "1", `hero opacity ${hero}`);
  },
};

let failed = 0;
for (const [name, fn] of Object.entries(checks)) {
  if (only.length && !only.includes(name)) continue;
  try { await fn(); console.log(`PASS ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}: ${e.message.split("\n")[0]}`); }
}
await browser.close(); server.close();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
