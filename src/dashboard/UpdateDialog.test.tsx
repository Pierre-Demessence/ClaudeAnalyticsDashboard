import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Install } from '@/core/types';

import { ToastProvider } from '@/dashboard/Toasts';
import { UpdateDialog } from '@/dashboard/UpdateDialog';

function renderDialog(install: Install, open = true) {
  const onClose = vi.fn();
  render(<ToastProvider><UpdateDialog install={install} latest="0.6.3" onClose={onClose} open={open} version="0.6.2" /></ToastProvider>);
  return onClose;
}

describe('update dialog', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('names the new version, the running one and the release notes', async () => {
    renderDialog('npm');
    const dialog = within(await screen.findByRole('dialog', { name: 'Update to 0.6.3' }));
    expect(dialog.getByText(/You have 0\.6\.2\./)).toBeTruthy();
    expect(dialog.getByRole('link', { name: 'What\'s new in 0.6.3' }).getAttribute('href')).toContain('/releases/tag/v0.6.3');
  });

  it('gives the two npm commands in one box, install then restart', async () => {
    renderDialog('npm');
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('Run these in a terminal:')).toBeTruthy();
    expect(dialog.getByRole('code').textContent).toBe('npm install -g claude-analytics-dashboard@latest\nclaude-analytics-dashboard start --background --no-open');
  });

  it('gives the two Docker commands in one box', async () => {
    renderDialog('docker');
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('In the folder of your compose.yaml, run:')).toBeTruthy();
    expect(dialog.getByRole('code').textContent).toBe('docker compose pull\ndocker compose up -d');
  });

  it('copies both lines of the box with its button, and confirms with a toast', async () => {
    const writeText = vi.fn(async (_text: string) => {});
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    renderDialog('docker');
    fireEvent.click(await screen.findByRole('button', { name: 'Copy the commands' }));
    expect(writeText).toHaveBeenCalledWith('docker compose pull\ndocker compose up -d');
    expect(await screen.findByText('Copied')).toBeTruthy();
  });

  it('says so when the clipboard refuses the write or is missing', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async () => Promise.reject(new Error('denied'))) } });
    renderDialog('npm');
    fireEvent.click(await screen.findByRole('button', { name: 'Copy the commands' }));
    expect(await screen.findByText(/Couldn't copy/)).toBeTruthy();
    cleanup();
    vi.stubGlobal('navigator', {});
    renderDialog('npm');
    fireEvent.click(await screen.findByRole('button', { name: 'Copy the commands' }));
    expect(await screen.findByText(/Couldn't copy/)).toBeTruthy();
  });

  it('closes with Close and with the close button', async () => {
    const onClose = renderDialog('npm');
    await screen.findByRole('dialog');
    const [cross, foot] = screen.getAllByRole('button', { name: 'Close' });
    expect(foot!.textContent).toBe('Close');
    fireEvent.click(foot!);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    fireEvent.click(cross!);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(2));
  });

  it('renders nothing while closed', () => {
    renderDialog('npm', false);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
