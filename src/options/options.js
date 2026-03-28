(function () {
  "use strict";

  const STORAGE_KEYS = {
    enabled: "linkedoutFilterEnabled",
    keywords: "linkedoutFilterKeywords",
  };

  const defaultPhrases = Array.isArray(globalThis.LINKED_OUT_DEFAULT_KEYWORDS)
    ? globalThis.LINKED_OUT_DEFAULT_KEYWORDS.slice()
    : [];

  const elEnabled = document.getElementById("enabled");
  const elKeywords = document.getElementById("keywords");
  const elSave = document.getElementById("save");
  const elReset = document.getElementById("resetDefaults");
  const elStatus = document.getElementById("status");

  function phrasesToText(phrases) {
    return phrases.join("\n");
  }

  function textToPhrases(text) {
    return text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  }

  function setStatus(message, isError) {
    elStatus.textContent = message || "";
    elStatus.classList.toggle("error", Boolean(isError));
  }

  function load() {
    const keys = [STORAGE_KEYS.enabled, STORAGE_KEYS.keywords];
    chrome.storage.sync.get(keys, (sync) => {
      void chrome.runtime.lastError;
      chrome.storage.local.get(keys, (loc) => {
        void chrome.runtime.lastError;

        elEnabled.checked =
          sync[STORAGE_KEYS.enabled] !== false &&
          loc[STORAGE_KEYS.enabled] !== false;

        let phrases;
        const syncKw = sync[STORAGE_KEYS.keywords];
        const locKw = loc[STORAGE_KEYS.keywords];
        if (
          Object.prototype.hasOwnProperty.call(
            sync,
            STORAGE_KEYS.keywords,
          ) &&
          Array.isArray(syncKw)
        ) {
          phrases = syncKw.map((p) => String(p)).filter(Boolean);
        } else if (
          Object.prototype.hasOwnProperty.call(loc, STORAGE_KEYS.keywords) &&
          Array.isArray(locKw)
        ) {
          phrases = locKw.map((p) => String(p)).filter(Boolean);
        } else {
          phrases = defaultPhrases.slice();
        }

        elKeywords.value = phrasesToText(phrases);
        setStatus("");
      });
    });
  }

  function save() {
    const enabled = elEnabled.checked;
    const phrases = textToPhrases(elKeywords.value);
    const payload = {
      [STORAGE_KEYS.enabled]: enabled,
      [STORAGE_KEYS.keywords]: phrases,
    };

    chrome.storage.sync.set(payload, () => {
      void chrome.runtime.lastError;
      chrome.storage.local.set(payload, () => {
        if (chrome.runtime.lastError) {
          setStatus(chrome.runtime.lastError.message, true);
          return;
        }
        setStatus("Saved.");
        window.setTimeout(() => setStatus(""), 2500);
      });
    });
  }

  function restoreDefaults() {
    elEnabled.checked = true;
    elKeywords.value = phrasesToText(defaultPhrases);
    setStatus("Defaults loaded — click Save to apply.", false);
  }

  elSave.addEventListener("click", save);
  elReset.addEventListener("click", restoreDefaults);

  load();
})();
