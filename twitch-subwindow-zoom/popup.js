// One switch per site. Off = that site looks and works as normal.
// YouTube support is parked (not working yet): only Twitch has a live switch.
const SITES = [['tw', 'enabled']];
const show = (id, on) => {
  document.getElementById(id).checked = on;
  document.getElementById(id + '-state').textContent = on ? 'On' : 'Off';
};
document.getElementById('ver').textContent = 'Version ' + chrome.runtime.getManifest().version;
chrome.storage.local.get(SITES.map(([, k]) => k)).then((g) => {
  for (const [id, k] of SITES) show(id, g[k] !== false);
});
for (const [id, k] of SITES) {
  document.getElementById(id).addEventListener('change', (e) => {
    show(id, e.target.checked);
    chrome.storage.local.set({ [k]: e.target.checked });
  });
}
