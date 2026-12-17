import assert from 'node:assert/strict';
import test from 'node:test';
import { createDataTools } from './index.mjs';

const { csv, find } = createDataTools();
function read(texts, offset = 1, totalLines = texts.length) {
  return { path: 'sample.csv', offset, totalLines,
    lines: texts.map((text, i) => ({ number: offset + i, text })) };
}

test('CSV uses exact strings, projected columns, AND across columns and OR within one column', () => {
  const input = read(['\uFEFF"编号",类型,备注,状态', '001,甲,"a,b",好', '002,乙,"她说""好的""",好',
    '003,丙,,好', '004,乙,备忘,坏']);
  assert.deepEqual(csv(input, { columns: ['备注', '编号'], where: { 类型: ['甲', '乙'], 状态: '好' } }),
    { total: 4, matched: 2, rows: [{ 备注: 'a,b', 编号: '001' }, { 备注: '她说"好的"', 编号: '002' }] });
  assert.deepEqual(csv(input, { where: { 备注: '' } }).rows, [{ 编号: '003', 类型: '丙', 备注: '', 状态: '好' }]);
  assert.deepEqual(csv(input, { where: { 编号: '1' } }), { total: 4, matched: 0, rows: [] });
});

test('quoted line breaks, escaped quotes, trailing fields and header-only files', () => {
  const input = read(['a,"b,c",d', '"line 1', 'line 2","""看""",', ',,""']);
  assert.deepEqual(csv(input), { total: 2, matched: 2, rows: [
    { a: 'line 1\nline 2', 'b,c': '"看"', d: '' }, { a: '', 'b,c': '', d: '' },
  ] });
  assert.deepEqual(csv(read(['name'])), { total: 0, matched: 0, rows: [] });
});

test('invalid dialects, quotes, ambiguous headers, row widths and filters fail closed', () => {
  for (const rows of [[], ['a,a'], ['a, '], ['a;b', '1;2'], ['a\tb', '1\t2'], ['a,b', '1'],
    ['a,b', '1,2,3'], ['a,b', '1,"two'], ['a,b', '1,x"y'], ['a,b', '1,"x"y'],
    ['__proto__'], ['constructor'], ['prototype']]) {
    assert.throws(() => csv(read(rows)), /dshData/);
  }
  for (const options of [{ columns: [] }, { columns: ['x'] }, { columns: ['a', 'a'] },
    { where: { x: '1' } }, { where: { a: 1 } }, { where: { a: [] } }, { where: { a: ['x', 2] } },
    { where: JSON.parse('{"__proto__":"x"}') }, { where: Object.create({ a: '1' }) }, { include: [] }]) {
    assert.throws(() => csv(read(['a,b', '1,2']), options), /dshData/);
  }
  assert.throws(() => csv(read(['a,b', 'ignored']), { where: { a: 'yes' } }), /width/);
});

test('incomplete, clipped, byte-capped or discontinuous native reads never produce CSV totals', () => {
  const clipped = read(['a', 'x'.repeat(2000) + '... (line truncated to 2000 chars)']);
  const gap = read(['a', '1']);
  gap.lines[1].number = 3;
  for (const input of [null, {}, read(['a'], 2, 2), read(['a'], 1, 5),
    { ...read(['a']), truncatedByBytes: true }, gap, clipped]) {
    assert.throws(() => csv(input), /dshData/);
  }
  assert.equal(find(clipped, ['x']).partial, true);
  assert.throws(() => find(gap, ['x']), /contiguous/);
});

test('find returns original numbered lines in order, merging overlapping context', () => {
  const input = read(['before', '.[', '中', '.[', 'after', 'other']);
  assert.deepEqual(find(input, ['.[', '中']), {
    offset: 1, end: 6, totalLines: 6, partial: false, matched: 3, truncated: false,
    lines: input.lines.slice(0, 5),
  });
  const one = find(input, ['中'], 1, 1);
  assert.deepEqual(one.lines, [input.lines[2]]);
  assert.equal(one.truncated, true);
  assert.deepEqual(find(input, ['no such text']).lines, []);
  assert.deepEqual(find(input, ['.['], 0).lines, [input.lines[1], input.lines[3]]);
});

test('find marks partial windows, output caps and bad arguments', () => {
  const input = read(['a', 'ab', 'ab'], 52, 160);
  assert.deepEqual(find(input, ['b'], 0, 1), {
    offset: 52, end: 54, totalLines: 160, partial: true, matched: 2, truncated: true, lines: [input.lines[1]],
  });
  assert.equal(find(input, ['not present']).truncated, true);
  assert.equal(find(read(Array(21).fill('a')), ['a']).lines.length, 20);
  for (const args of [[[]], [['']], [['a'], -1], [['a'], 1, 0], [['a'], 1.5]]) {
    assert.throws(() => find(input, ...args), /dshData/);
  }
});
