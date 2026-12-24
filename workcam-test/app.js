'use strict';
const $ = id => document.getElementById(id), LS = localStorage;
let db, stream, step = LS.step || '', items = [], pick = new Set(), shots = 0, busy = false, failed = false, sending = false, turn = 0;

// ---- 사진 보관(IndexedDB): p = 큰 사진, m = 이름·시각·작은 그림·상태. 목록은 m 만 읽는다.
const wait = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const within = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(Error('timeout')), ms))]);
function open() {
  return new Promise((ok, no) => { const r = indexedDB.open('workcam', 2);
    // 옛 저장소는 공개 전 시험판(1)만 지운다. 2부터는 손님 사진이 들어 있으니 판을 올려도 지우지 않는다.
    r.onupgradeneeded = e => { if (e.oldVersion >= 2) return; for (const n of [...r.result.objectStoreNames]) r.result.deleteObjectStore(n); r.result.createObjectStore('p', { keyPath: 'id' }); r.result.createObjectStore('m', { keyPath: 'id', autoIncrement: true }); };
    r.onsuccess = () => { const d = r.result; d.onclose = () => { db = null; }; d.onversionchange = () => { d.close(); db = null; }; ok(d); };
    r.onerror = () => no(r.error); r.onblocked = () => no(Error('blocked')); });
}
// strict = 디스크에 다 쓴 뒤에 끝났다고 알린다. 폰이 연결을 끊었으면 한 번 다시 연다.
async function tx(mode) {
  const go = () => db.transaction(['p', 'm'], mode, { durability: 'strict' });
  if (!db) db = await open();
  try { return go(); } catch { db = await open(); return go(); }
}
const ended = t => { const p = new Promise((ok, no) => { t.oncomplete = ok; t.onabort = t.onerror = () => no(t.error || Error('abort')); }); p.catch(() => { }); return p; };
const big = async id => { const r = await wait((await tx('readonly')).objectStore('p').get(id)); if (!r) throw Error('missing'); return r.data; };
async function putMeta(rs) { const t = await tx('readwrite'), e = ended(t); for (const r of rs) t.objectStore('m').put(r); await e; }
// 넣은 뒤 다시 꺼내 크기가 같고 그림으로 열리는지까지 본다. 이 확인을 지나야 ok = 「저장 확인됨」이다.
async function keep(rec, data) {
  const t = await tx('readwrite'), e = ended(t), id = await wait(t.objectStore('m').add({ ...rec, ok: false }));
  t.objectStore('p').add({ id, data }); await e;
  const back = await big(id); if (back.byteLength !== data.byteLength) throw Error('readback');
  (await createImageBitmap(new Blob([back], { type: 'image/jpeg' }))).close();
  const r = { ...rec, id, ok: true }; await putMeta([r]); return r;
}
// 화면 목록은 번호로만 합친다: 같은 번호는 하나, 지운 번호는 되살아나지 않고, 저장소를 다시 읽어도 방금 찍은 것을 덮지 않는다.
const gone = new Set();
function join(r) {
  if (gone.has(r.id)) return; const o = items.find(x => x.id === r.id);
  if (o) { o.ok = o.ok || r.ok; o.out = Math.max(o.out, r.out); } else { items.push(r); items.sort((a, b) => a.id - b.id); }
}
// 한 장씩 읽는다. 한 장이 안 읽혀도 나머지는 보여 준다.
async function load() {
  const ids = await wait((await tx('readonly')).objectStore('m').getAllKeys()), got = []; let bad = 0;
  for (const id of ids) { try { const r = await wait((await tx('readonly')).objectStore('m').get(id)); if (r) got.push(r); } catch { bad++; } }
  got.forEach(join); face(); if (!$('list').hidden) grid(); return bad;
}
const urls = new Map();
const url = r => { if (!urls.has(r.id)) urls.set(r.id, URL.createObjectURL(new Blob([r.th], { type: 'image/jpeg' }))); return urls.get(r.id); };

// ---- 이름 없는 횟수만 셈. 주소에 ?t 가 있으면(우리 시험) 세지 않는다.
const TEST = /[?&]t\b/.test(location.search) || location.hostname === '127.0.0.1' || location.hostname === 'localhost';
const count = k => { if (!TEST) fetch('https://abacus.jasoncameron.dev/hit/nyan-workcam-2026/' + k, { mode: 'no-cors', keepalive: true }).catch(() => { }); };
const once = k => { if (!LS['c_' + k]) { LS['c_' + k] = 1; count(k); } };

