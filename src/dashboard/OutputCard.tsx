import type { ToolUse } from '@/core/toolUse';
import type { Metric } from '@/dashboard/usageData';

import { formatPart, outputParts } from '@/dashboard/toolsData';
import { formatAmount } from '@/dashboard/usageData';
import '@/dashboard/insights.css';
import '@/dashboard/tools.css';

/** What the output of the period went to: the tool calls, thinking and the text of the replies. */
export function OutputCard({ metric, output }: { metric: Metric; output: ToolUse['output'] }) {
  const { parts, total } = outputParts(output, metric);
  const amount = formatAmount(metric);
  return (
    <section className="card insight-card output-card">
      <div className="card-head">
        <h2>Where output goes</h2>
        <span className="card-head-spacer" />
        <p className="insight-stat"><strong>{amount(total)}</strong></p>
      </div>
      <div aria-hidden="true" className="output-bar">
        {/* The parts grow by their share: growths that sum to less than 1, as dollars can, leave the bar unfilled. */}
        {parts.filter(part => part.value > 0).map(part => <span className={`output-${part.id}`} key={part.id} style={{ flexGrow: part.share * 100 }} />)}
      </div>
      <ul className="output-list">
        {parts.map(part => (
          <li key={part.id}>
            <span aria-hidden="true" className={`output-key output-${part.id}`} />
            <span className="output-name">{part.label}</span>
            <strong>{amount(part.value)}</strong>
            <span className="secondary output-share">{formatPart(part.share)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
