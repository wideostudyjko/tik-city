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
let roomId = (process.env.TIKTOK_ROOM_ID || '').trim(), retryT = null, busy = false, wantNow = false;
const later = ms => { clearTimeout(retryT); retryT = setTimeout(connectTikTok, ms); };
// link do live (np. https://vt.tiktok.com/…) albo sam numer -> room_id
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
async function resolveRoom(v) {
  v = String(v || '').trim(); if (/^\d{12,22}$/.test(v)) return v;
  let m = v.match(/room_id=(\d{12,})/); if (m) return m[1];
  const u0 = v.match(/https?:\/\/\S+/); if (!u0) return null; let url = u0[0];
  for (let i = 0; i < 8; i++) {
    const r = await fetch(url, { redirect: 'manual', headers: { 'User-Agent': UA } });
    const loc = r.headers.get('location');
    if (!loc) { const txt = await r.text(); m = txt.match(/room_id[=\\"':]+(\d{12,})/) || txt.match(/"roomId"\s*:\s*"(\d{12,})"/); return m ? m[1] : null; }
    m = loc.match(/room_id=(\d{12,})/); if (m) return m[1];
    url = new URL(loc, url).href;
  }
  return null;
}
let lastErr = '', lastTry = null, tries = 0;
const plErr = m => /Sign Error|sign server/i.test(m) ? 'Serwer podpisów Euler Stream odmówił (' + ((m.match(/status (\d+)/) || [])[1] || '?') + ')' : /isn't online|offline/i.test(m) ? 'TikTok mówi, że konto nie nadaje teraz live' : /403|blocked|SIGI_STATE/i.test(m) ? 'TikTok zablokował zapytanie z serwera (403) – próbuję dalej' : /not found|doesn't exist|user_not_found/i.test(m) ? 'Nie ma takiego konta – sprawdź TIKTOK_USER' : m.slice(0, 160);

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/room') {
    const v = url.searchParams.get('v') || '', json = url.searchParams.get('json');
    let id = null, msg; try { id = await resolveRoom(v); } catch (e) { }
    if (id) { roomId = id; lastErr = 'Mam numer live ' + id + ' – łączę…'; try { tt?.removeAllListeners?.(); tt?.disconnect?.(); } catch (e) { } connected = false; wantNow = true; later(300); msg = 'OK! Numer live: ' + id + '. Łączę – sprawdź za 10 sekund.'; }
    else msg = 'Nie udało się odczytać numeru live z tego linku. Skopiuj link z live jeszcze raz (Udostępnij → Kopiuj link).';
    if (json) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ ok: !!id, id, msg })); }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end('<meta name="viewport" content="width=device-width"><body style="font:18px sans-serif;padding:20px">' + msg + '<p><a href="/">Wróć</a></p>');
  }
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
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end('<meta name="viewport" content="width=device-width"><body style="font:17px sans-serif;padding:18px;line-height:1.5"><h2>TIK CITY serwer działa</h2>' +
    'Konto TikTok: <b>@' + esc(TIKTOK_USER) + '</b><br>Połączony z TikTok: <b style="color:' + (connected ? 'green">TAK' : 'red">NIE') + '</b>' +
    (connected ? '' : '<br>Ostatni problem: ' + esc(lastErr || 'brak') + '<br>Próby: ' + tries + (lastTry ? ' (ostatnia ' + Math.round((Date.now() - lastTry) / 1000) + ' s temu)' : '') +
    '<h3>Nie łączy się?</h3>W TikToku na swoim live: Udostępnij → Kopiuj link. Wklej go tutaj:<form action="/room"><input name="v" style="width:100%;font-size:17px;padding:8px" placeholder="https://vt.tiktok.com/…"><button style="margin-top:8px;font-size:17px;padding:8px 16px">Połącz z tym live</button></form>') + '</body>');
});

const wss = new WebSocketServer({ server });
const send = obj => { const s = JSON.stringify(obj); wss.clients.forEach(c => c.readyState === 1 && c.send(s)); };
let viewers = null;
wss.on('connection', ws => { ws.send(JSON.stringify({ type: 'status', connected, user: TIKTOK_USER, err: lastErr })); if (viewers !== null) ws.send(JSON.stringify({ type: 'viewers', count: viewers })); });

let connected = false, tt = null;
async function connectTikTok() {
  if (!TIKTOK_USER) return console.log('Brak TIKTOK_USER');
  if (busy) return later(3000); busy = true; wantNow = false; clearTimeout(retryT);
  tries++; lastTry = Date.now();
  try {
    try { tt?.removeAllListeners?.(); } catch (e) { }
    tt = new TikTokLiveConnection(TIKTOK_USER, { enableExtendedGiftInfo: true, fetchRoomInfoOnConnect: false, ...(process.env.SIGN_API_KEY ? { signApiKey: process.env.SIGN_API_KEY } : {}) });
    const who = d => { const u = d?.user || {}; return String(u.nickname || u.uniqueId || u.displayId || '?'); };
    tt.on(WebcastEvent.CHAT, d => { const text = String(d.content ?? d.comment ?? '').trim() || (d.emotes?.length ? '[naklejka]' : ''); if (text) send({ type: 'chat', user: who(d), text }); });
    tt.on(WebcastEvent.MEMBER, d => send({ type: 'join', user: who(d) }));
    tt.on(WebcastEvent.ROOM_USER, d => { const n = Number(d.viewerCount ?? d.total ?? d.totalUser); if (Number.isFinite(n)) { viewers = n; send({ type: 'viewers', count: n }); } });
    tt.on(WebcastEvent.LIKE, d => send({ type: 'like', user: who(d), count: Number(d.count ?? d.likeCount) || 1 }));
    tt.on(WebcastEvent.GIFT, d => {
      const g = d.gift || d.giftDetails || {}, giftType = Number(g.type ?? g.giftType ?? d.giftType);
      if (giftType === 1 && !Number(d.repeatEnd)) return; // seria w trakcie – liczymy na końcu
      const name = g.name || g.giftName || d.extendedGiftInfo?.name || d.giftName || ('gift ' + d.giftId);
      const rose = Number(d.giftId) === ROSE_ID || /rose|róż/i.test(name);
      send({ type: 'gift', user: who(d), gift: rose ? 'Rose' : name, count: Number(d.repeatCount) || Number(d.comboCount) || 1 });
    });
    tt.on(WebcastEvent.STREAM_END, () => { connected = false; roomId = (process.env.TIKTOK_ROOM_ID || '').trim(); viewers = null; send({ type: 'viewers', count: null }); send({ type: 'status', connected }); later(30000); });
    tt.on('disconnected', () => { connected = false; send({ type: 'status', connected }); later(15000); });
    await tt.connect(roomId || undefined);
    connected = true; lastErr = ''; send({ type: 'status', connected, user: TIKTOK_USER });
    console.log('Połączono z live', TIKTOK_USER);
  } catch (e) {
    connected = false; lastErr = plErr(String(e && e.message || e));
    send({ type: 'status', connected, user: TIKTOK_USER, err: lastErr });
    console.log('Brak live / błąd:', lastErr, '|', String(e && e.message || e).slice(0, 300), '– ponawiam za 20 s');
    later(20000);
  } finally { busy = false; if (wantNow) { wantNow = false; later(300); } }
}

server.listen(PORT, () => { console.log('Serwer na porcie', PORT); connectTikTok(); });
