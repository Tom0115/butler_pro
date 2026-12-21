import { test } from 'node:test';
import assert from 'node:assert/strict';
import { useEntryLines } from './use-entry-lines';

interface Line {
  key: number;
  name: string;
  qty: string;
}

function createFactory() {
  let seq = 0;
  const api = useEntryLines<Line>({
    createLine: () => {
      seq += 1;
      return { key: seq, name: '', qty: '1' };
    },
    initialBlankCount: 3,
    isFilled: (line) => line.name.trim() !== '',
  });
  return api;
}

test('reset creates initial blank lines with stable keys', () => {
  const api = createFactory();
  assert.equal(api.lines.value.length, 3);
  assert.deepEqual(
    api.lines.value.map((line) => api.rowKeyOf(line)),
    ['1', '2', '3'],
  );
  api.reset(2);
  assert.equal(api.lines.value.length, 2);
  assert.deepEqual(
    api.lines.value.map((line) => api.rowKeyOf(line)),
    ['4', '5'],
  );
});

test('setCell keeps row identity and auto appends a blank tail when filled', () => {
  const api = createFactory();
  const lastKey = api.rowKeyOf(api.lines.value[2]!);
  assert.equal(api.setCell(lastKey, 'name', '墙壁开关'), true);
  assert.equal(api.lines.value.length, 4);
  assert.equal(api.rowKeyOf(api.lines.value[2]!), lastKey);
  assert.equal(api.lines.value[2]!.name, '墙壁开关');
  assert.equal(api.setCell('missing', 'name', 'x'), false);
});

test('insertBelow and remove operate by rowKey after reordering', () => {
  const api = createFactory();
  const insertedKey = api.insertBelow('1');
  assert.equal(insertedKey, '4');
  assert.deepEqual(
    api.lines.value.map((line) => api.rowKeyOf(line)),
    ['1', '4', '2', '3'],
  );
  assert.equal(api.remove('4'), true);
  assert.equal(api.remove('4'), false);
  assert.deepEqual(
    api.lines.value.map((line) => api.rowKeyOf(line)),
    ['1', '2', '3'],
  );
});

test('copyAboveInto preserves target key and respects optional blank guard', () => {
  let seq = 100;
  const api = useEntryLines<Line>({
    createLine: () => {
      seq += 1;
      return { key: seq, name: '', qty: '1' };
    },
    initialBlankCount: 2,
    isBlank: (line) => line.name.trim() === '',
  });
  api.setCell('101', 'name', '墙壁开关');
  api.setCell('101', 'qty', '3');
  assert.equal(api.copyAboveInto('102'), true);
  assert.equal(api.lines.value[1]!.key, 102);
  assert.equal(api.lines.value[1]!.name, '墙壁开关');
  assert.equal(api.lines.value[1]!.qty, '3');
  assert.equal(api.copyAboveInto('102'), false);
  assert.equal(api.copyAboveInto('101'), false);
});

test('filled indexes and cellMarks map filledIndex to stable rowKey', () => {
  const api = createFactory();
  api.setCell('2', 'name', 'A');
  api.setCell('1', 'name', 'B');
  assert.deepEqual(api.filledIndexes(), [0, 1]);
  assert.deepEqual(api.filledRowKeys(), ['1', '2']);
  assert.equal(api.dataIndexOfFilled(1), 1);
  assert.equal(api.dataIndexOfFilled(9), null);
  assert.deepEqual(
    api.cellMarks([{ filledIndex: 1, key: 'qty', message: 'bad' }]),
    [{ rowKey: '2', key: 'qty', message: 'bad' }],
  );
});
