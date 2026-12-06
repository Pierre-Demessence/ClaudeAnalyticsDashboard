import type { ReactNode } from 'react';

import { useId } from 'react';

import type { Summary } from '@/dashboard/api';
import type { HistoryView } from '@/dashboard/history';

import { CacheCard } from '@/dashboard/CacheCard';
import { CardGrid, Cell } from '@/dashboard/CardGrid';
import { ContextCard } from '@/dashboard/ContextCard';
import { defaultView, rangeText } from '@/dashboard/history';
import { MessageCostCard } from '@/dashboard/MessageCostCard';
import { ModelRatiosCard } from '@/dashboard/ModelRatios';
import { EffortCard, OutputCard } from '@/dashboard/OutputCards';
import { RangeFrame } from '@/dashboard/RangePicker';
import { SpendCard } from '@/dashboard/SpendCard';
import '@/dashboard/tokens.css';

/** A titled row group of the tab: its cards side by side under a small uppercase heading. */
function Group({ children, title }: { children: ReactNode; title: string }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="token-group">
      <h2 className="group-title" id={id}>{title}</h2>
      <CardGrid>{children}</CardGrid>
    </section>
  );
}

/** Where the tokens go: the output, the context and cache, the cost and the models' ratios. */
export function Tokens({ summary, view = defaultView(summary) }: { summary: Summary; view?: HistoryView }) {
  const { activity, breakdown } = view.history;
  const range = view.range && rangeText(view, '');
  // One level of effort says nothing the "High 100%" of its row would not: the card is left out (AC13).
  const showEffort = breakdown.effort.length !== 1;
  const cache = (
    <Cell span={6}>
      <CacheCard cache={activity.cache} range={range} />
    </Cell>
  );
  const cost = (
    <Cell span={6}>
      <MessageCostCard messageCost={activity.messageCost} range={range} />
    </Cell>
  );

  return (
    <RangeFrame view={view}>
      {breakdown.total.messages === 0
        ? (
            <>
              <p className="empty">No usage in this period.</p>
              <CardGrid>
                {cache}
                {cost}
              </CardGrid>
            </>
          )
        : (
            <>
              <Group title="Output">
                <Cell span={showEffort ? 6 : 12}>
                  <OutputCard output={breakdown.output} thinkingShare={breakdown.thinkingShare} />
                </Cell>
                {showEffort && (
                  <Cell span={6}>
                    <EffortCard effort={breakdown.effort} />
                  </Cell>
                )}
              </Group>
              <Group title="Context and cache">
                <Cell span={6}>
                  <ContextCard context={breakdown.context} />
                </Cell>
                {cache}
              </Group>
              <Group title="Cost">
                {cost}
                <Cell span={6}>
                  <SpendCard breakdown={breakdown} range={range} />
                </Cell>
              </Group>
              <Group title="Models">
                <Cell span={12}>
                  <ModelRatiosCard ratios={summary.modelRatios} />
                </Cell>
              </Group>
            </>
          )}
    </RangeFrame>
  );
}