// ---- 새길 글
const p2 = n => String(n).padStart(2, '0');
const when = d => `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 ${p2(d.getHours())}:${p2(d.getMinutes())}`;
const lines = d => [when(d), $('place').value.trim(), [step, $('work').value.trim()].filter(Boolean).join(' · ')];
function stamp(x, w, h, d) {
  const m = Math.min(w, h), f = m * .042, g = m * .03, L = lines(d), font = (b, s) => `${b} ${s}px "Apple SD Gothic Neo","Malgun Gothic","Noto Sans KR",sans-serif`;
  const rows = []; x.textBaseline = 'top';
  L.forEach((t, i) => { if (!t) return; const s = i ? f : f * 1.25; x.font = font(i ? 600 : 800, s); let cur = '';
    for (const ch of t) { if (cur && x.measureText(cur + ch).width > w - g * 4) { rows.push([cur, s, i]); cur = ''; } cur += ch; } rows.push([cur, s, i]); });
  const W = Math.max(...rows.map(([t, s, i]) => { x.font = font(i ? 600 : 800, s); return x.measureText(t).width; })) + g * 2;
  const H = rows.reduce((a, [, s]) => a + s * 1.35, 0) + g; let y = h - g - H;
  x.fillStyle = 'rgba(20,24,27,.72)'; x.fillRect(g, y, W, H); x.fillStyle = '#ffc400'; x.fillRect(g, y, g * .28, H); y += g * .6;
  for (const [t, s, i] of rows) { x.font = font(i ? 600 : 800, s); x.fillStyle = '#fff'; x.fillText(t, g * 2, y); y += s * 1.35; }
}

