import type { FormEvent } from 'react';

import { Dialog } from '@base-ui/react/dialog';
import { ChevronRight, CircleAlert, KeyRound, X } from 'lucide-react';
import { useState } from 'react';

import type { Plan } from '@/core/types';
import type { SettingsUpdate, Summary } from '@/dashboard/api';

import { PLAN_LABELS, PLANS } from '@/core/plans';
import { ConfirmDialog } from '@/dashboard/ConfirmDialog';
import { withPeriod } from '@/dashboard/planPeriods';
import { InfoTip } from '@/dashboard/Tip';
import { useToast } from '@/dashboard/useToast';

interface Props {
  busy: boolean;
  /** Whether this install checks for a newer version, which makes the switch worth showing. */
  checksForUpdates: boolean;
  /** The server's message about the last failed request, shown when a save fails. */
  error?: string;
  summary: Summary;
  onClose: () => void;
  /** Resolves to whether the settings were saved. */
  onSaveSettings: (settings: SettingsUpdate) => Promise<boolean>;
}

const DETECTED = 'detected';

/** Edits made since the last save; an absent field follows the saved value. */
interface Draft {
  endpointEnabled?: boolean;
  limitThreshold?: string;
  /** `DETECTED` or a plan. */
  plan?: string;
  throttleMinutes?: string;
  updateCheck?: boolean;
  weekLimitThreshold?: string;
}

type NumberField = 'limitThreshold' | 'throttleMinutes' | 'weekLimitThreshold';

/** The server's bounds, checked here so a wrong value is explained next to its field. */
const BOUNDS: Record<NumberField, { max: number; message: string; min: number }> = {
  limitThreshold: { max: 100, message: 'A whole number from 50 to 100', min: 50 },
  throttleMinutes: { max: 1440, message: 'A whole number of minutes from 15 to 1440', min: 15 },
  weekLimitThreshold: { max: 100, message: 'A whole number from 50 to 100', min: 50 },
};

function invalid(field: NumberField, value: string): string | undefined {
  const { max, message, min } = BOUNDS[field];
  const number = Number(value);
  return value.trim() === '' || !Number.isInteger(number) || number < min || number > max ? message : undefined;
}

