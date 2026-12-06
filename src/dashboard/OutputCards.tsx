import type { Breakdown } from '@/core/breakdown';

import { percentOf } from '@/dashboard/costSplit';
import { formatPercent, formatTokens } from '@/dashboard/format';
import { InfoTip } from '@/dashboard/Tip';
import { useTip } from '@/dashboard/useTip';
import '@/dashboard/costs.css';
import '@/dashboard/tokens.css';

interface Row {
  label: string;
  tokens: number;
}

/** Output tokens by thinking, reply text and tool, whose parts sum to the period's output. */
export function OutputCard({ output, thinkingShare }: { output: Breakdown['output']; thinkingShare: number }) {
  const tip = useTip();
  const { otherTools, reply, thinking, tools, total, untracked } = output;
  // Untracked messages kept no tool detail, so they sit with the text rows they replace.
  const text: Row[] = [
    { label: 'Thinking', tokens: thinking },
    { label: 'Reply text', tokens: reply },
    { label: 'Untracked', tokens: untracked },
  ].filter(row => row.tokens > 0);
  const calls: Row[] = [
    ...tools.map(tool => ({ label: tool.name, tokens: tool.tokens })),
    ...(otherTools.count > 0 ? [{ label: `Other tools (${otherTools.count})`, tokens: otherTools.tokens }] : []),
  ];
  const groups = [{ rows: text, title: 'Text' }, { rows: calls, title: 'Tool calls' }].filter(group => group.rows.length > 0);
  const largest = Math.max(...text.concat(calls).map(row => row.tokens));
  const toolTokens = calls.reduce((sum, row) => sum + row.tokens, 0);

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
              <th scope="col"><span className="visually-hidden">Where it goes</span></th>
              <th className="cost-bar" scope="col"><span className="visually-hidden">Relative size</span></th>
              <th scope="col">Tokens</th>
              <th scope="col">Share</th>
            </tr>
          </thead>
          {groups.map(group => (
            <tbody key={group.title}>
              <tr className="cost-group">
                <th colSpan={4} scope="rowgroup">{group.title}</th>
              </tr>
              {group.rows.map(row => (
                <tr key={row.label}>
                  <th scope="row">
                    <span className="cost-name" {...tip(row.label)}>{row.label}</span>
                  </th>
                  <td className="cost-bar"><span className="share-track"><span className="share-fill" style={{ width: `${Math.max(1, percentOf(row.tokens, largest))}%` }} /></span></td>
                  <td className="cost-meta token-tokens">{formatTokens(row.tokens)}</td>
                  <td className="cost-cost">{formatPercent(percentOf(row.tokens, total))}</td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </section>
  );
}
