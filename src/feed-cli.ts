#!/usr/bin/env node
/**
 * Usage: node dist/feed-cli.js <picks.json> [--history reading-feed/history.jsonl] [--dry-run]
 * picks.json is an array of { url, title?, note?, slot? }.
 */
import { readFileSync } from "node:fs";
import { InstapaperClient, credentialsFromEnv } from "./instapaper.js";
import { runFeed, type Pick } from "./feed.js";
import { InstapaperApiClient, accessTokenFromEnv } from "./read-status.js";
import { describeOutcome, fixImages } from "./images.js";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const hIdx = args.indexOf("--history");
const historyPath = hIdx >= 0 ? args[hIdx + 1] : "reading-feed/history.jsonl";
const picksPath = args.find((a, i) => !a.startsWith("--") && i !== hIdx + 1);

if (!picksPath) {
  console.error("Usage: node dist/feed-cli.js <picks.json> [--history <file>] [--dry-run]");
  process.exit(2);
}

const picks = JSON.parse(readFileSync(picksPath, "utf8")) as Pick[];
if (!Array.isArray(picks) || picks.some((p) => typeof p?.url !== "string")) {
  console.error("picks.json must be an array of objects with a url.");
  process.exit(2);
}

const client = dryRun ? undefined : new InstapaperClient(credentialsFromEnv());
const delayMs = Number(process.env.INSTAPAPER_BATCH_DELAY_MS ?? 750);
const outcomes = await runFeed({ picks, historyPath, client, delayMs, dryRun });

let failed = 0;
for (const o of outcomes) {
  const label = o.pick.title ?? o.pick.url;
  if (o.status === "saved") console.log(`saved    ${label}`);
  else if (o.status === "dry_run") console.log(`would save ${label}`);
  else if (o.status === "skipped") console.log(`skipped  ${label} (${o.reason})`);
  else {
    failed++;
    console.log(`FAILED   ${label}: ${o.result.ok ? "" : o.result.message}`);
  }
}

// The articles are saved by now, so an image problem is reported but doesn't fail the run.
if (outcomes.some((o) => o.status === "saved")) {
  try {
    const token = accessTokenFromEnv();
    const unread = await new InstapaperApiClient(token).listSection("home");
    for (const o of await fixImages(unread, { token })) console.log(describeOutcome(o));
  } catch (err) {
    console.log(`images NOT CHECKED: ${(err as Error).message}`);
  }
}
process.exit(failed ? 1 : 0);
