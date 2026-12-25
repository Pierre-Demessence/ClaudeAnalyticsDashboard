import type { CSSProperties } from 'react';

import type { ModelUse } from '@/core/modelUse';
import type { HistoryView, LoadedView } from '@/dashboard/history';
import type { ModelRow, TypeRow } from '@/dashboard/modelsData';

import { CardGrid, Cell } from '@/dashboard/CardGrid';
import { SplitBar } from '@/dashboard/CostBars';
import { percentOf } from '@/dashboard/costSplit';
import { clearFilters } from '@/dashboard/filtersData';
import { formatInteger, formatTokenCount, formatUsdAmount } from '@/dashboard/format';
import { plural } from '@/dashboard/insightsData';
import { Legend, Swatch } from '@/dashboard/Legend';
import { ModelRatiosCard } from '@/dashboard/ModelRatios';
import { SERIES } from '@/dashboard/models';
import { daysUsed, modelRows, SHARE_COLUMNS, shareText, typeRows } from '@/dashboard/modelsData';
import { RangeFrame } from '@/dashboard/RangePicker';
import { UsageEmpty } from '@/dashboard/UsageEmpty';
import { useTip } from '@/dashboard/useTip';
import '@/dashboard/models.css';

const familyColor = (row: ModelRow) => ({ '--family': row.series.color }) as CSSProperties;

/**
 * A family's calls, the main agent's in its color and the subagents' in a soft tone of it. The shares stand beside it;
 * its readout says what they count.
 */
function AgentBar({ row }: { row: ModelRow }) {
  const tip = useTip();
  const main = row.calls - row.subagentCalls;
  const sides = [['Main agent', plural(main, 'call')], ['Subagents', plural(row.subagentCalls, 'call')]] as const;
  const readout = (
    <ul>
      {sides.map(([label, calls]) => (
        <li key={label}>
          {label}
          <span>{calls}</span>
        </li>
      ))}
    </ul>
  );
  return (
    <span className="agent-bar" role="img" aria-label={sides.map(side => side.join(' ')).join(', ')} style={familyColor(row)} {...tip(readout)}>
      {main > 0 && <span style={{ flexGrow: main }} />}
      {row.subagentCalls > 0 && <span className="agent-bar-sub" style={{ flexGrow: row.subagentCalls }} />}
    </span>
  );
}

