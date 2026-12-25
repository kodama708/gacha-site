// ガチャ帳 — 動きのファイル
// 記録と写真は、このスマホの中（IndexedDB）に置く。鍵があれば、非公開の gacha-data に自動で控えを送る。
//   records.json … 記録の控え（このアプリが書く）
//   photos/<id>.jpg … 写真の控え（このアプリが書く。1枚1ファイル）
//   lineups.json … ガチャのラインナップ（gacha-data の自動プログラムと Claude が書き、このアプリは読むだけ）
{
const $ = i => document.getElementById(i);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const COL = ['#f8cfd4', '#cfe6ea', '#fbe3a8', '#d5e8c8', '#e2d6ee'], hs = s => [...s].reduce((a, c) => (a * 31 + c.codePointAt(0)) >>> 0, 7);

// ---------- スマホの中の保存場所 ----------
const dbP = new Promise((ok, ng) => { const r = indexedDB.open('gacha', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('photos'); };
  r.onsuccess = () => ok(r.result); r.onerror = () => ng(r.error); });
const get = async (st, k) => { const q = (await dbP).transaction(st).objectStore(st).get(k); return new Promise((ok, ng) => { q.onsuccess = () => ok(q.result); q.onerror = () => ng(q.error); }); };
const keys = async st => { const q = (await dbP).transaction(st).objectStore(st).getAllKeys(); return new Promise((ok, ng) => { q.onsuccess = () => ok(q.result); q.onerror = () => ng(q.error); }); };
// ops：[場所, 名前, 値]。値が undefined なら消す。まとめて全部できるか、全部やめるか
const put = async ops => { const t = (await dbP).transaction(['kv', 'photos'], 'readwrite'); ops.forEach(([st, k, v]) => v === undefined ? t.objectStore(st).delete(k) : t.objectStore(st).put(v, k));
  return new Promise((ok, ng) => { t.oncomplete = ok; t.onerror = t.onabort = () => ng(t.error); }); };

// 記録：spins（id・d 日付・s ガチャ・p 金額・n 当たったもの・f 写真のid・u 直した時刻）、tot 全◯種、sheets 台紙の写真、look ページの柄（c 色・k 柄・b 背表紙の色）、info ラインナップを探す手がかり（jan バーコード・url 公式ページ・temp 名前がまだ）、want 欲しいもの♡（s ガチャ・n 名前・on 付けているか）、wish まわしたいリスト（id・s ガチャ・p 金額・memo・f 写真・u）、del 消した記録
// 控えの管理：rev 今の版、done 控え済みの版、sha 控えの目印、up 送り終えた写真、at 最後に控えた時刻
let S = { spins: [], tot: {}, sheets: {}, look: {}, want: {}, info: {}, wish: [], del: {}, rev: 0, done: 0, sha: null, up: {}, at: 0 };
let cfg = { repo: 'kodama708/gacha-data', token: '' }, lines = {}, tried = {}, view = 'log', F = null, W = null, peta = null;
const keep = () => ['kv', 'state', S];
const photoIds = (o = S) => new Set([...o.spins.map(x => x.f), ...Object.values(o.sheets).map(x => x.f), ...o.wish.map(x => x.f)].filter(Boolean));

// ---------- 写真 ----------
const cache = new Map();
async function photo(id){ if (cache.has(id)) return cache.get(id); const v = await get('photos', id); if (v){ if (cache.size > 150) cache.delete(cache.keys().next().value); cache.set(id, v); } return v; }
const io = new IntersectionObserver(es => es.forEach(async e => { if (!e.isIntersecting) return; io.unobserve(e.target); const v = await photo(e.target.dataset.ph); if (v) e.target.src = v; }), { rootMargin: '300px' });
const fill = () => document.querySelectorAll('img[data-ph]:not([src])').forEach(i => io.observe(i));
const img = (f, alt, cls = '') => f.startsWith('data:') ? `<img class="${cls}" src="${esc(f)}" alt="${esc(alt)}">` : `<img class="${cls}" data-ph="${esc(f)}" alt="${esc(alt)}">`;
const shrink = async (file, max, sq) => { const u = URL.createObjectURL(file); try { const im = new Image(); im.src = u; await im.decode();
  const W = im.naturalWidth, H = im.naturalHeight, n = Math.min(W, H), w = sq ? n : W, h = sq ? n : H, k = Math.min(1, max / Math.max(w, h)), c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d').drawImage(im, (W - w) / 2, (H - h) / 2, w, h, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', .8); } finally { URL.revokeObjectURL(u); } };
// 台紙のバーコードを読む（小さくする前の写真で）。読めなければ ''
let zx; const loadZx = () => zx ||= new Promise((ok, ng) => { const s = document.createElement('script'); s.src = 'lib/zxing-reader.js'; s.onload = () => { ZXingWASM.prepareZXingModule({ overrides: { locateFile: (p, d) => p.endsWith('.wasm') ? new URL('lib/' + p, location.href).href : d + p } }); ok(ZXingWASM); }; s.onerror = () => { zx = null; ng(new Error()); }; document.head.append(s); });
// low：下の4割だけ（バーコードは台紙の下のほうにある）。白黒にしてコントラストを上げると、よく読める
async function readJan(file){ const u = URL.createObjectURL(file), end = Date.now() + 9000; try { const Z = await loadZx(), im = new Image(); im.src = u; await im.decode(); const W = im.naturalWidth, H = im.naturalHeight;
    for (const [low, max, q] of [[1, 1600, 1.8], [1, 2300, 1.8], [0, 1300, 1.8], [0, 2000, 1.8], [1, 1900, 1.4], [0, 2600, 1], [1, 2600, 1.4], [0, 1500, 1.4], [1, 3200, 1.8], [0, 3600, 1.4]]){ if (Date.now() > end) break;
      const y0 = low ? H * .6 : 0, h = H - y0, k = max / Math.max(W, H), c = document.createElement('canvas'); c.width = Math.round(W * k); c.height = Math.round(h * k); const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(im, 0, y0, W, h, 0, 0, c.width, c.height);
      const D = x.getImageData(0, 0, c.width, c.height), p = D.data; c.width = 0; for (let i = 0; i < p.length; i += 4) p[i] = p[i + 1] = p[i + 2] = (p[i] * .3 + p[i + 1] * .59 + p[i + 2] * .11 - 128) * q + 128;
      for (const r of await Z.readBarcodes(D, { formats: ['EAN13'], tryHarder: true, maxNumberOfSymbols: 4 })) if (/^4[59]\d{11}$/.test(r.text)) return r.text; } } catch (e){ console.warn('barcode', e); } finally { URL.revokeObjectURL(u); } return ''; }
const badPic = 'この写真は読み込めませんでした。別の写真で試してください。';

