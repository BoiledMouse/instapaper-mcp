import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InstapaperClient } from "../dist/instapaper.js";
import { runFeed, normalizeUrl, readHistory } from "../dist/feed.js";

function client(statusFor = () => 201) {
  const saved = [];
  const fetchImpl = async (_e, init) => {
    const url = new URLSearchParams(init.body.toString()).get("url");
    saved.push(url);
    const status = statusFor(url);
    return new Response(String(status), { status });
  };
  return { saved, client: new InstapaperClient({ username: "u", password: "p" }, { fetchImpl }) };
}

const tmpHistory = () => join(mkdtempSync(join(tmpdir(), "feed-")), "history.jsonl");

test("normalizeUrl ignores www, fragments, tracking params and trailing slashes", () => {
  assert.equal(
    normalizeUrl("http://www.Example.com/post/?utm_source=x&id=2#top"),
    normalizeUrl("https://example.com/post?id=2"),
  );
});

test("saves new picks and records them in history", async () => {
  const path = tmpHistory();
  const c = client();
  const out = await runFeed({
    picks: [{ url: "https://a.com/1", title: "One", slot: "makers" }, { url: "https://b.com/2" }],
    historyPath: path, client: c.client, delayMs: 0, now: new Date("2026-12-05T07:00:00Z"),
  });
  assert.deepEqual(out.map((o) => o.status), ["saved", "saved"]);
  const h = readHistory(path);
  assert.equal(h.length, 2);
  assert.deepEqual(h[0], { date: "2026-12-05", url: "https://a.com/1", title: "One", slot: "makers" });
});

test("skips anything already in history or repeated in the batch", async () => {
  const path = tmpHistory();
  writeFileSync(path, JSON.stringify({ date: "2026-11-28", url: "https://a.com/1/" }) + "\n");
  const c = client();
  const out = await runFeed({
    picks: [{ url: "https://www.a.com/1" }, { url: "https://b.com/2" }, { url: "https://b.com/2#x" }],
    historyPath: path, client: c.client, delayMs: 0,
  });
  assert.deepEqual(out.map((o) => o.status), ["skipped", "saved", "skipped"]);
  assert.deepEqual(c.saved, ["https://b.com/2"]);
});

test("failed saves are not recorded, and bad credentials stop the run", async () => {
  const path = tmpHistory();
  const c = client(() => 403);
  const out = await runFeed({
    picks: [{ url: "https://a.com/1" }, { url: "https://b.com/2" }],
    historyPath: path, client: c.client, delayMs: 0,
  });
  assert.deepEqual(out.map((o) => o.status), ["failed"]);
  assert.equal(existsSync(path), false);
});

test("dry run saves nothing", async () => {
  const path = tmpHistory();
  const out = await runFeed({ picks: [{ url: "https://a.com/1" }], historyPath: path, dryRun: true });
  assert.deepEqual(out.map((o) => o.status), ["dry_run"]);
  assert.equal(existsSync(path), false);
});
