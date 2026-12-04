import { describe, expect, it } from 'vitest';
import { MESSAGES } from '.';

describe('zakat in kind, in words', () => {
  it('says the grams cover the gold and silver only, and the rest is paid in money (English)', () => {
    const { inKind } = MESSAGES.en.zakat;
    expect(inKind('1.56', '1.25', true)).toBe(
      'The part for your gold and silver can be given in kind: 1.56 g of pure gold and 1.25 g of pure silver. The rest is paid in money.',
    );
    expect(inKind('1.56', null, false)).toBe('The part for your gold can be given in kind: 1.56 g of pure gold.');
    expect(inKind(null, '1.25', true)).toBe('The part for your silver can be given in kind: 1.25 g of pure silver. The rest is paid in money.');
  });

  it('says the same in Arabic', () => {
    const { inKind } = MESSAGES.ar.zakat;
    expect(inKind('1.56', '1.25', true)).toBe('يمكن إخراج زكاة ذهبك وفضتك عيناً: 1.56 غ من الذهب الخالص و1.25 غ من الفضة الخالصة. والباقي يُدفع نقداً.');
    expect(inKind('1.56', null, false)).toBe('يمكن إخراج زكاة ذهبك عيناً: 1.56 غ من الذهب الخالص.');
  });
});
