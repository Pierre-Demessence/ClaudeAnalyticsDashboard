import type { Dispatch, SetStateAction } from 'react';

import type { ToolUse } from '@/core/toolUse';
import type { HistoryView, LoadedView } from '@/dashboard/history';
import type { ToolListState } from '@/dashboard/toolsData';

import { CardGrid, Cell } from '@/dashboard/CardGrid';
import { clearFilters } from '@/dashboard/filtersData';
import { formatInteger } from '@/dashboard/format';
import { OutputCard } from '@/dashboard/OutputCard';
import { RangeFrame } from '@/dashboard/RangePicker';
import { SkillsCard } from '@/dashboard/SkillsCard';
import { ToolsCard } from '@/dashboard/ToolsCard';
import { formatFailureShare, skillRows, toolRows, toolTiles } from '@/dashboard/toolsData';
import { Change, Direction, TrendTile } from '@/dashboard/TrendTile';
import { metricOf } from '@/dashboard/usageData';
import { UsageEmpty } from '@/dashboard/UsageEmpty';

/** The tool calls, the share that failed, the calls a prompt takes and the lines changed. */
function Totals({ tiles }: { tiles: ReturnType<typeof toolTiles> }) {
  const { calls } = tiles;
  const callsTile = <TrendTile change={calls.change} className="card" format={formatInteger} label="Tool calls" spark={calls.spark} sparkLabels={calls.sparkLabels} value={formatInteger(calls.value)} />;
  let others;
  if (tiles.known) {
    const { failed, lines, perPrompt } = tiles;
    const { previous, value } = failed;
    others = (
      <>
        <TrendTile
          className="card"
          foot={value !== undefined && previous !== undefined
            ? (
                <>
                  {/* Compared as written: two shares that read alike have not moved. */}
                  <Direction by={Math.round(value * 1000) - Math.round(previous * 1000)} />
                  {`from ${formatFailureShare(previous)}`}
                </>
              )
            : undefined}
          format={formatFailureShare}
          label="Failed"
          spark={value === undefined ? undefined : failed.spark}
          sparkLabels={failed.sparkLabels}
          value={value === undefined ? '—' : formatFailureShare(value)}
        />
        <TrendTile
          className="card"
          foot={perPrompt.value === undefined
            ? undefined
            : (
                <>
                  Median
                  {perPrompt.change !== undefined && <Change percent={perPrompt.change} />}
                </>
              )}
          label="Calls per prompt"
          value={perPrompt.value === undefined ? '—' : String(perPrompt.value)}
        />
        <TrendTile
          className="card"
          foot={(
            <>
              {/* The separator trails the change, so that a wrapped line never starts with a dot. */}
              {lines.change !== undefined && (
                <>
                  <Change percent={lines.change} />
                  {' ·'}
                </>
              )}
              <span className="tile-removed">{`−${formatInteger(lines.removed)} removed`}</span>
            </>
          )}
          format={formatInteger}
          label="Lines changed"
          spark={lines.spark}
          sparkLabels={lines.sparkLabels}
          value={`+${formatInteger(lines.value)}`}
        />
      </>
    );
  }
  else {
    others = ['Failed', 'Calls per prompt', 'Lines changed'].map(label => <TrendTile className="card" key={label} label={label} value="—" />);
  }
  return (
    <section aria-label="Tool totals" className="trend-row">
      <div className="trend-grid four-tiles">
        {callsTile}
        {others}
      </div>
    </section>
  );
}

interface Props {
  list: ToolListState;
  onList: Dispatch<SetStateAction<ToolListState>>;
  phone: boolean;
}

function ToolsContent({ list, onList, phone, tools, view }: Props & { tools: ToolUse; view: LoadedView }) {
  const { previous, range, usage } = view.history;
  const metric = metricOf(view.filters?.unit);
  const tiles = toolTiles({ ctx: view.ctx, previous, range, usage }, tools.prompts);
  const { known } = tiles;
  return (
    <>
      <Totals tiles={tiles} />
      <CardGrid dense>
        <Cell span={7}>
          <ToolsCard known={known} list={list} metric={metric} onList={onList} phone={phone} resetKey={JSON.stringify([view.range.from, view.range.to, view.filters])} rows={toolRows(tools.tools, metric, known)} />
        </Cell>
        <Cell span={7}>
          <SkillsCard metric={metric} rows={skillRows(usage.bySkill ?? [], metric, tools.restPrompts, known)} />
        </Cell>
        <Cell span={5}>
          <OutputCard metric={metric} output={tools.output} />
        </Cell>
      </CardGrid>
    </>
  );
}

/** How the tools went over the period: their calls and failures, the skills and commands, where the output went. */
export function Tools({ view, ...props }: Props & { view: HistoryView }) {
  return (
    <RangeFrame view={view}>
      {(loaded) => {
        const { breakdown, tools, usage } = loaded.history;
        if (breakdown.total.messages === 0 || !tools)
          return <UsageEmpty />;
        // The period has usage and the totals none of it: the filters leave nothing.
        if (usage.toolTotals?.length === 0)
          return <UsageEmpty onClear={() => clearFilters(loaded)} />;
        return <ToolsContent {...props} tools={tools} view={loaded} />;
      }}
    </RangeFrame>
  );
}
