import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { ModelRatio } from '@/core/modelRatio';

import { ModelRatiosCard } from '@/dashboard/ModelRatios';
import { TipProvider } from '@/dashboard/Tip';

const opusSonnet: ModelRatio = { days: 12, from: 'opus', high: 2.1, hours: 1.7, low: 1.4, price: 2, to: 'sonnet', volume: 0.85 };
const opusHaiku: ModelRatio = { days: 9, from: 'opus', high: 2.9, hours: 2.3, low: 1.8, price: 4, to: 'haiku', volume: 0.575 };

describe('modelRatiosCard', () => {
  afterEach(cleanup);

  it('lists each pair with its range, price and token split', () => {
    render(<ModelRatiosCard ratios={[opusSonnet, opusHaiku]} />, { wrapper: TipProvider });
    const row = screen.getByText('Sonnet').closest('tr')!;
    expect(row.textContent).toContain('1.7 h');
    expect(row.textContent).toContain('1.4–2.1');
    expect(row.textContent).toContain('range');
    expect(row.textContent).toContain('× 2.0');
    expect(row.textContent).toContain('× 0.85');
    expect(row.textContent).toContain('12');
    expect(screen.getAllByRole('row')).toHaveLength(3);
  });

  it('states behind its info icon that the ratios describe your usage, not the models', () => {
    render(<ModelRatiosCard ratios={[opusSonnet]} />, { wrapper: TipProvider });
    expect(screen.queryByText(/in your usage/i)).toBeNull();
    fireEvent.focus(screen.getByRole('button', { name: 'About model ratios' }));
    expect(screen.getByRole('tooltip').textContent).toMatch(/in your usage/i);
    expect(screen.getByRole('tooltip').textContent).toContain('10th to 90th percentile');
  });

  it('leaves out the days column when every pair has the same number', () => {
    render(<ModelRatiosCard ratios={[opusSonnet, { ...opusHaiku, days: 12 }]} />, { wrapper: TipProvider });
    expect(screen.queryByRole('columnheader', { name: 'Days' })).toBeNull();
    cleanup();
    render(<ModelRatiosCard ratios={[opusSonnet, opusHaiku]} />, { wrapper: TipProvider });
    expect(screen.getByRole('columnheader', { name: 'Days' })).toBeTruthy();
  });

  it('marks a rough ratio and explains it on demand', () => {
    render(<ModelRatiosCard ratios={[{ ...opusSonnet, lowConfidence: true }]} />, { wrapper: TipProvider });
    expect(screen.getByText('Sonnet').closest('tr')!.textContent).toContain('≈ 1.7 h');
    fireEvent.focus(screen.getByRole('button', { name: 'About this rough ratio' }));
    expect(screen.getByRole('tooltip').textContent).toContain('same days');
  });

  it('explains what is needed when there is nothing to show', () => {
    render(<ModelRatiosCard ratios={[]} />, { wrapper: TipProvider });
    expect(screen.getByText(/at least 2 hours/)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });
});
