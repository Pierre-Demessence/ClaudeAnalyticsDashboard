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
import { OutputCard } from '@/dashboard/OutputCards';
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

/** Where the tokens go: the output and context, the cost, the cache and the models' ratios. */
export function Tokens({ summary, view = defaultView(summary) }: { summary: Summary; view?: HistoryView }) {
  const { activity, breakdown } = view.history;
  const range = view.range && rangeText(view, '');
  const cache = (span: 12) => (
    <Cell span={span}>
      <CacheCard cache={activity.cache} range={range} />
    </Cell>
  );
  const cost = (span: 6 | 12) => (
    <Cell span={span}>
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
                {cost(12)}
                {cache(12)}
              </CardGrid>
            </>
          )
        : (
            <>
              <Group title="Output and context">
                <Cell span={6}>
                  <OutputCard output={breakdown.output} thinkingShare={breakdown.thinkingShare} />
                </Cell>
                <Cell span={6}>
                  <ContextCard context={breakdown.context} />
                </Cell>
              </Group>
              <Group title="Cost">
                {cost(6)}
                <Cell span={6}>
                  <SpendCard breakdown={breakdown} range={range} />
                </Cell>
              </Group>
              <Group title="Cache">
                {cache(12)}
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
