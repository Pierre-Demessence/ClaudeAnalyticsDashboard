import type { CSSProperties } from 'react';

import { CircleX, LoaderCircle } from 'lucide-react';
import { useMemo } from 'react';

import type { RangeContext } from '@/core/range';
import type { Block, KindCard, YearChoice, YearFigures } from '@/dashboard/yearData';

import { includesNow } from '@/core/range';
import { yearRange } from '@/core/year';
import { formatInteger, formatTokenCount } from '@/dashboard/format';
import { useRangeData } from '@/dashboard/history';
import { ShareButton } from '@/dashboard/ShareButton';
import { yearHref } from '@/dashboard/tabs';
import { Toggle } from '@/dashboard/Toggle';
import { KIND_ICONS, yearFigures } from '@/dashboard/yearData';
import '@/dashboard/year.css';

/** The most months whose full names fit under the phone's chart. */
const PHONE_MONTHS = 6;

/** What names the year beside the title: the year, unless its picker does, and since when the data goes. */
export function YearSubtitle({ choice: { empty, since, year, years } }: { choice: YearChoice }) {
  if (year === undefined || empty || (years.length > 1 && !since))
    return null;
  let text = String(year);
  if (since)
    text = years.length > 1 ? `since ${since}` : `${year}, since ${since}`;
  return <span className="year-since">{text}</span>;
}

/** The years with a call, when there are others or the one shown has none, and Share. */
export function YearControls({ choice: { empty, year, years }, onShare }: { choice: YearChoice; onShare: (year: number) => void }) {
  if (year === undefined)
    return null;
  return (
    <>
      {(years.length > 1 || empty) && (
        <Toggle
          label="Year"
          onChange={value => (location.hash = yearHref(Number(value)).slice(1))}
          options={years.map(known => [String(known), String(known)])}
          value={String(year)}
        />
      )}
      {!empty && <ShareButton onClick={() => onShare(year)} />}
    </>
  );
}

const percentOf = (part: number, whole: number) => `${whole > 0 ? +(part / whole * 100).toFixed(3) : 0}%`;

/** A bar per day, stacked by model, with the busiest day named, the months under it and the longest streak. */
function Days({ figures: { bars, from, models, months, peak, streak, year }, phone }: { figures: YearFigures; phone: boolean }) {
  const count = bars.length;
  const most = Math.max(0, ...bars.map(values => values.reduce((sum, value) => sum + value, 0)));
  const peakAt = peak ? (peak.bar + 0.4) / count : 0;
  // A first month cut short has no room for its name on a phone.
  const shownMonths = phone && months.length > 1 && from !== `${year}-01-01` ? months.slice(1) : months;
  const initials = phone && months.length > PHONE_MONTHS;
  return (
    <>
      <div aria-label={peak ? `Tokens of each day, by model. Busiest day ${peak.text}` : 'Tokens of each day, by model'} className="year-days" role="img">
        {bars.map((values, bar) => {
          let below = 0;
          return values.map((value, slot) => {
            if (!value)
              return null;
            const style: CSSProperties = { background: models[slot]!.color, bottom: percentOf(below, most), height: percentOf(value, most), left: percentOf(bar, count), width: percentOf(count > 120 ? 0.86 : 0.8, count) };
            below += value;
            // eslint-disable-next-line react/no-array-index-key -- a day and a model are their places
            return <span key={`${bar}-${slot}`} style={style} />;
          });
        })}
        {peak && (
          <>
            <i className="year-peak-line" style={{ left: percentOf(peakAt, 1) }} />
            <em className={peakAt > 0.5 ? 'year-peak flipped' : 'year-peak'} style={peakAt > 0.5 ? { right: percentOf(1 - peakAt, 1) } : { left: percentOf(peakAt, 1) }}>
              {phone ? peak.text : `Busiest day, ${peak.text}`}
            </em>
          </>
        )}
      </div>
      <div className="year-review-months">
        {shownMonths.map(({ name, bar, total }, i) => (
          // A month after one of a few days is kept clear of its name.
          <span key={name} style={{ left: i === 1 && !phone ? `max(3.25em, ${percentOf(bar, count)})` : percentOf(bar, count) }}>
            <span>{initials ? name.slice(0, 1) : name}</span>
            {!phone && <strong>{total}</strong>}
          </span>
        ))}
      </div>
      {streak && (
        <div className="year-streak">
          <span aria-hidden="true" className="year-streak-line" style={{ left: percentOf(streak.bar, count), width: percentOf(streak.days, count) }} />
          <p style={{ left: `min(80%, ${percentOf(streak.bar + streak.days / 2, count)})` }}>{streak.days === 1 ? '1 day in a row' : `${streak.days} days in a row`}</p>
        </div>
      )}
      {phone && (
        <dl className="year-month-totals">
          {months.map(({ name, total }) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{total}</dd>
            </div>
          ))}
        </dl>
      )}
    </>
  );
}

