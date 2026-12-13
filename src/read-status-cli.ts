#!/usr/bin/env node
/**
 * Usage: node dist/read-status-cli.js [--history reading-feed/history.jsonl] [--out read-status.json]
 * Needs INSTAPAPER_ACCESS_TOKEN. Prints a summary; with --out, also writes the full report as JSON.
 */
import { writeFileSync } from "node:fs";
import { readHistory } from "./feed.js";
import { InstapaperApiClient, accessTokenFromEnv, buildReport } from "./read-status.js";

const args = process.argv.slice(2);
const opt = (name: string, fallback?: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const historyPath = opt("--history", "reading-feed/history.jsonl")!;
const outPath = opt("--out");

try {
  const client = new InstapaperApiClient(accessTokenFromEnv());
  const report = buildReport(readHistory(historyPath), await client.listAll());
  if (outPath) writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");
  for (const i of report.items) {
    const pct = i.progress === null ? "" : ` ${Math.round(i.progress * 100)}%`;
    const like = i.liked ? " (liked)" : "";
    console.log(`${i.status.padEnd(8)} ${i.date}  ${i.title ?? i.url}${pct}${like}`);
  }
  if (report.others.length) console.log(`${report.others.length} other bookmark(s) not from the feed`);
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
