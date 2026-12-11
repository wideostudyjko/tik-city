// Serwer dla gry "Miasto Live" – TikTok Live -> gra + wyszukiwanie piosenek na YouTube
// Render: Build = npm install, Start = node server.js, zmienna środowiskowa TIKTOK_USER = twoja nazwa bez @
const http = require('http');
const { WebSocketServer } = require('ws');
const yts = require('yt-search');
const { TikTokLiveConnection, WebcastEvent } = require('tiktok-live-connector');

const PORT = process.env.PORT || 3000;
const TIKTOK_USER = (process.env.TIKTOK_USER || '').replace('@', '');
const ROSE_ID = 5655;

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/yt') {
    const q = (url.searchParams.get('q') || '').slice(0, 120);
    try {
      const r = await yts(q);
      const vids = (r.videos || []).filter(v => v.seconds > 60 && v.seconds < 900).slice(0, 10);
      // sprawdź, które filmy pozwalają na odtwarzanie poza YouTube (oEmbed zwraca 401/403 gdy nie)
      const ok = await Promise.all(vids.map(async v => {
        try { const o = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + v.videoId)); return o.ok; } catch (e) { return true; }
      }));
      const list = vids.filter((v, i) => ok[i]).map(v => ({ id: v.videoId, title: v.title }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(list.length ? { ...list[0], alts: list.slice(1) } : {}));
    } catch (e) {
      res.writeHead(500); return res.end('{}');
    }
  }
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Miasto Live serwer działa. Połączony z TikTok: ' + (connected ? 'TAK' : 'NIE') + ' (' + TIKTOK_USER + ')');
});

const wss = new WebSocketServer({ server });
const send = obj => { const s = JSON.stringify(obj); wss.clients.forEach(c => c.readyState === 1 && c.send(s)); };
let viewers = null;
wss.on('connection', ws => { ws.send(JSON.stringify({ type: 'status', connected, user: TIKTOK_USER })); if (viewers !== null) ws.send(JSON.stringify({ type: 'viewers', count: viewers })); });

let connected = false, tt = null;
async function connectTikTok() {
  if (!TIKTOK_USER) return console.log('Brak TIKTOK_USER');
  try {
    tt = new TikTokLiveConnection(TIKTOK_USER, { enableExtendedGiftInfo: true });
    tt.on(WebcastEvent.CHAT, d => send({ type: 'chat', user: d.user?.nickname || d.user?.uniqueId || '?', text: d.comment || '' }));
    tt.on(WebcastEvent.MEMBER, d => send({ type: 'join', user: d.user?.nickname || d.user?.uniqueId || '?' }));
    tt.on(WebcastEvent.ROOM_USER, d => { const n = Number(d.viewerCount ?? d.totalUser); if (Number.isFinite(n)) { viewers = n; send({ type: 'viewers', count: n }); } });
    tt.on(WebcastEvent.LIKE, d => send({ type: 'like', user: d.user?.nickname || d.user?.uniqueId || '?', count: d.likeCount || 1 }));
    tt.on(WebcastEvent.GIFT, d => {
      const giftType = d.giftDetails?.giftType ?? d.giftType;
      if (giftType === 1 && !d.repeatEnd) return; // seria w trakcie – liczymy na końcu
      const name = d.giftDetails?.giftName || d.extendedGiftInfo?.name || d.giftName || ('gift ' + d.giftId);
      const rose = d.giftId === ROSE_ID || /rose|róż/i.test(name);
      send({ type: 'gift', user: d.user?.nickname || d.user?.uniqueId || '?', gift: rose ? 'Rose' : name, count: d.repeatCount || 1 });
    });
    tt.on(WebcastEvent.STREAM_END, () => { connected = false; viewers = null; send({ type: 'viewers', count: null }); send({ type: 'status', connected }); setTimeout(connectTikTok, 30000); });
    tt.on('disconnected', () => { connected = false; send({ type: 'status', connected }); setTimeout(connectTikTok, 15000); });
    await tt.connect();
    connected = true; send({ type: 'status', connected, user: TIKTOK_USER });
    console.log('Połączono z live', TIKTOK_USER);
  } catch (e) {
    connected = false;
    console.log('Brak live / błąd:', e.message, '– ponawiam za 30 s');
    setTimeout(connectTikTok, 30000);
  }
}

server.listen(PORT, () => { console.log('Serwer na porcie', PORT); connectTikTok(); });
