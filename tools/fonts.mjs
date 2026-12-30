// サイトで使うフォントのファイル（fonts.json）を作る。ふだんのページの生成では使わないので、動かすのは文字の分け方を変えたときだけでよい。
//   node tools/fonts.mjs         … まだ中身のない分だけを取る
//   node tools/fonts.mjs --all   … 全部を取り直す
//   node tools/fonts.mjs --add 鷗麴 … 和文の書体に文字を足す（build-static.mjs が「フォントに入っていない文字」と知らせたとき）
//
// fonts.json の中身
//   faces  … 書体と太さ。query は Google Fonts での名前
//   slices … 書体ごとに、文字を小分けにしたもの。ブラウザは、ページにある文字の分だけを読み込む。後ろにあるものほど優先される
//     text … 入れる文字　　wide … この範囲の文字に使う（まだサイトに出てきていない文字の備えなど。書かなければ、text の文字だけに使う）
//     range・file・data … この道具が書く（CSS の unicode-range、ファイル名、中身の woff2 を base64 にしたもの）
// 分け方：よく使う文字を書体ごとに1つにまとめ、残りは「同じページに出やすい文字どうし」で分けてある（2026年12月に、全ページで実際に使われている文字を数えて決めた）
// フォントは Google Fonts が配っているもの（どれも SIL Open Font License 1.1）で、text= を付けて、必要な文字だけのファイルにしてもらう
import fs from 'node:fs';
import crypto from 'node:crypto';

const FILE = new URL('../fonts.json', import.meta.url), AT_ONCE = 6;
// 英数字の書体は、Windows のときだけ、小さい文字をくっきり見せる情報が入る。ほかの環境でも同じように使えるので、Windows 用をもらう
const HEADERS = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' };

const hex = n => n.toString(16).toUpperCase();
// 「あいうお」→「U+3042,U+3044,U+3046,U+304A」。続いている番号は「U+30-39」のようにまとめる
function unicodeRange(text) {
  const runs = [];
  for (const n of [...new Set(text)].map(c => c.codePointAt(0)).sort((a, b) => a - b)) { const last = runs.at(-1); if (last && n === last[1] + 1) last[1] = n; else runs.push([n, n]); }
  return runs.map(([a, b]) => a === b ? `U+${hex(a)}` : `U+${hex(a)}-${hex(b)}`).join(',');
}
async function get(url) {
  for (let attempt = 1; ; attempt++) {
    try { const res = await fetch(url, { headers: HEADERS }); if (!res.ok) throw new Error(`${res.status}`); return Buffer.from(await res.arrayBuffer()); }
    catch (e) { if (attempt === 3) throw new Error(`${url.slice(0, 120)} を取れませんでした（${e.message}）`); await new Promise(resolve => setTimeout(resolve, attempt * 1000)); }
  }
}
async function fetchFont(query, text) {
  const css = String(await get(`https://fonts.googleapis.com/css2?family=${query}&text=${encodeURIComponent(text)}&display=swap`));
  const urls = new Set([...css.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\) format\('woff2'\)/g)].map(m => m[1]));
  if (urls.size !== 1) throw new Error(`${query} のファイルが1つに決まりません（${urls.size}個）`);
  const font = await get([...urls][0]); if (font.toString('latin1', 0, 4) !== 'wOF2') throw new Error(`${query} の中身が woff2 ではありません`);
  return font;
}

const all = process.argv.includes('--all'), added = process.argv.indexOf('--add'), fonts = JSON.parse(fs.readFileSync(FILE, 'utf8'));
if (added > 0) for (const face of Object.keys(fonts.faces)) if (/^(?:zen|shippori)/.test(face)) fonts.slices.push({ face, text: process.argv[added + 1] });
const queue = fonts.slices.filter(s => all || !s.data); let done = 0;
await Promise.all(Array.from({ length: AT_ONCE }, async () => {
  for (let s = queue.shift(); s; s = queue.shift()) {
    const font = await fetchFont(fonts.faces[s.face].query, s.text);
    Object.assign(s, { range: s.wide || unicodeRange(s.text), file: `${s.face}-${crypto.createHash('sha256').update(font).digest('hex').slice(0, 10)}.woff2`, data: font.toString('base64') });
    if (++done % 25 === 0) console.log(`${done}個`);
  }
}));
// 1行に1つずつ書く（どこが変わったか分かるように）
const { slices, ...head } = fonts;
fs.writeFileSync(FILE, `${JSON.stringify(head, null, 1).replace(/\n\}$/, '')},\n "slices": [\n${slices.map(s => JSON.stringify(s)).join(',\n')}\n ]\n}\n`);
console.log(`取ったもの ${done}個 / 全部で ${slices.length}個、${Math.round(slices.reduce((n, s) => n + Buffer.byteLength(s.data, 'base64'), 0) / 1024).toLocaleString('en-US')} KB`);