function FamilyCard({ promptsKnown, row }: { promptsKnown: boolean; row: ModelRow }) {
  const main = 1 - row.subagentCalls / row.calls;
  const sides = [['Main agent', main], ['Subagents', 1 - main]] as const;
  const figures = [
    ['Your prompts', promptsKnown ? formatInteger(row.prompts) : undefined, row.shares.prompts],
    ['Subagents launched', formatInteger(row.subagents), row.shares.subagents],
    ['Tokens', formatTokenCount(row.tokens), row.shares.tokens],
    ['API cost', formatUsdAmount(row.cost), row.shares.cost],
  ] as const;
  return (
    <section className="card model-card">
      <h2>
        <Swatch series={row.series} />
        {row.name}
      </h2>
      <div className="model-sides">
        {sides.map(([label, share]) => (
          <p data-lead={share >= 0.5 ? '' : undefined} key={label}>
            <span className="model-side-share">{shareText(share)}</span>
            <span className="model-side-name">{label}</span>
          </p>
        ))}
      </div>
      <AgentBar row={row} />
      <dl className="model-figures">
        {figures.map(([label, count, share]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{count}</dd>
            <dd className="model-share">{shareText(share)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/**
 * The four shares of each row. With `dates`, a version's days: in a column of their own, or under its name on a
 * phone.
 */
function ShareTable({ dates, nameHead, phone, rows }: { dates?: (row: ModelRow) => string; nameHead: string; phone: boolean; rows: readonly ModelRow[] }) {
  const heads = { cost: phone ? 'API $' : 'API cost', prompts: 'Prompts', subagents: 'Subagents', tokens: 'Tokens' };
  return (
    <table className="table model-table">
      <thead>
        <tr>
          <th scope="col">{nameHead}</th>
          {dates && !phone && <th className="model-used" scope="col">Used</th>}
          {SHARE_COLUMNS.map(column => <th key={column} scope="col">{heads[column]}</th>)}
        </tr>
      </thead>
      <tbody>
        {rows.map(row => (
          <tr key={row.id}>
            <th scope="row">
              <span className="model-name">
                <Swatch series={row.series} />
                {row.name}
              </span>
              {dates && phone && <span className="model-dates">{dates(row)}</span>}
            </th>
            {dates && !phone && <td className="model-used">{dates(row)}</td>}
            {SHARE_COLUMNS.map(column => (
              <td data-largest={row.largest.has(column) ? '' : undefined} data-none={row.shares[column] ? undefined : ''} key={column}>
                {shareText(row.shares[column])}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The phone's main agent and subagents, one line per family under the shares. */
function AgentTable({ rows }: { rows: readonly ModelRow[] }) {
  return (
    <table className="agent-table">
      <colgroup>
        <col className="agent-name-column" />
        <col className="agent-share-column" />
        <col />
        <col className="agent-share-column" />
      </colgroup>
      <thead>
        <tr>
          <th scope="col"><span className="visually-hidden">Model</span></th>
          <th colSpan={2} scope="col">Main agent</th>
          <th scope="col">Subagents</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const sub = row.subagentCalls / row.calls;
          return (
            <tr key={row.id}>
              <th scope="row">
                <span className="model-name">
                  <Swatch series={row.series} />
                  {row.name}
                </span>
              </th>
              <td>{shareText(1 - sub)}</td>
              <td><AgentBar row={row} /></td>
              <td>{shareText(sub)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Each type's subagents as a bar split by family, the bars scaled to the longest, and how many there are. */
function TypesCard({ rows }: { rows: readonly TypeRow[] }) {
  const tip = useTip();
  const largest = Math.max(0, ...rows.map(row => row.total));
  const launched = SERIES.filter(series => rows.some(row => row.parts.some(part => part.series === series)));
  return (
    <section className="card model-types">
      <h2>Subagents launched, by type</h2>
      <ul className="type-rows">
        {rows.map(row => (
          <li className={row.more ? 'more' : undefined} key={row.id}>
            <span className="type-name" {...tip(row.name, { focusable: false, whenClipped: true })}>{row.name}</span>
            <span className="type-track"><SplitBar format={formatInteger} parts={row.parts} width={percentOf(row.total, largest)} /></span>
            <span className="type-count">{formatInteger(row.total)}</span>
          </li>
        ))}
      </ul>
      <Legend series={launched} />
    </section>
  );
}

function ModelsContent({ phone, use, view }: { phone: boolean; use: ModelUse; view: LoadedView }) {
  const { families, promptsKnown, versions } = modelRows(use.models);
  const types = typeRows(use.types);
  const dates = (row: ModelRow) => daysUsed(row.firstCall, row.lastCall, view.ctx.timeZone);

  const versionsCard = (
    <section className="card model-versions">
      <h2>Versions</h2>
      <ShareTable dates={dates} nameHead="Version" phone={phone} rows={versions} />
    </section>
  );

  if (phone) {
    return (
      <div className="models-phone">
        <section className="card">
          <h2>What each model does</h2>
          <ShareTable nameHead="Model" phone rows={families} />
          <AgentTable rows={families} />
        </section>
        {versionsCard}
        {types.length > 0 && <TypesCard rows={types} />}
        <ModelRatiosCard ratios={use.ratios} />
      </div>
    );
  }
  return (
    <>
      {/* Half the row at least, a quarter at most: a fifth family starts a second line. */}
      <div className="model-grid">
        <div className="model-cards" style={{ '--columns': Math.min(Math.max(families.length, 2), 4) } as CSSProperties}>
          {families.map(row => <FamilyCard key={row.id} promptsKnown={promptsKnown} row={row} />)}
        </div>
      </div>
      <div className="model-grid">
        <CardGrid>
          <Cell span={types.length > 0 ? 7 : 12}>{versionsCard}</Cell>
          {types.length > 0 && (
            <Cell span={5}>
              <TypesCard rows={types} />
            </Cell>
          )}
        </CardGrid>
      </div>
      <ModelRatiosCard ratios={use.ratios} />
    </>
  );
}

/** What each model is used for over the range (your prompts, the subagents, the tokens, the cost) and what an hour on it weighs. */
export function ModelsView({ phone, view }: { phone: boolean; view: HistoryView }) {
  return (
    <RangeFrame view={view}>
      {(loaded) => {
        const { breakdown, models } = loaded.history;
        if (breakdown.total.messages === 0 || !models)
          return <UsageEmpty />;
        // Every call has a model: without one, the filters leave the calls out.
        if (models.models.length === 0)
          return <UsageEmpty onClear={() => clearFilters(loaded)} />;
        return <ModelsContent phone={phone} use={models} view={loaded} />;
      }}
    </RangeFrame>
  );
}