// ---------- 計算と表示の部品 ----------
const yen = n => (+n || 0).toLocaleString('ja-JP') + '円', sum = a => a.reduce((t, x) => t + (+x.p || 0), 0);
const day = d => { const [y, m, n] = d.split('-').map(Number); return `${m}月${n}日（${'日月火水木金土'[new Date(y, m - 1, n).getDay()]}）`; };
const today = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(x => String(x).padStart(2, '0')).join('-'); };
const sorted = () => S.spins.slice().sort((a, b) => b.d.localeCompare(a.d) || b.id.localeCompare(a.id));
const spun = () => [...new Set(sorted().map(x => x.s))];
const names = () => [...new Set([...spun(), ...Object.keys(lines)])];
const totOf = s => S.tot[s]?.n || 0;
const sticker = (n, f, o = {}) => { const h = hs(n), t = o.tag || 'span'; return `<${t} class="st ${f ? '' : 'rd'} ${o.cls || ''}" style="--r:${h % 9 - 4}deg;--c:${COL[h % 5]}" ${o.at || ''}>${f ? img(f, n) : `<span class="t">${esc(n || '？')}</span>`}${o.love ? HEART : ''}${o.dup > 1 ? `<span class="dup">×${o.dup}</span>` : ''}</${t}>`; };
// 当たったものの名前：ラインナップの中に、書き方だけが違う名前（ネコ／ねこ）が1つあれば、その名前とみなす。記録そのものは書き換えない
// near：ひらがな・カタカナ、大文字・小文字、全角・半角、空白の違いだけをそろえる。記号は残す（♂と♀、★と☆などを、別のものとして数えるため）
const near = s => s.normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 96)).replace(/\s/g, '');
const canon = (s, n) => { const L = lines[s]?.items || []; if (L.includes(n)) return n; const c = L.filter(x => same(x, n)), d = c.length > 1 ? c.filter(x => near(x) === near(n)) : c; return d.length === 1 ? d[0] : n; };
const items = s => { const m = new Map(), has = new Set(lines[s]?.items); for (const x of sorted().filter(x => x.s === s).reverse()){ const n = canon(s, x.n), k = has.has(n) ? '=' + n : near(n), o = m.get(k) || { n, l: [], f: '' }; o.l.push(x); if (x.f) o.f = x.f; m.set(k, o); }
  const L = lines[s]?.items || [], p = n => L.includes(n) ? L.indexOf(n) : 99; return [...m.values()].sort((a, b) => p(a.n) - p(b.n)); };
const none = '<div class="sheet"><h2>まだ何も貼られていません</h2><p class="sub">「回した！」から、最初の1枚を貼れます。</p></div>';
let tt; const toast = t => { $('toast').textContent = t; $('toast').hidden = false; clearTimeout(tt); tt = setTimeout(() => { $('toast').hidden = true; }, 2200); };
const pop = h => { $('dlg').innerHTML = h + '<button class="c">とじる</button>'; $('dlg').showModal(); $('dlg').focus(); fill(); };

// ---------- 3つの面 ----------
const iosTab = /iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone;
// きろく：年 → 月 でまとめて、押すと開く。最初は、いちばん新しい月だけ開いておく。開け閉めは、アプリを閉じるまで覚えておく
const opened = new Map();
function log(){ const Y = new Map(), last = sorted()[0]?.d || '';
  sorted().forEach(x => { const y = x.d.slice(0, 4), m = x.d.slice(0, 7); if (!Y.has(y)) Y.set(y, new Map()); const M = Y.get(y); if (!M.has(m)) M.set(m, []); M.get(m).push(x); });
  const isOpen = k => opened.get(k) ?? last.startsWith(k), head = (t, l) => `<summary><b>${t}</b><span>${l.length}回・${yen(sum(l))}</span></summary>`;
  const days = l => { const g = {}; l.forEach(x => (g[x.d] = g[x.d] || []).push(x)); return Object.keys(g).map(d => `<p class="day">${day(d)}</p>${g[d].map(x => `<button class="row" data-id="${esc(x.id)}">${sticker(x.n, x.f)}<span><b>${esc(x.n)}</b><span class="g">${esc(x.s)}</span></span><span class="y">${yen(x.p)}</span></button>`).join('')}`).join(''); };
  $('v-log').innerHTML = (iosTab ? '<p class="tip">先に、Safari の共有ボタンから「ホーム画面に追加」をして、ホーム画面のアイコンから使ってください。ここで書いた記録は、アイコンのほうには出ません。</p>' : '')
   + ([...Y].map(([y, M]) => `<details class="yr" data-k="${y}"${isOpen(y) ? ' open' : ''}>${head(y + '年', [...M.values()].flat())}${[...M].map(([m, l]) => `<details class="sheet mo" data-k="${m}"${isOpen(m) ? ' open' : ''}>${head(+m.slice(5) + '月', l)}${days(l)}</details>`).join('')}</details>`).join('') || none); }
$('v-log').addEventListener('toggle', e => { const k = e.target.dataset?.k; if (k){ opened.set(k, e.target.open); fill(); } }, true);
// ずかん：表紙（台紙の写真と名前だけ）の一覧。押すと、そのガチャのページ（open）が開く
// tab：have あつめた／want まわしたい。want は、リスト（wish）と、ラインナップだけ入れてまだ回していないガチャ
let open = null, wopen = null, tab = 'have', shelfY = 0, just = null; // just：いま貼ったばかりの記録（ガチャと日付）
const unspun = () => { const h = new Set([...spun(), ...S.wish.map(w => w.s)]); return Object.keys(lines).filter(s => !h.has(s)); };
// 欲しいもの♡：まだ出ていないものの丸を押すと付く。名前の書き方の小さな違いは気にしない
const HEART = '<svg class="ht" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21C5 15.500 2.500 12 2.500 8.300 2.500 5.400 4.700 3.200 7.500 3.200c1.800 0 3.500 1 4.500 2.600 1-1.600 2.700-2.600 4.500-2.600 2.800 0 5 2.200 5 5.100 0 3.700-2.500 7.200-9.500 12.700z"/></svg>';
const key = s => plain(s) || s, same = (a, b) => key(a) === key(b), wk = (s, n) => key(s) + '|' + key(n), wanted = (s, n) => !!S.want[wk(s, n)]?.on;
const wants = s => Object.values(S.want).filter(x => x.on && same(x.s, s)).map(x => x.n);
const setWant = (S, s, n, on) => { S.want[wk(s, n)] = { s, n, on: on ? 1 : 0, u: Date.now() }; };
// 名前が変わったときは、♡と、柄・背表紙も引き継ぐ
const moveWants = (S, from, to) => { if (from !== to && S.look[from] && !S.look[to]) S.look[to] = { ...S.look[from], u: Date.now() }; if (!same(from, to)) for (const x of Object.values(S.want).filter(x => x.on && same(x.s, from))){ setWant(S, to, x.n, 1); setWant(S, from, x.n, 0); } };
const dot = (s, n) => n ? `<div class="cell"><button class="q nm${wanted(s, n) ? ' w' : ''}" data-ws="${esc(s)}" data-wn="${esc(n)}" aria-pressed="${wanted(s, n)}" aria-label="${esc(n)} 欲しい"><span>${esc(n)}</span>${HEART}</button></div>` : '<div class="cell"><div class="q">？</div></div>';
// まだ出ていないもの：ラインナップがあれば全部の名前、なければ「欲しいもの」に書いた名前と「？」
const missing = (s, a) => { const got = n => a.some(x => same(x.n, n)), L = lines[s]?.items; if (L) return L.filter(n => !a.some(x => x.n === n)); const w = wants(s).filter(n => !got(n)); return [...w, ...Array(Math.max(0, totOf(s) - a.length - w.length)).fill('')]; };
const wantTip = (s, m) => (m.some(n => n) && !m.some(n => n && wanted(s, n)) ? '<p class="sub tp">欲しいものの丸を押すと、♡が付きます。</p>' : '') + (lines[s] ? '' : `<button class="k lk" data-wadd="${esc(s)}">♡ 欲しいものを書く</button>`);
function addWant(s){ pop('<h2>欲しいもの</h2><form id="wa"><input class="i" id="wa-n" aria-label="欲しいものの名前" placeholder="名前"><button class="btn2 ok">♡ を付ける</button></form>');
  $('wa').onsubmit = async e => { e.preventDefault(); const n = $('wa-n').value.trim(); if (!n) return; try { await commit(S => setWant(S, s, n, 1)); $('dlg').close(); redraw(); if (items(s).some(x => same(x.n, n))) toast('それは、もう持っています'); } catch (x){ pop(`<p>${esc(x.message)}</p>`); } }; }
