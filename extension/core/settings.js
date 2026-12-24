/*
 * Settings shared by every part of the extension. Uses chrome.storage.sync when
 * running as an extension, and falls back to localStorage elsewhere (the
 * standalone web reader for iPhone/iPad, the userscript).
 */
(function (root) {
  'use strict';

  const DEFAULTS = {
    // Bionic text
    enabled: true,          // master switch
    strength: 3,            // 1..5: how much of each word is bold
    saccade: 1,             // bold every Nth word
    weight: 700,            // weight of the bold part
    fade: 1,                // opacity of the rest of each word (1 = no fade)
    disabledSites: [],      // hostnames where page bionic is off
    // Focus aids
    ruler: false,           // reading ruler that follows the pointer
    rulerSize: 44,          // px height of the clear band
    rulerDim: 0.45,         // how dark the area outside the band gets
    spotlight: false,       // dim every paragraph except the current one
    timeLeft: true,         // "x min left" pill on long reads
    wpm: 230,               // reading speed used for time estimates
    // PDFs
    pdfButton: true,        // show "Read bionic" button on PDF tabs
    pdfAuto: false,         // open PDFs in the Bionic Reader automatically
    // Reader typography
    readerBionic: true,     // bionic on in the reader (separate from page switch)
    theme: 'auto',          // auto | light | sepia | dark
    font: 'sans',           // sans | serif | readable
    fontSize: 20,
    lineHeight: 1.75,
    measure: 66,            // line length in characters
    spacing: 0,             // extra letter spacing (em/100)
  };

  const KEY = 'bionicSettings';
  const hasChrome = !root.__BIONIC_STANDALONE && typeof chrome !== 'undefined' && !!(chrome.storage && chrome.storage.sync);

  function withDefaults(obj) {
    return Object.assign({}, DEFAULTS, obj || {});
  }

  async function get() {
    if (hasChrome) {
      const res = await chrome.storage.sync.get(KEY);
      return withDefaults(res[KEY]);
    }
    try { return withDefaults(JSON.parse(root.localStorage.getItem(KEY) || '{}')); }
    catch (e) { return withDefaults({}); }
  }

  // Writes are queued so quick successive changes (a slider drag, two toggles)
  // never read a stale copy and overwrite each other.
  let queue = Promise.resolve();
  function set(patch) {
    const run = queue.then(() => write(patch));
    queue = run.catch(() => {});
    return run;
  }

  async function write(patch) {
    const cur = await get();
    const next = Object.assign(cur, patch);
    if (hasChrome) {
      await chrome.storage.sync.set({ [KEY]: next });
    } else {
      try { root.localStorage.setItem(KEY, JSON.stringify(next)); } catch (e) { /* private mode */ }
      localListeners.forEach((cb) => cb(next));
    }
    return next;
  }

  const localListeners = new Set();
  function onChange(cb) {
    if (hasChrome) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'sync' && changes[KEY]) cb(withDefaults(changes[KEY].newValue));
      });
    } else {
      localListeners.add(cb);
      root.addEventListener && root.addEventListener('storage', (e) => {
        if (e.key === KEY) cb(withDefaults(JSON.parse(e.newValue || '{}')));
      });
    }
  }

  function siteEnabled(s, hostname) {
    return s.enabled && !(s.disabledSites || []).includes(hostname);
  }

  root.BionicSettings = { DEFAULTS, get, set, onChange, siteEnabled };
})(typeof globalThis !== 'undefined' ? globalThis : this);
