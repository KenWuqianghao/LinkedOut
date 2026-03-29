(function () {
  "use strict";

  const STORAGE_KEYS = {
    enabled: "linkedoutFilterEnabled",
    keywords: "linkedoutFilterKeywords",
  };

  const ATTR_PROCESSED = "data-linkedout-filter-processed";
  const ATTR_REVEALED = "data-linkedout-filter-revealed";
  const OVERLAY_CLASS = "linkedout-filter-overlay";
  const POST_ROOT_CLASS = "linkedout-filter-post-root";

  /** @type {{ enabled: boolean, phrases: string[] }} */
  let settings = {
    enabled: true,
    phrases: [],
  };

  /** False until `loadSettings()` finishes — avoids marking posts processed with an empty phrase list. */
  let storageReady = false;

  const defaultPhrases = Array.isArray(globalThis.LINKED_OUT_DEFAULT_KEYWORDS)
    ? globalThis.LINKED_OUT_DEFAULT_KEYWORDS.slice()
    : [];

  const FEED_CARD_SEL =
    "div.feed-shared-update-v2, article.feed-shared-update-v2";

  /**
   * One logical post can yield multiple candidates (card + inner wrapper from anchors / phrases).
   * Processing nested roots stacks overlays and forces multiple Reveal clicks.
   */
  function dedupePostRootCandidates(roots) {
    const mapped = roots.map((r) => r.closest(FEED_CARD_SEL) || r);
    const uniq = [...new Set(mapped)];
    return uniq.filter(
      (el) => !uniq.some((o) => o !== el && o.contains(el)),
    );
  }

  /**
   * Blur must mount on the feed card when possible so `inset:0` covers text + media; inner wrappers
   * only cover the commentary column and leave images visible.
   */
  function resolveBlurMountRoot(elevated) {
    const card = elevated.closest(FEED_CARD_SEL);
    return card instanceof Element ? card : elevated;
  }

  function normalizeText(raw) {
    if (!raw || typeof raw !== "string") return "";
    let s = raw.toLowerCase();
    s = s.replace(/\u2019/g, "'").replace(/\u2018/g, "'");
    s = s.replace(/\u00a0/g, " ");
    s = s.replace(/[\u2013\u2014]/g, "-");
    s = s.replace(/\s+/g, " ").trim();
    return s;
  }

  function normalizePhrase(raw) {
    return normalizeText(String(raw || ""));
  }

  function phrasesMatch(normalizedPostText, phrases) {
    if (!normalizedPostText || !phrases.length) return false;
    for (let i = 0; i < phrases.length; i++) {
      const p = normalizePhrase(phrases[i]);
      if (p && normalizedPostText.includes(p)) return true;
    }
    return false;
  }

  /** @param {Document | Element | DocumentFragment | null} container */
  function queryAllDeep(container, selector) {
    /** @type {Element[]} */
    const out = [];
    function visit(n) {
      if (!n) return;
      try {
        if (n.querySelectorAll) {
          n.querySelectorAll(selector).forEach((e) => out.push(e));
        }
      } catch {
        /* ignore */
      }
      const stars = n.querySelectorAll ? n.querySelectorAll("*") : [];
      for (let i = 0; i < stars.length; i++) {
        if (stars[i].shadowRoot) visit(stars[i].shadowRoot);
      }
    }
    visit(container);
    return out;
  }

  function getFeedScope() {
    const legacy = document.querySelector(".hasLegacyFeedLineHeight");
    const finite = document.querySelector(".scaffold-finite-scroll__content");
    const list = document.querySelector(
      "main .scaffold-layout__list, .scaffold-layout__list",
    );
    const scaffoldMain = document.querySelector(
      "main#workspace .scaffold-layout__main, main .scaffold-layout__main, .scaffold-layout__main",
    );
    const main =
      document.querySelector('main[role="main"]') ||
      document.querySelector("main") ||
      document.querySelector('[role="main"]');
    const workspaceMain =
      document.querySelector("main#workspace") || main;
    /** @type {Element | null} */
    let chosen = null;
    if (finite && legacy && legacy.contains(finite)) chosen = finite;
    else if (list && legacy && legacy.contains(list)) chosen = list;
    else if (
      scaffoldMain &&
      workspaceMain &&
      workspaceMain.contains(scaffoldMain)
    ) {
      chosen = scaffoldMain;
    } else if (main && legacy && legacy.contains(main)) chosen = main;
    else if (finite) chosen = finite;
    else if (list) chosen = list;
    else if (scaffoldMain) chosen = scaffoldMain;
    else if (main) chosen = main;
    else if (legacy) chosen = legacy;
    else chosen = document.getElementById("root") || document.body;

    return chosen;
  }

  function isLikelyChromeUI(el) {
    return !!el.closest(
      "header, nav, [aria-label='Skip navigation menu'], [data-testid='toasts-title']",
    );
  }

  function textLen(el) {
    return (el.textContent || "").trim().length;
  }

  /**
   * LinkedIn sometimes returns a layout-collapsed wrapper (0×0 bbox) from href climbing; absolute
   * overlay then expands wrong. Prefer a real card or the largest measurable descendant.
   */
  function elevateToMeasurableRoot(postRoot) {
    const minH = 44;
    const br = postRoot.getBoundingClientRect();
    const sh = postRoot.scrollHeight;
    if (br.height >= minH || sh >= minH) return postRoot;

    const semantic = postRoot.querySelector(FEED_CARD_SEL);
    if (semantic instanceof Element) {
      const sbr = semantic.getBoundingClientRect();
      const ssh = semantic.scrollHeight;
      if (sbr.height >= minH || ssh >= minH) return semantic;
    }

    let best = /** @type {Element | null} */ (null);
    let bestArea = 0;
    const stack = [postRoot];
    while (stack.length) {
      const el = stack.pop();
      if (!(el instanceof Element)) continue;
      const r = el.getBoundingClientRect();
      const area = r.width * r.height;
      if (r.height >= minH && area > bestArea) {
        bestArea = area;
        best = el;
      }
      for (let i = 0; i < el.children.length; i++) {
        stack.push(el.children[i]);
      }
    }
    return best || postRoot;
  }

  function directChildFromParent(parent, descendant) {
    let cur = descendant;
    while (cur && cur.parentElement !== parent) {
      cur = cur.parentElement;
    }
    return cur instanceof Element ? cur : null;
  }

  /**
   * Walk up only a few levels; stop if the parent groups multiple heavy siblings (feed stack).
   */
  function expandToPostCard(hit, scope) {
    let n = hit;
    const maxSteps = 3;
    for (let i = 0; i < maxSteps; i++) {
      const p = n.parentElement;
      if (!p || p === scope || !scope.contains(p)) break;

      const nt = textLen(n);
      const pt = textLen(p);
      if (nt >= 40 && pt > Math.max(nt * 1.52, nt + 260)) break;

      const direct = directChildFromParent(p, n);
      if (direct && p.children.length > 1) {
        let heavyPeers = 0;
        const peerThreshold = Math.max(160, Math.min(320, nt * 0.4));
        for (let j = 0; j < p.children.length; j++) {
          const sib = p.children[j];
          if (!(sib instanceof Element) || sib === direct) continue;
          if (textLen(sib) > peerThreshold) heavyPeers++;
        }
        if (heavyPeers >= 1) break;
      }

      n = p;
    }
    return n;
  }

  /**
   * Reject roots that are effectively the whole feed column (would blur the entire timeline).
   */
  function isOversizedPostRoot(postRoot, scopeEl) {
    if (!scopeEl || !postRoot) return true;
    if (postRoot === scopeEl) return true;
    const contained = scopeEl.contains(postRoot);
    if (!contained) return false;

    const sr = Math.max(scopeEl.scrollHeight, 1);
    const pr = postRoot.scrollHeight;
    const ratioShr = pr / sr;

    const sbr = scopeEl.getBoundingClientRect();
    const pbr = postRoot.getBoundingClientRect();
    const ratioBr =
      sbr.height > 100 ? pbr.height / sbr.height : -1;
    const collapsedLayout =
      pr < 10 &&
      pbr.height < 10 &&
      textLen(postRoot) < 35;
    const scopeIsScrollableMain =
      scopeEl.tagName === "MAIN" &&
      scopeEl.scrollHeight > scopeEl.clientHeight * 1.1;
    const scopeIsTallColumn =
      scopeEl.scrollHeight > scopeEl.clientHeight * 1.1;
    const tallVsVh =
      !scopeIsScrollableMain &&
      !scopeIsTallColumn &&
      pbr.height > window.innerHeight * 0.68;
    const interactives = postRoot.querySelectorAll(
      "button, [role=\"button\"], a[data-control-name]",
    ).length;
    const overScroll =
      !scopeIsTallColumn && ratioShr > 0.38;
    const overBr =
      !scopeIsScrollableMain &&
      !scopeIsTallColumn &&
      sbr.height > 100 &&
      ratioBr > 0.52;
    const overInteractive = interactives > 52;

    if (collapsedLayout) return true;
    if (overScroll) return true;
    if (overBr) return true;
    if (tallVsVh) return true;
    if (overInteractive) return true;

    return false;
  }

  function phraseMatchRootOrFallback(hit, scope) {
    let card = expandToPostCard(hit, scope);
    if (!isOversizedPostRoot(card, scope)) return card;
    if (!isOversizedPostRoot(hit, scope)) return hit;
    return null;
  }

  function collectRootsFromPhraseMatches(scope, phrases) {
    const normPhrases = phrases.map(normalizePhrase).filter(Boolean);
    if (!normPhrases.length || !scope) return [];

    const candidates = queryAllDeep(
      scope,
      "div, article, li, p, span, section, main",
    );
    /** @type {{ el: Element; len: number }[]} */
    const hits = [];

    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      if (isLikelyChromeUI(el)) continue;
      if (el.closest(`.${OVERLAY_CLASS}`)) continue;
      const text = normalizeText(el.textContent || "");
      if (text.length < 18 || text.length > 5200) continue;
      if (!normPhrases.some((p) => p && text.includes(p))) continue;
      hits.push({ el, len: text.length });
    }

    hits.sort((a, b) => a.len - b.len);
    const innermost = [];
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i];
      if (innermost.some((m) => h.el.contains(m.el) && h.el !== m.el)) continue;
      innermost.push(h);
    }

    const seen = new Set();
    /** @type {Element[]} */
    const roots = [];
    for (let i = 0; i < innermost.length; i++) {
      const el = innermost[i].el;
      if (isLikelyChromeUI(el)) continue;
      const card = phraseMatchRootOrFallback(el, scope);
      if (card && !seen.has(card)) {
        seen.add(card);
        roots.push(card);
      }
    }
    return roots;
  }

  function isActivityHref(raw) {
    if (!raw || typeof raw !== "string") return false;
    let h = raw;
    try {
      h = decodeURIComponent(raw);
    } catch {
      /* keep raw */
    }
    const blob = h + raw;
    return (
      /urn:li:activity:/i.test(blob) ||
      /feed\/update\/urn:li:activity/i.test(raw) ||
      /feed\/update\/urn%3Ali%3Aactivity/i.test(raw) ||
      /linkedin\.com\/feed\/update\//i.test(blob)
    );
  }

  function activityIdCount(el) {
    const ids = new Set();
    el.querySelectorAll("a[href]").forEach((a) => {
      const raw = a.getAttribute("href") || "";
      if (!isActivityHref(raw)) return;
      let blob = raw;
      try {
        blob = decodeURIComponent(raw);
      } catch {
        /* */
      }
      const hay = blob + raw;
      const m = hay.match(/urn:li:activity:\d+/i);
      if (m) {
        ids.add(m[0].toLowerCase());
        return;
      }
      const m2 = raw.match(/feed\/update\/([^/?&#]+)/i);
      if (m2) {
        try {
          ids.add(decodeURIComponent(m2[1]).toLowerCase());
        } catch {
          ids.add(m2[1].toLowerCase());
        }
      }
    });
    return ids.size;
  }

  function postRootFromActivityAnchor(anchor, scope) {
    /** @type {Element} */ let best = anchor;
    let p = anchor.parentElement;
    for (let i = 0; i < 32 && p && p !== scope; i++) {
      if (!scope.contains(p)) break;
      if (activityIdCount(p) > 1) break;
      best = p;
      p = p.parentElement;
    }
    return best;
  }

  function getPostRootCandidates(root) {
    /** @type {Element[]} */
    const out = [];
    const seen = new Set();

    function add(el) {
      if (!el || !el.matches) return;
      if (seen.has(el)) return;
      seen.add(el);
      out.push(el);
    }

    const classSelectors = [
      "div.feed-shared-update-v2",
      "article.feed-shared-update-v2",
    ];

    const base =
      root && root.nodeType === Node.ELEMENT_NODE
        ? /** @type {Element} */ (root)
        : document.body;
    if (!base) return out;

    const scope = getFeedScope();

    if (base.nodeType === Node.ELEMENT_NODE) {
      const el = /** @type {Element} */ (base);
      for (const sel of classSelectors) {
        if (el.matches(sel)) {
          add(el);
          break;
        }
      }
    }

    for (const sel of classSelectors) {
      queryAllDeep(base, sel).forEach((node) => add(node));
    }

    queryAllDeep(base, '[data-urn*="urn:li:activity"]').forEach((node) => {
      const el = /** @type {Element} */ (node);
      const byClosest = el.closest(FEED_CARD_SEL);
      if (byClosest) {
        add(/** @type {Element} */ (byClosest));
        return;
      }

      let p = el.parentElement;
      for (let d = 0; d < 18 && p; d++) {
        const tag = p.tagName && p.tagName.toLowerCase();
        if (
          (tag === "div" || tag === "article") &&
          p.querySelector &&
          p.querySelector('[data-urn*="urn:li:activity"]')
        ) {
          const cls = p.className && String(p.className);
          if (
            cls.includes("feed-shared") ||
            cls.includes("update-components") ||
            cls.includes("scaffold-finite-scroll")
          ) {
            add(p);
            break;
          }
        }
        p = p.parentElement;
      }
    });

    queryAllDeep(base, ".scaffold-finite-scroll__content-item").forEach(
      (item) => {
        const inner = item.querySelector(
          '[data-urn*="urn:li:activity"], div.feed-shared-update-v2, article.feed-shared-update-v2',
        );
        if (inner) {
          const card = inner.closest(FEED_CARD_SEL);
          add(/** @type {Element} */ (card || item));
        }
      },
    );

    if (scope) {
      const anchors = queryAllDeep(scope, "a[href]").filter((a) =>
        isActivityHref(a.getAttribute("href") || ""),
      );
      anchors.forEach((a) => {
        if (!scope.contains(a) || isLikelyChromeUI(a)) return;
        add(postRootFromActivityAnchor(a, scope));
      });

      collectRootsFromPhraseMatches(scope, settings.phrases).forEach(add);
    }

    return out;
  }

  function getPostPlainText(postRoot) {
    const clone = postRoot.cloneNode(true);
    clone.querySelectorAll(`.${OVERLAY_CLASS}`).forEach((n) => n.remove());
    const text = clone.textContent || "";
    return normalizeText(text);
  }

  function loadSettings() {
    const keys = [STORAGE_KEYS.enabled, STORAGE_KEYS.keywords];
    return new Promise((resolve) => {
      chrome.storage.sync.get(keys, (sync) => {
        void chrome.runtime.lastError;
        chrome.storage.local.get(keys, (loc) => {
          void chrome.runtime.lastError;

          const enabledSync = sync[STORAGE_KEYS.enabled];
          const enabledLoc = loc[STORAGE_KEYS.enabled];
          const enabled =
            enabledSync === false || enabledLoc === false ? false : true;

          const phrases =
            typeof globalThis.LINKED_OUT_RESOLVE_STORED_PHRASES === "function"
              ? globalThis.LINKED_OUT_RESOLVE_STORED_PHRASES(
                  sync,
                  loc,
                  STORAGE_KEYS.keywords,
                )
              : defaultPhrases.slice();

          resolve({ enabled, phrases });
        });
      });
    });
  }

  function clearAllFilterState() {
    const body = document.body;
    if (!body) return;
    queryAllDeep(body, `[${ATTR_PROCESSED}]`).forEach((el) => {
      el.removeAttribute(ATTR_PROCESSED);
    });
    queryAllDeep(body, `.${OVERLAY_CLASS}`).forEach((n) => n.remove());
    queryAllDeep(body, `.${POST_ROOT_CLASS}`).forEach((el) => {
      el.classList.remove(POST_ROOT_CLASS);
    });
  }

  /** Clear scan bookkeeping only (keeps overlays / Reveal state). Lets posts re-evaluate after bfcache or late text paint. */
  function stripProcessedMarkers() {
    const body = document.body;
    if (!body) return;
    queryAllDeep(body, `[${ATTR_PROCESSED}]`).forEach((el) => {
      el.removeAttribute(ATTR_PROCESSED);
    });
  }

  async function refreshSettings() {
    settings = await loadSettings();
    clearAllFilterState();
    if (settings.enabled) {
      scheduleScan();
    }
  }

  let scanScheduled = false;
  function scheduleScan() {
    if (scanScheduled) return;
    scanScheduled = true;
    requestAnimationFrame(() => {
      scanScheduled = false;
      scanDocument();
    });
  }

  function ensureBlurOverlay(postRoot) {
    if (postRoot.querySelector(`.${OVERLAY_CLASS}`)) return;

    const feedCard = postRoot.closest(FEED_CARD_SEL);
    if (feedCard) {
      for (
        let a = postRoot.parentElement;
        a && feedCard.contains(a);
        a = a.parentElement
      ) {
        const silo = a.querySelector(`.${OVERLAY_CLASS}`);
        if (silo && !postRoot.contains(silo)) return;
      }
    }

    if (!postRoot.classList.contains(POST_ROOT_CLASS)) {
      postRoot.classList.add(POST_ROOT_CLASS);
    }

    const overlay = document.createElement("div");
    overlay.className = OVERLAY_CLASS;
    overlay.setAttribute("role", "region");
    overlay.setAttribute("aria-label", "Filtered post");

    const label = document.createElement("div");
    label.className = "linkedout-filter-label";
    label.textContent = "Filtered for wellbeing";

    const hint = document.createElement("div");
    hint.className = "linkedout-filter-hint";
    hint.textContent =
      "This post matched a phrase on your list (e.g. announcements or new roles).";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "linkedout-filter-reveal";
    btn.textContent = "Reveal";

    btn.addEventListener("click", () => {
      postRoot.setAttribute(ATTR_REVEALED, "1");
      overlay.remove();
      postRoot.classList.remove(POST_ROOT_CLASS);
    });

    overlay.appendChild(label);
    overlay.appendChild(hint);
    overlay.appendChild(btn);
    postRoot.appendChild(overlay);
  }

  function processPost(postRoot) {
    if (!settings.enabled) return;

    if (postRoot.hasAttribute(ATTR_REVEALED)) {
      postRoot.setAttribute(ATTR_PROCESSED, "1");
      return;
    }

    const scopeEl = getFeedScope();
    if (
      postRoot === scopeEl ||
      postRoot === document.body ||
      postRoot.id === "root"
    ) {
      postRoot.setAttribute(ATTR_PROCESSED, "1");
      return;
    }

    const elevated = elevateToMeasurableRoot(postRoot);
    const targetRoot = resolveBlurMountRoot(elevated);
    if (
      targetRoot !== postRoot &&
      targetRoot.hasAttribute(ATTR_REVEALED)
    ) {
      postRoot.setAttribute(ATTR_PROCESSED, "1");
      return;
    }

    const tbr = targetRoot.getBoundingClientRect();
    const tsh = targetRoot.scrollHeight;
    if (tbr.height < 28 && tsh < 28) {
      postRoot.setAttribute(ATTR_PROCESSED, "1");
      return;
    }

    const plain = getPostPlainText(targetRoot);
    if (plain.length > 6500) {
      postRoot.setAttribute(ATTR_PROCESSED, "1");
      return;
    }
    if (
      scopeEl &&
      scopeEl.contains(targetRoot) &&
      textLen(scopeEl) > 800 &&
      plain.length > textLen(scopeEl) * 0.38
    ) {
      postRoot.setAttribute(ATTR_PROCESSED, "1");
      return;
    }
    if (scopeEl && isOversizedPostRoot(targetRoot, scopeEl)) {
      postRoot.setAttribute(ATTR_PROCESSED, "1");
      return;
    }

    const hit = phrasesMatch(plain, settings.phrases);

    if (!hit) {
      const toClean = [
        ...new Set([postRoot, elevated, targetRoot].filter(Boolean)),
      ];
      toClean.forEach((el) => {
        if (!el) return;
        el.querySelectorAll(`.${OVERLAY_CLASS}`).forEach((n) => n.remove());
        el.classList.remove(POST_ROOT_CLASS);
      });
      postRoot.setAttribute(ATTR_PROCESSED, "1");
      return;
    }

    ensureBlurOverlay(targetRoot);
    postRoot.setAttribute(ATTR_PROCESSED, "1");
    if (targetRoot !== postRoot) {
      targetRoot.setAttribute(ATTR_PROCESSED, "1");
    }
  }

  function scanDocument() {
    if (!storageReady || !settings.enabled) return;

    const root = document.body;
    if (!root) return;

    const rootsRaw = getPostRootCandidates(root);
    const roots = dedupePostRootCandidates(rootsRaw);
    for (let i = 0; i < roots.length; i++) {
      const el = roots[i];
      if (!el.hasAttribute(ATTR_PROCESSED)) {
        processPost(el);
      }
    }
  }

  function onMutations(mutations) {
    if (!storageReady || !settings.enabled) return;
    let need = false;
    for (let i = 0; i < mutations.length; i++) {
      const m = mutations[i];
      if (m.type === "characterData") {
        need = true;
        break;
      }
      if (m.addedNodes && m.addedNodes.length) {
        need = true;
        break;
      }
    }
    if (need) scheduleScan();
  }

  function initObserver() {
    const attach = () => {
      const target = document.body;
      if (!target) return;
      const obs = new MutationObserver(onMutations);
      obs.observe(target, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    };
    if (document.body) attach();
    else
      document.addEventListener("DOMContentLoaded", attach, { once: true });
  }

  let rescanDebounceTimer = 0;
  function scheduleDebouncedRescan() {
    if (!storageReady || !settings.enabled) return;
    if (rescanDebounceTimer) window.clearTimeout(rescanDebounceTimer);
    rescanDebounceTimer = window.setTimeout(() => {
      rescanDebounceTimer = 0;
      stripProcessedMarkers();
      scheduleScan();
    }, 400);
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync" && area !== "local") return;
    if (
      changes[STORAGE_KEYS.enabled] ||
      changes[STORAGE_KEYS.keywords]
    ) {
      void refreshSettings();
    }
  });

  window.addEventListener("pageshow", (ev) => {
    if (!storageReady || !settings.enabled) return;
    if (ev.persisted) {
      stripProcessedMarkers();
      scheduleScan();
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (!storageReady) return;
    if (document.visibilityState === "visible") scheduleDebouncedRescan();
  });

  window.addEventListener("popstate", () => scheduleDebouncedRescan());

  void (async function start() {
    initObserver();

    settings = await loadSettings();
    storageReady = true;
    scheduleScan();

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", scheduleScan, {
        once: true,
      });
    }

    window.setTimeout(scheduleScan, 600);
    window.setTimeout(scheduleScan, 2500);
    window.setTimeout(scheduleScan, 5200);
  })();
})();