// ラインナップを自動で探す：手がかり（info）を控えに入れると、gacha-data のプログラムが1〜2分で lineups.json に足す
const tryKey = s => [s, S.info[s]?.jan || '', S.info[s]?.url || ''].join('|');
const waiting = () => cfg.token ? [...new Set([...S.wish, ...S.spins].map(x => x.s))].filter(s => !lines[s] && tried[s]?.key !== tryKey(s)) : [];
const seek = s => lines[s] || !cfg.token ? '' : `<p class="sub tp">${tried[s]?.key === tryKey(s) ? `ラインナップは入れられませんでした（${esc(tried[s].why)}）。` : 'ラインナップを公式ページで調べています。1〜2分かかります。'}<button class="k lk sk" data-seek="${esc(s)}">公式ページのアドレスを入れる</button></p>`;
const PAGE = /https:\/\/(gashapon\.jp\/products\/detail\.php\?jan_code=\d{13,16}|www\.takaratomy-arts\.co\.jp\/items\/item\.html\?n=Y\d{5,8})/;
function askPage(s){ pop('<h2>公式ページのアドレス</h2><p class="sub">ガシャポンかタカラトミーアーツの、商品のページを開いて、アドレスを貼ってください。</p><form id="ap"><input class="i" id="ap-u" type="url" aria-label="公式ページのアドレス" placeholder="https://"><p class="err" id="ap-e" role="alert"></p><button class="btn2 ok">これで調べる</button></form>');
  $('ap').onsubmit = async e => { e.preventDefault(); const m = $('ap-u').value.trim().match(PAGE); if (!m){ $('ap-e').textContent = 'ガシャポンかタカラトミーアーツの、商品のページではないようです。'; return; }
    try { await commit(S => { S.info[s] = { ...S.info[s], url: m[0], u: Date.now() }; }); $('dlg').close(); redraw(); } catch (x){ $('ap-e').textContent = x.message; } }; }
// ガチャの名前を、記録・リスト・台紙・柄・♡ ごとまとめて変える
function rename(S, from, to){ const u = Date.now(); for (const l of [S.spins, S.wish]) for (const x of l) if (x.s === from){ x.s = to; x.u = u; } for (const k of ['tot', 'sheets', 'look', 'info']) if (S[k][from] && !S[k][to]) S[k][to] = { ...S[k][from], u }; if (S.info[to]) delete S.info[to].temp; moveWants(S, from, to); }
// 名前なしで登録したガチャに、見つかった正式な名前を付ける
async function applyNames(){ const l = Object.values(lines).filter(x => x.was && x.was !== x.name && W?.s !== x.was && F?.s !== x.was && [...S.spins, ...S.wish].some(y => y.s === x.was)); if (!l.length) return;
  await commit(S => l.forEach(x => { rename(S, x.was, x.name); S.wish.forEach(w => { if (w.s === x.name && w.p === '' && x.price) w.p = x.price; }); })); if (l.some(x => x.was === open)) open = l.find(x => x.was === open).name; redraw(); }
// ページの柄：色と柄の名前は、style.css の .c-◯◯ と .k-◯◯ に合わせる
const LC = { cream: 'クリーム', pink: 'ピンク', sky: '水色', mint: 'ミント', lav: 'ラベンダー', navy: '紺' }, LK = { plain: '無地', dots: '水玉', check: 'チェック', stripe: 'ストライプ', star: '星空', grid: '方眼' };
const LB = { pink: ['ピンク', '#cb7b89'], red: ['赤', '#c2383f'], orange: ['オレンジ', '#e58a3a'], yellow: ['黄色', '#ecc043'], green: ['緑', '#5f9f68'], sky: ['水色', '#6fb3cf'], navy: ['紺', '#2f4373'], purple: ['紫', '#8d6fb8'], brown: ['茶色', '#8a5f42'], black: ['黒', '#3a3436'] };
const spine = b => `--sp:${(LB[b] || LB.pink)[1]}`;
const skin = (c, k) => `lk-on c-${LC[c] ? c : 'cream'} k-${LK[k] ? k : 'plain'}`, lookOf = s => skin(S.look[s]?.c, S.look[s]?.k);
function pickLook(s){ let { c = 'cream', k = 'plain', b: sp = 'pink' } = S.look[s] || {};
  pop(`<h2>柄と背表紙</h2><div id="lp"></div><p class="lh">色</p><div class="lg" id="lc"></div><p class="lh">柄</p><div class="lg" id="lk"></div><p class="lh">背表紙の色</p><div class="ls" id="lb"></div><button class="btn2 ok" id="lo">これにする</button>`);
  const draw = () => { $('lp').className = 'pv ' + skin(c, k); $('lp').style = spine(sp); $('lb').innerHTML = Object.keys(LB).map(x => `<button data-b="${x}" aria-pressed="${x === sp}" aria-label="${LB[x][0]}" style="${spine(x)}"></button>`).join(''); $('lp').innerHTML = `<b>${esc(s)}</b><span>こんなページになります</span>`;
    $('lc').innerHTML = Object.keys(LC).map(x => `<button data-c="${x}" aria-pressed="${x === c}"><i class="${skin(x, 'plain')}"></i>${LC[x]}</button>`).join(''); $('lk').innerHTML = Object.keys(LK).map(x => `<button data-k="${x}" aria-pressed="${x === k}"><i class="${skin(c, x)}"></i>${LK[x]}</button>`).join(''); };
  $('lc').onclick = e => { const b = e.target.closest('button'); if (b){ c = b.dataset.c; draw(); } }; $('lk').onclick = e => { const b = e.target.closest('button'); if (b){ k = b.dataset.k; draw(); } };
  $('lb').onclick = e => { const b = e.target.closest('button'); if (b){ sp = b.dataset.b; draw(); } };
  $('lo').onclick = async () => { try { await commit(S => { S.look[s] = { c, k, b: sp, u: Date.now() }; }); $('dlg').close(); redraw(); } catch (x){ pop(`<p>${esc(x.message)}</p>`); } }; draw(); }
