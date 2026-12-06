import type { Breakdown } from '@/core/breakdown';

import { ShareBars } from '@/dashboard/CostBars';
import { percentOf } from '@/dashboard/costSplit';
import { formatPercent, formatTokens } from '@/dashboard/format';
import { InfoTip } from '@/dashboard/Tip';
import { useTip } from '@/dashboard/useTip';
import '@/dashboard/costs.css';
import '@/dashboard/tokens.css';

const EFFORTS: Record<string, string> = { high: 'High', low: 'Low', max: 'Max', medium: 'Medium', xhigh: 'Extra high' };

interface Row {
  label: string;
  /** Rows of a tool call carry a pill, since the figure is an estimate. */
  tokens: number;
  tool: boolean;
}

/** Output tokens by thinking, reply text and tool, whose parts sum to the period's output. */
export function OutputCard({ output, thinkingShare }: { output: Breakdown['output']; thinkingShare: number }) {
  const tip = useTip();
  const { otherTools, reply, thinking, tools, total, untracked } = output;
  const rows: Row[] = [
    { label: 'Thinking', tokens: thinking, tool: false },
    { label: 'Reply text', tokens: reply, tool: false },
    { label: 'Untracked', tokens: untracked, tool: false },
  ].filter(row => row.tokens > 0);
  rows.push(
    ...tools.map(tool => ({ label: tool.name, tokens: tool.tokens, tool: true })),
    ...(otherTools.count > 0 ? [{ label: `Other tools (${otherTools.count})`, tokens: otherTools.tokens, tool: true }] : []),
  );
  const largest = Math.max(...rows.map(row => row.tokens));
  const toolTokens = rows.reduce((sum, row) => sum + (row.tool ? row.tokens : 0), 0);

  return (
    <section className="card cost-card token-card">
      <div className="card-head">
        <h2>Where output goes</h2>
        <span className="card-subtitle">{`${formatTokens(total)} output tokens, ${formatPercent(thinkingShare * 100)} thinking`}</span>
        <InfoTip label="About the output split">
          {`Thinking and replies are counted exactly. Tool figures split each message's remaining tokens across its tool calls by the size of their input, so they are estimates.${toolTokens > 0 ? ` Tool calls together: ${formatPercent(percentOf(toolTokens, total))}.` : ''}${untracked > 0 ? '\nUntracked: messages recorded before tool calls were kept.' : ''}`}
        </InfoTip>
      </div>
      <div className="cost-scroll">
        <table className="cost-table">
          <thead>
            <tr>
              <th scope="col">Where it goes</th>
              <th className="cost-bar" scope="col"><span className="visually-hidden">Relative size</span></th>
              <th scope="col">Tokens</th>
              <th scope="col">Share</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={`${row.tool}-${row.label}`}>
                <th scope="row">
                  <span className="cost-name token-name">
                    <span {...tip(row.label)}>{row.label}</span>
                    {row.tool && <span className="badge">tool call</span>}
                  </span>
                </th>
                <td className="cost-bar"><span className="share-track"><span className="share-fill" style={{ width: `${Math.max(1, percentOf(row.tokens, largest))}%` }} /></span></td>
                <td className="cost-meta token-tokens">{formatTokens(row.tokens)}</td>
                <td className="cost-cost">{formatPercent(percentOf(row.tokens, total))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Share of the main agent's cost per effort level, lowest first. */
export function EffortCard({ effort }: { effort: Breakdown['effort'] }) {
  const total = effort.reduce((sum, e) => sum + e.cost, 0);
  return (
    <section className="card">
      <div className="card-head">
        <h2>By effort level</h2>
        <span className="card-subtitle">share of the main agent's cost</span>
        <InfoTip label="About effort levels">Subagents record no effort, so their cost is not here.</InfoTip>
      </div>
      {effort.length === 0
        ? <p className="note">No effort level recorded in this period.</p>
        : <ShareBars rows={effort.map(e => ({ cost: e.cost, label: EFFORTS[e.level] ?? e.level }))} total={total} />}
    </section>
  );
}
