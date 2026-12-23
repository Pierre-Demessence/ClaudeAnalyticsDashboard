import type { Dispatch, SetStateAction } from 'react';

import type { ToolUse } from '@/core/toolUse';
import type { HistoryView, LoadedView } from '@/dashboard/history';
import type { ToolListState } from '@/dashboard/toolsData';

import { CardGrid, Cell } from '@/dashboard/CardGrid';
import { CommandsCard } from '@/dashboard/CommandsCard';
import { clearFilters } from '@/dashboard/filtersData';
import { formatInteger } from '@/dashboard/format';
import { OutputCard } from '@/dashboard/OutputCard';
import { PromptsCard } from '@/dashboard/PromptsCard';
import { RangeFrame } from '@/dashboard/RangePicker';
import { ReasonsCard } from '@/dashboard/ReasonsCard';
import { SkillsCard } from '@/dashboard/SkillsCard';
import { ToolsCard } from '@/dashboard/ToolsCard';
import { formatFailureShare, reasonRows, skillRows, toolRows, toolTiles } from '@/dashboard/toolsData';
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
  // Past the limit, whether a shell command ran is unknown: the card stays and says so.
  const shell = !known || tools.commands.length > 0;
  const toolsCell = (
    <Cell key="tools" span={7}>
      <ToolsCard known={known} list={list} metric={metric} onList={onList} phone={phone} resetKey={JSON.stringify([view.range.from, view.range.to, view.filters])} rows={toolRows(tools.tools, metric, known)} />
    </Cell>
  );
  const commands = shell && (
    <Cell key="commands" span={5}>
      <CommandsCard commands={tools.commands} known={known} />
    </Cell>
  );
  const reasons = (
    <Cell key="reasons" span={5}>
      <ReasonsCard known={known} rows={reasonRows(tools.tools)} />
    </Cell>
  );
  const skills = (
    <Cell key="skills" span={shell ? 7 : 12}>
      <SkillsCard metric={metric} rows={skillRows(usage.bySkill ?? [], metric, tools.restPrompts, known)} />
    </Cell>
  );
  const prompts = (
    <Cell key="prompts" span={7}>
      <PromptsCard interrupted={tiles.known ? tiles.interrupted : 0} known={known} phone={phone} prompts={tools.prompts} />
    </Cell>
  );
  const output = (
    <Cell key="output" span={5}>
      <OutputCard metric={metric} output={tools.output} />
    </Cell>
  );
  return (
    <div className="tools-view">
      <Totals tiles={tiles} />
      <CardGrid dense>
        {/* A phone reads why calls fail first and what was run before the skills. */}
        {phone ? [toolsCell, reasons, commands, prompts, skills, output] : [toolsCell, commands, reasons, skills, prompts, output]}
      </CardGrid>
    </div>
  );
}

/** How the tools went over the period: their calls and failures, the shell commands, the calls per prompt, the skills and where the output went. */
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