// ---- 카메라
async function start(again) {
  stop(); const my = ++turn;
  $('msg').textContent = ''; if (!busy && !(again === true && failed)) { failed = false; stat(''); }
  if (!navigator.mediaDevices?.getUserMedia) return $('native').click();
  let s;
  try {
    s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1920 } } });
  } catch (e) {
    if (my !== turn) return;
    $('msg').textContent = e.name === 'NotAllowedError' ? '카메라 권한이 꺼져 있습니다. 브라우저 주소창 옆 설정에서 카메라를 「허용」으로 바꾼 뒤 다시 눌러 주세요.'
      : e.name === 'NotFoundError' ? '이 기기에서 카메라를 찾지 못했습니다. 폰에서 열어 주세요.' : '카메라를 켜지 못했습니다. 다른 앱이 카메라를 쓰고 있으면 끄고 다시 눌러 주세요.';
    history.replaceState({ s: 'home' }, ''); return show('home');
  }
  if (my !== turn) return s.getTracks().forEach(t => t.stop());
  stream = s; if (history.state?.s !== 'cam') history.pushState({ s: 'cam' }, '');
  const tr = stream.getVideoTracks()[0]; tr.onended = () => { if (!$('cam').hidden) stat('카메라가 멈췄습니다. 「장소·내용 바꾸기」를 누른 뒤 다시 켜 주세요.', true); };
  $('torch').hidden = !tr.getCapabilities?.().torch; $('torch').className = ''; $('torch').textContent = '불 켜기';
  $('v').srcObject = stream; show('cam'); await $('v').play().catch(() => { }); once('cam'); tick();
}
function stop() { stream?.getTracks().forEach(t => { t.onended = null; t.stop(); }); stream = null; $('v').srcObject = null; }
function tick() {
  if ($('cam').hidden || !stream) return;
  const v = $('v'), c = $('ov');
  if (v.videoWidth) { const k = Math.min(1, 1080 / Math.min(v.videoWidth, v.videoHeight)); c.width = v.videoWidth * k; c.height = v.videoHeight * k; stamp(c.getContext('2d'), c.width, c.height, new Date()); }
  clearTimeout(tick.t); tick.t = setTimeout(tick, 1000);
}
const stat = (t, bad) => { $('stat').textContent = t; $('stat').className = bad ? 'bad' : ''; };
const jpeg = (c, q) => new Promise((ok, no) => c.toBlob(b => b ? b.arrayBuffer().then(ok, no) : no(Error('jpeg')), 'image/jpeg', q));
async function take(src, w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'), d = new Date();
  x.drawImage(src, 0, 0, w, h); stamp(x, w, h, d);
  const L = lines(d), name = [`${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`, L[1], step].filter(Boolean).join('_').replace(/[\\/:*?"<>|]/g, ' ');
  const s = document.createElement('canvas'), k = Math.min(1, 400 / Math.max(w, h)); s.width = Math.round(w * k); s.height = Math.round(h * k); s.getContext('2d').drawImage(c, 0, 0, s.width, s.height);
  const data = await jpeg(c, .92), th = await jpeg(s, .8), saving = keep({ at: d.getTime(), name, th, out: 0 }, data);
  try { const r = await within(saving, 6000); join(r); }
  catch (e) { saving.then(load, load).catch(() => { }); throw e; } // 늦게라도 들어갔으면 목록에는 보인다
  shots++; once('shot'); if (items.length >= 5) once('five'); face(); if (!$('list').hidden) grid();
}
const why = e => /Quota/i.test(e?.name || '') ? '저장 공간이 모자라 저장하지 못했습니다. 찍은 사진을 꺼낸 뒤 지워 주세요.' : '저장됐는지 확인하지 못했습니다. 이 사진은 다시 찍어 주세요.';
$('shot').onclick = async () => {
  const v = $('v'); if (busy) return; if (!v.videoWidth) return stat('카메라가 준비되는 중입니다.');
  busy = true; failed = false; $('shot').disabled = true; stat('저장하는 중…'); $('flash').className = ''; void $('flash').offsetWidth; $('flash').className = 'on'; navigator.vibrate?.(30);
  try { await take(v, v.videoWidth, v.videoHeight); stat(`저장 확인됨 · 이번에 ${shots}장\n브라우저 안에만 있음 · 갤러리 아님`); } catch (e) { console.error(e); failed = true; stat(why(e), true); }
  busy = false; $('shot').disabled = false;
};
// 카메라를 직접 못 켜는 브라우저용. 예전 사진에 지금 시각을 새기지 않도록 찍은 때를 본다.
async function shotAt(f) {
  const t = new TextDecoder('latin1').decode(await f.slice(0, 262144).arrayBuffer()), at = [...t.matchAll(/(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/g)].map(m => +new Date(m[1], m[2] - 1, m[3], m[4], m[5], m[6]));
  return Math.min(f.lastModified || Date.now(), ...at.filter(n => n > 0));
}
$('native').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return; $('msg').textContent = '';
  try {
    const at = await shotAt(f); if (Math.abs(Date.now() - at) > 10 * 60e3) return $('msg').textContent = `방금 찍은 사진만 쓸 수 있습니다. 고른 사진은 ${when(new Date(at))}에 찍은 것으로 보입니다.`;
    const b = await createImageBitmap(f), k = Math.min(1, 2560 / Math.max(b.width, b.height)); await take(b, Math.round(b.width * k), Math.round(b.height * k)); b.close(); list();
  } catch (er) { console.error(er); $('msg').textContent = why(er); }
};
$('torch').onclick = async () => { const on = !$('torch').classList.contains('on'); try { await stream.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: on }] }); $('torch').className = on ? 'on' : ''; $('torch').textContent = on ? '불 끄기' : '불 켜기'; } catch { $('torch').hidden = true; } };
function steps() { for (const b of $('steps').children) { b.className = b.dataset.s === step ? 'on' : ''; b.setAttribute('aria-pressed', b.dataset.s === step); } }
$('steps').onclick = e => { const b = e.target.closest('button'); if (!b) return; step = LS.step = b.dataset.s; steps(); tick(); };

