import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { ModelRatio } from '@/core/modelRatio';

import { ModelRatiosCard } from '@/dashboard/ModelRatios';
import { TipProvider } from '@/dashboard/Tip';

const opusSonnet: ModelRatio = { days: 12, from: 'opus', high: 2.1, hours: 1.7, low: 1.4, price: 2, to: 'sonnet', volume: 0.85 };
const opusHaiku: ModelRatio = { days: 9, from: 'opus', high: 2.9, hours: 2.3, low: 1.8, price: 4, to: 'haiku', volume: 0.575 };
const sonnetHaiku: ModelRatio = { days: 8, from: 'sonnet', high: 1.6, hours: 1.4, low: 1.2, price: 2, to: 'haiku', volume: 0.7 };

const rowOf = (family: string) => screen.getByRole('rowheader', { name: family }).closest('tr')!;
const cellsOf = (family: string) => within(rowOf(family)).getAllByRole('cell').map(cell => cell.textContent);
const columns = () => screen.getAllByRole('columnheader').map(th => th.textContent);

describe('modelRatiosCard', () => {
  afterEach(cleanup);

  it('names each model once: heavier ones down the side, lighter ones across, each pair once', () => {
    render(<ModelRatiosCard ratios={[opusSonnet, opusHaiku, sonnetHaiku]} />, { wrapper: TipProvider });
    expect(columns()).toEqual(['1 h of', 'Sonnet', 'Haiku', 'Hours', 'Price/token', 'Tokens/h', 'Hours', 'Price/token', 'Tokens/h']);
    expect(screen.getAllByRole('rowheader').map(th => th.querySelector('.ratio-family')!.textContent)).toEqual(['Opus', 'Sonnet']);
    expect(cellsOf('Opus').slice(0, 4)).toEqual(['1.7 h range 1.4–2.1', '× 2.0', '× 0.85', '2.3 h range 1.8–2.9']);
    expect(cellsOf('Sonnet')).toEqual(['', '', '', '1.4 h range 1.2–1.6', '× 2.0', '× 0.70']);
  });

  it('leaves a pair that was not measured empty, above the staircase too', () => {
    render(<ModelRatiosCard ratios={[opusSonnet, sonnetHaiku]} />, { wrapper: TipProvider });
    expect(cellsOf('Opus')).toEqual(['1.7 h range 1.4–2.1', '× 2.0', '× 0.85', '', '', '']);
  });

  it('labels the lines of a phone\'s stacked rows with the model and the metric', () => {
    render(<ModelRatiosCard ratios={[opusSonnet, opusHaiku, sonnetHaiku]} />, { wrapper: TipProvider });
    const cells = within(rowOf('Sonnet')).getAllByRole('cell');
    expect(cells.map(cell => cell.getAttribute('data-label'))).toEqual(['Sonnet · Hours', 'Sonnet · Price/token', 'Sonnet · Tokens/h', 'Haiku · Hours', 'Haiku · Price/token', 'Haiku · Tokens/h']);
    expect(cells.map(cell => cell.hasAttribute('data-empty'))).toEqual([true, true, true, false, false, false]);
  });

  it('gives the days behind a pair on demand', () => {
    render(<ModelRatiosCard ratios={[opusSonnet]} />, { wrapper: TipProvider });
    fireEvent.focus(within(rowOf('Opus')).getAllByRole('cell')[0]!);
    const readout = screen.getByRole('tooltip').textContent;
    expect(readout).toContain('Opus vs Sonnet');
    expect(readout).toContain('12 days measured');
    expect(readout).not.toContain('× 2.0');
  });

  it('reads a pair the other way round when its lighter model came out heavier on the days compared', () => {
    // Over the range Opus is heavier (it is worth hours of both others), but on the days it shared with Sonnet, Sonnet was.
    const flipped: ModelRatio = { ...opusSonnet, from: 'sonnet', high: 1.25, hours: 1.25, low: 1.25, price: 0.5, to: 'opus', volume: 2.5 };
    render(<ModelRatiosCard ratios={[flipped, opusHaiku, sonnetHaiku]} />, { wrapper: TipProvider });
    expect(columns().slice(0, 3)).toEqual(['1 h of', 'Sonnet', 'Haiku']);
    expect(cellsOf('Opus').slice(0, 3)).toEqual(['0.8 h range 0.8–0.8', '× 2.0', '× 0.40']);
  });

  it('has no subtitle, and says behind its info icon what a ratio means, subagents included', () => {
    render(<ModelRatiosCard ratios={[opusSonnet]} />, { wrapper: TipProvider });
    expect(screen.queryByText(/subagents|4 weeks|active use/i)).toBeNull();
    fireEvent.focus(screen.getByRole('button', { name: 'About model ratios' }));
    expect(screen.getByRole('tooltip').textContent).toMatch(/its subagents included, uses as much of your limit/);
  });

  it('marks a rough ratio and explains it on demand', () => {
    render(<ModelRatiosCard ratios={[{ ...opusSonnet, lowConfidence: true }]} />, { wrapper: TipProvider });
    const cell = within(rowOf('Opus')).getAllByRole('cell')[0]!;
    expect(cell.textContent).toContain('≈ 1.7 h');
    fireEvent.focus(cell);
    expect(screen.getByRole('tooltip').textContent).toContain('few days');
  });

  it('explains what is needed when there is nothing to show', () => {
    render(<ModelRatiosCard ratios={[]} />, { wrapper: TipProvider });
    expect(screen.getByText(/at least 2 hours/)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });
});
