import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseImage, fixImages, imageSources, linkOtherImages } from "../dist/images.js";

const HOSTED = {
  "https://x.com/icon.png": ["image/png", 900],
  "https://x.com/a.jpg": ["image/jpeg", 50_000],
  "https://x.com/b.webp?w=1&h=2": ["image/webp", 50_000],
  "https://x.com/anim.gif": ["image/gif", 50_000],
};
const TWO = '<p>Hi</p><img src="https://x.com/a.jpg"/><img alt="A &amp; B" src="https://x.com/b.webp?w=1&amp;h=2"/>';

/** Fake Instapaper + image hosts. A `slow` body isn't parsed yet the first time it's asked for. */
function fake(bodies = {}) {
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
    const [type, size] = HOSTED[url] ?? ["text/html", 10];
    return new Response("x".repeat(size), { status: HOSTED[url] ? 200 : 404, headers: { "content-type": type } });
  };
  return { saves, opts: { token: "tok", fetchImpl, baseUrl: "https://api", parseDelayMs: 0, parseAttempts: 2 } };
}
const bm = (id, extra = {}) => ({ id, url: `https://site/${id}`, title: `T & ${id}`, description: "note", archived: false, category: 0, time: id, ...extra });

test("linkOtherImages keeps one picture and links the rest where they were", () => {
  assert.deepEqual(imageSources(TWO), ["https://x.com/a.jpg", "https://x.com/b.webp?w=1&h=2"]);
  assert.equal(
    linkOtherImages(TWO, 0),
    '<p>Hi</p><img src="https://x.com/a.jpg"/><a href="https://x.com/b.webp?w=1&amp;h=2">[Picture 2: A &amp; B]</a>',
  );
});

test("linkOtherImages never nests links, and drops embedded pictures", () => {
  const body = '<img src="k"/><a href="/big"><img src="https://x.com/1"/></a><a href="/t">text <img src="https://x.com/2"/></a><img src="data:image/png;base64,AA"/>';
  assert.equal(
    linkOtherImages(body, 0),
    '<img src="k"/><a href="https://x.com/1">[Picture 2]</a><a href="/t">text </a><a href="https://x.com/2">[Picture 3]</a>',
  );
});

test("chooseImage skips icons, missing pictures and GIFs, but settles for an icon", async () => {
  const { opts } = fake();
  const pick = (...names) => chooseImage(names.map((n) => `https://x.com/${n}`), opts.fetchImpl);
  assert.equal(await pick("icon.png", "gone.jpg", "anim.gif", "a.jpg"), 3);
  assert.equal(await pick("gone.jpg", "icon.png"), 1);
  assert.equal(await pick("gone.jpg", "gone2.jpg"), 0);
});

test("fixImages re-saves only unread articles with several pictures, keeping title, note and author", async () => {
  const { saves, opts } = fake({ 1: { html: '<img src="https://x.com/a.jpg"/>' }, 2: { html: TWO, slow: true } });
  const out = await fixImages(
    [bm(2, { author: 'Ann "A" B' }), bm(1), bm(3, { archived: true }), bm(4, { category: 2 })], opts);
  assert.deepEqual(out.map((o) => [o.bookmark.id, o.status]), [[1, "ok"], [2, "fixed"]]);
  assert.equal(saves.length, 1);
  assert.equal(saves[0].url, "https://site/2");
  assert.equal(saves[0].title, "T & 2");
  assert.equal(saves[0].description, "note");
  assert.match(saves[0].content, /<title>T &amp; 2<\/title><meta name="author" content="Ann &quot;A&quot; B">.*<p>Hi<\/p>/);
  assert.equal(imageSources(saves[0].content).length, 1);
});

test("fixImages dry run saves nothing, and one bad article doesn't stop the rest", async () => {
  const { saves, opts } = fake({ 1: { error: true }, 2: { html: TWO } });
  const out = await fixImages([bm(1), bm(2)], { ...opts, dryRun: true });
  assert.deepEqual(out.map((o) => o.status), ["failed", "fixed"]);
  assert.equal(saves.length, 0);
});
