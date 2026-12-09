import { describe, expect, it } from 'vitest';
import { forgetDeletedIds } from './cleanup';
import { DEFAULT_SETTINGS, type Settings } from './settings';

const s = (over: Partial<Settings>): Settings => ({ ...DEFAULT_SETTINGS, ...over });
/** What exists now: portfolio ids and asset ids. */
const now = (portfolios: number[], assets: number[] = []) => ({ portfolios: portfolios.map((id) => ({ id })), assets: assets.map((id) => ({ id })) });

describe('settings after a portfolio or asset is deleted', () => {
  it('changes nothing while everything they point at still exists', () => {
    expect(forgetDeletedIds(DEFAULT_SETTINGS, now([1, 2]))).toBeNull();
    expect(forgetDeletedIds(s({ budgetPortfolio: 2, zakatPortfolios: [1], zakatOverrides: { '7': false } }), now([1, 2], [7]))).toBeNull();
    // Leaving every portfolio out of zakat is the user's own choice.
    expect(forgetDeletedIds(s({ zakatPortfolios: [] }), now([1, 2]))).toBeNull();
  });

  it('moves a budget on a deleted portfolio to all portfolios, and lets it warn again', () => {
    expect(forgetDeletedIds(s({ budgetPortfolio: 2, budgetNotified: '2026-12:80' }), now([1]))).toEqual({ budgetPortfolio: null, budgetNotified: '' });
  });

  it('drops deleted portfolios from zakat, and counts all when the rest are all of them or none is left', () => {
    expect(forgetDeletedIds(s({ zakatPortfolios: [1, 3] }), now([1, 2]))).toEqual({ zakatPortfolios: [1] });
    expect(forgetDeletedIds(s({ zakatPortfolios: [1, 3] }), now([1]))).toEqual({ zakatPortfolios: null });
    expect(forgetDeletedIds(s({ zakatPortfolios: [3] }), now([1, 2]))).toEqual({ zakatPortfolios: null });
    // The portfolio left out was deleted: every one left is counted.
    expect(forgetDeletedIds(s({ zakatPortfolios: [1] }), now([1]))).toEqual({ zakatPortfolios: null });
    // One portfolio left: the Zakat page shows no boxes, so nothing can stay unticked unseen.
    expect(forgetDeletedIds(s({ zakatPortfolios: [] }), now([1]))).toEqual({ zakatPortfolios: null });
  });

  it('forgets the zakat choice of a deleted asset and keeps the others', () => {
    expect(forgetDeletedIds(s({ zakatOverrides: { '4': false, '7': true, '9': false } }), now([1], [4, 9]))).toEqual({
      zakatOverrides: { '4': false, '9': false },
    });
  });

  it('cleans everything at once', () => {
    expect(forgetDeletedIds(s({ budgetPortfolio: 2, zakatPortfolios: [2], zakatOverrides: { '5': false } }), now([1], []))).toEqual({
      budgetPortfolio: null,
      budgetNotified: '',
      zakatPortfolios: null,
      zakatOverrides: {},
    });
  });
});