// まだ出ていないものの数。全部で何種類か分からなければ null
const left = s => { const a = items(s), L = lines[s]?.items; return L?.length ? L.filter(n => !a.some(x => x.n === n)).length : totOf(s) ? Math.max(0, totOf(s) - a.length) : null; };
const cover = s => { const f = S.sheets[s]?.f || sorted().find(x => x.s === s && x.f)?.f, l = left(s); return `<button class="cv ${lookOf(s)}" style="${spine(S.look[s]?.b)}" data-open="${esc(s)}"><span class="ph" style="--c:${COL[hs(s) % 5]}">${f ? img(f, '') : ''}</span>${tab === 'have' && l != null ? `<span class="tag${l ? '' : ' all'}">${l ? `あと${l}種` : 'コンプ！'}</span>` : ''}<b>${esc(s)}</b></button>`; };
function covers(){ const q = plain($('bq')?.value || ''); const hit = s => plain(s).includes(q); $('shelf').innerHTML = (tab === 'have' ? spun().filter(hit).map(cover) : [...S.wish.slice().reverse().filter(w => hit(w.s)).map(w => `<button class="cv ${lookOf(w.s)}" style="${spine(S.look[w.s]?.b)}" data-w="${esc(w.id)}"><span class="ph" style="--c:${COL[hs(w.s) % 5]}">${w.f ? img(w.f, '') : ''}</span><b>${esc(w.s)}</b></button>`), ...unspun().filter(hit).map(cover)]).join('') || '<p class="sub">見つかりませんでした。</p>'; fill(); }
function wishPage(w){ const m = missing(w.s, []), url = lines[w.s]?.url;
  return `<div class="sheet ${lookOf(w.s)}"><div class="top"><h2>${esc(w.s)}</h2>${w.p === '' ? '' : `<span class="cnt">${yen(w.p)}</span>`}</div>${w.memo ? `<p class="wm">${esc(w.memo)}</p>` : ''}
  ${m.length ? `<div class="grid">${m.map(n => dot(w.s, n)).join('')}</div>` : ''}${wantTip(w.s, m)}${seek(w.s)}
  <div class="dai"><button class="k lk" data-wed>直す・消す</button><button class="k lk" data-look="${esc(w.s)}">柄と背表紙を変える</button>${/^https:\/\//.test(url || '') ? `<a class="k of" href="${esc(url)}" target="_blank" rel="noopener">公式ページを見る</a>` : ''}${w.f ? `<button class="dp" data-wph>${img(w.f, '写真')}</button>` : ''}</div></div>`; }
const adding = () => view === 'book' && tab === 'want' && !open && !wopen;
const fab = () => { $('new').hidden = ['form', 'wish', 'set'].includes(view); $('new').textContent = adding() ? '＋ まわしたい' : view === 'book' && just && open === just.s ? 'もう1回！' : '回した！'; };
function book(){ if (open && !names().includes(open)) open = null; const w = S.wish.find(w => w.id === wopen); if (!w) wopen = null; fab();
  if (w){ $('v-book').innerHTML = `<button class="bk" data-shelf>← 一覧にもどる</button>${wishPage(w)}`; return; }
  if (open){ $('v-book').innerHTML = `<button class="bk" data-shelf>← 一覧にもどる</button>${page(open)}`; peta = null; return; }
  const q = $('bq')?.value || '', c = { have: spun().length, want: S.wish.length + unspun().length }, n = c[tab];
  const bar = `<div class="sw" role="group" aria-label="ずかんの切り替え">${[['have', 'あつめた'], ['want', 'まわしたい']].map(([k, l]) => `<button data-tab="${k}" aria-pressed="${k === tab}">${l}<small>${c[k]}</small></button>`).join('')}</div>`;
  // 上の切り替えと検索は .hd に入れて固定し、表紙だけをスクロールさせる
  $('v-book').innerHTML = `<div class="hd">${bar}${n > 6 ? '<input class="i" id="bq" type="search" placeholder="名前でさがす" aria-label="名前でさがす">' : ''}</div>` + (!n ? (tab === 'have' ? none : '<div class="sheet"><h2>まだ何も書いていません</h2><p class="sub">気になるガチャを見つけたら、「＋ まわしたい」から書いておけます。</p></div>') : '<div id="shelf"></div>');
  if ($('bq')){ $('bq').value = q; $('bq').oninput = covers; } if (n) covers(); }
function page(s){ const a = items(s), L = lines[s]?.items, t = L?.length || totOf(s), miss = missing(s, a), n = a.reduce((c, x) => c + x.l.length, 0), sh = S.sheets[s]?.f, url = lines[s]?.url;
  return `<div class="sheet ${lookOf(s)}"><div class="top"><div><h2>${esc(s)}</h2><p class="sub">${n ? `${n}回・${yen(sum(a.flatMap(x => x.l)))}` : 'まだ回していません'}</p></div>${left(s) === 0 ? '<span class="comp">コンプ！</span>' : `<span class="cnt">${a.length}<small>${t ? ` / ${t}種` : '種'}</small></span>`}</div>
  <div class="grid">${a.map(x => `<div class="cell">${sticker(x.n, x.f, { tag: 'button', dup: x.l.length, at: `data-s="${esc(s)}" data-n="${esc(x.n)}"`, cls: peta === s + '|' + x.n ? 'peta' : '', love: wanted(s, x.n) })}<p>${esc(x.n)}</p></div>`).join('')}${miss.map(n => dot(s, n)).join('')}</div>${left(s) === 0 ? '' : wantTip(s, miss)}${seek(s)}
  <div class="dai"><label><span class="k">${sh ? '台紙の写真を変える' : '台紙の写真を貼る'}</span><input class="vh" type="file" accept="image/*" data-df="${esc(s)}"></label><button class="k lk of" data-look="${esc(s)}">柄と背表紙を変える</button>${/^https:\/\//.test(url || '') ? `<a class="k of" href="${esc(url)}" target="_blank" rel="noopener">公式ページを見る</a>` : ''}${sh ? `<button class="dp" data-dai="${esc(s)}">${img(sh, '台紙の写真')}</button>` : ''}</div></div>`; }
function total(){ const ym = today().slice(0, 7), m = S.spins.filter(x => x.d.startsWith(ym)), mo = {}; S.spins.forEach(x => { const k = x.d.slice(0, 7); mo[k] = (mo[k] || 0) + (+x.p || 0); });
  const bars = (r, c) => { const mx = Math.max(1, ...r.map(x => x[1])); return r.map(([l, v]) => `<div class="bar ${c}"><p><span>${esc(l)}</span><span>${yen(v)}</span></p><i style="width:${Math.max(3, v / mx * 100)}%"></i></div>`).join(''); };
  $('v-sum').innerHTML = !S.spins.length ? none : `<div class="sheet"><h2>今月つかった金額</h2><p class="fig">${sum(m).toLocaleString('ja-JP')}<small>円</small></p><p class="sub">${m.length}回まわした</p><div class="two"><div>今まで<b>${yen(sum(S.spins))}</b></div><div>まわした回数<b>${S.spins.length}回</b></div></div></div>
  <div class="sheet"><h2>月ごと</h2>${bars(Object.keys(mo).sort().reverse().slice(0, 12).map(k => [`${k.slice(0, 4)}年${+k.slice(5)}月`, mo[k]]), '')}</div>
  <div class="sheet"><h2>ガチャごと</h2>${bars(spun().map(s => [s, sum(S.spins.filter(x => x.s === s))]).sort((a, b) => b[1] - a[1]), 'b')}</div>`; }

