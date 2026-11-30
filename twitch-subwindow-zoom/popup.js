const box = document.getElementById('on');
const show = (on) => {
  box.checked = on;
  document.getElementById('lbl').textContent = on ? 'On' : 'Off';
  document.getElementById('note').textContent = on
    ? 'Toolbar and zoom are active on Twitch.'
    : 'Switched off: Twitch looks and works as normal. Your settings are kept.';
};
document.getElementById('ver').textContent = 'Version ' + chrome.runtime.getManifest().version;
chrome.storage.local.get('enabled').then((g) => show(g.enabled !== false));
box.addEventListener('change', () => {
  show(box.checked);
  chrome.storage.local.set({ enabled: box.checked });
});
