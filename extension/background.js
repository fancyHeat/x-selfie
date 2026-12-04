// The recorder is a popup inside the X tab (see compose.js). The toolbar icon
// opens it in the current tab when that tab is X, otherwise it opens the X
// composer in a new tab and the content script there opens the popup.
// chrome.storage.session holds that tab's ID because the worker can be
// stopped before the new tab finishes loading.

const COMPOSE_URL = "https://x.com/compose/post";

chrome.action.onClicked.addListener(async (tab) => {
  if (tab.url?.startsWith("https://x.com/")) {
    const opened = await chrome.tabs
      .sendMessage(tab.id, { type: "open-recorder" })
      .then(() => true, () => false);
    if (opened) return;
  }
  // Record the tab before it loads X, so its content script can't ask
  // before the ID is stored.
  const created = await chrome.tabs.create({ url: "about:blank" });
  await chrome.storage.session.set({ openIn: created.id });
  await chrome.tabs.update(created.id, { url: COMPOSE_URL });
});

// Earlier versions posted through the X API and stored an OAuth token and
// client ID. Nothing uses them now, so remove them.
chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.remove(["token", "clientId"]);
});

// Returns true once, to the tab opened above.
async function claimOpen(tabId) {
  const { openIn } = await chrome.storage.session.get("openIn");
  if (openIn == null || openIn !== tabId) return false;
  await chrome.storage.session.remove("openIn");
  return true;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "claim-open") return false;
  claimOpen(sender.tab?.id).then((open) => sendResponse({ open }));
  return true;
});
