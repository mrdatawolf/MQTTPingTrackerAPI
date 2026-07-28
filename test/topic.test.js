import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTopic } from '../src/topic.js';

const CID = '11111111-1111-4111-8111-111111111111';
const LID = '22222222-2222-4222-8222-222222222222';
const DID = '33333333-3333-4333-8333-333333333333';
const TID = '44444444-4444-4444-8444-444444444401';

test('parses live and rollup topics', () => {
  assert.deepEqual(parseTopic(`${CID}/${LID}/${DID}/live/${TID}`), {
    clientId: CID, locationId: LID, deviceId: DID, kind: 'live', targetId: TID,
  });
  assert.deepEqual(parseTopic(`${CID}/${LID}/${DID}/rollup/${TID}`), {
    clientId: CID, locationId: LID, deviceId: DID, kind: 'rollup', targetId: TID,
  });
});

test('parses status topics (no targetId segment)', () => {
  assert.deepEqual(parseTopic(`${CID}/${LID}/${DID}/status`), {
    clientId: CID, locationId: LID, deviceId: DID, kind: 'status', targetId: null,
  });
});

test('rejects malformed or foreign topics', () => {
  assert.equal(parseTopic(`${CID}/${LID}/${DID}/live`), null); // live missing targetId
  assert.equal(parseTopic(`${CID}/${LID}/${DID}/status/extra`), null); // status with extra segment
  assert.equal(parseTopic(`${CID}/${LID}/${DID}/unknownkind/${TID}`), null);
  assert.equal(parseTopic('some/other/apps/topic'), null);
  assert.equal(parseTopic(''), null);
});