// ---------- 書く・直す ----------
const btn = (l, v, on) => `<button type="button" data-v="${esc(v)}" aria-pressed="${!!on}">${esc(l)}</button>`;
// 書きかけは控えておく（カメラを開いたときにアプリが閉じても、続きから書ける）
const draft = () => put([['kv', 'draft', F ? { ...F } : W ? { ...W, wish: true } : undefined]]).catch(() => {});
function chips(){ const s = F.s.trim(), n = spun().slice(0, 5), rest = names().length - n.length;
  $('recent').hidden = !n.length && !rest; $('recent').firstElementChild.textContent = n.length ? '最近回したガチャ' : 'ガチャをえらぶ'; $('more').hidden = !rest; $('more').textContent = n.length ? 'ほかのガチャから選ぶ' : 'ガチャの一覧から選ぶ'; $('c-s').innerHTML = n.map(x => btn(x, x, x === s)).join('');
  $('c-p').innerHTML = [200, 300, 400, 500].map(p => btn(p + '円', p, +F.p === p)).join('');
  $('totL').style.display = lines[s] || totOf(s) && !F.id ? 'none' : '';
  const has = items(s).map(x => x.n), typed = F.n.trim(), now = has.find(n => near(n) === near(typed)) ?? canon(s, typed), all = [...(lines[s]?.items || []), ...has]; $('c-n').innerHTML = [...new Set([...all, ...wants(s).filter(n => !all.some(x => same(x, n)))])].map(n => btn((wanted(s, n) && !has.some(x => same(x, n)) ? '♡ ' : '') + n, n, n === now)).join('');
  $('pic').innerHTML = (F.f ? sticker('写真', F.f) : '<span class="q">写真</span>') + `<span class="k">${F.f ? '写真を変える' : '写真をえらぶ'}</span>`; fill(); draft(); }
function form(){ $('f-t').textContent = F.id ? '記録を直す' : '何が出た？'; $('ok').textContent = F.id ? '直す' : 'シールを貼る'; $('del').style.display = F.id ? '' : 'none'; $('del').textContent = '消す'; $('err').textContent = '';
  $('i-s').value = F.s; $('i-t').value = F.t; $('i-p').value = F.p; $('i-n').value = F.n; $('i-d').value = F.d; chips(); }
function show(v){ if (v !== 'book' && v !== 'form') just = null; if (v !== 'form' && F || v !== 'wish' && W){ if (v !== 'form') F = null; if (v !== 'wish') W = null; draft(); }
  view = v; for (const k of ['log', 'book', 'sum', 'form', 'wish', 'set']) $('v-' + k).classList.toggle('on', k === v); fab();
  document.querySelectorAll('nav button').forEach(b => b.dataset.v === v ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  $('v-' + v).scrollTop = 0; ({ log, book, sum: total, form, wish, set })[v](); fill(); }
const redraw = () => { if (['log', 'book', 'sum'].includes(view)){ const e = $('v-' + view), y = e.scrollTop; ({ log, book, sum: total })[view](); fill(); e.scrollTop = y; } };
document.querySelector('nav').onclick = e => { const b = e.target.closest('button'); if (b){ open = wopen = just = null; tab = 'have'; show(b.dataset.v); } };
$('stat').onclick = () => show('set'); $('back').onclick = () => show('log');
$('new').onclick = () => { if (adding()){ W = { id: '', s: '', p: '', memo: '', f: '', url: '' }; return show('wish'); }
  const w = view === 'book' && S.wish.find(w => w.id === wopen); // まわしたいガチャのページから：名前と金額を入れておく
  // ガチャのページから：そのガチャの名前と金額を入れておく。貼った直後なら、日付も同じ日にする（続けて回したとき用）
  const o = view === 'book' && !w && open, s = w ? w.s : o || '', p = w ? w.p : o ? sorted().find(x => x.s === o)?.p ?? lines[o]?.price ?? '' : '';
  F = { id: '', d: o && just?.s === o ? just.d : today(), s, t: s ? totOf(s) || '' : '', p, n: '', f: '', wid: w ? w.id : '' }; show('form');
  if (s && p !== '') $('nL').scrollIntoView({ block: 'start' }); };
$('v-log').onclick = e => { const b = e.target.closest('[data-id]'); if (!b) return; const x = S.spins.find(x => x.id === b.dataset.id); F = { ...x, t: totOf(x.s) || '' }; show('form'); };
$('v-book').onclick = e => { const h = e.target.closest('[data-wn]'), a = e.target.closest('[data-wadd]'); if (a) return addWant(a.dataset.wadd);
  if (h){ const { ws, wn } = h.dataset, on = !wanted(ws, wn); return commit(S => setWant(S, ws, wn, on)).then(redraw, x => pop(`<p>${esc(x.message)}</p>`)); }
  const l = e.target.closest('[data-look]'); if (l) return pickLook(l.dataset.look); const sk = e.target.closest('[data-seek]'); if (sk) return askPage(sk.dataset.seek);
  const o = e.target.closest('[data-open]'); if (o){ shelfY = $('v-book').scrollTop; open = o.dataset.open; return show('book'); }
  const t = e.target.closest('[data-tab]'); if (t){ tab = t.dataset.tab; if ($('bq')) $('bq').value = ''; return show('book'); }
  const c = e.target.closest('[data-w]'); if (c){ shelfY = $('v-book').scrollTop; wopen = c.dataset.w; return show('book'); }
  const w = S.wish.find(w => w.id === wopen); if (w && e.target.closest('[data-wed]')){ W = { ...w, url: S.info[w.s]?.url || '' }; return show('wish'); }
  if (w && e.target.closest('[data-wph]')) return pop(img(w.f, '写真', 'big'));
  if (e.target.closest('[data-shelf]')){ open = wopen = just = null; show('book'); $('v-book').scrollTop = shelfY; return; }
  const d = e.target.closest('[data-dai]'); if (d) return pop(img(S.sheets[d.dataset.dai].f, '台紙の写真', 'big'));
  const b = e.target.closest('button[data-n]'); if (!b) return; const x = items(b.dataset.s).find(x => x.n === b.dataset.n);
  pop(`${sticker(x.n, x.f, { dup: x.l.length })}<h2>${esc(x.n)}</h2><p class="sub">${esc(b.dataset.s)}</p><ul>${x.l.slice().reverse().map(y => `<li><span>${y.d.slice(0, 4)}年${day(y.d)}</span><span>${yen(y.p)}</span></li>`).join('')}</ul>`); };
$('dlg').onclick = e => { if (e.target === $('dlg') || e.target.closest('.c')) $('dlg').close(); };
$('i-s').oninput = e => { F.s = e.target.value; chips(); }; $('i-t').oninput = e => { F.t = e.target.value; draft(); }; $('i-p').oninput = e => { F.p = e.target.value; chips(); };
$('i-n').oninput = e => { F.n = e.target.value; chips(); }; $('i-d').oninput = e => { F.d = e.target.value; draft(); };
const pick = s => { F.s = s; F.p = sorted().find(x => x.s === s)?.p ?? lines[s]?.price ?? ''; F.t = totOf(s) || ''; $('i-s').value = s; $('i-p').value = F.p; $('i-t').value = F.t; chips(); };
$('c-s').onclick = e => { const b = e.target.closest('button'); if (b) pick(b.dataset.v); };
// ガチャの一覧：まだ回していないもの（ラインナップだけ入れたもの）を上に、あとは最近回した順。ひらがな・カタカナ、大文字・小文字、記号の違いは気にせず探す
const plain = s => s.normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 96)).replace(/[^\p{L}\p{N}ー]/gu, '');
function pickList(){ const done = spun(), all = [...Object.keys(lines).filter(s => !done.includes(s)).reverse(), ...done], q = plain($('q').value), hit = all.filter(s => plain(s).includes(q));
  $('q-l').innerHTML = hit.map(s => { const l = S.spins.filter(x => x.s === s); return `<button type="button" data-v="${esc(s)}"><b>${esc(s)}</b><small>${l.length ? `${l.length}回・最後は${day(sorted().find(x => x.s === s).d)}` : 'まだ回していません'}</small></button>`; }).join('') || '<p class="sub">見つかりませんでした。はじめてのガチャなら、とじて「ガチャの名前」に書いてください。</p>'; }
