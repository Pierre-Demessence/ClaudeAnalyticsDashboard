import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Summary } from '@/dashboard/api';

import { buildSummary } from '@/core/summary';
import { SettingsDialog } from '@/dashboard/SettingsDialog';
import { TipProvider } from '@/dashboard/Tip';
import { ToastProvider } from '@/dashboard/Toasts';

const NOW = Date.now();
const DAY = 86_400_000;

function summary(overrides: Partial<Summary> = {}): Summary {
  return {
    ...buildSummary({
      endpointEnabled: true,
      now: NOW,
      planHistory: [],
      records: [],
      snapshots: [{ source: 'endpoint', ts: new Date(NOW).toISOString(), weekly: 30, weeklyResetsAt: new Date(NOW + 2 * DAY).toISOString() }],
      timeZone: 'UTC',
    }),
    status: { endpointResult: 'ok' },
    ...overrides,
  };
}

function renderDialog(data = summary(), busy = false, error?: string, checksForUpdates = true) {
  const props = {
    busy,
    checksForUpdates,
    error,
    onClose: vi.fn(),
    onSaveSettings: vi.fn(async (_settings: unknown) => true),
    summary: data,
  };
  render(<TipProvider><ToastProvider><SettingsDialog {...props} open /></ToastProvider></TipProvider>);
  return props;
}

const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));

