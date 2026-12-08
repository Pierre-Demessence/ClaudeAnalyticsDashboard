import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Install } from '@/core/types';

import { loadHealth, reloadPage, startUpdate } from '@/dashboard/api';
import { ToastProvider } from '@/dashboard/Toasts';
import { UpdateDialog } from '@/dashboard/UpdateDialog';

vi.mock('@/dashboard/api', () => ({
  loadHealth: vi.fn(),
  reloadPage: vi.fn(),
  startUpdate: vi.fn(),
}));

const INSTALL = 'npm install -g claude-analytics-dashboard@latest';
const START = 'claude-analytics-dashboard start --background --no-open';

function renderDialog(install: Install, open = true) {
  const onClose = vi.fn();
  render(<ToastProvider><UpdateDialog install={install} latest="0.6.3" onClose={onClose} open={open} version="0.6.2" /></ToastProvider>);
  return onClose;
}

describe('update dialog', () => {
  beforeEach(() => {
    vi.mocked(startUpdate).mockResolvedValue({ version: '0.6.3' });
    vi.mocked(loadHealth).mockResolvedValue({ version: '0.6.2' });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  it('names the new version, the running one and the release notes', async () => {
    renderDialog('npm');
    const dialog = within(await screen.findByRole('dialog', { name: 'Update to 0.6.3' }));
    expect(dialog.getByText(/You have 0\.6\.2\./)).toBeTruthy();
    expect(dialog.getByRole('link', { name: 'What\'s new in 0.6.3' }).getAttribute('href')).toContain('/releases/tag/v0.6.3');
  });

  it('offers Update now on a global npm install, with one line on what happens and no commands', async () => {
    renderDialog('npm');
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('The dashboard installs it with npm and restarts. This page reloads when it\'s done.')).toBeTruthy();
    expect(dialog.getByRole('button', { name: 'Update now' })).toBeTruthy();
    expect(dialog.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(dialog.queryByRole('code')).toBeNull();
  });

  it('gives the two Docker commands in one box and no Update now', async () => {
    renderDialog('docker');
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('In the folder of your compose.yaml, run:')).toBeTruthy();
    expect(dialog.getByRole('code').textContent).toBe('docker compose pull\ndocker compose up -d');
    expect(dialog.queryByRole('button', { name: 'Update now' })).toBeNull();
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
    renderDialog('docker');
    fireEvent.click(await screen.findByRole('button', { name: 'Copy the commands' }));
    expect(await screen.findByText(/Couldn't copy/)).toBeTruthy();
    cleanup();
    vi.stubGlobal('navigator', {});
    renderDialog('docker');
    fireEvent.click(await screen.findByRole('button', { name: 'Copy the commands' }));
    expect(await screen.findByText(/Couldn't copy/)).toBeTruthy();
  });

  it('closes with Cancel and with the close button', async () => {
    const onClose = renderDialog('npm');
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(2));
  });

  it('renders nothing while closed', () => {
    renderDialog('npm', false);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  describe('update now', () => {
    it('shows the progress, cannot be closed, then reloads once the new version answers', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.mocked(loadHealth)
        .mockResolvedValueOnce({ version: '0.6.2' })
        .mockRejectedValueOnce(new Error('restarting'))
        .mockResolvedValue({ version: '0.6.3' });
      const onClose = renderDialog('npm');
      fireEvent.click(await screen.findByRole('button', { name: 'Update now' }));

      const dialog = within(screen.getByRole('dialog'));
      expect(await dialog.findByText('Updating to 0.6.3…')).toBeTruthy();
      expect(dialog.getByText('This page reloads when it\'s done.')).toBeTruthy();
      expect((dialog.getAllByRole('button', { name: 'Close' }) as HTMLButtonElement[]).every(button => button.disabled)).toBe(true);
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(onClose).not.toHaveBeenCalled();
      expect(reloadPage).not.toHaveBeenCalled();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_000);
      });
      expect(reloadPage).toHaveBeenCalledTimes(1);
      expect(onClose).not.toHaveBeenCalled();
    });

    it('shows the reason and the commands when npm fails, and can be closed', async () => {
      vi.mocked(startUpdate).mockRejectedValue(new Error('npm needs admin rights'));
      const onClose = renderDialog('npm');
      fireEvent.click(await screen.findByRole('button', { name: 'Update now' }));

      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toBe('The update failed: npm needs admin rights.');
      expect(alert.className).toContain('critical');
      const dialog = within(screen.getByRole('dialog'));
      expect(dialog.getByText('Run these in a terminal instead:')).toBeTruthy();
      expect(dialog.getByRole('code').textContent).toBe(`${INSTALL}\n${START}`);
      expect(reloadPage).not.toHaveBeenCalled();

      fireEvent.click(dialog.getAllByRole('button', { name: 'Close' }).at(-1)!);
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    });

    it('ends the reason with one period, whether npm\'s line has one or not', async () => {
      vi.mocked(startUpdate).mockRejectedValue(new Error('No matching version found.'));
      renderDialog('npm');
      fireEvent.click(await screen.findByRole('button', { name: 'Update now' }));
      expect((await screen.findByRole('alert')).textContent).toBe('The update failed: No matching version found.');
    });

    it('waits for the version the server installed, not the one the dialog names', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.mocked(startUpdate).mockResolvedValue({ version: '0.6.4' });
      vi.mocked(loadHealth).mockResolvedValue({ version: '0.6.4' });
      renderDialog('npm');
      fireEvent.click(await screen.findByRole('button', { name: 'Update now' }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      expect(reloadPage).toHaveBeenCalledTimes(1);
    });

    it('says the server did not answer when the request itself fails', async () => {
      vi.mocked(startUpdate).mockRejectedValue(new TypeError('Failed to fetch'));
      renderDialog('npm');
      fireEvent.click(await screen.findByRole('button', { name: 'Update now' }));
      expect((await screen.findByRole('alert')).textContent).toBe('The update failed: the dashboard did not answer.');
    });

    it('shows the restart command alone when the new version does not answer within two minutes', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      renderDialog('npm');
      fireEvent.click(await screen.findByRole('button', { name: 'Update now' }));
      await screen.findByText('Updating to 0.6.3…');

      await act(async () => {
        await vi.advanceTimersByTimeAsync(121_000);
      });
      const dialog = within(screen.getByRole('dialog'));
      expect(dialog.getByText(/0\.6\.3 is installed, but it did not start/)).toBeTruthy();
      expect(dialog.getByRole('code').textContent).toBe(START);
      expect(reloadPage).not.toHaveBeenCalled();
      expect((dialog.getAllByRole('button', { name: 'Close' }) as HTMLButtonElement[]).some(button => button.disabled)).toBe(false);
    });

    it('starts from the first view again after being closed', async () => {
      vi.mocked(startUpdate).mockRejectedValue(new Error('npm needs admin rights'));
      renderDialog('npm');
      fireEvent.click(await screen.findByRole('button', { name: 'Update now' }));
      await screen.findByRole('alert');
      fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!);
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
      expect(await screen.findByRole('button', { name: 'Update now' })).toBeTruthy();
    });
  });
});
