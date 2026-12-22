import type { PlanFit, PlanFitInput } from '@/core/planFit';

import { PLAN_LABELS } from '@/core/plans';
import { formatDollars, formatPercent } from '@/dashboard/format';
import { blockedLine, cappedText, cutText, estimateText, FIT_KIND, FIT_LABEL, hoursText, metaText, meterWidth, valueText } from '@/dashboard/plansData';
import { TableScroll } from '@/dashboard/TableScroll';
import { InfoTip } from '@/dashboard/Tip';
import { useTip } from '@/dashboard/useTip';
import { VerdictIcon } from '@/dashboard/VerdictBox';
import '@/dashboard/plans.css';

interface Props {
  /** The plan the user has now. */
  current: PlanFit;
  fits: readonly PlanFit[];
  input: PlanFitInput;
  /** On a phone each plan is a stacked row instead of a table row. */
  phone?: boolean;
  /** The plan the best-plan card names. */
  recommended: PlanFit;
}

/** The bar of an estimate: hatched when it holds time the limit hid, with the minimum solid on top; the mark is the limit. */
function Bar({ floor, percent }: { floor: number; percent: number }) {
  const hidden = estimateText(percent, floor).minimum !== undefined;
  const over = percent >= 100;
  return (
    <span className="plan-track">
      <span className={over ? 'plan-bar over' : hidden ? 'plan-bar estimated' : 'plan-bar'} style={{ width: meterWidth(percent) }} />
      {hidden && <span className={over ? 'plan-bar plan-bar-floor over' : 'plan-bar plan-bar-floor'} style={{ width: meterWidth(floor) }} />}
      <span className="plan-limit" />
    </span>
  );
}

interface WeekPercent {
  floor: number;
  /** The minimum is the % as it was read: not once a compared week is turned to the normal rate. */
  asRead: boolean;
  percent: number;
}

/** A week's % of a limit; an estimate says in its tooltip what the readings gave at least. */
function Value({ asRead, floor, percent }: WeekPercent) {
  const tip = useTip();
  const { main, minimum } = estimateText(percent, floor);
  return minimum
    ? <strong {...tip(`At least ${formatPercent(floor)}${asRead ? ' read' : ''}`)}>{main}</strong>
    : <strong>{main}</strong>;
}

function Tags({ isCurrent, isRecommended }: { isCurrent: boolean; isRecommended: boolean }) {
  return (
    <>
      {isRecommended && <span className="fit-tag fit-tag-solid">Recommended</span>}
      {isCurrent && <span className="fit-tag">Your plan</span>}
    </>
  );
}

function FitWord({ fit }: { fit: PlanFit }) {
  return (
    <span className={`fit-word fit-word-${FIT_KIND[fit.verdict]}`}>
      <VerdictIcon kind={FIT_KIND[fit.verdict]} size={16} />
      {FIT_LABEL[fit.verdict]}
    </span>
  );
}

function Meter({ asRead, floor, percent }: WeekPercent) {
  return (
    <span className="fit-meter">
      <Value asRead={asRead} floor={floor} percent={percent} />
      <Bar floor={floor} percent={percent} />
    </span>
  );
}

/** Column widths, fixed so the table does not shift when the what-if changes what the cells say. */
const COLUMNS: [string, string][] = [['plan', '24%'], ['price', '8%'], ['fit', '11%'], ['typical', '11.5%'], ['busiest', '11.5%'], ['blocked', '9.5%'], ['cut', '9%'], ['capped', '7.5%'], ['value', '8%']];

function Table({ current, fits, input, recommended }: Omit<Props, 'phone'>) {
  return (
    <TableScroll>
      <table className="table fit-table">
        <colgroup>
          {COLUMNS.map(([name, width]) => <col key={name} style={{ width }} />)}
        </colgroup>
        <thead>
          <tr>
            <th>Plan</th>
            <th>Price</th>
            <th>Fit</th>
            <th>Typical week</th>
            <th>Busiest week</th>
            <th>
              Blocked a month
              <InfoTip label="About blocked time">
                How long a plan&apos;s limits would have kept you waiting, per month.
              </InfoTip>
            </th>
            <th>
              Weeks cut short
              <InfoTip label="About weeks cut short">
                Weeks that ran out before their reset.
              </InfoTip>
            </th>
            <th>5-hour capped</th>
            <th>
              API value per $
              <InfoTip label="About API value per dollar paid">
                A typical month of your usage at API prices, up to this plan&apos;s limit, per dollar of its price.
              </InfoTip>
            </th>
          </tr>
        </thead>
        <tbody>
          {fits.map(fit => (
            <tr className={fit.plan === recommended.plan ? 'recommended' : undefined} key={fit.plan}>
              <th scope="row">
                <span className="fit-plan">
                  {PLAN_LABELS[fit.plan]}
                  <Tags isCurrent={fit.plan === current.plan} isRecommended={fit.plan === recommended.plan} />
                </span>
              </th>
              <td className="fit-price">{`${formatDollars(fit.price)} / mo`}</td>
              <td><FitWord fit={fit} /></td>
              <td><Meter asRead={!input.offer} floor={fit.typicalFloor} percent={fit.typical} /></td>
              <td><Meter asRead={!input.offer} floor={fit.busiestFloor} percent={fit.busiest} /></td>
              <td className={`fit-blocked fit-blocked-${FIT_KIND[fit.verdict]}`}>{hoursText(fit.blockedPerMonth)}</td>
              <td>{cutText(fit, input.weeks.length)}</td>
              <td>{cappedText(fit, input.sessions.length)}</td>
              <td>{valueText(fit.apiValueRatio)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

function Rows({ current, fits, input, recommended }: Omit<Props, 'phone'>) {
  return (
    <ul className="fit-rows">
      {fits.map(fit => (
        <li className={fit.plan === recommended.plan ? 'fit-row recommended' : 'fit-row'} key={fit.plan}>
          <div className="fit-row-head">
            <strong>{PLAN_LABELS[fit.plan]}</strong>
            <Tags isCurrent={fit.plan === current.plan} isRecommended={fit.plan === recommended.plan} />
            <span className="card-head-spacer" />
            <span className="fit-price">{`${formatDollars(fit.price)} / mo`}</span>
          </div>
          <p className="fit-row-line">
            <FitWord fit={fit} />
            {blockedLine(fit.blockedPerMonth)}
          </p>
          <div className="fit-row-typical">
            <span>Typical week</span>
            <Meter asRead={!input.offer} floor={fit.typicalFloor} percent={fit.typical} />
          </div>
          <p className="fit-row-meta">{metaText(fit, input.weeks.length)}</p>
        </li>
      ))}
    </ul>
  );
}

/** Each plan's fit, typical and busiest week, the hours it blocks you a month, the weeks and windows it cuts short, and what a dollar buys; the recommended plan's row is tinted. */
export function PlanTable({ current, fits, input, phone, recommended }: Props) {
  return (
    <section className="card">
      <div className="card-head">
        <h2>{`Each plan on your last ${input.weeks.length} weeks`}</h2>
        {input.offer && <span className="card-subtitle">{`${input.offer}× usage weeks count at the normal rate`}</span>}
      </div>
      {phone
        ? <Rows current={current} fits={fits} input={input} recommended={recommended} />
        : <Table current={current} fits={fits} input={input} recommended={recommended} />}
    </section>
  );
}
