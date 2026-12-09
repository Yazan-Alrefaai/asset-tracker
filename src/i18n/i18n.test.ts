import { describe, expect, it } from 'vitest';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from '../lib/cashflow';
import { ar } from './ar';
import { en } from './en';

/** "a.b.c" → value type, for every leaf of a messages object. */
function leaves(o: unknown, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object') for (const [kk, vv] of leaves(v, key)) out.set(kk, vv);
    else out.set(key, typeof v);
  }
  return out;
}

describe('messages', () => {
  it('Arabic has exactly the same keys and kinds of values as English', () => {
    expect([...leaves(ar).entries()].sort()).toEqual([...leaves(en).entries()].sort());
  });

  it('has no empty text in either language', () => {
    for (const lang of [en, ar]) {
      for (const [key, kind] of leaves(lang)) {
        if (kind !== 'string') continue;
        const value = key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], lang);
        expect(String(value).trim(), key).not.toBe('');
      }
    }
  });

  it('names every built-in income and expense category, and nothing else', () => {
    for (const lang of [en, ar]) {
      expect(Object.keys(lang.cashflow.incomeCategories).sort()).toEqual([...INCOME_CATEGORIES].sort());
      expect(Object.keys(lang.cashflow.expenseCategories).sort()).toEqual([...EXPENSE_CATEGORIES].sort());
    }
  });

  it('uses Arabic plural forms for entry counts', () => {
    expect(ar.cashflow.entries(1)).toBe('قيد واحد');
    expect(ar.cashflow.entries(2)).toBe('قيدان');
    expect(ar.cashflow.entries(5)).toBe('5 قيود');
    expect(ar.cashflow.entries(25)).toBe('25 قيداً');
    expect(en.cashflow.entries(1)).toBe('1 entry');
    expect(en.cashflow.entries(3)).toBe('3 entries');
  });

  it('uses the right Arabic form for every count: 1, 2, 3 to 10, 11 to 99, and past 100 by the last two digits', () => {
    const N = [0, 1, 2, 3, 10, 11, 15, 99, 100, 101, 102, 103, 111];
    const forms = (f: (n: number) => string) => Object.fromEntries(N.map((n) => [n, f(n)]));
    /** The expected text for each n, from its form: one, two, few (3-10), many (11-99) and other (0, 100, 101, 102). */
    const table = (one: string, two: string, few: string, many: string, other: string) =>
      Object.fromEntries(
        N.map((n) => {
          const r = n % 100;
          const form = n === 1 ? one : n === 2 ? two : r >= 3 && r <= 10 ? few : r >= 11 ? many : other;
          return [n, form.replace('#', String(n))];
        }),
      );

    expect(forms(ar.settings.minutes)).toEqual(table('دقيقة', 'دقيقتين', '# دقائق', '# دقيقة', '# دقيقة'));
    expect(forms(ar.dashboard.missing)).toEqual(
      table('أصل واحد بلا سعر بعد', 'أصلان بلا سعر بعد', '# أصول بلا سعر بعد', '# أصلاً بلا سعر بعد', '# أصل بلا سعر بعد'),
    );
    expect(forms(ar.emergency.missing)).toEqual(
      table(
        'أصل نقدي واحد ليس له سعر بعد ولم يُحتسب.',
        'أصلان نقديان ليس لهما سعر بعد ولم يُحتسبا.',
        '# أصول نقدية ليس لها سعر بعد ولم تُحتسب.',
        '# أصلاً نقدياً ليس لها سعر بعد ولم تُحتسب.',
        '# أصل نقدي ليس لها سعر بعد ولم تُحتسب.',
      ),
    );
    expect(forms(ar.portfolios.assets)).toEqual(table('أصل واحد', 'أصلان', '# أصول', '# أصلاً', '# أصل'));
    expect(forms(ar.cashflow.entries)).toEqual(table('قيد واحد', 'قيدان', '# قيود', '# قيداً', '# قيد'));
    expect(forms(ar.recurring.added)).toEqual(
      table('أُضيف قيد متكرر واحد', 'أُضيف قيدان متكرران', 'أُضيفت # قيود متكررة', 'أُضيف # قيداً متكرراً', 'أُضيف # قيد متكرر'),
    );
    expect(forms(ar.importFlows.toAdd)).toEqual(table('سيُضاف قيد واحد', 'سيُضاف قيدان', 'ستُضاف # قيود', 'سيُضاف # قيداً', 'سيُضاف # قيد'));
    expect(forms(ar.importFlows.confirm)).toEqual(table('إضافة قيد واحد', 'إضافة قيدين', 'إضافة # قيود', 'إضافة # قيداً', 'إضافة # قيد'));
    expect(forms(ar.budget.daysLeft)).toEqual(
      table('بقي يوم واحد من الشهر', 'بقي يومان من الشهر', 'بقيت # أيام من الشهر', 'بقي # يوماً من الشهر', 'بقي # يوم من الشهر'),
    );
    expect(forms(ar.lock.wrongPin)).toEqual(
      table(
        'الرمز غير صحيح. بقيت محاولة واحدة قبل انتظار قصير.',
        'الرمز غير صحيح. بقيت محاولتان قبل انتظار قصير.',
        'الرمز غير صحيح. بقيت # محاولات قبل انتظار قصير.',
        'الرمز غير صحيح. بقيت # محاولة قبل انتظار قصير.',
        'الرمز غير صحيح. بقيت # محاولة قبل انتظار قصير.',
      ),
    );
    // Days standing alone, and minutes and seconds after "بعد", where the dual takes its genitive form.
    expect(forms((n) => ar.priceHistory.since('x', n).split(' · ')[1])).toEqual(table('يوم واحد', 'يومان', '# أيام', '# يوماً', '# يوم'));
    expect(forms(ar.lock.afterIdle)).toEqual(
      table('بعد دقيقة واحدة دون استخدام', 'بعد دقيقتين دون استخدام', 'بعد # دقائق دون استخدام', 'بعد # دقيقة دون استخدام', 'بعد # دقيقة دون استخدام'),
    );
    const wait = (s: number) => ar.lock.wait(s).replace('محاولات خاطئة كثيرة. حاول مجدداً بعد ', '');
    expect([1, 2, 3, 10, 11, 30, 59, 62, 90, 120, 240, 300].map(wait)).toEqual([
      'ثانية واحدة.',
      'ثانيتين.',
      '3 ثوانٍ.',
      '10 ثوانٍ.',
      '11 ثانية.',
      '30 ثانية.',
      '59 ثانية.',
      'دقيقة واحدة وثانيتين.',
      'دقيقة واحدة و30 ثانية.',
      'دقيقتين.',
      '4 دقائق.',
      '5 دقائق.',
    ]);
    // Months of spending the cash covers, shown with one decimal: by the last two digits too.
    expect([2.4, 4, 10.5, 12, 100, 103, 111].map((v) => ar.emergency.months(v, v.toFixed(1)))).toEqual([
      '2.4 شهر',
      '4.0 أشهر',
      '10.5 شهراً',
      '12.0 شهراً',
      '100.0 شهر',
      '103.0 أشهر',
      '111.0 شهراً',
    ]);
  });

  it('uses the English singular for 1 only', () => {
    expect(en.settings.minutes(1)).toBe('1 minute');
    expect(en.settings.minutes(15)).toBe('15 minutes');
    expect(en.dashboard.missing(2)).toBe('2 assets have no price yet');
    expect(en.emergency.missing(11)).toBe('11 cash holdings have no rate yet and are not counted.');
  });
});
