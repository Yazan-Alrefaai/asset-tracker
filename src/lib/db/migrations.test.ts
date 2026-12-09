import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { MIGRATIONS } from './migrations';

/**
 * Fingerprints of the migrations on main: releases and builds from main have run them. migrate()
 * never runs a version twice, so an edit to one of them reaches new installs only: people who
 * upgrade keep the old schema, and code that needs the change breaks for them alone. The upgrade
 * tests in db.test.ts cannot see this, because they build their "old" databases from today's
 * MIGRATIONS.
 *
 * If this test fails, undo the edit and put the change in a new migration at the end of MIGRATIONS.
 * Once a new migration is merged to main, add its fingerprint here.
 */
const SHIPPED = [
  '899106082df71b3c869909e0343a2cc9c6e52ccbb6880d4b6e1662470e902d42', // v1 (app 0.1)
  'ce10af1cc7f46aaba3bf8e9caff96787a74fe338510fa876e40b7fa335aed4dd', // v2 (app 0.2): price alerts
  'a79f145a2ee1e6920f01bbee6e1eb657f181096b8e9cdef8689786da61237c31', // v3 (app 0.3): income & expenses
  'c113c18d1c991017cf51058fad29c5744c9f701fa599946c0b6816af38b197cb', // v4 (app 0.3): notification history
  'fdc4400638747e7c6e0484a25b9da7d80558733152cb79a6e37e451bf79c00ce', // v5 (app 0.3): SYP cost and profit taken
  'f3b903824fbe748c2caa878d1d8fb615ea3fb34d70ca6011fe5a84b44a816142', // v6 (app 0.4): repeating income & expenses
  'f7ea28fbf316c321993047c26883d3102bdc6fcbc3364191b4e0b9fe80a626fb', // v7 (app 0.4): price history
];

const fingerprint = (statements: string[]) => createHash('sha256').update(statements.join('\n;\n')).digest('hex');

describe('shipped migrations', () => {
  it('are never edited: a change goes in a new migration instead', () => {
    expect(MIGRATIONS.length).toBeGreaterThanOrEqual(SHIPPED.length);
    SHIPPED.forEach((hash, i) => {
      expect(fingerprint(MIGRATIONS[i]), `v${i + 1} has shipped: put the change in a new migration at the end of MIGRATIONS`).toBe(hash);
    });
  });
});
