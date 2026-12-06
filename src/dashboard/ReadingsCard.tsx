import type { FormEvent } from 'react';

import { useState } from 'react';

import type { Snapshot } from '@/core/types';
import type { ManualReading, Summary } from '@/dashboard/api';

import { isUniform } from '@/dashboard/costsData';
import { formatDateTime, formatReadingPercent } from '@/dashboard/format';
import { toLocalInput } from '@/dashboard/planPeriods';
import { TableScroll } from '@/dashboard/TableScroll';
import { InfoTip } from '@/dashboard/Tip';
import '@/dashboard/calibration.css';

interface Props {
  busy: boolean;
  summary: Summary;
  onAddReading: (reading: ManualReading) => Promise<unknown>;
  onDeleteReading: (ts: string) => Promise<unknown>;
}

const FIRST_ROWS = 10;
const MORE_ROWS = 20;

const percentOrDash = (value: number | undefined) => (value === undefined ? '—' : `${Math.round(value)}%`);
const readingOrDash = (value: number | undefined) => (value === undefined ? '—' : formatReadingPercent(value));

interface Columns {
  /** The models whose cap % differs between readings, one column each. */
  caps: readonly string[];
  share: boolean;
  source: boolean;
}

const capOf = (reading: Snapshot, model: string) => reading.modelCaps?.find(cap => cap.model === model)?.percent;

function ReadingRow({ busy, columns, onDelete, reading }: { busy: boolean; columns: Columns; onDelete: (ts: string) => void; reading: Snapshot }) {
  const time = formatDateTime(reading.ts);
  return (
    <tr>
      <td>{time}</td>
      {columns.source && <td className={reading.source === 'manual' ? 'cal-left' : 'cal-left cal-muted'}>{reading.source}</td>}
      <td className="cal-strong">{formatReadingPercent(reading.weekly)}</td>
      {columns.caps.map(model => <td key={model}>{readingOrDash(capOf(reading, model))}</td>)}
      <td>{readingOrDash(reading.fiveHour)}</td>
      {columns.share && <td>{percentOrDash(reading.claudeCodeShare)}</td>}
      <td>
        {reading.source === 'manual' && (
          <button
            aria-label={`Delete the manual reading of ${time}`}
            className="row-action critical"
            disabled={busy}
            onClick={() => {
              // eslint-disable-next-line no-alert -- deleting is irreversible from the dashboard: a native confirm is enough
              if (window.confirm(`Delete the manual reading of ${time}? It cannot be restored from the dashboard.`))
                onDelete(reading.ts);
            }}
            type="button"
          >
            Delete
          </button>
        )}
      </td>
    </tr>
  );
}

/** Readings of the plan limits, newest first, and the form to add one by hand. */
export function ReadingsCard({ busy, onAddReading, onDeleteReading, summary }: Props) {
  const [shown, setShown] = useState(FIRST_ROWS);
  const [weekly, setWeekly] = useState('');
  const [fiveHour, setFiveHour] = useState('');
  const [share, setShare] = useState('');
  // Undefined until edited, so the default follows the latest reading across weekly resets.
  const [editedResetsAt, setEditedResetsAt] = useState<string>();
  const resetsAt = editedResetsAt ?? (summary.current ? toLocalInput(summary.current.resetsAt) : '');
  const { readings } = summary.limits;
  // A column reading alike on every reading tells nothing apart.
  const models = [...new Set(readings.flatMap(reading => reading.modelCaps?.map(cap => cap.model) ?? []))];
  const columns: Columns = {
    caps: models.filter(model => !isUniform(readings.map(reading => readingOrDash(capOf(reading, model))))),
    share: !isUniform(readings.map(reading => percentOrDash(reading.claudeCodeShare))),
    source: !isUniform(readings.map(reading => reading.source)),
  };

  const submitReading = (event: FormEvent) => {
    event.preventDefault();
    void onAddReading({
      claudeCodeShare: share === '' ? undefined : Number(share),
      fiveHour: fiveHour === '' ? undefined : Number(fiveHour),
      weekly: Number(weekly),
      weeklyResetsAt: new Date(resetsAt).toISOString(),
    }).then(() => {
      setWeekly('');
      setFiveHour('');
      setShare('');
      setEditedResetsAt(undefined);
    });
  };

  return (
    <section className="card cal-card">
      <div className="card-head">
        <h2>Readings</h2>
        {readings.length > 0 && <span className="card-subtitle">{readings.length === 1 ? '1 reading' : `${readings.length} readings`}</span>}
      </div>
      {readings.length > 0 && (
        <>
          <TableScroll>
            <table className="table readings-table">
              <thead>
                <tr>
                  <th>Time</th>
                  {columns.source && <th className="cal-left">Source</th>}
                  <th>Weekly</th>
                  {columns.caps.map(model => <th key={model}>{`${model} cap`}</th>)}
                  <th>5-hour</th>
                  {columns.share && <th>Claude Code share</th>}
                  <th><span className="visually-hidden">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {readings.slice(0, shown).map(reading => (
                  <ReadingRow busy={busy} columns={columns} key={`${reading.ts}-${reading.source}`} onDelete={ts => void onDeleteReading(ts)} reading={reading} />
                ))}
              </tbody>
            </table>
          </TableScroll>
          {shown < readings.length && <button className="cal-more" onClick={() => setShown(shown + MORE_ROWS)} type="button">Show more</button>}
        </>
      )}
      <form className="cal-form" onSubmit={submitReading}>
        <div className="cal-form-title">
          <h3>Add a reading from /usage</h3>
          <InfoTip label="About manual readings">{'Copy the numbers from /usage in Claude Code.\nWithout a share, claude.ai use counts as Claude Code.'}</InfoTip>
        </div>
        <label>
          Weekly %
          <input max="100" min="0" onChange={e => setWeekly(e.target.value)} required step="1" type="number" value={weekly} />
        </label>
        <label>
          5-hour % (optional)
          <input max="100" min="0" onChange={e => setFiveHour(e.target.value)} step="1" type="number" value={fiveHour} />
        </label>
        <label>
          Claude Code share % (optional)
          <input max="100" min="0" onChange={e => setShare(e.target.value)} step="1" type="number" value={share} />
        </label>
        <label className="cal-reset">
          Weekly reset
          <input onChange={e => setEditedResetsAt(e.target.value)} required type="datetime-local" value={resetsAt} />
        </label>
        <button disabled={busy} type="submit">Add reading</button>
      </form>
    </section>
  );
}
