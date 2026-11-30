// One switch per site. Off = that site looks and works as normal.
// YouTube support is parked (not working yet): only Twitch has a live switch.
const SITES = [['tw', 'enabled']];
const show = (id, on) => {
  document.getElementById(id).checked = on;
  document.getElementById(id + '-state').textContent = on ? 'On' : 'Off';
};
const mine = chrome.runtime.getManifest().version;
document.getElementById('ver').textContent = 'Version ' + mine;
chrome.storage.local.get(SITES.map(([, k]) => k)).then((g) => {
  for (const [id, k] of SITES) show(id, g[k] !== false);
});
for (const [id, k] of SITES) {
  document.getElementById(id).addEventListener('change', (e) => {
    show(id, e.target.checked);
    chrome.storage.local.set({ [k]: e.target.checked });
  });
}

// Update notice (the background script checks GitHub about once a day).
function newer(a, b) {
  const p = (v) => String(v).replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  const x = p(a), y = p(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((y[i] || 0) !== (x[i] || 0)) return (y[i] || 0) > (x[i] || 0);
  }
  return false;
}
function showUpdate(u) {
  const box = document.getElementById('upd');
  if (!u || !newer(mine, u.version)) { box.style.display = 'none'; return; }
  document.getElementById('upd-title').textContent = `Version ${u.version} is available`;
  document.getElementById('upd-link').href = u.url;
  box.style.display = 'block';
}
chrome.storage.local.get('update').then((g) => showUpdate(g.update));
chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.update) showUpdate(ch.update.newValue); });
chrome.runtime.sendMessage('check-update').catch(() => {});
