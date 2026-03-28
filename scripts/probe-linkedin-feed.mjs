import { chromium } from "playwright";

const url = process.argv[2] || "https://www.linkedin.com/feed/";

function countInShadow(root, selector, depth = 0, maxDepth = 12) {
  let n = 0;
  if (depth > maxDepth || !root) return 0;
  try {
    if (root.querySelectorAll) {
      n += root.querySelectorAll(selector).length;
    }
  } catch {
    /* ignore */
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  let cur = walker.currentNode;
  while (cur) {
    if (cur.shadowRoot) {
      n += countInShadow(cur.shadowRoot, selector, depth + 1, maxDepth);
    }
    cur = walker.nextNode();
  }
  return n;
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  userAgent:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
});

await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
await page.waitForTimeout(4000);

const report = await page.evaluate(() => {
  function countShadow(hostRoot, selector, depth, maxDepth) {
    let n = 0;
    if (depth > maxDepth || !hostRoot) return 0;
    try {
      n += hostRoot.querySelectorAll(selector).length;
    } catch {
      /* ignore */
    }
    const all = hostRoot.querySelectorAll("*");
    for (let i = 0; i < all.length; i++) {
      const el = all[i];
      if (el.shadowRoot) {
        n += countShadow(el.shadowRoot, selector, depth + 1, maxDepth);
      }
    }
    return n;
  }

  const sel = {
    divFeed: "div.feed-shared-update-v2",
    artFeed: "article.feed-shared-update-v2",
    urn: '[data-urn*="urn:li:activity"]',
    scaffoldItem: ".scaffold-finite-scroll__content-item",
    mainFeed: "div.scaffold-layout__main",
  };

  const counts = {};
  for (const [k, s] of Object.entries(sel)) {
    counts[`dom_${k}`] = document.querySelectorAll(s).length;
    counts[`shadow_${k}`] = countShadow(document.body, s, 0, 14);
  }

  return {
    href: location.href,
    title: document.title,
    iframeCount: document.querySelectorAll("iframe").length,
    ...counts,
    sampleClasses: Array.from(document.querySelectorAll("div[class]"))
      .slice(0, 80)
      .map((d) => d.className)
      .filter((c) => String(c).includes("feed") || String(c).includes("update"))
      .slice(0, 25),
  };
});

console.log(JSON.stringify(report, null, 2));
await browser.close();
