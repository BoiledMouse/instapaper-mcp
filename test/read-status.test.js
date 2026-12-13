import { test } from "node:test";
import assert from "node:assert/strict";
import { InstapaperApiClient, buildReport, classify, cleanAuthor } from "../dist/read-status.js";

const bm = (id, url, percentage = 0, archived = false) =>
  ({ id, url, title: `t${id}`, archived, liked: false, progress: { percentage, timestamp: 0 } });

test("classify: archived or nearly finished is read, partway is started", () => {
  assert.equal(classify(bm(1, "u", 0, true)), "read");
  assert.equal(classify(bm(1, "u", 0.95)), "read");
  assert.equal(classify(bm(1, "u", 0.3)), "started");
  assert.equal(classify(bm(1, "u", 0)), "unread");
  assert.equal(classify(undefined), "removed");
});

test("buildReport matches history to bookmarks by normalised URL", () => {
  const history = [
    { date: "2026-11-30", url: "https://www.a.com/x/", title: "A", slot: "ai" },
    { date: "2026-12-05", url: "https://b.com/y", title: "B" },
    { date: "2026-12-05", url: "https://c.com/z", title: "C" },
  ];
  const r = buildReport(history, [bm(1, "https://a.com/x", 0, true), bm(2, "https://b.com/y?utm_source=k", 0.4)],
    new Date("2026-12-10T00:00:00Z"));
  assert.deepEqual(r.items.map((i) => i.status), ["read", "started", "removed"]);
  assert.equal(r.items[0].slot, "ai");
  assert.equal(r.items[1].progress, 0.4);
  assert.equal(r.checked_at, "2026-12-10T00:00:00.000Z");
});

test("client pages through home and archive with a bearer token", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(url);
    assert.equal(init.headers.Authorization, "Bearer tok");
    const u = new URL(url);
    const section = u.searchParams.get("section");
    const offset = Number(u.searchParams.get("offset"));
    const all = section === "home" ? [bm(1, "h1"), bm(2, "h2"), bm(3, "h3")] : [bm(4, "a1", 0, true)];
    return Response.json({ bookmarks: all.slice(offset, offset + 2), total: all.length });
  };
  const c = new InstapaperApiClient("tok", { fetchImpl });
  const got = [];
  for (const s of ["home", "archive"]) got.push(...(await c.listSection(s, 2)));
  assert.deepEqual(got.map((b) => b.id), [1, 2, 3, 4]);
  assert.equal(calls.length, 3);
});

test("client explains a 401", async () => {
  const c = new InstapaperApiClient("bad", { fetchImpl: async () => new Response("", { status: 401 }) });
  await assert.rejects(c.listSection("home"), /revoked/);
});

test("cleanAuthor keeps just the name", () => {
  assert.equal(cleanAuthor("J.R. Dawson in Uncanny Magazine Issue Sixty-Two | 4622 Words"), "J.R. Dawson");
  assert.equal(cleanAuthor("Ethan Mollick"), "Ethan Mollick");
  assert.equal(cleanAuthor("Ursula Le Guin"), "Ursula Le Guin");
  assert.equal(cleanAuthor(null), null);
  assert.equal(cleanAuthor(""), null);
});

test("buildReport carries liked and author, and lists bookmarks not from the feed", () => {
  const history = [{ date: "2026-12-05", url: "https://a.com/x", title: "A" }];
  const mine = { ...bm(2, "https://own.com/p"), liked: true, author: "Someone", time: 1796452608 };
  const r = buildReport(history, [{ ...bm(1, "https://a.com/x", 0, true), liked: true, author: "Kim in Uncanny Magazine Issue 1 | 10 Words" }, mine]);
  assert.equal(r.items[0].liked, true);
  assert.equal(r.items[0].author, "Kim");
  assert.equal(r.others.length, 1);
  assert.deepEqual(r.others[0], { url: "https://own.com/p", title: "t2", author: "Someone", status: "unread", liked: true, saved: "2026-12-05" });
});
