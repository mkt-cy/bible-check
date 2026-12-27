// 교회 설교 재생목록 + 채널 업로드 중 설교(유튜브 RSS) → data/sermons.json
// 이 재생목록은 통째로 퍼가기가 막혀 있어서, 영상 목록을 미리 받아 두고 앱은 영상 하나씩 띄운다.
// 설교 제목·본문은 유튜브 설명란에 없고 썸네일 그림에만 있어서, 맥의 문자 인식(scripts/ocr.swift)으로 읽는다.
// 한 번 읽은 영상은 다시 읽지 않는다 → sermons.json에서 손으로 고친 제목도 그대로 남는다.
// GitHub Actions(.github/workflows/sermons.yml, 맥 환경)가 매주 돌린다. 손으로: npm run sermons (맥에서)
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const KEEP = 15; // 앱에 넣는 최근 설교 수
const church = JSON.parse(readFileSync(new URL('../data/church.json', import.meta.url)));
const list = church.sermons.playlist;
const out = new URL('../data/sermons.json', import.meta.url);
let prev = '';
try { prev = readFileSync(out, 'utf8'); } catch {}
const known = new Map((prev ? JSON.parse(prev).videos : []).map((v) => [v.id, v]));

// 재생목록 + 채널 업로드 목록을 같이 본다: 교회가 영상을 올리고 재생목록엔 늦게 넣는 주가 있다 (26.11.01.)
// 채널 쪽은 제목에 sermons.match("일요경건회")가 들어간 영상만
// RSS가 막히면(26.11.04~ 계속 404) 재생목록·채널 동영상 페이지의 ytInitialData에서 읽어 RSS 모양으로 바꿔 돌려준다
const xmlEsc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const page = async (q) => {
  const [k, id] = q.split('=');
  const url = k === 'playlist_id' ? `https://www.youtube.com/playlist?list=${id}` : `https://www.youtube.com/channel/${id}/videos`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', 'Accept-Language': 'ko' } }).catch(() => null);
  const json = res?.ok && (await res.text()).match(/var ytInitialData = (\{.*?\});<\/script>/s)?.[1];
  if (!json) return null;
  const found = [];
  const walk = (o) => {
    if (!o || typeof o !== 'object') return;
    const l = o.lockupViewModel;
    if (l?.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO' && l.contentId) found.push([l.contentId, l.metadata?.lockupMetadataViewModel?.title?.content ?? '']);
    for (const v of Object.values(o)) walk(v);
  };
  walk(JSON.parse(json));
  if (!found.length) return null;
  console.log(`RSS 대신 페이지에서 ${found.length}개 ${q}`);
  return found.map(([v, t]) => `<entry><yt:videoId>${v}</yt:videoId><title>${xmlEsc(t)}</title></entry>`).join('\n');
};
const feed = async (q) => {
  const res = await fetch(`https://www.youtube.com/feeds/videos.xml?${q}`).catch((e) => ({ ok: false, status: e.message }));
  if (res.ok) return res.text();
  console.log(`목록을 못 받음 ${q} (${res.status})`);
  return page(q);
};
const xmls = await Promise.all([feed(`playlist_id=${list}`), church.sermons.channel ? feed(`channel_id=${church.sermons.channel}`) : '']);
if (xmls.some((x) => x === null)) {
  // 유튜브가 잠깐 응답을 안 줄 때가 있다 → 실패로 끝내지 않는다 (20분 뒤 다시 확인, 실패 메일 폭탄 방지)
  // 한쪽만 받고 저장하면 목록이 줄어들 수 있으니 둘 다 받을 때까지 기다린다
  console.log('다음 확인 때 다시');
  process.exit(0);
}

const tag = (s, name) => s.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1] ?? '';
const unxml = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const entries = (xml) => [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, e]) => e);
const match = church.sermons.match ?? '';
const seen = new Set();

let videos = [...entries(xmls[0]), ...entries(xmls[1]).filter((e) => unxml(tag(e, 'title')).includes(match))].map((e) => {
  const title = unxml(tag(e, 'title'));
  // 올린 날이 아니라 설교한 날: 제목의 "26.10.25." → 2026-10-25 (없으면 올린 날)
  const m = title.match(/(\d{2})\.(\d{2})\.(\d{2})\./);
  const date = m ? `20${m[1]}-${m[2]}-${m[3]}` : tag(e, 'published').slice(0, 10);
  return { id: tag(e, 'yt:videoId'), title, date };
}).filter((v) => /^[\w-]{11}$/.test(v.id) && !seen.has(v.id) && seen.add(v.id));
if (!videos.length) throw new Error('영상이 하나도 없음 — 재생목록 주소를 확인');
videos.sort((a, b) => b.date.localeCompare(a.date));
videos = videos.slice(0, KEEP);

