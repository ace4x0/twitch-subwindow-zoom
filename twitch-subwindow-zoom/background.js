// Toolbar icon badge + update check.
//
// Badge: "OFF" while switched off on both Twitch and crump.gg, otherwise
// "NEW" when a newer release is on GitHub.
//
// Update check: about once a day, ask GitHub which release is the newest and
// compare it with this copy's version. Only downloads that version number;
// nothing about the user is sent. An unpacked extension can't update itself,
// so the popup shows a link and the steps instead.
const REPO = 'ace4x0/twitch-subwindow-zoom';
const DAY = 24 * 60 * 60 * 1000;

// "1.33.1" vs "v1.34.0" -> true if b is newer than a
function newer(a, b) {
  const p = (v) => String(v).replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  const x = p(a), y = p(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((y[i] || 0) !== (x[i] || 0)) return (y[i] || 0) > (x[i] || 0);
  }
  return false;
}

async function refresh() {
  const g = await chrome.storage.local.get(['enabled', 'enabledCrump', 'update']);
  const mine = chrome.runtime.getManifest().version;
  const hasUpdate = g.update && newer(mine, g.update.version);
  const text = g.enabled === false && g.enabledCrump === false ? 'OFF' : hasUpdate ? 'NEW' : '';
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color: text === 'NEW' ? '#1f9d55' : '#777' });
}

// minGap: skip if the last check was more recent than this (12 h for the
// background timer, 1 minute when the popup is opened).
async function checkForUpdate(minGap = DAY / 2) {
  const { lastCheck = 0 } = await chrome.storage.local.get('lastCheck');
  if (Date.now() - lastCheck < minGap) return;
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store',
    });
    if (!r.ok) return;
    const j = await r.json();
    if (!j.tag_name) return;
    await chrome.storage.local.set({
      lastCheck: Date.now(),
      update: { version: j.tag_name.replace(/^v/, ''), url: j.html_url },
    });
  } catch (e) { /* offline / rate-limited: try again next time */ }
}

chrome.runtime.onStartup.addListener(() => { refresh(); checkForUpdate(); });
chrome.runtime.onInstalled.addListener(() => { refresh(); checkForUpdate(0); });
chrome.alarms.create('update-check', { periodInMinutes: 12 * 60 });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'update-check') checkForUpdate(); });
chrome.runtime.onMessage.addListener((m) => { if (m === 'check-update') checkForUpdate(60 * 1000); });
chrome.storage.onChanged.addListener((ch, area) => {
  if (area === 'local' && (ch.enabled || ch.enabledCrump || ch.update)) refresh();
});
