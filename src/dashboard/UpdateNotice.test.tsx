import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { UpdateBar, UpdateCard } from '@/dashboard/UpdateNotice';

function handlers() {
  return { onClose: vi.fn(), onUpdate: vi.fn() };
}

describe('update bar', () => {
  afterEach(cleanup);

  it('says which version is out, links its release notes and offers Update and close', () => {
    const { onClose, onUpdate } = handlers();
    render(<UpdateBar latest="0.6.3" onClose={onClose} onUpdate={onUpdate} />);
    const bar = screen.getByRole('region', { name: 'Update available' });
    expect(bar.textContent).toContain('Version 0.6.3 is out');
    const notes = screen.getByRole('link', { name: 'What\'s new' });
    expect(notes.getAttribute('href')).toBe('https://github.com/Pierre-Demessence/ClaudeAnalyticsDashboard/releases/tag/v0.6.3');
    expect(notes.getAttribute('target')).toBe('_blank');
    expect(notes.getAttribute('rel')).toContain('noreferrer');
    fireEvent.click(screen.getByRole('button', { name: 'Update' }));
    expect(onUpdate).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('update card', () => {
  afterEach(cleanup);

  it('is the phone\'s notice: the version, its notes, Not now and Update', () => {
    const { onClose, onUpdate } = handlers();
    render(<UpdateCard latest="0.6.3" onClose={onClose} onUpdate={onUpdate} />);
    expect(screen.getByRole('region', { name: 'Update available' }).textContent).toContain('Version 0.6.3 is out');
    expect(screen.getByRole('link', { name: 'What\'s new' }).getAttribute('href')).toContain('/releases/tag/v0.6.3');
    fireEvent.click(screen.getByRole('button', { name: 'Update' }));
    expect(onUpdate).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
