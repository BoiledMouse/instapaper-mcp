import { test } from "node:test";
import assert from "node:assert/strict";
import { fixImages, imageUrls, jpegUrl, planReplacements, rewriteImages } from "../dist/images.js";

const TYPES = {
  "https://ok.com/a.jpg": "image/jpeg",
  "https://x.com/sometimes.jpg": "image/jpeg", // same host as WebP images, so not trusted
  "https://x.com/b.webp?w=1&h=2": "image/webp",
  "https://x.com/c.jpg": "image/webp", // a .jpg address that serves WebP
  "https://x.com/blocked.png": "image/png",
};
const BODY =
  '<p>Hi</p><img src="https://ok.com/a.jpg"/><img alt="b" src="https://x.com/b.webp?w=1&amp;h=2"/><img src="data:image/png;base64,AA"/>';

/** Fake Instapaper + image hosts. `bodies` maps bookmark id to parsed HTML; null means not parsed yet, once. */
function fake(bodies) {
  const saves = [];
  const pending = new Set(Object.keys(bodies).filter((id) => bodies[id].slow));
  const fetchImpl = async (url, init = {}) => {
    const parse = /\/bookmarks\/(\d+)\/parse$/.exec(url);
    if (parse) {
      if (pending.delete(parse[1])) return Response.json({ error: {} }, { status: 400 });
      const b = bodies[parse[1]];
      return b.error ? Response.json({}, { status: 500 }) : Response.json({ content: { body: b.html } });
    }
    if (init.method === "POST") {
      saves.push(JSON.parse(init.body));
      return Response.json({});
    }
    if (url.startsWith("https://wsrv.nl/")) {
      const ok = !url.includes("blocked");
      return new Response("x", { status: ok ? 200 : 404, headers: { "content-type": "image/jpeg" } });
    }
    return new Response("x", { status: TYPES[url] ? 200 : 404, headers: { "content-type": TYPES[url] ?? "text/html" } });
  };
  return { saves, opts: { token: "tok", fetchImpl, baseUrl: "https://api", parseDelayMs: 0, parseAttempts: 2 } };
}
const bm = (id, extra = {}) => ({ id, url: `https://site/${id}`, title: `T & ${id}`, description: "note", archived: false, category: 0, time: id, ...extra });

test("rewriteImages swaps only the mapped images and keeps the HTML valid", () => {
  assert.deepEqual(imageUrls(BODY), ["https://ok.com/a.jpg", "https://x.com/b.webp?w=1&h=2"]);
  const src = "https://x.com/b.webp?w=1&h=2";
  const out = rewriteImages(BODY, new Map([[src, jpegUrl(src)]]));
  assert.deepEqual(imageUrls(out), ["https://ok.com/a.jpg", jpegUrl(src)]);
  assert.match(out, /&amp;output=jpg/);
  assert.match(out, /data:image\/png/);
});

test("planReplacements goes by the served type and host, and only swaps images the proxy can convert", async () => {
  const { opts } = fake({});
  const plan = await planReplacements(Object.keys(TYPES), opts.fetchImpl);
  assert.deepEqual([...plan.replacements.keys()].sort(), [
    "https://x.com/b.webp?w=1&h=2", "https://x.com/c.jpg", "https://x.com/sometimes.jpg",
  ]);
  assert.deepEqual(plan.unconverted, ["https://x.com/blocked.png"]);
});

test("fixImages re-saves only articles that need it, keeping title, note and author", async () => {
  const { saves, opts } = fake({ 1: { html: '<img src="https://ok.com/a.jpg"/>' }, 2: { html: BODY, slow: true } });
  const out = await fixImages([bm(2, { author: "Ann \"A\" B" }), bm(1), bm(3, { archived: true }), bm(4, { category: 2 })], opts);
  assert.deepEqual(out.map((o) => [o.bookmark.id, o.status]), [[1, "ok"], [2, "fixed"]]);
  assert.equal(saves.length, 1);
  assert.equal(saves[0].url, "https://site/2");
  assert.equal(saves[0].title, "T & 2");
  assert.equal(saves[0].description, "note");
  assert.match(saves[0].content, /<title>T &amp; 2<\/title><meta name="author" content="Ann &quot;A&quot; B">.*<p>Hi<\/p>.*wsrv\.nl/);
});

test("fixImages dry run saves nothing, and one bad article doesn't stop the rest", async () => {
  const { saves, opts } = fake({ 1: { error: true }, 2: { html: BODY } });
  const out = await fixImages([bm(1), bm(2)], { ...opts, dryRun: true });
  assert.deepEqual(out.map((o) => o.status), ["failed", "fixed"]);
  assert.equal(saves.length, 0);
});