const blockClass = ({ round, soft }: Block) => [soft && 'soft', round && 'round'].filter(Boolean).join(' ') || undefined;

/** A kind's figure and the drawing of it, which says nothing the words do not. */
function Proof({ labelled, proof: { drawing: { axis, blocks }, figure, words } }: { labelled?: boolean; proof: NonNullable<KindCard['proof']> }) {
  return (
    <div className="year-kind-proof">
      <p>
        <strong>{figure}</strong>
        {' '}
        {words}
      </p>
      <div aria-hidden="true" className="year-kind-drawing">
        {blocks.map((block, i) => (
          // eslint-disable-next-line react/no-array-index-key -- a block is its place
          <span className={blockClass(block)} key={i} style={{ bottom: percentOf(block.bottom, 100), height: percentOf(block.height, 100), left: percentOf(block.left, 100), width: percentOf(block.width, 100) }} />
        ))}
      </div>
      {labelled && axis && (
        <div aria-hidden="true" className="year-kind-axis">
          {axis.map(({ label, width }) => (
            <span key={label} style={{ width: percentOf(width, 100) }}><span>{label}</span></span>
          ))}
        </div>
      )}
    </div>
  );
}

/** The kind of user large, with its line and what proves it, then the other traits. */
function KindOfUser({ kinds: [main, ...others] }: { kinds: KindCard[] }) {
  if (!main)
    return null;
  const Icon = KIND_ICONS[main.id];
  return (
    <section aria-labelledby="year-kind" className="year-section year-kinds">
      <h2 id="year-kind">Kind of user</h2>
      <div className={main.proof ? 'year-kind-main proven' : 'year-kind-main'}>
        <div className="year-kind-said">
          <p className="year-kind-name">
            <Icon aria-hidden="true" />
            <strong>{main.name}</strong>
          </p>
          <p className="year-kind-line">{main.line}</p>
        </div>
        {main.proof && <Proof labelled proof={main.proof} />}
      </div>
      {others.length > 0 && (
        <ul className="year-kind-others">
          {others.map(({ id, name, proof }) => {
            const Trait = KIND_ICONS[id];
            return (
              <li key={id}>
                <p className="year-kind-trait">
                  <Trait aria-hidden="true" />
                  {name}
                </p>
                {proof && <Proof proof={proof} />}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** The year as a report: its headline numbers, then its kind of user, days, models, projects, hours and other figures. */
function Report({ figures, phone }: { figures: YearFigures; phone: boolean }) {
  const { activeDays, bars, conversations, facts, hours, kinds, models, projects, tokens } = figures;
  const busiest = Math.max(0, ...hours);
  const numbers = [
    [formatTokenCount(tokens), 'tokens'],
    [formatInteger(conversations), conversations === 1 ? 'conversation' : 'conversations'],
    [formatInteger(activeDays), `active ${activeDays === 1 ? 'day' : 'days'} of ${bars.length}`],
  ];
  return (
    <>
      <div className="year-numbers">
        {numbers.map(([value, label]) => (
          <p key={label}>
            <strong>{value}</strong>
            {' '}
            <span>{label}</span>
          </p>
        ))}
      </div>
      <KindOfUser kinds={kinds} />
      <section aria-labelledby="year-every-day" className="year-section">
        <h2 id="year-every-day">Every day</h2>
        <Days figures={figures} phone={phone} />
      </section>
      <section aria-labelledby="year-models" className="year-section">
        <h2 id="year-models">Models</h2>
        <div aria-hidden="true" className="year-strip">
          {models.map(({ name, color, weight }) => <span key={name} style={{ background: color, flexGrow: weight }} />)}
        </div>
        <ul className="year-families">
          {models.map(({ name, color, share, total }) => (
            <li key={name}>
              <span className="year-family">
                <span aria-hidden="true" style={{ background: color }} />
                {name}
              </span>
              <strong>{share}</strong>
              <span>{total}</span>
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="year-projects" className="year-section">
        <h2 id="year-projects">Projects</h2>
        <ul className="year-projects">
          {projects.map(({ id, name, share, total, width }) => (
            <li key={id}>
              <p>
                <strong>{name}</strong>
                <b>{share}</b>
                <span>{total}</span>
              </p>
              <span aria-hidden="true" className="year-track"><span style={{ width: percentOf(width, 1) }} /></span>
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="year-hours" className="year-section">
        <h2 id="year-hours">Hours</h2>
        <div aria-label="Tokens of each hour of the day" className="year-hours" role="img">
          {hours.map((value, hour) => (
            // eslint-disable-next-line react/no-array-index-key -- an hour is its place
            <span key={hour} style={{ height: percentOf(value, busiest) }} />
          ))}
        </div>
        <div aria-hidden="true" className="year-hour-axis">
          {['00:00', '06:00', '12:00', '18:00'].map(label => <span key={label}>{label}</span>)}
        </div>
      </section>
      <p className="year-facts">
        {facts.map(({ id, label, value }) => (
          <span key={id}>
            <strong>{value}</strong>
            {' '}
            {label}
          </span>
        ))}
      </p>
    </>
  );
}

interface Props {
  anonymous: boolean;
  choice: YearChoice;
  ctx: RangeContext;
  /** Changes when new calls may have changed the current year. */
  generatedAt: string;
  phone: boolean;
  onShare: (year: number) => void;
}

/** The year in review: one local calendar year in one page. */
export function Year({ anonymous, choice, ctx, generatedAt, onShare, phone }: Props) {
  const { empty, year } = choice;
  const range = useMemo(() => (year === undefined || empty ? undefined : yearRange(year, ctx)), [ctx, empty, year]);
  const { error, history, loading } = useRangeData(range, anonymous, range && includesNow(range, ctx.now) ? generatedAt : undefined, { view: 'year' });
  const figures = useMemo(() => history && yearFigures(history, ctx), [ctx, history]);

  let content;
  if (year === undefined) {
    content = <p className="empty page-empty">No usage yet.</p>;
  }
  else if (empty) {
    content = <p className="empty page-empty">{`No usage in ${year}.`}</p>;
  }
  else {
    content = (
      <>
        {error && (
          <p className="error" role="alert">
            <CircleX aria-hidden="true" className="icon-inline" size={16} />
            {error}
          </p>
        )}
        {figures
          ? (
              // After a failure the page still holds the year before: it stays dimmed beside the error.
              <div aria-busy={loading} className={loading || error ? 'year-review stale' : 'year-review'}>
                <Report figures={figures} phone={phone} />
              </div>
            )
          : !error && (
              <p className="empty" role="status">
                <LoaderCircle aria-hidden="true" className="icon-inline spin" size={16} />
                Loading…
              </p>
            )}
      </>
    );
  }

  return (
    <>
      {phone && year !== undefined && (
        <div className="phone-row">
          <YearSubtitle choice={choice} />
          <YearControls choice={choice} onShare={onShare} />
        </div>
      )}
      {content}
    </>
  );
}