$('more').onclick = () => { pop('<h2>ガチャの一覧</h2><input class="i" id="q" type="search" placeholder="名前でさがす" aria-label="名前でさがす"><div id="q-l"></div>'); $('dlg').classList.add('pk'); $('q').oninput = pickList; pickList();
  $('q-l').onclick = e => { const b = e.target.closest('button'); if (!b) return; $('dlg').close(); if (F) pick(b.dataset.v); }; };
$('dlg').addEventListener('close', () => $('dlg').classList.remove('pk'));
$('c-p').onclick = e => { const b = e.target.closest('button'); if (b){ F.p = +b.dataset.v; $('i-p').value = F.p; chips(); } };
$('c-n').onclick = e => { const b = e.target.closest('button'); if (b){ F.n = b.dataset.v; $('i-n').value = F.n; chips(); } };
$('i-f').onchange = async e => { const file = e.target.files[0], f0 = F; e.target.value = ''; if (!file || !f0) return; try { f0.f = await shrink(file, 480, true); if (F === f0){ $('err').textContent = ''; chips(); } } catch { $('err').textContent = badPic; } };
// 変更をスマホに保存する。保存できなければ、変更前に戻す
async function commit(change, ops = []){ const old = S; S = JSON.parse(JSON.stringify(S)); change(S); S.rev++;
  const used = photoIds(), before = photoIds(old); before.forEach(f => { if (!used.has(f)) ops.push(['photos', f, undefined]); });
  try { await put([keep(), ...ops]); } catch (e){ S = old; throw new Error('保存できませんでした。スマホの空き容量を確かめてください。'); } status(); later(); }
$('v-book').onchange = async e => { const s = e.target.dataset.df, file = e.target.files?.[0]; if (!s || !file) return;
  let v; try { v = await shrink(file, 1000, false); } catch { return pop(`<p>${badPic}</p>`); }
  const id = newId(), jan = lines[s] ? '' : await readJan(file); try { await commit(S => { S.sheets[s] = { f: id, u: Date.now() }; if (jan) S.info[s] = { ...S.info[s], jan, u: Date.now() }; }, [['photos', id, v]]); redraw(); } catch (x){ pop(`<p>${esc(x.message)}</p>`); } };
let saving = false;
$('form').onsubmit = async e => { e.preventDefault(); if (saving) return; const f = F, s = f.s.trim(), n = f.n.trim();
  const er = !s ? 'ガチャの名前を入れてください。' : f.p === '' ? '金額を入れてください。' : !n ? '当たったものを入れてください。' : !f.d ? '回した日を入れてください。' : ''; $('err').textContent = er; if (er) return;
  saving = true; const now = Date.now(), ops = [], was = left(s), from = S.wish.find(w => w.id === f.wid)?.s ?? s, love = !f.id && (wanted(s, n) || wanted(from, n)) && !S.spins.some(x => same(x.s, s) && same(x.n, n)); let pid = f.f; if (pid.startsWith('data:')){ pid = newId(); ops.push(['photos', pid, f.f]); }
  const x = { id: f.id || newId(), d: f.d, s, p: +f.p, n, f: pid, u: now };
  try { await commit(S => { if (!lines[s] && (+f.t || 0) !== (S.tot[s]?.n || 0) && (+f.t || f.id)) S.tot[s] = { n: +f.t || 0, u: now }; S.spins = f.id ? S.spins.map(y => y.id === x.id ? x : y) : S.spins.concat(x);
      // 回したら、まわしたいリストから外す。写真は、台紙がまだなければ台紙に使う
      if (!f.id) for (const w of S.wish.filter(w => w.id === f.wid || plain(w.s) === plain(s))){ if (w.f && !S.sheets[s]) S.sheets[s] = { f: w.f, u: now }; S.wish = S.wish.filter(y => y !== w); S.del[w.id] = now; moveWants(S, w.s, s); } }, ops);
    if (f.id) show('log'); else { opened.set(x.d.slice(0, 4), true); opened.set(x.d.slice(0, 7), true); peta = s + '|' + items(s).find(y => y.l.some(z => z.id === x.id))?.n; open = s; just = { s, d: x.d }; wopen = null; tab = 'have'; shelfY = 0; show('book'); const comp = left(s) === 0 && was !== 0, ok = () => view === 'book' && open === s, c = () => { if (comp && ok()) party(items(s).length); }; if (love || comp) setTimeout(() => { if (ok()) love ? party(0, n, c) : c(); }, 750); } } catch (x){ $('err').textContent = x.message; } saving = false; };
$('del').onclick = async () => { const b = $('del'); if (b.textContent === '消す'){ b.textContent = '本当に消す'; return; } const id = F.id;
  try { await commit(S => { S.spins = S.spins.filter(x => x.id !== id); S.del[id] = Date.now(); }); show('log'); } catch (x){ $('err').textContent = x.message; } };

