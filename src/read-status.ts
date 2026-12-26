/**
 * Read status for the weekly feed: asks Instapaper (API v2) which saved articles
 * have been archived or read, and matches them to the feed's send history.
 * https://www.instapaper.com/developers/v2/reference/bookmarks
 */
import { normalizeUrl, type HistoryEntry } from "./feed.js";

export const INSTAPAPER_API_V2 = "https://www.instapaper.com/api/2";

/** Progress at or above this counts as read, even if the article was never archived. */
export const READ_THRESHOLD = 0.9;

export interface Bookmark {
  id: number;
  url: string | null;
  title: string | null;
  archived: boolean;
  liked: boolean;
  author?: string | null;
  description?: string | null;
  /** 0 is an article; other values are emails, videos, PDFs and so on. */
  category?: number;
  private_source?: string | null;
  /** When it was saved, Unix seconds. */
  time?: number;
  progress: { percentage: number; timestamp: number };
}

export type ReadState = "read" | "started" | "unread" | "removed";

export interface ItemStatus extends HistoryEntry {
  status: ReadState;
  /** 0–1, or null when the article is no longer in Instapaper. */
  progress: number | null;
  archived: boolean;
  /** Ken tapped like (heart) on it, in Instapaper or on the Kobo. */
  liked: boolean;
  /** Byline as Instapaper parsed it, tidied by cleanAuthor; null if none. */
  author: string | null;
}

/** A bookmark that isn't in the feed's history (Ken saved it himself). */
export interface OtherItem {
  url: string;
  title: string | null;
  author: string | null;
  status: ReadState;
  liked: boolean;
  /** When it was saved, as an ISO date (YYYY-MM-DD), or null. */
  saved: string | null;
}

export interface StatusReport {
  checked_at: string;
  read_threshold: number;
  items: ItemStatus[];
  /** Bookmarks not sent by the feed, so the reading log can include them too. */
  others: OtherItem[];
}

/**
 * Instapaper bylines sometimes carry the magazine and word count, e.g.
 * "J.R. Dawson in Uncanny Magazine Issue Sixty-Two | 4622 Words". Keep just the name.
 */
export function cleanAuthor(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const name = raw.split(" | ")[0].replace(/\s+in\s+.*\b(Magazine|Issue)\b.*$/i, "").trim();
  return name || null;
}

export function accessTokenFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  const token = env.INSTAPAPER_ACCESS_TOKEN?.trim();
  if (!token) {
    throw new Error(
      "INSTAPAPER_ACCESS_TOKEN is not set. Generate one on your app's page at instapaper.com/developers/applications.",
    );
  }
  return token;
}

export interface ApiClientOptions {
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  timeoutMs?: number;
}

/** Read-only client for the bits of Instapaper API v2 the feed needs. */
export class InstapaperApiClient {
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(private readonly token: string, opts: ApiClientOptions = {}) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.baseUrl = opts.baseUrl ?? INSTAPAPER_API_V2;
    this.timeoutMs = opts.timeoutMs ?? 20_000;
  }

  /** Every bookmark in one section, following pagination. */
  async listSection(section: "home" | "archive", pageSize = 500): Promise<Bookmark[]> {
    const all: Bookmark[] = [];
    for (let offset = 0; ; offset += pageSize) {
      const url = `${this.baseUrl}/bookmarks?section=${section}&limit=${pageSize}&offset=${offset}`;
      const res = await this.fetchImpl(url, {
        headers: { Authorization: `Bearer ${this.token}` },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) {
        const hint =
          res.status === 401 ? " (the access token is missing, wrong or revoked)" :
          res.status === 403 ? " (the app isn't allowed, or is suspended)" :
          res.status === 429 ? " (rate limited, try again later)" : "";
        throw new Error(`Instapaper API returned ${res.status} for section=${section}${hint}`);
      }
      const body = (await res.json()) as { bookmarks: Bookmark[]; total: number };
      all.push(...body.bookmarks);
      if (body.bookmarks.length < pageSize || all.length >= body.total) return all;
    }
  }

  /** Home and archive together (the lists Kobo syncs). */
  async listAll(): Promise<Bookmark[]> {
    return [...(await this.listSection("home")), ...(await this.listSection("archive"))];
  }
}

export function classify(b: Bookmark | undefined, threshold = READ_THRESHOLD): ReadState {
  if (!b) return "removed";
  if (b.archived || b.progress.percentage >= threshold) return "read";
  if (b.progress.percentage > 0) return "started";
  return "unread";
}

/** Matches each history entry to its bookmark by normalised URL. */
export function buildReport(
  history: HistoryEntry[],
  bookmarks: Bookmark[],
  now = new Date(),
  threshold = READ_THRESHOLD,
): StatusReport {
  const byUrl = new Map<string, Bookmark>();
  for (const b of bookmarks) if (b.url) byUrl.set(normalizeUrl(b.url), b);
  const items = history.map((h): ItemStatus => {
    const b = byUrl.get(normalizeUrl(h.url));
    return {
      ...h,
      status: classify(b, threshold),
      progress: b ? b.progress.percentage : null,
      archived: b?.archived ?? false,
      liked: b?.liked ?? false,
      author: cleanAuthor(b?.author),
    };
  });
  const sent = new Set(history.map((h) => normalizeUrl(h.url)));
  const others = bookmarks
    .filter((b) => b.url && !sent.has(normalizeUrl(b.url)))
    .map((b): OtherItem => ({
      url: b.url!,
      title: b.title,
      author: cleanAuthor(b.author),
      status: classify(b, threshold),
      liked: b.liked,
      saved: typeof b.time === "number" ? new Date(b.time * 1000).toISOString().slice(0, 10) : null,
    }));
  return { checked_at: now.toISOString(), read_threshold: threshold, items, others };
}
