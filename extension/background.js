/* Background service worker: shortcuts, right-click menu, opening the reader. */
importScripts('core/settings.js');

const READER = chrome.runtime.getURL('reader/reader.html');

function readerUrl(params) {
  return READER + '?' + new URLSearchParams(params).toString();
}

function looksLikePdf(url) {
  return /\.pdf($|[?#])/i.test(url || '') || /arxiv\.org\/pdf\//i.test(url || '') || /openreview\.net\/pdf/i.test(url || '');
}

async function openPdf(url, tab, replace) {
  const target = readerUrl({ file: url });
  if (replace && tab) await chrome.tabs.update(tab.id, { url: target });
  else await chrome.tabs.create({ url: target, index: tab ? tab.index + 1 : undefined, openerTabId: tab ? tab.id : undefined });
}

async function openArticle(article, tab) {
  const id = 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  await chrome.storage.local.set({ ['article:' + id]: article });
  // Keep only the 20 most recent hand-offs.
  const all = await chrome.storage.local.get(null);
  const keys = Object.keys(all).filter((k) => k.startsWith('article:')).sort();
  if (keys.length > 20) await chrome.storage.local.remove(keys.slice(0, keys.length - 20));
  await chrome.tabs.create({ url: readerUrl({ article: id }), index: tab ? tab.index + 1 : undefined, openerTabId: tab ? tab.id : undefined });
}

chrome.runtime.onInstalled.addListener((details) => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'bnc-selection', title: 'Read selection as bionic text', contexts: ['selection'] });
    chrome.contextMenus.create({ id: 'bnc-page', title: 'Open page in Bionic Reader', contexts: ['page'] });
    chrome.contextMenus.create({ id: 'bnc-link', title: 'Open link in Bionic Reader', contexts: ['link'] });
  });
  if (details.reason === 'install') chrome.tabs.create({ url: readerUrl({ welcome: 1 }) });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'bnc-selection') {
    await openArticle({ title: tab ? tab.title : 'Selection', byline: tab ? new URL(tab.url).hostname : '', text: info.selectionText, url: tab && tab.url }, tab);
  } else if (info.menuItemId === 'bnc-link') {
    await chrome.tabs.create({ url: readerUrl({ url: info.linkUrl }), index: tab ? tab.index + 1 : undefined });
  } else if (info.menuItemId === 'bnc-page') {
    await handleReaderView(tab);
  }
});

async function sendToTab(tab, msg) {
  try { return await chrome.tabs.sendMessage(tab.id, msg); }
  catch (e) { return null; } // page has no content script (chrome:// pages, the Web Store...)
}

async function handleReaderView(tab) {
  if (!tab) return;
  if (tab.url && tab.url.startsWith(READER)) return;
  const status = await sendToTab(tab, { type: 'status' });
  if ((status && status.isPdf) || looksLikePdf(tab.url)) return openPdf(tab.url, tab, false);
  if (status) return sendToTab(tab, { type: 'cmd', name: 'reader-view' });
  // No content script (e.g. the page was open before install): let the reader fetch it.
  if (/^https?:/.test(tab.url)) chrome.tabs.create({ url: readerUrl({ url: tab.url }), index: tab.index + 1 });
}

chrome.commands.onCommand.addListener(async (command, tab) => {
  tab = tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (!tab) return;
  if (command === 'reader-view') return handleReaderView(tab);
  if (command === 'toggle-ruler' || command === 'toggle-spotlight') {
    const key = command === 'toggle-ruler' ? 'ruler' : 'spotlight';
    const s = await BionicSettings.get();
    return BionicSettings.set({ [key]: !s[key] });
  }
  return sendToTab(tab, { type: 'cmd', name: command });
});

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg) return;
  if (msg.type === 'openPdf') { openPdf(msg.url, sender.tab, !!msg.replace); reply({ ok: true }); }
  else if (msg.type === 'openArticle') { openArticle(msg.article, sender.tab); reply({ ok: true }); }
  else if (msg.type === 'looksLikePdf') reply({ pdf: looksLikePdf(msg.url) });
});
