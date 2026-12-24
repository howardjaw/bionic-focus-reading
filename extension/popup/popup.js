(async function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const SAMPLE = 'Bionic reading bolds the first letters of every word. Your eyes jump between those anchors, and your brain fills in the rest, so long text feels lighter.';
  const STRENGTH_NAMES = ['', 'light', 'medium-light', 'medium', 'strong', 'max'];

  let S = await BionicSettings.get();
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let host = '';
  try { host = tab && tab.url ? new URL(tab.url).hostname : ''; } catch (e) { /* ignore */ }
  const isWeb = tab && /^(https?|file):/.test(tab.url || '');

  // Ask the page what it is (PDF, how many words were bionic-ified).
  let status = null;
  if (isWeb) {
    try { status = await chrome.tabs.sendMessage(tab.id, { type: 'status' }); } catch (e) { status = null; }
  }
  const pdfGuess = await chrome.runtime.sendMessage({ type: 'looksLikePdf', url: tab && tab.url });
  const isPdf = (status && status.isPdf) || (pdfGuess && pdfGuess.pdf);

  function render() {
    $('enabled').checked = S.enabled;
    $('strength').value = S.strength;
    $('strengthVal').textContent = STRENGTH_NAMES[S.strength];
    $('fade').value = S.fade;
    $('fadeVal').textContent = S.fade >= 1 ? 'off' : Math.round((1 - S.fade) * 100) + '%';
    document.querySelectorAll('#saccade button').forEach((b) => b.classList.toggle('on', Number(b.dataset.v) === S.saccade));
    $('ruler').checked = S.ruler;
    $('spotlight').checked = S.spotlight;
    $('timeLeft').checked = S.timeLeft;
    $('pdfAuto').checked = S.pdfAuto;
    if (host && isWeb && !isPdf) {
      $('siteRow').hidden = false;
      $('host').textContent = host.replace(/^www\./, '');
      $('siteOn').checked = !S.disabledSites.includes(host);
      $('siteOn').disabled = !S.enabled;
    }
    $('pdfCta').hidden = !isPdf;
    const p = $('preview');
    p.style.setProperty('--bnc-weight', S.weight);
    p.style.setProperty('--bnc-fade', S.fade);
    p.textContent = '';
    if (S.enabled) p.appendChild(BionicCore.toFragment(SAMPLE, { strength: S.strength, saccade: S.saccade }));
    else p.textContent = SAMPLE;
  }

  async function save(patch) { S = await BionicSettings.set(patch); render(); }

  $('enabled').addEventListener('change', (e) => save({ enabled: e.target.checked }));
  $('siteOn').addEventListener('change', (e) => {
    const list = new Set(S.disabledSites);
    if (e.target.checked) list.delete(host); else list.add(host);
    save({ disabledSites: Array.from(list) });
  });
  $('strength').addEventListener('input', (e) => save({ strength: Number(e.target.value) }));
  $('fade').addEventListener('input', (e) => save({ fade: Number(e.target.value) }));
  document.querySelectorAll('#saccade button').forEach((b) => b.addEventListener('click', () => save({ saccade: Number(b.dataset.v) })));
  ['ruler', 'spotlight', 'timeLeft', 'pdfAuto'].forEach((k) => $(k).addEventListener('change', (e) => save({ [k]: e.target.checked })));

  const READER = chrome.runtime.getURL('reader/reader.html');
  $('readPdf').addEventListener('click', async () => {
    await chrome.tabs.create({ url: READER + '?file=' + encodeURIComponent(tab.url), index: tab.index + 1 });
    window.close();
  });
  $('readerView').addEventListener('click', async () => {
    if (isPdf) { await chrome.tabs.create({ url: READER + '?file=' + encodeURIComponent(tab.url), index: tab.index + 1 }); }
    else if (status) { await chrome.tabs.sendMessage(tab.id, { type: 'cmd', name: 'reader-view' }); }
    else if (isWeb) { await chrome.tabs.create({ url: READER + '?url=' + encodeURIComponent(tab.url), index: tab.index + 1 }); }
    else { await chrome.tabs.create({ url: READER }); }
    window.close();
  });
  $('openReader').addEventListener('click', async () => { await chrome.tabs.create({ url: READER }); window.close(); });
  $('shortcuts').addEventListener('click', (e) => { e.preventDefault(); chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }); });

  render();
})();
