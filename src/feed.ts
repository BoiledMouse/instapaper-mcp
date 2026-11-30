/**
 * Weekly reading feed: saves a small batch of picked articles to Instapaper,
 * skipping anything already sent (tracked in a JSON Lines history file).
 */
import { readFileSync, appendFileSync, existsSync } from "node:fs";
import type { InstapaperClient, SaveResult } from "./instapaper.js";

export interface Pick {
  url: string;
  title?: string;
  note?: string;
  /** Which source slot the pick fills, e.g. "makers", "fiction", "ai", "wildcard". */
  slot?: string;
}

export interface HistoryEntry {
  date: string;
  url: string;
  title?: string;
  slot?: string;
}

/** Normalises a URL for duplicate checks: no www, fragment, tracking params or trailing slash. */
export function normalizeUrl(raw: string): string {
  try {
    const u = new URL(raw.trim());
    u.hash = "";
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, "");
    u.protocol = "https:";
    for (const key of [...u.searchParams.keys()]) {
      if (/^(utm_|ref$|source$|fbclid$|gclid$)/i.test(key)) u.searchParams.delete(key);
    }
    if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, "");
    const s = u.toString();
    return s.endsWith("/") ? s.slice(0, -1) : s;
  } catch {
    return raw.trim();
  }
}

export function readHistory(path: string): HistoryEntry[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as HistoryEntry);
}

export type FeedOutcome =
  | { pick: Pick; status: "saved"; result: SaveResult }
  | { pick: Pick; status: "skipped"; reason: string }
  | { pick: Pick; status: "failed"; result: SaveResult }
  | { pick: Pick; status: "dry_run" };

export interface FeedOptions {
  picks: Pick[];
  historyPath: string;
  client?: InstapaperClient;
  delayMs?: number;
  dryRun?: boolean;
  now?: Date;
}

export async function runFeed(opts: FeedOptions): Promise<FeedOutcome[]> {
  const { picks, historyPath, client, delayMs = 750, dryRun = false } = opts;
  const date = (opts.now ?? new Date()).toISOString().slice(0, 10);
  const seen = new Set(readHistory(historyPath).map((h) => normalizeUrl(h.url)));
  const outcomes: FeedOutcome[] = [];
  let first = true;

  for (const pick of picks) {
    const key = normalizeUrl(pick.url);
    if (seen.has(key)) {
      outcomes.push({ pick, status: "skipped", reason: "already sent before" });
      continue;
    }
    seen.add(key);
    if (dryRun) {
      outcomes.push({ pick, status: "dry_run" });
      continue;
    }
    if (!client) throw new Error("An Instapaper client is needed unless dryRun is set.");
    if (!first && delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
    first = false;

    const result = await client.save({ url: pick.url, title: pick.title, note: pick.note });
    if (result.ok) {
      const entry: HistoryEntry = { date, url: pick.url, title: pick.title, slot: pick.slot };
      appendFileSync(historyPath, JSON.stringify(entry) + "\n");
      outcomes.push({ pick, status: "saved", result });
    } else {
      outcomes.push({ pick, status: "failed", result });
      if (result.kind === "bad_credentials") break;
    }
  }
  return outcomes;
}
