# Weekly reading feed: sources and rules

Draft, 30 Nov 2026. Waiting for Ken to agree the list.

Each week, pick **4 pieces**, one per slot, and save them to Instapaper (it syncs to the Kobo).

## Slots

1. **makers**: people making things, written by the maker.
   bitbuilt.net build logs, Tim Hunkin, Dorkbot London, Ken Shirriff (righto.com), mitxela.com,
   bunnie Huang (bunniestudios.com), Low-tech Magazine, and original project pages found via Hackaday.
2. **fiction**: award-winning sci-fi and fantasy short fiction that is free to read.
   Hugo, Nebula, Locus and Arthur C. Clarke winners and shortlists, on Clarkesworld, Reactor (ex Tor.com),
   Uncanny, Lightspeed and Strange Horizons. China Miéville's short pieces count.
3. **ai**: AI for personal use and work, written by people using it.
   Simon Willison, Ethan Mollick (One Useful Thing), Matt Webb (Interconnected), Maggie Appleton.
4. **wildcard**: a long essay for variety.
   Aeon, The Public Domain Review, Quanta, Works in Progress, or a good personal blog.

## Rules

- Free to read, no paywall or sign-up wall.
- First-hand: written by the person who made or did the thing. No news, no write-ups of someone else's project.
  When something is found through an aggregator (Hackaday, Hacker News), send the original page.
- Never send anything already in the history file.
- Must read well as text on an e-reader: no video-only posts, no image galleries with little text.
- Prefer pieces from the last year, but a great older piece is fine.
- Give each pick a one-line `note` saying why it was chosen (it shows as the bookmark description).

## How a run works

1. Find candidates for each slot and open each one to check it against the rules.
2. Write the picks to a JSON file: `[{ "url", "title", "note", "slot" }]`.
3. `npm run build && npm run feed -- picks.json --history <history file>`
   (needs `INSTAPAPER_USERNAME` and `INSTAPAPER_PASSWORD` in the environment; add `--dry-run` to test).
4. The CLI skips anything already in the history file and appends what it saved.

## What Ken liked

(Updated from his feedback over time.)