// --check: 새 설교가 있는지만 본다 (가벼운 리눅스에서 자주 돌리고, 있을 때만 맥에서 글자 읽기)
if (process.argv.includes('--check')) {
  // 처음 보는 영상, 또는 아직 제목을 못 읽은 최근 3일 안의 영상 (썸네일이 늦게 올라오는 경우) — 오래 못 읽은 건 포기
  const recent = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);
  const fresh = videos.filter((v) => !known.has(v.id) || (!known.get(v.id).name && v.date >= recent));
  console.log(fresh.length ? `새 설교 ${fresh.length}개: ${fresh.map((v) => v.date).join(', ')}` : '새 설교 없음');
  if (process.env.GITHUB_OUTPUT) writeFileSync(process.env.GITHUB_OUTPUT, `new=${fresh.length > 0}\n`, { flag: 'a' });
  process.exit(0);
}

// ── 썸네일에서 설교 제목·본문 읽기 ──
let ocrBin = null;
const tmp = mkdtempSync(join(tmpdir(), 'sermons-'));
function ocr(file, raw) {
  if (process.platform !== 'darwin') return null; // 문자 인식은 맥에서만 → 다른 곳에선 날짜만
  if (!ocrBin) {
    ocrBin = join(tmp, 'ocr');
    execFileSync('swiftc', ['-O', new URL('./ocr.swift', import.meta.url).pathname, '-o', ocrBin]);
  }
  return execFileSync(ocrBin, raw ? [file, 'raw'] : [file], { encoding: 'utf8' });
}

const rows = (text) => text.trim().split('\n').map((l) => {
  const [, y, h, s] = l.match(/^(\S+) (\S+) (.*)$/) ?? [];
  return { y: +y, h: +h, s: (s ?? '').trim() };
}).filter((l) => l.s).sort((a, b) => b.y - a.y); // 위에서 아래로

/**
 * 썸네일 글자 → { name, passage, series }
 * 큰 글씨 줄 = 설교 제목(교정 켠 결과), <...> 줄 = 본문·작은 시리즈 줄(교정 끈 결과 — 숫자·'-'가 안 지워진다)
 */
export function parseThumb(text, rawText = text) {
  const name = rows(text).filter((l) => l.h >= 0.09 && !l.s.startsWith('<')).map((l) => l.s).join(' ').replace(/\s+/g, ' ').trim();
  const raw = rows(rawText);
  // '<'를 놓치고 읽는 주가 있다(26.12.20. "요7:37-39>") → 없으면 "책 장:절"로 시작하는 줄을 본문으로 본다
  let passage = (raw.find((l) => l.s.startsWith('<')) ?? raw.find((l) => /^[가-힣]+\s*\d+:\d+/.test(l.s)))?.s.replace(/^</, '') ?? '';
  // 끝의 '>'를 잘못 읽는 경우: "5:16-182" → "5:16-18" / "7-10철" → "7-10절" / "3:20≥"·"3:9~" → 기호만 뗀다
  if (/[>≥~〉›»]$/.test(passage)) passage = passage.slice(0, -1);
  else passage = passage.replace(/(\d)2$/, '$1').replace(/철$/, '절');
  passage = passage.replace(/([가-힣])(\d+:\d)/g, '$1 $2'); // "요7:37" → "요 7:37"
  const series = (raw.find((l) => /시리즈/.test(l.s))?.s ?? '')
    .replace(/[①-⑨]/g, (c) => String(c.charCodeAt(0) - 0x245f)) // ③ → 3
    .replace(/\s*\($/, '') // 잘린 괄호
    .replace(/시리즈\(/, '시리즈 (');
  return { name, passage: passage.trim(), series };
}

async function readThumb(id) {
  for (const size of ['maxresdefault', 'sddefault', 'hqdefault']) {
    const r = await fetch(`https://i.ytimg.com/vi/${id}/${size}.jpg`);
    if (!r.ok) continue;
    const file = join(tmp, `${id}.jpg`);
    writeFileSync(file, Buffer.from(await r.arrayBuffer()));
    const text = ocr(file);
    return text ? parseThumb(text, ocr(file, true)) : null;
  }
  return null;
}

for (const v of videos) {
  const old = known.get(v.id);
  if (old?.name) { Object.assign(v, { name: old.name, passage: old.passage, series: old.series }); continue; }
  const info = await readThumb(v.id);
  // 교회 썸네일이 아직 안 올라와 영상 장면이 썸네일일 때는 저장하지 않는다 (본문 구절 <...>이 보여야 교회 썸네일)
  if (info?.name && info.passage) { Object.assign(v, info); console.log(`읽음 ${v.date}: ${info.name} <${info.passage}>`); }
  else console.log(`아직 못 읽음 ${v.date} — 다음 확인 때 다시`);
}

const next = JSON.stringify({ playlist: list, videos }, null, 1) + '\n';
if (prev === next) console.log('변화 없음');
else { writeFileSync(out, next); console.log(`설교 ${videos.length}개 저장 (최신 ${videos[0].date})`); }
