// Serwer dla gry "TIK CITY" – TikTok Live -> gra + wyszukiwanie piosenek na YouTube
// Render: Build = npm install, Start = node server.js, zmienna środowiskowa TIKTOK_USER = twoja nazwa bez @
const http = require('http');
const { WebSocketServer } = require('ws');
const yts = require('yt-search');
const TL = require('tiktok-live-connector');
const { TikTokLiveConnection, WebcastEvent } = TL;
// bez płatnego klucza Euler Stream nie próbuj tej drogi (tylko śmieci w logach)
if (!process.env.SIGN_API_KEY && TL.RoomIdRouteConfig) TL.RoomIdRouteConfig.skipFetchRoomIdFromEulerRoute = true;

const PORT = process.env.PORT || 3000;
const TIKTOK_USER = (process.env.TIKTOK_USER || '').replace('@', '');
const ROSE_ID = 5655;
const ROOM_ID = (process.env.TIKTOK_ROOM_ID || '').trim();
let lastErr = '', lastTry = null, tries = 0;
const plErr = m => /isn't online|offline/i.test(m) ? 'TikTok mówi, że konto nie nadaje teraz live' : /403|blocked|SIGI_STATE/i.test(m) ? 'TikTok zablokował zapytanie z serwera (403) – próbuję dalej' : /not found|doesn't exist|user_not_found/i.test(m) ? 'Nie ma takiego konta – sprawdź TIKTOK_USER' : m.slice(0, 160);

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
  res.end('TIK CITY serwer działa.\nKonto TikTok: @' + TIKTOK_USER + '\nPołączony z TikTok: ' + (connected ? 'TAK' : 'NIE') +
    (connected ? '' : '\nOstatni problem: ' + (lastErr || 'brak') + '\nPróby: ' + tries + (lastTry ? ' (ostatnia ' + Math.round((Date.now() - lastTry) / 1000) + ' s temu)' : '')));
});

const wss = new WebSocketServer({ server });
const send = obj => { const s = JSON.stringify(obj); wss.clients.forEach(c => c.readyState === 1 && c.send(s)); };
let viewers = null;
wss.on('connection', ws => { ws.send(JSON.stringify({ type: 'status', connected, user: TIKTOK_USER, err: lastErr })); if (viewers !== null) ws.send(JSON.stringify({ type: 'viewers', count: viewers })); });

let connected = false, tt = null;
async function connectTikTok() {
  if (!TIKTOK_USER) return console.log('Brak TIKTOK_USER');
  tries++; lastTry = Date.now();
  try {
    try { tt?.removeAllListeners?.(); } catch (e) { }
    tt = new TikTokLiveConnection(TIKTOK_USER, { enableExtendedGiftInfo: true, fetchRoomInfoOnConnect: false, ...(process.env.SIGN_API_KEY ? { signApiKey: process.env.SIGN_API_KEY } : {}) });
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
    await tt.connect(ROOM_ID || undefined);
    connected = true; lastErr = ''; send({ type: 'status', connected, user: TIKTOK_USER });
    console.log('Połączono z live', TIKTOK_USER);
  } catch (e) {
    connected = false; lastErr = plErr(String(e && e.message || e));
    send({ type: 'status', connected, user: TIKTOK_USER, err: lastErr });
    console.log('Brak live / błąd:', lastErr, '|', String(e && e.message || e).slice(0, 300), '– ponawiam za 20 s');
    setTimeout(connectTikTok, 20000);
  }
}

server.listen(PORT, () => { console.log('Serwer na porcie', PORT); connectTikTok(); });
