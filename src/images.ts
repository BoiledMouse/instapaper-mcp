/**
 * Makes article images readable on a Kobo. Kobo's article reader only shows JPEGs and draws a
 * "broken image" icon for anything else (WebP, PNG, GIF, SVG, AVIF). This reads Instapaper's parsed
 * copy of each unread article, points the non-JPEG images at a free image proxy that returns JPEG,
 * and saves the article again with that content. The text is unchanged.
 */
import { INSTAPAPER_API_V2, type Bookmark } from "./read-status.js";

const JPEG_PROXY = "https://wsrv.nl/";
/** Asks for WebP on purpose, so hosts that pick the format per device are caught and pinned to JPEG. */
const IMAGE_ACCEPT = "image/avif,image/webp,*/*;q=0.8";

export type FixOutcome =
  | { bookmark: Bookmark; status: "fixed"; converted: number; unconverted: string[] }
  | { bookmark: Bookmark; status: "ok" }
  | { bookmark: Bookmark; status: "unfixable"; unconverted: string[] }
  | { bookmark: Bookmark; status: "failed"; message: string };

export interface FixOptions {
  token: string;
  dryRun?: boolean;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  /** A new save takes a few seconds to be parsed; how often to look, and how long to wait between. */
  parseAttempts?: number;
  parseDelayMs?: number;
}

const decodeAttr = (s: string) =>
  s.replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const encodeText = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const IMG_SRC = /(<img\b[^>]*?\ssrc=")([^"]*)(")/gi;

export function jpegUrl(src: string): string {
  return `${JPEG_PROXY}?url=${encodeURIComponent(src)}&w=1200&we&bg=white&output=jpg&q=85`;
}

/** Distinct http(s) image URLs in an article body. */
export function imageUrls(body: string): string[] {
  const urls = [...body.matchAll(IMG_SRC)].map((m) => decodeAttr(m[2]));
  return [...new Set(urls)].filter((u) => /^https?:\/\//i.test(u));
}

export function rewriteImages(body: string, replacements: Map<string, string>): string {
  return body.replace(IMG_SRC, (whole, before: string, src: string, after: string) => {
    const to = replacements.get(decodeAttr(src));
    return to ? before + encodeText(to) + after : whole;
  });
}

async function contentType(url: string, fetchImpl: typeof fetch): Promise<string | null> {
  try {
    const res = await fetchImpl(url, {
      headers: { Accept: IMAGE_ACCEPT, "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(30_000),
    });
    await res.body?.cancel();
    return res.ok ? (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase() : null;
  } catch {
    return null;
  }
}

const isJpeg = (type: string | null) => type === "image/jpeg" || type === "image/jpg";

/** Runs `fn` over the items six at a time, keeping the results in order. */
async function mapLimit<T, R>(items: T[], fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < items.length; i = next++) results[i] = await fn(items[i]);
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  return results;
}

/**
 * Finds which images need converting, and checks the proxy really returns a JPEG for each one.
 * Some hosts (Squarespace) answer the same address with JPEG one minute and WebP the next, so a
 * single non-JPEG image means every image from that host is converted.
 */
export async function planReplacements(
  urls: string[],
  fetchImpl: typeof fetch = fetch,
): Promise<{ replacements: Map<string, string>; unconverted: string[] }> {
  const jpeg = await mapLimit(urls, async (url) => isJpeg(await contentType(url, fetchImpl)));
  const badHosts = new Set(urls.filter((_, i) => !jpeg[i]).map((url) => new URL(url).host));
  const suspects = urls.filter((url) => badHosts.has(new URL(url).host));

  const replacements = new Map<string, string>();
  const unconverted: string[] = [];
  await mapLimit(suspects, async (url) => {
    const proxied = jpegUrl(url);
    // Second try: the proxy can time out the first time it meets a large image.
    if (isJpeg(await contentType(proxied, fetchImpl)) || isJpeg(await contentType(proxied, fetchImpl))) {
      replacements.set(url, proxied);
    } else if (!jpeg[urls.indexOf(url)]) {
      unconverted.push(url);
    }
  });
  return { replacements, unconverted };
}

/** Checks each article and re-saves the ones with images a Kobo can't show. Skips non-articles. */
export async function fixImages(bookmarks: Bookmark[], opts: FixOptions): Promise<FixOutcome[]> {
  const { token, dryRun = false, fetchImpl = fetch, baseUrl = INSTAPAPER_API_V2 } = opts;
  const { parseAttempts = 8, parseDelayMs = 3_000 } = opts;
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

  const parsedBody = async (id: number): Promise<string> => {
    for (let attempt = 1; ; attempt++) {
      const res = await fetchImpl(`${baseUrl}/bookmarks/${id}/parse`, { headers, signal: AbortSignal.timeout(30_000) });
      if (res.ok) {
        const body = ((await res.json()) as { content?: { body?: string | null } }).content?.body;
        if (body) return body;
      }
      if (attempt >= parseAttempts) throw new Error(`Instapaper has no parsed text for it (HTTP ${res.status})`);
      await new Promise((r) => setTimeout(r, parseDelayMs));
    }
  };

  const fixOne = async (bookmark: Bookmark): Promise<FixOutcome> => {
    const body = await parsedBody(bookmark.id);
    const { replacements, unconverted } = await planReplacements(imageUrls(body), fetchImpl);
    if (!replacements.size) return unconverted.length ? { bookmark, status: "unfixable", unconverted } : { bookmark, status: "ok" };
    if (!dryRun) {
      const title = encodeText(bookmark.title ?? "");
      // Instapaper parses this again. As a bare fragment it can lose headings; as a whole page it doesn't.
      // The author tag keeps the byline, which re-parsing would otherwise drop.
      const author = bookmark.author ? `<meta name="author" content="${encodeText(bookmark.author)}">` : "";
      const content =
        `<!DOCTYPE html><html><head><title>${title}</title>${author}</head><body><article><h1>${title}</h1>` +
        `${rewriteImages(body, replacements)}</article></body></html>`;
      const res = await fetchImpl(`${baseUrl}/bookmarks`, {
        method: "POST",
        headers,
        // Same URL, so this updates the existing bookmark (and moves it to the top of the list).
        body: JSON.stringify({
          url: bookmark.url,
          title: bookmark.title,
          description: bookmark.description,
          canonicalize: false,
          content,
        }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) throw new Error(`Instapaper returned ${res.status} when re-saving it`);
    }
    return { bookmark, status: "fixed", converted: replacements.size, unconverted };
  };

  const outcomes: FixOutcome[] = [];
  // Oldest first, so articles that get re-saved keep their order at the top of the list.
  const articles = bookmarks
    .filter((b) => b.url && !b.archived && !b.private_source && (b.category ?? 0) === 0)
    .sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
  for (const bookmark of articles) {
    try {
      outcomes.push(await fixOne(bookmark));
    } catch (err) {
      outcomes.push({ bookmark, status: "failed", message: (err as Error).message });
    }
  }
  return outcomes;
}

export function describeOutcome(o: FixOutcome, dryRun = false): string {
  const label = o.bookmark.title ?? o.bookmark.url;
  const left = "unconverted" in o && o.unconverted.length ? `, ${o.unconverted.length} could not be converted` : "";
  if (o.status === "ok") return `images ok     ${label}`;
  if (o.status === "failed") return `images FAILED ${label}: ${o.message}`;
  if (o.status === "unfixable") return `images left   ${label}${left}`;
  return `images ${dryRun ? "to fix" : "fixed "} ${label} (${o.converted} to JPEG${left})`;
}