// ---- 화면
function show(id) { for (const s of ['home', 'cam', 'list']) $(s).hidden = s !== id; if (id !== 'cam') { turn++; stop(); } if (id === 'home') face(); scrollTo(0, 0); }
function face() {
  const n = items.length, last = items[n - 1]; $('toList').hidden = !n; $('toList').textContent = `찍은 사진 ${n}장 보기`;
  $('thumb').style.backgroundImage = last ? `url(${url(last)})` : ''; $('thumb').disabled = $('get').disabled = !n;
  const no = items.filter(r => !r.out).length; $('get').textContent = no ? `사진 꺼내기 ${no}장` : '사진 꺼내기';
}
function list() { pick.clear(); note(''); history.pushState({ s: 'list' }, ''); show('list'); grid(); }
const note = (t, bad) => { $('lmsg').textContent = t; $('lmsg').className = 'msg pad' + (bad ? '' : ' info'); };
const badge = r => !r.ok && !r.out ? '저장 확인 못 함' : ['아직 안 꺼냄', '내려받기 요청함 · 확인 필요', '보냄'][r.out];
function grid() {
  $('grid').replaceChildren(...items.slice().reverse().map(r => {
    const b = document.createElement('button'), i = document.createElement('img'); b.className = 'p' + (pick.has(r.id) ? ' on' : ''); i.src = url(r); i.alt = r.name; i.loading = 'lazy'; b.append(i);
    b.setAttribute('aria-pressed', pick.has(r.id)); const s = document.createElement('i'); s.textContent = badge(r); b.append(s);
    b.onclick = () => { if (pick.has(r.id)) { pick.delete(r.id); ready.delete(r.id); } else { pick.add(r.id); if (pick.size <= MAX) prep(r); } b.classList.toggle('on'); b.setAttribute('aria-pressed', pick.has(r.id)); acts(); }; return b;
  })); acts();
}
function acts() {
  const n = pick.size; $('lt').textContent = n ? `${n}장 골랐습니다` : `찍은 사진 ${items.length}장`; $('all').textContent = n && n === items.length ? '모두 풀기' : '모두 고르기'; $('all').disabled = !items.length;
  for (const b of ['share', 'save', 'del']) $(b).disabled = !n || sending;
}
const chosen = () => items.filter(r => pick.has(r.id));
// 고를 때 미리 읽어 둔다(누른 뒤 오래 읽으면 폰이 「보내기」 창을 막는다). 고른 것만 들고 있는다.
const ready = new Map(), MAX = 10; // 큰 사진을 한꺼번에 들고 있는 것은 10장까지
const prep = r => { if (!ready.has(r.id)) ready.set(r.id, big(r.id).then(d => ({ r, d }), () => { ready.delete(r.id); return { r }; })); return ready.get(r.id); };
async function files(rs) {
  const got = await Promise.all(rs.map(prep)), ok = got.filter(g => g.d), seen = {};
  return { rs: ok.map(g => g.r), miss: got.length - ok.length, fs: ok.map(({ r, d }) => { const k = seen[r.name] = (seen[r.name] || 0) + 1; return new File([d], r.name + (k > 1 ? `_${k}` : '') + '.jpg', { type: 'image/jpeg' }); }) };
}
const missed = n => n ? ` ${n}장은 읽지 못했습니다. 인터넷 기록을 지우지 말고 다시 열어 주세요.` : '';
async function out(rs, how) { const up = rs.map(r => ({ ...r, out: Math.max(r.out, how) })); try { await putMeta(up); rs.forEach(r => { r.out = Math.max(r.out, how); }); } catch (e) { console.error(e); } pick.clear(); ready.clear(); grid(); face(); }
$('share').onclick = async () => {
  note(''); if (pick.size > MAX) return note(`한 번에 ${MAX}장까지 보낼 수 있습니다. 지금 ${pick.size}장을 골랐습니다. 줄이거나 「폰에 저장」을 눌러 주세요.`);
  const { rs, fs, miss } = await files(chosen()); if (!fs.length) return note(missed(miss).trim(), true);
  if (!navigator.canShare?.({ files: fs })) return note('이 브라우저에서는 바로 보낼 수 없습니다. 「폰에 저장」을 누른 뒤 보내 주세요.', true);
  try { await navigator.share({ files: fs }); once('out'); await out(rs, 2); if (miss) note(missed(miss).trim(), true); }
  catch (e) { if (e.name === 'NotAllowedError') note('사진을 다 읽었습니다. 「보내기」를 한 번 더 눌러 주세요.'); else if (e.name !== 'AbortError') note('한 번에 보내지 못했습니다. 10장 이하로 골라 다시 눌러 주세요.', true); }
};
$('save').onclick = async () => {
  $('save').disabled = true; const all = chosen(), rs = [], seen = {}; ready.clear(); sending = true; acts();
  for (const r of all) { // 한 장씩 읽어 내보낸다
    let d; try { d = await big(r.id); } catch { continue; }
    const k = seen[r.name] = (seen[r.name] || 0) + 1, a = document.createElement('a'), u = URL.createObjectURL(new Blob([d], { type: 'image/jpeg' })); d = null;
    a.href = u; a.download = r.name + (k > 1 ? `_${k}` : '') + '.jpg'; a.click(); rs.push(r); note(`${rs.length} / ${all.length}장 내려받는 중…`); setTimeout(() => URL.revokeObjectURL(u), 20000); await new Promise(z => setTimeout(z, 400));
  }
  const n = rs.length, miss = all.length - n; sending = false; if (n) once('out'); await out(rs, 1);
  note((n ? `${n}장 내려받기를 요청했습니다. 끝났는지는 이 화면에서 알 수 없으니 ` + (/Android/.test(navigator.userAgent) ? '갤러리나 「내 파일」의 Download 폴더에서' : '브라우저의 내려받은 파일에서') + ' 사진이 열리는지 확인해 주세요. 브라우저가 허용을 물으면 「허용」을 눌러 주세요.' : '') + missed(miss), !!miss);
};
$('del').onclick = () => {
  const rs = chosen(), no = rs.filter(r => !r.out).length, un = rs.filter(r => r.out === 1).length;
  $('dq').textContent = `${rs.length}장을 지웁니다. 되돌릴 수 없습니다.` + (no ? ` ${no}장은 아직 꺼내지 않은 사진입니다.` : '') + (un ? ` ${un}장은 내려받기가 끝났는지 알 수 없습니다. 갤러리에서 사진이 열리는지 먼저 확인해 주세요.` : ''); $('dlg').showModal();
};
$('dn').onclick = () => $('dlg').close();
$('dy').onclick = async () => {
  $('dlg').close(); const ids = [...pick]; if (sending) return; ids.forEach(id => gone.add(id));
  try { const t = await tx('readwrite'), e = ended(t); for (const id of ids) { t.objectStore('m').delete(id); t.objectStore('p').delete(id); } await e; }
  catch (e) { console.error(e); ids.forEach(id => gone.delete(id)); return note('지우지 못했습니다. 다시 눌러 주세요.', true); }
  for (const id of ids) { URL.revokeObjectURL(urls.get(id)); urls.delete(id); } items = items.filter(r => !ids.includes(r.id)); pick.clear(); ready.clear(); grid(); face();
};
$('all').onclick = () => { if (pick.size === items.length) pick.clear(); else items.forEach(r => { pick.add(r.id); if (items.length <= MAX) prep(r); }); grid(); };
// 폰 뒤로가기 = 앞 화면. 화면 안의 「뒤로」도 같은 길을 쓴다.
$('lback').onclick = $('back').onclick = () => history.back();
$('thumb').onclick = $('get').onclick = $('toList').onclick = list; $('open').onclick = start;
addEventListener('popstate', e => { if ($('dlg').open) $('dlg').close(); const s = e.state?.s || 'home'; if (s === 'cam') start(); else { show(s); if (s === 'list') { pick.clear(); note(''); grid(); } } });
document.addEventListener('visibilitychange', () => { if ($('cam').hidden) return; if (document.hidden) stop(); else start(true); });
for (const k of ['place', 'work']) { $(k).value = LS[k] || ''; $(k).oninput = () => { LS[k] = $(k).value; }; }

