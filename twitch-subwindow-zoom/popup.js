// One switch per site. Off = that site looks and works as normal.
// One switch per site: Twitch, and crump.gg (MurderCrumpet's VOD archive).
const SITES = [['tw', 'enabled'], ['cr', 'enabledCrump']];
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
// Each browser has its own extensions page (chrome://extensions only works in Chrome).
function extensionsPage() {
  const ua = navigator.userAgent;
  const brands = (navigator.userAgentData?.brands || []).map((b) => b.brand).join(' ');
  if (/ Edg\//.test(ua) || /Microsoft Edge/.test(brands)) return 'edge://extensions';
  if (/ OPR\//.test(ua) || /Opera/.test(brands)) return 'opera://extensions';
  if (navigator.brave || /Brave/.test(brands)) return 'brave://extensions';
  if (/ Vivaldi\//.test(ua)) return 'vivaldi://extensions';
  return 'chrome://extensions';
}
const extBtn = document.getElementById('ext-link');
extBtn.textContent = extensionsPage();
// Pages like chrome://extensions can't be opened from a link, but an extension can open them in a tab.
extBtn.addEventListener('click', () => chrome.tabs.create({ url: extensionsPage() }));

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

// Twitch channels where the toolbar shows (saved with the browser's synced settings).
const DEFAULT_CHANNELS = ['murdercrumpet'];
const chanList = document.getElementById('chans');
// "https://www.twitch.tv/SomeOne?x" / "twitch.tv/SomeOne" / "@SomeOne" -> "someone"
const cleanChannel = (v) => v.trim().replace(/^https?:\/\//i, '').replace(/^(www\.|m\.)?twitch\.tv\//i, '')
  .replace(/^@/, '').split(/[/?#\s]/)[0].toLowerCase();
async function getChannels() {
  const g = await chrome.storage.sync.get('channels');
  return Array.isArray(g.channels) ? g.channels : DEFAULT_CHANNELS;
}
function showChannels(list) {
  chanList.replaceChildren(...list.map((c) => {
    const li = document.createElement('li');
    li.textContent = c;
    const x = document.createElement('button');
    x.textContent = '×';
    x.title = `Remove ${c}`;
    x.addEventListener('click', async () => {
      const next = (await getChannels()).filter((v) => v !== c);
      await chrome.storage.sync.set({ channels: next });
      showChannels(next);
    });
    li.append(x);
    return li;
  }));
}
getChannels().then(showChannels);
document.getElementById('add').addEventListener('submit', async (e) => {
  e.preventDefault();
  const box = document.getElementById('chan'), c = cleanChannel(box.value);
  box.value = '';
  if (!/^[a-z0-9_]{2,25}$/.test(c)) return;   // Twitch usernames: 4-25 letters, digits, _
  const list = await getChannels();
  if (!list.includes(c)) list.push(c);
  await chrome.storage.sync.set({ channels: list });
  showChannels(list);
});
