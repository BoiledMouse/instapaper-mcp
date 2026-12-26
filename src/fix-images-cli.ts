#!/usr/bin/env node
/**
 * Usage: node dist/fix-images-cli.js [--dry-run]
 * Needs INSTAPAPER_ACCESS_TOKEN. Makes the images in every unread article readable on a Kobo.
 */
import { InstapaperApiClient, accessTokenFromEnv } from "./read-status.js";
import { describeOutcome, fixImages } from "./images.js";

const dryRun = process.argv.includes("--dry-run");
try {
  const token = accessTokenFromEnv();
  const outcomes = await fixImages(await new InstapaperApiClient(token).listSection("home"), { token, dryRun });
  for (const o of outcomes) console.log(describeOutcome(o, dryRun));
  if (outcomes.some((o) => o.status === "failed")) process.exitCode = 1;
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
}
