// Shows "OFF" on the extension's toolbar icon while it's switched off.
const show = (on) => {
  chrome.action.setBadgeText({ text: on === false ? 'OFF' : '' });
  chrome.action.setBadgeBackgroundColor({ color: '#777' });
};
const refresh = () => chrome.storage.local.get('enabled').then((g) => show(g.enabled));
chrome.runtime.onStartup.addListener(refresh);
chrome.runtime.onInstalled.addListener(refresh);
chrome.storage.onChanged.addListener((ch, area) => {
  if (area === 'local' && ch.enabled) show(ch.enabled.newValue);
});