// ---------- コンプの演出 ----------
// 最後の1種を貼った瞬間に1回だけ：紙吹雪 → 金のはんこ。押すとすぐ消える
// name があれば「欲しかったもの」の演出（ハートが舞う）。両方のときは、続けて出す
function party(n, name, next){ const c = name ? ['#e0567a', '#f08ba4', '#f7b9c6', '#c9395f'] : ['#b94f69', '#f0b429', '#8fc0cd', '#7fb98a', '#e79aa8', '#a88fd0'], r = (a, b) => a + Math.random() * (b - a), d = document.createElement('div'); d.className = 'party' + (name ? ' love' : ''); d.setAttribute('role', 'status');
  d.innerHTML = Array.from({ length: name ? 34 : 48 }, (_, i) => name ? `<i style="left:${r(0, 96).toFixed(1)}%;color:${c[i % 4]};width:${(i = r(16, 38)).toFixed(0)}px;height:${i.toFixed(0)}px;--x:${r(-60, 60).toFixed(0)}px;--t:${r(-40, 40).toFixed(0)}deg;animation-duration:${r(1.6, 2.5).toFixed(2)}s;animation-delay:${r(0, .6).toFixed(2)}s">${HEART}</i>` : `<i style="left:${r(0, 100).toFixed(1)}%;background:${c[i % 6]};width:${r(7, 12).toFixed(0)}px;height:${r(9, 18).toFixed(0)}px;--x:${r(-70, 70).toFixed(0)}px;--t:${r(400, 1100).toFixed(0)}deg;animation-duration:${r(1.5, 2.3).toFixed(2)}s;animation-delay:${r(0, .5).toFixed(2)}s${i % 3 ? '' : ';border-radius:50%'}"></i>`).join('') + (name ? `<b>${HEART}<span>やったね！</span><small>欲しかった<br>${esc(name)}</small></b>` : `<b><span>コンプ！</span><small>全${n}種</small></b>`);
  const end = () => { if (!d.isConnected) return; d.remove(); next?.(); }; d.onclick = end; document.body.append(d); setTimeout(end, 3000); }

// ---------- まわしたいリスト ----------
const wpic = () => { $('w-pic').innerHTML = (W.f ? sticker('写真', W.f) : '<span class="q">写真</span>') + `<span class="k">${W.f ? '写真を変える' : '写真をえらぶ'}</span>`; fill(); draft(); };
function wish(){ $('w-t').textContent = W.id ? 'まわしたいガチャを直す' : 'まわしたいガチャ'; $('w-ok').textContent = W.id ? '直す' : '書いておく'; $('w-del').style.display = W.id ? '' : 'none'; $('w-del').textContent = '消す'; $('w-err').textContent = '';
  $('w-s').value = W.s; $('w-p').value = W.p; $('w-m').value = W.memo; $('w-u').value = W.url || ''; $('w-jan').textContent = ''; wpic(); }
$('w-s').oninput = e => { W.s = e.target.value; draft(); }; $('w-p').oninput = e => { W.p = e.target.value; draft(); }; $('w-m').oninput = e => { W.memo = e.target.value; draft(); }; $('w-u').oninput = e => { W.url = e.target.value; draft(); };
$('w-f').onchange = async e => { const file = e.target.files[0], w0 = W; e.target.value = ''; if (!file || !w0) return; try { w0.f = await shrink(file, 1000, false); if (W === w0){ $('w-err').textContent = ''; w0.jan = ''; $('w-jan').textContent = 'バーコードを読んでいます…'; wpic(); } const j = await readJan(file); w0.jan = j; if (W === w0){ $('w-jan').textContent = j ? 'バーコードを読めました。名前は空のままでも、自動で入ります。' : 'バーコードは読めませんでした。名前か、下の欄に公式ページのアドレスを入れてください。'; draft(); } } catch { $('w-err').textContent = badPic; } };
$('w-back').onclick = () => { tab = 'want'; show('book'); };
$('w-form').onsubmit = async e => { e.preventDefault(); if (saving) return; const w = W, url = (w.url || '').match(PAGE)?.[0] || ''; if ((w.url || '').trim() && !url){ $('w-err').textContent = 'アドレスは、ガシャポンかタカラトミーアーツの、商品のページのものを貼ってください。'; return; }
  const hint = url ? url.replace(/000$/, '') : w.jan, temp = !w.s.trim() && hint && cfg.token, s = w.s.trim() || (temp ? `名前を調べています（${hint.slice(-4)}）` : ''); if (!s){ $('w-err').textContent = 'ガチャの名前か、公式ページのアドレスを入れてください。'; return; }
  if (S.wish.some(y => y.id !== w.id && plain(y.s) === plain(s))){ $('w-err').textContent = '同じ名前のガチャが、もうリストにあります。'; return; }
  saving = true; const ops = []; let pid = w.f; if (pid.startsWith('data:')){ pid = newId(); ops.push(['photos', pid, w.f]); }
  const x = { id: w.id || newId(), s, p: w.p === '' ? '' : +w.p, memo: w.memo.trim(), f: pid, u: Date.now() };
  try { await commit(S => { if (w.id) moveWants(S, S.wish.find(y => y.id === w.id)?.s ?? s, s); S.wish = w.id ? S.wish.map(y => y.id === x.id ? x : y) : S.wish.concat(x); if (w.jan || url && url !== S.info[s]?.url) S.info[s] = { ...S.info[s], ...(w.jan ? { jan: w.jan } : {}), ...(url ? { url } : {}), ...(temp ? { temp: 1 } : {}), u: Date.now() }; }, ops); tab = 'want'; if (!w.id){ wopen = null; shelfY = 0; } show('book'); toast(w.id ? '直しました' : 'リストに書きました'); } catch (x){ $('w-err').textContent = x.message; } saving = false; };
$('w-del').onclick = async () => { const b = $('w-del'); if (b.textContent === '消す'){ b.textContent = '本当に消す'; return; } const id = W.id;
  try { await commit(S => { S.wish = S.wish.filter(x => x.id !== id); S.del[id] = Date.now(); }); wopen = null; tab = 'want'; show('book'); } catch (x){ $('w-err').textContent = x.message; } };