(async () => {
  history.replaceState({ s: 'home' }, ''); steps(); once('visit');
  if (/KAKAOTALK/i.test(navigator.userAgent)) { $('inapp').hidden = false; $('ext').href = 'kakaotalk://web/openExternal?url=' + encodeURIComponent(location.href); }
  const day = new Date().toDateString(), first = +(LS.first || (LS.first = Date.now()));
  if (LS.day && LS.day !== day) { once('return'); if (Date.now() - first <= 7 * 864e5) once('return7'); } LS.day = day;
  await boot(); navigator.storage?.persist?.().then(ok => { $('keepno').hidden = ok; }, () => { });
})();
async function boot() {
  $('again').hidden = true; $('msg').textContent = '';
  try {
    const bad = await within(load(), 8000); $('open').disabled = false;
    if (bad) { $('msg').textContent = `사진 ${bad}장을 읽지 못했습니다. 아직 남아 있을 수 있으니 인터넷 기록을 지우지 마세요.`; $('again').hidden = false; }
  } catch (e) {
    console.error(e); $('open').disabled = true; $('again').hidden = false;
    $('msg').textContent = '사진 보관함을 열지 못했습니다. 전에 찍은 사진이 남아 있을 수 있으니 인터넷 기록을 지우지 마세요. 사생활 보호 모드라면 일반 창에서 열어 주세요.';
  }
}
$('again').onclick = boot;
