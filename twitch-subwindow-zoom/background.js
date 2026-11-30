// Shows "OFF" on the toolbar icon while Twitch is switched off.
// (YouTube support is parked; when it's back, also show "TW" / "YT" here.)
const show = (g) => {
  chrome.action.setBadgeText({ text: g.enabled === false ? 'OFF' : '' });
  chrome.action.setBadgeBackgroundColor({ color: '#777' });
};
const refresh = () => chrome.storage.local.get('enabled').then(show);
chrome.runtime.onStartup.addListener(refresh);
chrome.runtime.onInstalled.addListener(refresh);
chrome.storage.onChanged.addListener((ch, area) => {
  if (area === 'local' && ch.enabled) refresh();
});