/** Every setting is a draft until Save sends the changed ones together; Cancel and closing the dialog drop them. */
function SettingsForm({ busy, checksForUpdates, error, onClose, onSaveSettings, summary }: Props) {
  const toast = useToast();
  const [draft, setDraft] = useState<Draft>({});
  // Errors show once Save was tried, then follow the edits.
  const [tried, setTried] = useState(false);
  const [failed, setFailed] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  // An update that turns the endpoint on, held until its token use is confirmed.
  const [confirming, setConfirming] = useState<SettingsUpdate>();
  const { detected, detectedPlan, plan, planHistory, planSource } = summary;
  const saved = {
    endpointEnabled: summary.endpointEnabled,
    limitThreshold: String(summary.limitThreshold),
    plan: planSource === 'detected' && detected ? DETECTED : plan,
    throttleMinutes: String(summary.throttleMinutes),
    updateCheck: summary.updateCheck,
    weekLimitThreshold: String(summary.weekLimitThreshold),
  };
  const current = { ...saved, ...draft };
  // The interval is hidden and left unsent while the endpoint is off, so its edit is no change then.
  const changed = (key: keyof Draft) => current[key] !== saved[key] && (key !== 'throttleMinutes' || current.endpointEnabled);
  const dirty = (Object.keys(saved) as (keyof Draft)[]).some(changed);
  const edit = (change: Draft) => {
    setDraft(d => ({ ...d, ...change }));
    setFailed(false);
  };

  // The interval is hidden and left unsent while the endpoint is off, so it is not checked then.
  const errors = {
    limitThreshold: invalid('limitThreshold', current.limitThreshold),
    throttleMinutes: current.endpointEnabled ? invalid('throttleMinutes', current.throttleMinutes) : undefined,
    weekLimitThreshold: invalid('weekLimitThreshold', current.weekLimitThreshold),
  };
  const shown = (field: NumberField) => (tried ? errors[field] : undefined);

  // A failed save keeps the dialog open with the edits so they can be retried.
  const send = (update: SettingsUpdate) => {
    void onSaveSettings(update).then((ok) => {
      if (ok) {
        onClose();
        toast('Settings saved');
      }
      else {
        setFailed(true);
      }
    });
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (errors.limitThreshold || errors.weekLimitThreshold)
      setAdvancedOpen(true);
    if (Object.values(errors).some(Boolean))
      return;
    if (!dirty) {
      onClose();
      return;
    }
    const update: SettingsUpdate = {};
    if (changed('plan')) {
      const from = new Date().toISOString();
      const added = current.plan === DETECTED
        ? { from, plan: detected!, source: 'detected' as const }
        : { from, plan: current.plan as Plan, source: 'manual' as const };
      update.planHistory = withPeriod(planHistory, plan, added);
    }
    if (changed('endpointEnabled'))
      update.endpointEnabled = current.endpointEnabled;
    if (changed('throttleMinutes'))
      update.throttleMinutes = Number(current.throttleMinutes);
    if (changed('updateCheck'))
      update.updateCheck = current.updateCheck;
    if (changed('limitThreshold'))
      update.limitThreshold = Number(current.limitThreshold);
    if (changed('weekLimitThreshold'))
      update.weekLimitThreshold = Number(current.weekLimitThreshold);
    if (update.endpointEnabled)
      setConfirming(update);
    else
      send(update);
  };

  // Only Save and Discard wait for a running request: the fields edit the draft alone, and a
  // disabled field would lose the focus at each auto-reload.
  const numberInput = (field: NumberField, id: string, unit: string) => (
    <span className="input-unit">
      <input
        aria-describedby={shown(field) ? `${id}-error` : undefined}
        aria-invalid={shown(field) ? true : undefined}
        id={id}
        inputMode="numeric"
        max={BOUNDS[field].max}
        min={BOUNDS[field].min}
        onChange={e => edit({ [field]: e.target.value })}
        step="1"
        type="number"
        value={current[field]}
      />
      <span aria-hidden="true">{unit}</span>
    </span>
  );
  const fieldError = (field: NumberField, id: string) => shown(field) && (
    <p className="field-error" id={`${id}-error`}>{shown(field)}</p>
  );

  return (
    <form className="settings-form" noValidate onSubmit={save}>
      <div className="dialog-head">
        <Dialog.Title render={<h2 />}>Settings</Dialog.Title>
        <Dialog.Close aria-label="Close" className="icon-button dialog-close" render={<button type="button" />}>
          <X aria-hidden="true" size={18} />
        </Dialog.Close>
      </div>
      <div className="dialog-body">
        <div className="settings-group">
          <div className="setting-row">
            <span className="setting-label">
              <label htmlFor="plan-select">Plan</label>
              <InfoTip label="About the plan">{'"Detected" follows Claude Code\'s login.\nAnother choice applies from when you save it.'}</InfoTip>
            </span>
            <select id="plan-select" onChange={e => edit({ plan: e.target.value })} value={current.plan}>
              {detected && <option value={DETECTED}>{`Detected: ${PLAN_LABELS[detected]}`}</option>}
              {PLANS.map(p => <option key={p} value={p}>{PLAN_LABELS[p]}</option>)}
            </select>
          </div>
          {detectedPlan && current.plan === saved.plan && (
            <p className="callout">
              <CircleAlert aria-hidden="true" className="icon-inline icon-warning" size={16} />
              <span>{`Claude Code reports ${PLAN_LABELS[detectedPlan]}, but your setting says ${PLAN_LABELS[plan]}.`}</span>
              <button onClick={() => edit({ plan: detectedPlan })} type="button">
                {`Switch to ${PLAN_LABELS[detectedPlan]}`}
              </button>
            </p>
          )}
        </div>
        <div className="settings-group">
          <div className="setting-row">
            <span className="setting-label">
              <label htmlFor="endpoint-switch">Usage endpoint</label>
              <InfoTip label="About the usage endpoint">Reads your real limits and plan from Claude Code&apos;s undocumented usage endpoint, with your Claude Code login token.</InfoTip>
            </span>
            <input
              checked={current.endpointEnabled}
              className="switch"
              id="endpoint-switch"
              onChange={e => edit({ endpointEnabled: e.target.checked })}
              role="switch"
              type="checkbox"
            />
          </div>
          {current.endpointEnabled && (
            <>
              <div className="setting-row">
                <span className="setting-label">
                  <label htmlFor="throttle-input">Check every</label>
                  <InfoTip label="About the check interval">15 minutes at least: the endpoint shares Claude Code&apos;s own rate limit.</InfoTip>
                </span>
                {numberInput('throttleMinutes', 'throttle-input', 'min')}
              </div>
              {fieldError('throttleMinutes', 'throttle-input')}
            </>
          )}
        </div>
        {checksForUpdates && (
          <div className="settings-group">
            <div className="setting-row">
              <span className="setting-label">
                <label htmlFor="update-check-switch">Check for new versions</label>
                <InfoTip label="About the version check">Asks npm once a day for the latest version. Nothing about you is sent.</InfoTip>
              </span>
              <input
                checked={current.updateCheck}
                className="switch"
                id="update-check-switch"
                onChange={e => edit({ updateCheck: e.target.checked })}
                role="switch"
                type="checkbox"
              />
            </div>
          </div>
        )}
        <details className="settings-group settings-advanced" onToggle={e => setAdvancedOpen(e.currentTarget.open)} open={advancedOpen}>
          <summary>
            <ChevronRight aria-hidden="true" className="settings-chevron" size={16} />
            Advanced
          </summary>
          <div className="settings-advanced-body">
            <p className="setting-caption">
              Counts as a limit hit from
              <InfoTip label="About the limit hit thresholds">A past window counts as hitting its limit once a reading reaches this %.</InfoTip>
            </p>
            <div className="setting-row">
              <label className="setting-label" htmlFor="threshold-input">5-hour window</label>
              {numberInput('limitThreshold', 'threshold-input', '%')}
            </div>
            {fieldError('limitThreshold', 'threshold-input')}
            <div className="setting-row">
              <label className="setting-label" htmlFor="week-threshold-input">Week</label>
              {numberInput('weekLimitThreshold', 'week-threshold-input', '%')}
            </div>
            {fieldError('weekLimitThreshold', 'week-threshold-input')}
          </div>
        </details>
      </div>
      <div className="dialog-foot">
        {failed && <span className="field-error" role="alert">{`Not saved: ${error ?? 'your changes are kept.'}`}</span>}
        <button onClick={onClose} type="button">Cancel</button>
        <button className="primary" disabled={busy} type="submit">Save</button>
      </div>
      <ConfirmDialog
        confirmLabel="Turn on and save"
        icon={<KeyRound aria-hidden="true" size={20} />}
        onCancel={() => setConfirming(undefined)}
        onConfirm={() => {
          send(confirming!);
          setConfirming(undefined);
        }}
        open={confirming !== undefined}
        title="Turn on the usage endpoint?"
      >
        <p>
          The dashboard will read your actual limits from Claude Code&apos;s undocumented usage endpoint, using your Claude Code login token (
          <code>~/.claude/.credentials.json</code>
          ).
        </p>
        <ul>
          <li>Held in memory only, never logged or stored</li>
          <li>Sent only to api.anthropic.com</li>
          <li>Never refreshed or changed</li>
        </ul>
        <p className="helper">You can turn it off again at any time.</p>
      </ConfirmDialog>
    </form>
  );
}

/** The settings, in a dialog over the page. The form is built when the dialog opens, so closing it drops the edits. */
export function SettingsDialog({ open, ...props }: Props & { open: boolean }) {
  return (
    <Dialog.Root onOpenChange={next => !next && props.onClose()} open={open}>
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop" />
        <Dialog.Popup className="dialog-popup settings-dialog">
          <SettingsForm {...props} />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
