// Badge on the toolbar icon: "OFF" when switched off on both sites,
// "TW" / "YT" when it's only on for one of them.
const show = (g) => {
  const tw = g.enabled !== false, yt = g.enabledYouTube !== false;
  const text = tw && yt ? '' : tw ? 'TW' : yt ? 'YT' : 'OFF';
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color: '#777' });
};
const refresh = () => chrome.storage.local.get(['enabled', 'enabledYouTube']).then(show);
chrome.runtime.onStartup.addListener(refresh);
chrome.runtime.onInstalled.addListener(refresh);
chrome.storage.onChanged.addListener((ch, area) => {
  if (area === 'local' && (ch.enabled || ch.enabledYouTube)) refresh();
});
