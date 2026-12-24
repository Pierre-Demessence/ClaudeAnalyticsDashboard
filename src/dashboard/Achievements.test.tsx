import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Achievements as Answer } from '@/core/achievements';

import { Achievements } from '@/dashboard/Achievements';

afterEach(cleanup);

const ctx = { now: Date.parse('2026-12-24T12:00:00Z'), timeZone: 'UTC' };

const answer: Answer = {
  tracks: [
    { id: 'tokens', since: '2026-11-11', tier: 3, value: 35.6e9 },
    { id: 'streak', tier: 0, value: 2 },
    { id: 'projects', since: '2026-10-01', tier: 5, value: 112 },
  ],
};

const card = (name: string) => screen.getByRole('heading', { name }).closest('li')!;

describe('achievements', () => {
  it('shows each track of the answer with its figure, its tier, the day and the next goal', () => {
    render(<Achievements ctx={ctx} state={{ answer }} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    const tokens = within(card('Tokens'));
    expect(tokens.getByText('35.6bn')).toBeTruthy();
    expect(tokens.getByText('Gold since 11 Nov')).toBeTruthy();
    expect(tokens.getByText('Platinum at 100bn')).toBeTruthy();
    expect(within(card('Longest streak')).getByText('Bronze at 3 days')).toBeTruthy();
    expect(card('Projects').textContent).not.toContain(' at ');
  });

  it('fills each ring toward the next tier in its color, and at diamond in full', () => {
    render(<Achievements ctx={ctx} state={{ answer }} />);
    const arc = (name: string) => card(name).querySelector('.achievement-arc')!;
    expect(arc('Tokens').getAttribute('class')).toContain('tier-4');
    expect(arc('Tokens').getAttribute('stroke-dasharray')).toBe('35.6 100');
    expect(arc('Projects').getAttribute('class')).toContain('tier-5');
    expect(arc('Projects').getAttribute('stroke-dasharray')).toBe('100 100');
    expect(card('Longest streak').querySelector('.medal')!.getAttribute('class')).toBe('medal');
  });

  it('has Share above the medals on a phone, and none before the first call', () => {
    const onShare = vi.fn();
    const { rerender } = render(<Achievements ctx={ctx} onShare={onShare} state={{ answer }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(onShare).toHaveBeenCalledOnce();
    rerender(<Achievements ctx={ctx} onShare={onShare} state={{ answer: { tracks: [] } }} />);
    expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
  });

  it('says there is no usage yet without any stored call', () => {
    render(<Achievements ctx={ctx} state={{ answer: { tracks: [] } }} />);
    expect(screen.getByText('No usage yet.')).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('says it is loading, or why it could not load', () => {
    const { rerender } = render(<Achievements ctx={ctx} state={{}} />);
    expect(screen.getByRole('status').textContent).toBe('Loading…');
    rerender(<Achievements ctx={ctx} state={{ error: 'Nope' }} />);
    expect(screen.getByRole('alert').textContent).toBe('Nope');
    expect(screen.queryByRole('status')).toBeNull();
    // A reload that fails keeps the last answer.
    rerender(<Achievements ctx={ctx} state={{ answer, error: 'Nope' }} />);
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
  });
});
