# LinkedOut — LinkedIn feed phrase filter

Chrome extension (Manifest V3) that blurs posts on `https://www.linkedin.com/feed/*` when the post text contains any of your configured phrases (case-insensitive substring match). It also scans the feed column for that text directly (needed for saved HTML where activity URLs often aren’t in `href`s). Each filtered post has a **Reveal** button to show it once.

## Install from a release

1. Download **`linkedout-feed-filter-vX.Y.Z.zip`** from [GitHub Releases](https://github.com/KenWuqianghao/LinkedOut/releases).
2. Unzip anywhere, then in Chrome → **Extensions** → **Developer mode** → **Load unpacked** → choose the unzipped folder (the one that contains `manifest.json`).

## Install (developer mode, from source)

1. Open Chrome → **Extensions** → enable **Developer mode**.
2. Click **Load unpacked** and select this folder (`LinkedOut` repo root, where `manifest.json` lives).
3. Optional: open the extension **Options** page from the Extensions list to edit phrases or disable filtering.
4. To test a **saved** feed page (e.g. “Save as…” HTML from LinkedIn): on `chrome://extensions`, open **Details** for this extension and turn on **Allow access to file URLs**. Then open the `.html` file from disk; the script runs on `file://*/*` as well as the live feed.

## Try it

1. Set phrases in options (defaults include lines like `i'm excited to join`).
2. Open [LinkedIn Feed](https://www.linkedin.com/feed/).
3. Posts containing a phrase should get a blurred overlay; **Reveal** removes the overlay for that post until you refresh (reveal state is not persisted across reloads).

## Manual test checklist

- [ ] A post containing “I’m excited to join” (or another listed phrase) is blurred with **Reveal**.
- [ ] A neutral post is unchanged.
- [ ] Scrolling the feed loads new posts; new matches are blurred.
- [ ] Changing phrases in options and saving updates behavior (feed tab may need a reload).
- [ ] Disabling the extension in options stops new filtering after save (reload feed if needed).

## Privacy

All matching runs locally in the page. Phrases are stored in `chrome.storage.sync` (Google account sync if enabled). No remote servers are used.

## Package a zip locally

```bash
npm run package
```

Writes `release/linkedout-feed-filter-v<version>.zip` (same artifact shape as CI).

## Files

| Path | Role |
|------|------|
| `manifest.json` | MV3 entry, content script + options |
| `icons/` | Toolbar icons (generated PNGs from `icon-elegant-light.svg`) |
| `scripts/package-extension.sh` | Local zip build |
| `src/shared/defaultKeywords.js` | Default phrase list |
| `src/content/content.js` | Feed observer, match, blur UI |
| `src/content/content.css` | Overlay styles |
| `src/options/*` | Options UI and persistence |
