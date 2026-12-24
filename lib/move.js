// 주소 옮기기: 옛 주소의 기록을 글자 한 줄(옮기기 코드)로 바꿔 새 주소로 들고 간다
// 기록은 주소마다 따로 저장되므로, 주소가 바뀌면 이렇게 직접 들고 가야 한다

const toB64url = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64url = (str) => {
  const s = atob(str.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};
const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

/** 데이터 → 옮기기 코드. 앞 글자: z=압축, j=압축 안 함(옛 브라우저) */
export async function encodeMove(data) {
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  if (typeof CompressionStream === 'function') return 'z' + toB64url(await pipe(bytes, new CompressionStream('gzip')));
  return 'j' + toB64url(bytes);
}

/** 옮기기 코드 → 데이터. 앞뒤 공백·'#move=' 머리·주소 전체를 붙여 넣어도 읽는다 */
export async function decodeMove(code) {
  const raw = String(code ?? '').trim().replace(/^.*#move=/s, '').replace(/\s+/g, '');
  const kind = raw[0];
  const body = fromB64url(raw.slice(1));
  if (kind === 'z') return JSON.parse(new TextDecoder().decode(await pipe(body, new DecompressionStream('gzip'))));
  if (kind === 'j') return JSON.parse(new TextDecoder().decode(body));
  throw new Error('옮기기 코드가 아니에요');
}
