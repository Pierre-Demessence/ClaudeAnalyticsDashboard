import type { ReactNode } from 'react';

import { Info, TriangleAlert } from 'lucide-react';
import { useId, useState } from 'react';

import type { FamilyActiveLeft } from '@/core/activePace';
import type { WindowForecast } from '@/core/forecast';
import type { ModelCap } from '@/core/types';

import { FamilyHours } from '@/dashboard/FamilyHours';
import { formatCountdown, formatDuration, formatLimitPercent, formatResets } from '@/dashboard/format';
import { Meter } from '@/dashboard/Meter';
import { ModelCapRows } from '@/dashboard/ModelCapRows';
import { Tile } from '@/dashboard/Tile';
import { InfoTip } from '@/dashboard/Tip';
import { limitAdvice, limitVerdict, statusFoot, statusLabel } from '@/dashboard/verdict';
import { VerdictIcon } from '@/dashboard/VerdictBox';

/** Warning icon by an estimated number; its explanation shows on hover, focus or click (touch), and closes on leave, blur or Escape. */
function EstimateWarning({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <span className="estimate-warning">
      <button
        aria-controls={id}
        aria-expanded={open}
        aria-label="Why this number is an estimate"
        className="icon-button round"
        onBlur={() => setOpen(false)}
        // Click only opens: hover or focus already opened it, and a toggle would close it on that same click or tap.
        onClick={() => setOpen(true)}
        onFocus={() => setOpen(true)}
        onKeyDown={e => e.key === 'Escape' && setOpen(false)}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        type="button"
      >
        <TriangleAlert aria-hidden="true" className="icon-warning" size={18} />
      </button>
      {open && <span className="popover" id={id} role="status">{children}</span>}
    </span>
  );
}

/** The title row of a card in the Overview's limit row: its name, with what to know before trusting a number, and a note at its right end. */
export function LimitHead({ children, subtitle, title }: { children?: ReactNode; subtitle?: string; title: string }) {
  return (
    <div className="limit-head">
      <h2>{title}</h2>
      {children}
      {subtitle && (
        <>
          <span className="card-head-spacer" />
          <span className="card-subtitle">{subtitle}</span>
        </>
      )}
    </div>
  );
}

interface Props {
  /** Active use left if only one model family were used. */
  activeLeftByFamily?: readonly FamilyActiveLeft[];
  /** Active use (ms) left before the limit. */
  activeLeftMs?: number;
  /** The percent is an estimate: it reads "≈" and the head explains it. */
  estimated: boolean;
  forecast?: WindowForecast;
  /** Weekly caps on single models, each drawn as a row under the meter. */
  modelCaps?: readonly ModelCap[];
  /** ISO time or ms. */
  now: number;
  /** Under 768 px: the meter names its parts in a row under the bar. */
  phone?: boolean;
  resetsAt: number | string;
  roomPerDay?: number;
  /** A short note at the right end of the title row. */
  subtitle?: string;
  title: string;
  used: number;
  usedPerDay?: number;
  warning?: ReactNode;
  window: 'fiveHour' | 'week';
}

/**
 * One limit window: its status and reset, the active use left (overall and per model),
 * the meter, and what to do when the cap is expected. The weekly and the 5-hour card
 * share this structure so their parts line up side by side.
 */
export function LimitCard({ activeLeftByFamily, activeLeftMs, estimated, forecast, modelCaps, now, phone, resetsAt, roomPerDay, subtitle, title, used, usedPerDay, warning, window }: Props) {
  const verdict = limitVerdict({ forecast, used });
  const advice = limitAdvice({ kind: verdict.kind, roomPerDay, used, usedPerDay, window });
  const items = activeLeftByFamily ?? [];
  const foot = statusFoot({ forecast, now, used });
  return (
    <section className="card limit-card">
      <LimitHead subtitle={subtitle} title={title}>
        {estimated && <InfoTip label="About this estimate">Last reading plus the usage seen in transcripts since.</InfoTip>}
        {warning && <EstimateWarning>{warning}</EstimateWarning>}
      </LimitHead>
      <div className="tile-pair">
        <Tile
          className="tile-used"
          foot={(
            <>
              <VerdictIcon kind={verdict.kind} size={14} />
              <strong>{statusLabel(verdict.kind, used)}</strong>
              {foot && ` · ${foot}`}
            </>
          )}
          label="Used"
          tone={verdict.kind}
          value={`${estimated ? '≈ ' : ''}${formatLimitPercent(used)}`}
        />
        <Tile foot={formatResets(resetsAt, now)} label="Resets" value={formatCountdown(resetsAt, now)} />
      </div>
      {(activeLeftMs !== undefined || items.length > 0) && (
        <div className="use-left">
          {activeLeftMs !== undefined && (
            <div className="use-left-main">
              <span className="tile-label">Use left</span>
              <span className="tile-value">{`≈ ${formatDuration(activeLeftMs)}`}</span>
              <span className="tile-foot">of active use, at your pace</span>
            </div>
          )}
          <FamilyHours items={items} />
        </div>
      )}
      <Meter estimated={estimated} forecast={forecast} legend={phone} used={used} />
      {modelCaps && <ModelCapRows caps={modelCaps} />}
      {advice && (
        <p className="limit-advice">
          <VerdictIcon kind="cap" />
          <span>
            <strong>{advice.lead}</strong>
            {advice.rest && ` ${advice.rest}`}
          </span>
        </p>
      )}
      {verdict.kind === 'info' && (
        <p className="limit-advice">
          <Info aria-hidden="true" className="icon-info" size={18} />
          <span>{verdict.detail}</span>
        </p>
      )}
    </section>
  );
}