describe('settings dialog', () => {
  // Testing Library only cleans up automatically with Vitest globals, which this project does not use.
  afterEach(cleanup);

  it('is a dialog named Settings, closed by Cancel and by the close button', async () => {
    const { onClose } = renderDialog();
    expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('has the version check on by default, as its own switch after the usage endpoint\'s', async () => {
    renderDialog();
    const check = await screen.findByRole('switch', { name: 'Check for new versions' }) as HTMLInputElement;
    expect(check.checked).toBe(true);
    const switches = screen.getAllByRole('switch');
    expect(switches.map(s => s.id)).toEqual(['endpoint-switch', 'update-check-switch']);
  });

  it('sends updateCheck when the version check is switched off, and only then', async () => {
    const { onSaveSettings } = renderDialog();
    fireEvent.click(await screen.findByRole('switch', { name: 'Check for new versions' }));
    save();
    expect(onSaveSettings).toHaveBeenCalledWith({ updateCheck: false });
  });

  it('shows the switch off when the setting is off, and switches it on', async () => {
    const { onSaveSettings } = renderDialog(summary({ updateCheck: false }));
    const check = await screen.findByRole('switch', { name: 'Check for new versions' }) as HTMLInputElement;
    expect(check.checked).toBe(false);
    fireEvent.click(check);
    save();
    expect(onSaveSettings).toHaveBeenCalledWith({ updateCheck: true });
  });

  it('has no version check switch on an install that never checks', async () => {
    renderDialog(summary(), false, undefined, false);
    await screen.findByRole('dialog');
    expect(screen.queryByRole('switch', { name: 'Check for new versions' })).toBeNull();
  });

  it('renders nothing while closed', () => {
    render(<TipProvider><ToastProvider><SettingsDialog busy={false} checksForUpdates onClose={vi.fn()} onSaveSettings={vi.fn()} open={false} summary={summary()} /></ToastProvider></TipProvider>);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('saves nothing until Save, then sends only the changed settings together', async () => {
    const { onClose, onSaveSettings } = renderDialog();
    const fiveHour = screen.getByLabelText('5-hour window') as HTMLInputElement;
    const week = screen.getByLabelText('Week') as HTMLInputElement;
    expect(fiveHour.value).toBe('95');
    expect(week.value).toBe('98');
    fireEvent.change(fiveHour, { target: { value: '98' } });
    fireEvent.change(week, { target: { value: '99' } });
    fireEvent.click(screen.getByRole('switch', { name: 'Usage endpoint' }));
    expect(onSaveSettings).not.toHaveBeenCalled();
    save();
    expect(onSaveSettings).toHaveBeenCalledTimes(1);
    expect(onSaveSettings).toHaveBeenCalledWith({ endpointEnabled: false, limitThreshold: 98, weekLimitThreshold: 99 });
    // A save closes the dialog and confirms with a toast.
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Settings saved')).toBeTruthy();
  });

  it('just closes when nothing changed', () => {
    const { onClose, onSaveSettings } = renderDialog();
    save();
    expect(onSaveSettings).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('removes the toast on its own', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderDialog();
      fireEvent.change(screen.getByLabelText('5-hour window'), { target: { value: '90' } });
      save();
      expect(await screen.findByText('Settings saved')).toBeTruthy();
      await act(async () => vi.advanceTimersByTime(6000));
      await waitFor(() => expect(screen.queryByText('Settings saved')).toBeNull());
    }
    finally {
      vi.useRealTimers();
    }
  });

  it('saves the check interval, and explains values outside 15 to 1440 next to the field', () => {
    const { onSaveSettings } = renderDialog();
    const input = screen.getByLabelText('Check every') as HTMLInputElement;
    expect(input.value).toBe('15');
    fireEvent.change(input, { target: { value: '5' } });
    save();
    expect(onSaveSettings).not.toHaveBeenCalled();
    expect(screen.getByText('A whole number of minutes from 15 to 1440')).toBeTruthy();
    expect(input.getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(input, { target: { value: '60' } });
    expect(screen.queryByText('A whole number of minutes from 15 to 1440')).toBeNull();
    save();
    expect(onSaveSettings).toHaveBeenCalledWith({ throttleMinutes: 60 });
  });

  it('hides the check interval while the endpoint is off, and leaves its edit unsent', () => {
    const { onSaveSettings } = renderDialog();
    fireEvent.change(screen.getByLabelText('Check every'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('switch', { name: 'Usage endpoint' }));
    expect(screen.queryByLabelText('Check every')).toBeNull();
    save();
    expect(onSaveSettings).toHaveBeenCalledWith({ endpointEnabled: false });
  });

  it('has nothing to save when only the hidden check interval was edited', () => {
    const { onClose, onSaveSettings } = renderDialog({ ...summary(), endpointEnabled: false });
    const endpoint = screen.getByRole('switch', { name: 'Usage endpoint' });
    fireEvent.click(endpoint);
    fireEvent.change(screen.getByLabelText('Check every'), { target: { value: '30' } });
    fireEvent.click(endpoint);
    save();
    expect(onSaveSettings).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps the settings editable while a request runs, so the auto-reload does not take the focus away', () => {
    renderDialog(summary({ detectedPlan: 'max20' }), true);
    fireEvent.change(screen.getByLabelText('5-hour window'), { target: { value: '90' } });
    for (const control of [screen.getByLabelText('Plan', { selector: '#plan-select' }), screen.getByRole('switch', { name: 'Usage endpoint' }), screen.getByLabelText('Check every'), screen.getByLabelText('5-hour window'), screen.getByLabelText('Week'), screen.getByRole('button', { name: 'Switch to Ultra' })])
      expect((control as HTMLInputElement).disabled).toBe(false);
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('opens the advanced section to show a wrong threshold', () => {
    const { onSaveSettings } = renderDialog();
    const details = screen.getByText('Advanced', { selector: 'summary' }).closest('details')!;
    expect(details.open).toBe(false);
    fireEvent.change(screen.getByLabelText('Week'), { target: { value: '120' } });
    save();
    expect(onSaveSettings).not.toHaveBeenCalled();
    expect(details.open).toBe(true);
    expect(screen.getByText('A whole number from 50 to 100')).toBeTruthy();
  });

  it('keeps the dialog open with the edits when the save fails', async () => {
    const props = renderDialog();
    props.onSaveSettings.mockResolvedValueOnce(false);
    const input = screen.getByLabelText('5-hour window') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '90' } });
    save();
    expect((await screen.findByRole('alert')).textContent).toBe('Not saved: your changes are kept.');
    expect(input.value).toBe('90');
    expect(props.onClose).not.toHaveBeenCalled();
    expect(screen.queryByText('Settings saved')).toBeNull();
  });

  it('shows the server\'s message when the save fails', async () => {
    const props = renderDialog(summary(), false, 'Disk full');
    props.onSaveSettings.mockResolvedValueOnce(false);
    fireEvent.change(screen.getByLabelText('5-hour window'), { target: { value: '90' } });
    save();
    expect((await screen.findByRole('alert')).textContent).toBe('Not saved: Disk full');
  });

  it('explains the endpoint\'s token use without toggling it', () => {
    renderDialog();
    const checkbox = screen.getByRole('switch', { name: 'Usage endpoint' }) as HTMLInputElement;
    const info = screen.getByRole('button', { name: 'About the usage endpoint' });
    fireEvent.focus(info);
    expect(screen.getByRole('tooltip').textContent).toContain('login token');
    fireEvent.click(info);
    expect(checkbox.checked).toBe(true);
  });

  describe('turning the endpoint on', () => {
    const turnOn = () => {
      const props = renderDialog({ ...summary(), endpointEnabled: false });
      fireEvent.click(screen.getByRole('switch', { name: 'Usage endpoint' }));
      save();
      return props;
    };

    it('asks to confirm the token use before saving', async () => {
      const { onSaveSettings } = turnOn();
      const dialog = await screen.findByRole('alertdialog', { name: 'Turn on the usage endpoint?' });
      expect(dialog.textContent).toContain('Sent only to api.anthropic.com');
      expect(onSaveSettings).not.toHaveBeenCalled();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Turn on and save' }));
      expect(onSaveSettings).toHaveBeenCalledWith({ endpointEnabled: true });
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    });

    it('sends nothing and keeps the edit when cancelled', async () => {
      const { onSaveSettings } = turnOn();
      fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(onSaveSettings).not.toHaveBeenCalled();
      expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy();
      expect((screen.getByRole('switch', { name: 'Usage endpoint' }) as HTMLInputElement).checked).toBe(true);
    });

    it('cancels on Escape, leaving the Settings dialog open', async () => {
      const { onClose, onSaveSettings } = turnOn();
      await screen.findByRole('alertdialog');
      fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(onSaveSettings).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy();
    });
  });

  it('keeps a field empty while it is being retyped', () => {
    renderDialog();
    const input = screen.getByLabelText('Check every') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '' } });
    expect(input.value).toBe('');
  });

  it('offers the detected plan, and picking it adds a detected period from now', () => {
    const data = summary({
      detected: 'max5',
      planHistory: [{ from: '2026-01-01T00:00:00.000Z', plan: 'max5', source: 'manual' }],
      planSource: 'manual',
    });
    const { onSaveSettings } = renderDialog({ ...data, plan: 'max5' });
    const select = screen.getByLabelText('Plan', { selector: '#plan-select' }) as HTMLSelectElement;
    expect(select.value).toBe('max5');
    expect(within(select).getByRole('option', { name: 'Detected: Max' })).toBeTruthy();
    fireEvent.change(select, { target: { value: 'detected' } });
    expect(onSaveSettings).not.toHaveBeenCalled();
    save();
    const { planHistory } = onSaveSettings.mock.calls[0]![0] as { planHistory: { plan: string; source: string }[] };
    expect(planHistory.at(-1)).toMatchObject({ plan: 'max5', source: 'detected' });
  });

  it('selects Detected while a detected period is active, and picking a plan adds a manual one', () => {
    const data = summary({ detected: 'max5', plan: 'max5', planHistory: [{ from: '2026-01-01T00:00:00.000Z', plan: 'max5', source: 'detected' }], planSource: 'detected' });
    const { onSaveSettings } = renderDialog(data);
    const select = screen.getByLabelText('Plan', { selector: '#plan-select' }) as HTMLSelectElement;
    expect(select.value).toBe('detected');
    fireEvent.change(select, { target: { value: 'pro' } });
    save();
    const { planHistory } = onSaveSettings.mock.calls[0]![0] as { planHistory: { plan: string; source: string }[] };
    expect(planHistory.at(-1)).toMatchObject({ plan: 'pro', source: 'manual' });
  });

  it('keeps the plan assumed so far when choosing the first plan period', () => {
    const { onSaveSettings } = renderDialog();
    fireEvent.change(screen.getByLabelText('Plan', { selector: '#plan-select' }), { target: { value: 'max5' } });
    save();
    const { planHistory } = onSaveSettings.mock.calls[0]![0] as { planHistory: { from: string; plan: string }[] };
    expect(planHistory.map(p => p.plan)).toEqual(['pro', 'max5']);
    expect(planHistory[0]!.from).toBe(new Date(0).toISOString());
  });

  it('offers to switch to a detected plan that differs from the setting', () => {
    const { onSaveSettings } = renderDialog(summary({
      detected: 'max20',
      detectedPlan: 'max20',
      planHistory: [{ from: '2026-01-01T00:00:00.000Z', plan: 'pro', source: 'manual' }],
    }));
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Ultra' }));
    expect(onSaveSettings).not.toHaveBeenCalled();
    expect((screen.getByLabelText('Plan', { selector: '#plan-select' }) as HTMLSelectElement).value).toBe('max20');
    save();
    expect((onSaveSettings.mock.calls[0]![0] as { planHistory: { plan: string }[] }).planHistory.at(-1)?.plan).toBe('max20');
  });
});
