import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeMove, decodeMove } from '../lib/move.js';

const sample = {
  app: 'bible-check', format: 1, exportedAt: '2026-12-24T00:00:00.000Z', name: '찬영',
  records: Array.from({ length: 300 }, (_, i) => ({ id: `r${i}`, planId: 'goodway-2026h2', day: i + 1, chapters: { [`ROM.${i}`]: '2026-12-01' }, note: i % 7 ? '' : '묵상 한 줄 😊', updatedAt: '2026-12-01T00:00:00Z' })),
  settings: [{ key: 'catchupMode', value: 'today' }],
};

test('옮기기 코드: 압축해서 갔다가 그대로 돌아온다', async () => {
  const code = await encodeMove(sample);
  assert.equal(code[0], 'z');
  assert.match(code, /^[A-Za-z0-9_-]+$/); // 주소에 그대로 넣을 수 있는 글자만
  assert.deepEqual(await decodeMove(code), sample);
  assert.ok(code.length < 20000, `코드 길이 ${code.length}`);
});

test('옮기기 코드: 주소 전체·공백·줄바꿈을 붙여 넣어도 읽는다', async () => {
  const code = await encodeMove(sample);
  const pasted = `  https://bible.example.com/#move=${code.slice(0, 50)}\n${code.slice(50)}  `;
  assert.deepEqual(await decodeMove(pasted), sample);
});

test('옮기기 코드: 압축 못 하는 옛 브라우저용(j)도 읽는다', async () => {
  const bytes = new TextEncoder().encode(JSON.stringify(sample));
  const code = 'j' + Buffer.from(bytes).toString('base64url');
  assert.deepEqual(await decodeMove(code), sample);
});

test('옮기기 코드: 엉뚱한 글은 거절', async () => {
  await assert.rejects(decodeMove('안녕하세요'));
  await assert.rejects(decodeMove(''));
});