// ---------- 控え（GitHub） ----------
const b64 = str => { const b = new TextEncoder().encode(str); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = t => new TextDecoder().decode(Uint8Array.from(atob(t.replace(/\n/g, '')), c => c.charCodeAt(0)));
const api = (path, opt = {}) => fetch(`https://api.github.com/repos/${cfg.repo}${path}`, { cache: 'no-store', ...opt, headers: { Authorization: `Bearer ${cfg.token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' } });
const why = r => r.status === 401 ? '鍵が使えません。期限が切れたかもしれません。' : r.status === 403 || r.status === 404 ? '鍵の許可か、控えの置き場所が合っていません。' : `控えに失敗しました（${r.status}）。あとでもう一度試します。`;
async function read(path){ const r = await api(`/contents/${path}?t=${Date.now()}`); if (r.status === 404) return { sha: null, text: null }; if (!r.ok) throw new Error(why(r)); const j = await r.json(); return { sha: j.sha, raw: (j.content || '').replace(/\n/g, '') }; }
const write = (path, content, message, sha) => api(`/contents/${path}`, { method: 'PUT', body: JSON.stringify({ message, content, ...(sha ? { sha } : {}) }) });
const pack = s => ({ version: 1, spins: s.spins.slice().sort((a, b) => a.id < b.id ? -1 : 1), tot: s.tot, sheets: s.sheets, look: s.look, want: s.want, info: s.info, wish: s.wish, del: s.del });
// 2つの記録を合わせる。同じものは新しいほうを残す（片方が空でも、もう片方は消えない）
function merge(a, b){ const newer = (x, y) => { const o = { ...x }; for (const k in y) if (!o[k] || y[k].u > o[k].u) o[k] = y[k]; return o; };
  const by = l => Object.fromEntries((l || []).map(x => [x.id, x])), del = { ...(b.del || {}) }; for (const k in a.del) del[k] = Math.max(del[k] || 0, a.del[k]);
  return { spins: Object.values(newer(by(a.spins), by(b.spins))).filter(x => !(del[x.id] >= x.u)), tot: newer(a.tot, b.tot || {}), sheets: newer(a.sheets, b.sheets || {}), look: newer(a.look, b.look || {}), want: newer(a.want, b.want || {}), info: newer(a.info, b.info || {}), wish: Object.values(newer(by(a.wish), by(b.wish))).filter(x => !(del[x.id] >= x.u)).sort((x, y) => x.id < y.id ? -1 : 1), del }; }
let busy = false, again = false, lastErr = '', timer;
const later = () => { clearTimeout(timer); timer = setTimeout(sync, 1500); };
async function sync(){
  if (!cfg.token || !navigator.onLine){ status(); return false; }
  if (busy){ again = true; return false; }
  busy = true; lastErr = ''; status(); let ok = false;
  try {
    const l = await read('lineups.json');
    if (l.raw){ try { const m = {}; const J = JSON.parse(unb64(l.raw)), t = J.tried || {}; for (const x of J.lineups) if (x.name && Array.isArray(x.items)) m[x.name] = x; if (JSON.stringify([m, t]) !== JSON.stringify([lines, tried])){ lines = m; tried = t; await put([['kv', 'lines', lines], ['kv', 'tried', tried]]); redraw(); } } catch {} }
    await applyNames();
    // 1. まだ送っていない写真を送る
    const have = new Set(await keys('photos'));
    for (const id of photoIds()) if (have.has(id) && !S.up[id]){ const v = await get('photos', id); if (!v) continue; const r = await write(`photos/${id}.jpg`, v.split(',')[1], '写真の控え');
      if (!r.ok && r.status !== 422) throw new Error(why(r)); S.up[id] = 1; await put([keep()]); }
    // 2. 記録を合わせて送る
    for (let i = 0; ; i++){ const r = await read('records.json');
      if (r.raw && r.sha !== S.sha){ const m = merge(S, JSON.parse(unb64(r.raw))); if (JSON.stringify(pack(m)) !== JSON.stringify(pack(S))) Object.assign(S, m); S.rev++; }
      const rev = S.rev; if (r.raw && r.sha === S.sha && S.done === rev) break;
      const text = JSON.stringify(pack(S)); if (r.raw && unb64(r.raw).trim() === text){ S.sha = r.sha; S.done = rev; await put([keep()]); redraw(); break; }
      const w = await write('records.json', b64(text + '\n'), '記録の控え', r.sha); if ((w.status === 409 || w.status === 422) && i < 2) continue; if (!w.ok) throw new Error(why(w));
      S.sha = (await w.json()).content?.sha || null; S.done = rev; await put([keep()]); redraw(); break; }
    // 3. このスマホにない写真を取ってくる（スマホを変えたとき）
    const now = new Set(await keys('photos')); let got = false;
    for (const id of photoIds()) if (!now.has(id)){ const r = await read(`photos/${id}.jpg`); if (!r.raw) continue; S.up[id] = 1; await put([['photos', id, 'data:image/jpeg;base64,' + r.raw], keep()]); got = true; }
    S.at = Date.now(); await put([keep()]); if (got) redraw(); ok = true;
  } catch (e){ lastErr = e instanceof TypeError ? 'ネットにつながりませんでした。あとでもう一度試します。' : e.message; }
  busy = false; status(); if (view === 'set') now(); if (again){ again = false; later(); } if (ok) peek(); return ok; }
// 調べている間は、結果を見に行く（だんだん間をあけて、最大6回）
let peeks = 0, peekKey = '', peekT; function peek(){ const k = waiting().map(tryKey).join(); if (k !== peekKey){ peekKey = k; peeks = 0; } clearTimeout(peekT); if (k && peeks < 6) peekT = setTimeout(() => { peeks++; sync(); }, [40, 30, 30, 60, 120, 240][peeks] * 1000); }
function status(){ const left = S.rev !== S.done || [...photoIds()].some(f => !S.up[f]);
  $('stat-t').textContent = !cfg.token ? '控えなし' : busy ? '控えています…' : lastErr ? '控えできません' : left ? '控え待ち' : '控えOK'; $('stat').classList.toggle('bad', !cfg.token || !!lastErr); }

// ---------- 設定 ----------
function now(){ const d = new Date(S.at); $('s-now').textContent = lastErr || (!cfg.token ? 'まだ鍵が入っていません。記録は、このスマホの中だけにあります。' : S.at ? `最後に控えたのは、${d.getMonth() + 1}月${d.getDate()}日 ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')} です。` : 'まだ控えていません。'); $('s-sync').disabled = !cfg.token || busy; $('s-del').style.display = cfg.token ? '' : 'none'; }
function set(){ $('s-token').value = cfg.token; $('s-repo').value = cfg.repo; $('s-err').textContent = ''; now(); }
$('s-sync').onclick = async () => { $('s-sync').disabled = true; toast(await sync() ? '控えを合わせました' : navigator.onLine ? '控えできませんでした' : 'ネットにつながっていません'); now(); };
$('s-form').onsubmit = async e => { e.preventDefault(); const c = { repo: $('s-repo').value.trim(), token: $('s-token').value.trim() }, old = cfg; if (busy) return; if (!c.token || !/^[\w.-]+\/[\w.-]+$/.test(c.repo)){ $('s-err').textContent = '鍵と、控えの置き場所を入れてください。'; return; }
  $('s-ok').disabled = true; $('s-err').textContent = ''; cfg = c; let er = ''; try { const r = await api(''); if (!r.ok) er = why(r); } catch { er = 'ネットにつながりませんでした。'; }
  if (er) cfg = old; else { if (c.repo !== old.repo){ S.sha = null; S.up = {}; S.done = -1; } await put([['kv', 'cfg', cfg], keep()]); if (await sync()) toast(S.spins.length ? `つながりました（記録${S.spins.length}件）` : 'つながりました'); else er = lastErr; }
  $('s-ok').disabled = false; $('s-err').textContent = er; now(); };
$('s-del').onclick = async () => { cfg = { ...cfg, token: '' }; await put([['kv', 'cfg', cfg]]); lastErr = ''; status(); set(); toast('鍵を消しました'); };

// ---------- 始まり ----------
addEventListener('online', sync); addEventListener('offline', status);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible'){ redraw(); sync(); } });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
navigator.storage?.persist?.().catch(() => {});
(async () => { try { const [s, c, l, d, t] = await Promise.all(['state', 'cfg', 'lines', 'draft', 'tried'].map(k => get('kv', k))); if (s) S = { ...S, ...s }; if (c) cfg = c; if (l) lines = l; if (t) tried = t;
    status(); if (d){ if (d.wish){ delete d.wish; W = d; show('wish'); } else { F = d; show('form'); } toast('書きかけを開きました'); } else show('log'); sync();
  } catch { $('v-log').classList.add('on'); $('v-log').innerHTML = '<div class="sheet"><h2>記録を開けませんでした</h2><p class="sub">プライベートブラウズでは使えません。アプリを閉じて、もう一度開いてください。</p></div>'; $('new').hidden = true; } })();
}
