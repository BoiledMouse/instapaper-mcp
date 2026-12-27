/**
 * Makes article pictures show on a Kobo. In an Instapaper article with two or more <img> tags the
 * Kobo shows none of them, whatever their format or host; with exactly one it works (tested on a
 * Kobo in December 2026). So this keeps one picture in each unread article and turns the others
 * into "Picture 2" links at the same spot, which open in the Kobo's browser. The text is unchanged.
 */
import { INSTAPAPER_API_V2, type Bookmark } from "./read-status.js";

/** Pictures smaller than this are probably icons or logos, so they're not the one to keep. */
const MIN_KEEP_BYTES = 5_000;

export type FixOutcome =
  | { bookmark: Bookmark; status: "fixed"; linked: number }
  | { bookmark: Bookmark; status: "ok" }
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

const IMG = /<img\b[^>]*>/gi;
const attr = (tag: string, name: string) => {
  const m = new RegExp(`\\s${name}="([^"]*)"`, "i").exec(tag);
  return m ? decodeAttr(m[1]).trim() : "";
};

/** The address of each picture in an article body, in order ("" for an <img> without one). */
export function imageSources(body: string): string[] {
  return [...body.matchAll(IMG)].map((m) => attr(m[0], "src"));
}

/** Keeps the picture at index `keep` and replaces every other one with a numbered link to it. */
export function linkOtherImages(body: string, keep: number): string {
  let index = -1;
  // A tag scan, so a picture that is already inside a link doesn't end up as a link within a link.
  let openLink: string | null = null;
  const out = body.replace(/<img\b[^>]*>|<a\b[^>]*>|<\/a\s*>/gi, (tag) => {
    if (/^<a\b/i.test(tag)) return (openLink = tag);
    if (/^<\/a/i.test(tag)) {
      openLink = null;
      return tag;
    }
    index++;
    if (index === keep) return tag;
    const src = attr(tag, "src");
    if (!/^https?:\/\//i.test(src)) return "";
    const alt = attr(tag, "alt").slice(0, 120);
    const label = encodeText(`Picture ${index + 1}${alt ? `: ${alt}` : ""}`);
    const link = `<a href="${encodeText(src)}">[${label}]</a>`;
    return openLink ? `</a>${link}${openLink}` : link;
  });
  return out.replace(/<a\b[^>]*>\s*<\/a\s*>/gi, "");
}

/** Picks the picture to keep: the first that loads and isn't icon-sized, else the first that loads. */
export async function chooseImage(sources: string[], fetchImpl: typeof fetch = fetch): Promise<number> {
  let firstLoading = -1;
  for (const [i, src] of sources.entries()) {
    if (!/^https?:\/\//i.test(src)) continue;
    try {
      const res = await fetchImpl(src, {
        headers: { Accept: "image/*,*/*;q=0.8", "User-Agent": "Mozilla/5.0" },
        signal: AbortSignal.timeout(20_000),
      });
      const bytes = (await res.arrayBuffer()).byteLength;
      // JPEG, PNG and WebP are the formats seen working on a Kobo.
      if (!res.ok || !/^image\/(jpe?g|png|webp)\b/i.test(res.headers.get("content-type") ?? "")) continue;
      if (bytes >= MIN_KEEP_BYTES) return i;
      if (firstLoading < 0) firstLoading = i;
    } catch {
      // Try the next picture.
    }
  }
  return firstLoading < 0 ? 0 : firstLoading;
}

/** Checks each unread article and re-saves the ones with more than one picture. Skips non-articles. */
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
    const sources = imageSources(body);
    if (sources.length < 2) return { bookmark, status: "ok" };
    if (!dryRun) {
      const title = encodeText(bookmark.title ?? "");
      // Instapaper parses this again. As a bare fragment it can lose headings; as a whole page it doesn't.
      // The author tag keeps the byline, which re-parsing would otherwise drop.
      const author = bookmark.author ? `<meta name="author" content="${encodeText(bookmark.author)}">` : "";
      const content =
        `<!DOCTYPE html><html><head><title>${title}</title>${author}</head><body><article><h1>${title}</h1>` +
        `${linkOtherImages(body, await chooseImage(sources, fetchImpl))}</article></body></html>`;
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
    return { bookmark, status: "fixed", linked: sources.length - 1 };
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
  if (o.status === "ok") return `images ok     ${label}`;
  if (o.status === "failed") return `images FAILED ${label}: ${o.message}`;
  return `images ${dryRun ? "to fix" : "fixed "} ${label} (1 picture kept, ${o.linked} turned into links)`;
}
