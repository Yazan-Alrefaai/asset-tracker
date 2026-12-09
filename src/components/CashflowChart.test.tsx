// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { monthlySeries } from '../lib/cashflow';
import { DEFAULT_SETTINGS } from '../lib/settings';
import { flow } from '../lib/test-fixtures';
import { useStore } from '../state/store';
import { CashflowChart } from './CashflowChart';

beforeAll(() => {
  // The chart measures its box; jsdom has no layout, so give it a do-nothing observer.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

// Drawing a whole recharts chart in jsdom takes a second or more on a busy machine.
describe('income and expenses chart', { timeout: 20_000 }, () => {
  it('shows a month that kept nothing as zero in its tooltip, however big the amounts', async () => {
    // jsdom has no layout: give the chart a 600x240 box so it draws and answers the pointer.
    const box = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const chart = this.classList.contains('recharts-responsive-container') || this.classList.contains('recharts-wrapper');
      const [width, height] = chart ? [600, 240] : [0, 0];
      return { x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height, toJSON: () => ({}) } as DOMRect;
    });
    try {
      useStore.setState({ settings: { ...DEFAULT_SETTINGS, language: 'en' }, privacy: false });
      // $3,750,000 in and the same out at 145.7: the pound sums differ by 1.2e-7 of rounding.
      const flows = [
        flow({ kind: 'income', date: '2026-12-01', amount: 3_750_000, sypRate: 145.7 }),
        flow({ kind: 'expense', date: '2026-12-02', amount: 2_625_000, sypRate: 145.7 }),
        flow({ kind: 'expense', date: '2026-12-03', amount: 750_000, sypRate: 145.7 }),
        flow({ kind: 'expense', date: '2026-12-04', amount: 375_000, sypRate: 145.7 }),
      ];
      const { container } = render(<CashflowChart points={monthlySeries(flows, '2026-12', 1)} currency="SYP" />);
      fireEvent.mouseMove(container.querySelector('.recharts-wrapper')!, { clientX: 300, clientY: 100 });
      await act(() => new Promise((r) => setTimeout(r, 40))); // the hover is drawn on the next frame
      const tip = container.querySelector('.recharts-tooltip-wrapper')?.textContent ?? '';
      expect(tip).toContain('SYP 546,375,000');
      expect(tip).toMatch(/Net \(kept\)SYP 0$/); // was "+SYP 0.000000119"
    } finally {
      box.mockRestore();
    }
  });
});
