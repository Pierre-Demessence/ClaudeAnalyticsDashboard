import type { FormEvent } from 'react';

import { useState } from 'react';

import type { Plan, PlanPeriod } from '@/core/types';
import type { SettingsUpdate, Summary } from '@/dashboard/api';

import { PLAN_LABELS, PLANS } from '@/core/plans';
import { isUniform } from '@/dashboard/costsData';
import { formatDateTime, formatInteger } from '@/dashboard/format';
import { periodStart, toLocalInput, withPeriod } from '@/dashboard/planPeriods';
import { TableScroll } from '@/dashboard/TableScroll';
import { InfoTip } from '@/dashboard/Tip';
import '@/dashboard/calibration.css';

interface Props {
  busy: boolean;
  summary: Summary;
  /** Resolves to whether the settings were saved. */
  onSaveSettings: (settings: SettingsUpdate) => Promise<boolean>;
}

const today = () => toLocalInput(new Date().toISOString()).slice(0, 10);

/** ISO instant of a `datetime-local` value. */
const localToIso = (value: string) => new Date(value).toISOString();

const fromText = (from: string) => (Date.parse(from) === 0 ? 'the start' : formatDateTime(from));

/** Every plan period, newest first: each reading is judged against the plan active when it was taken. */
export function PlanHistoryCard({ busy, onSaveSettings, summary }: Props) {
  const [newPlan, setNewPlan] = useState<Plan>(summary.plan);
  const [planFrom, setPlanFrom] = useState(today);
  // The period whose start is being edited, and the `datetime-local` value typed so far.
  const [editing, setEditing] = useState<{ index: number; value: string }>();
  const { generatedAt, limits, plan, planHistory } = summary;
  const currentIndex = planHistory.findLastIndex(period => Date.parse(period.from) <= Date.parse(generatedAt));
  // A column reading alike on every period tells nothing apart.
  const showSource = !isUniform(planHistory.map(period => period.source));

  const addPlanPeriod = (event: FormEvent) => {
    event.preventDefault();
    const added: PlanPeriod = { from: new Date(`${planFrom}T00:00`).toISOString(), plan: newPlan, source: 'manual' };
    void onSaveSettings({ planHistory: withPeriod(planHistory, plan, added) });
  };

  const editedFrom = editing && editing.value ? localToIso(editing.value) : undefined;
  // Two periods cannot start at the same instant: the later one would hide the other.
  const editValid = editedFrom !== undefined && !planHistory.some((period, i) => i !== editing!.index && period.from === editedFrom);

  const saveEdit = (event: FormEvent) => {
    event.preventDefault();
    if (!editing || !editValid)
      return;
    // A start set by hand is no longer the collector's detection.
    const edited = planHistory.map((period, i) => (i === editing.index ? { ...period, from: editedFrom!, source: 'manual' as const } : period));
    // A failed save keeps the edit open so it can be retried.
    void onSaveSettings({ planHistory: edited.sort((a, b) => Date.parse(a.from) - Date.parse(b.from)) }).then((ok) => {
      if (ok)
        setEditing(undefined);
    });
  };

  return (
    <section className="card cal-card">
      <div className="card-head">
        <h2>Plan history</h2>
        <InfoTip label="About the plan history">Each reading is judged against the plan active when it was taken.</InfoTip>
      </div>
      <TableScroll>
        <table className="table plan-table">
          <thead>
            <tr>
              <th>Plan</th>
              <th>From</th>
              <th>Until</th>
              {showSource && <th>Source</th>}
              <th>Readings</th>
              <th><span className="visually-hidden">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {planHistory.length === 0
              ? (
                  <tr>
                    <td>
                      {PLAN_LABELS[plan]}
                      {' '}
                      <span className="badge">current</span>
                    </td>
                    <td>the start</td>
                    <td>now</td>
                    <td className="cal-muted">assumed</td>
                    <td>—</td>
                    <td />
                  </tr>
                )
              : planHistory.map((period, index) => (
                  <tr key={period.from}>
                    <td>
                      {PLAN_LABELS[period.plan]}
                      {index === currentIndex && (
                        <>
                          {' '}
                          <span className="badge">current</span>
                        </>
                      )}
                    </td>
                    <td>
                      {editing?.index === index
                        ? (
                            <form id="plan-from-edit" onSubmit={saveEdit}>
                              <input
                                aria-label={`Start of ${PLAN_LABELS[period.plan]}`}
                                onChange={e => setEditing({ index, value: e.target.value })}
                                required
                                type="datetime-local"
                                value={editing.value}
                              />
                            </form>
                          )
                        : fromText(period.from)}
                    </td>
                    <td>{index === planHistory.length - 1 ? 'now' : fromText(planHistory[index + 1]!.from)}</td>
                    {showSource && <td className="cal-muted">{period.source}</td>}
                    <td>{formatInteger(limits.readingsPerPeriod[index] ?? 0)}</td>
                    <td>
                      {editing?.index === index
                        ? (
                            // Keyed apart from the Edit buttons: reused, the clicked Edit would become Save and submit at once.
                            <span className="row-buttons" key="editing">
                              <button disabled={busy || !editValid} form="plan-from-edit" type="submit">Save</button>
                              <button onClick={() => setEditing(undefined)} type="button">Cancel</button>
                            </span>
                          )
                        : (
                            <span className="row-buttons" key="idle">
                              <button
                                aria-label={`Edit the start of ${PLAN_LABELS[period.plan]} ${periodStart(period.from)}`}
                                className="row-action"
                                disabled={busy}
                                onClick={() => setEditing({ index, value: toLocalInput(period.from) })}
                                type="button"
                              >
                                Edit
                              </button>
                              <span aria-hidden="true" className="row-dot">·</span>
                              <button
                                aria-label={`Remove ${PLAN_LABELS[period.plan]} ${periodStart(period.from)}`}
                                className="row-action"
                                disabled={busy}
                                onClick={() => void onSaveSettings({ planHistory: planHistory.filter((_, i) => i !== index) })}
                                type="button"
                              >
                                Remove
                              </button>
                            </span>
                          )}
                    </td>
                  </tr>
                )).reverse()}
          </tbody>
        </table>
      </TableScroll>
      <form className="cal-form plan-form" onSubmit={addPlanPeriod}>
        <div className="cal-form-title">
          <h3>Add a plan period</h3>
          <InfoTip label="About plan periods">For a plan change in the past; the Plan setting in Settings changes it from now. A first period set by hand also marks when your subscription started: start it at your first payment.</InfoTip>
        </div>
        <label>
          Plan
          <select onChange={e => setNewPlan(e.target.value as Plan)} value={newPlan}>
            {PLANS.map(p => <option key={p} value={p}>{PLAN_LABELS[p]}</option>)}
          </select>
        </label>
        <label>
          From
          <input onChange={e => setPlanFrom(e.target.value)} required type="date" value={planFrom} />
        </label>
        <button disabled={busy} type="submit">Set plan</button>
      </form>
    </section>
  );
}
