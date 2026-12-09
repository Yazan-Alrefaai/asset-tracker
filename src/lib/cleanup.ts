/** Settings that point at portfolios or assets, once some of those are deleted. Pure functions, no database. */
import type { Settings } from './settings';

interface Existing {
  portfolios: { id: number }[];
  assets: { id: number }[];
}

/**
 * The settings change that lets go of deleted portfolios and assets, or null when nothing points at one.
 * SQLite gives a deleted row's id to the next new one, so a stale id would silently pass the budget,
 * a zakat choice or a "leave out" to whatever is added next.
 */
export function forgetDeletedIds(s: Settings, now: Existing): Partial<Settings> | null {
  const portfolios = new Set(now.portfolios.map((p) => p.id));
  const assets = new Set(now.assets.map((a) => String(a.id)));
  const patch: Partial<Settings> = {};

  if (s.budgetPortfolio != null && !portfolios.has(s.budgetPortfolio)) {
    // The budget now counts all portfolios, which is new spending to warn about this month.
    patch.budgetPortfolio = null;
    patch.budgetNotified = '';
  }

  if (s.zakatPortfolios) {
    const kept = s.zakatPortfolios.filter((id) => portfolios.has(id));
    const dropped = kept.length !== s.zakatPortfolios.length;
    // Back to "all" (the default) when every portfolio left is ticked (e.g. the one left out was deleted), when
    // none of the ticked ones is left, or when one portfolio is left (the Zakat page shows no boxes then, so a
    // choice could not even be seen): zakat must not quietly count nothing because of a delete.
    const all = portfolios.size <= 1 || [...portfolios].every((id) => kept.includes(id)) || (dropped && kept.length === 0);
    if (all) patch.zakatPortfolios = null;
    else if (dropped) patch.zakatPortfolios = kept;
  }

  const overrides = Object.keys(s.zakatOverrides);
  const keptOverrides = overrides.filter((id) => assets.has(id));
  if (keptOverrides.length !== overrides.length) {
    patch.zakatOverrides = Object.fromEntries(keptOverrides.map((id) => [id, s.zakatOverrides[id]]));
  }

  return Object.keys(patch).length ? patch : null;
}
