import type { Baseline, FirstCalls } from '@/core/insights';
import type { LoadedView } from '@/dashboard/history';
import type { Metric } from '@/dashboard/usageData';

import { rangeDays } from '@/core/range';
import { formatTokenCount, formatTokens, formatUsdAmount } from '@/dashboard/format';
import { Axis, GridLine, LineMarks } from '@/dashboard/InsightPlot';
import { columnStyle, halfStep, periodOf, previousWords, usdTick } from '@/dashboard/insightsData';
import { Readout } from '@/dashboard/Readout';
import { InfoTip } from '@/dashboard/Tip';
import { Change } from '@/dashboard/TrendTile';
import { bucketLabel, metricOf } from '@/dashboard/usageData';
import { useTip } from '@/dashboard/useTip';
import '@/dashboard/insights.css';

const figureOf = (first: FirstCalls, metric: Metric) => (metric === 'cost' ? first.cost : first.tokens);

/** The median first prompt of each bucket's conversations: a line that breaks where none started. */
function BaselinePlot({ baseline, metric, phone, view }: { baseline: Baseline; metric: Metric; phone: boolean; view: LoadedView }) {
  const tip = useTip();
  const { period, starts } = periodOf(view);
  const byBucket = new Map(baseline.buckets.map(bucket => [bucket.bucket, figureOf(bucket, metric)]));
  const values = starts.map(start => byBucket.get(start));
  const step = halfStep(Math.max(0, ...values.map(value => value ?? 0)));
  const top = 2 * step;
  const amount = (value: number) => (metric === 'cost' ? formatUsdAmount(value) : `${formatTokenCount(value)} tokens`);

  return (
    <>
      <div aria-label={`First call of a conversation per ${period}`} className="insight-plot baseline-plot" role="group">
        <div className="insight-area">
          {[0, step, top].map(value => <GridLine base={value === 0} key={value} label={metric === 'cost' ? usdTick(value) : value === 0 ? '0' : formatTokens(value)} share={value / top} />)}
          <LineMarks values={values} y={value => (1 - value / top) * 100} />
          {starts.map((start, i) => (
            <span
              className="insight-column"
              key={start}
              style={columnStyle(i, starts.length)}
              {...tip(<Readout title={bucketLabel(start, period)} value={values[i] === undefined ? 'No conversation started' : amount(values[i])} />)}
            />
          ))}
        </div>
      </div>
      <Axis period={period} phone={phone} starts={starts} />
    </>
  );
}

/** How large the first prompt of a conversation is, and how it changed on the previous period. */
export function FirstCallCard({ baseline, phone, view }: { baseline: Baseline; phone: boolean; view: LoadedView }) {
  const metric = metricOf(view.filters?.unit);
  const { previous, range } = view.history;
  const value = figureOf(baseline, metric);
  const format = metric === 'cost' ? formatUsdAmount : formatTokenCount;
  // A period reaching back before the first stored call would compare with conversations nobody recorded.
  const comparable = previous && view.ctx.firstMessage !== undefined && previous.from >= view.ctx.firstMessage;
  const before = comparable && baseline.previous ? figureOf(baseline.previous, metric) : undefined;
  const change = value !== undefined && before ? (value - before) / before * 100 : undefined;

  return (
    <section className="card insight-card baseline-card">
      <div className="card-head">
        <h2>First call of a conversation</h2>
        <InfoTip label="About the first call">
          {`The ${metric === 'cost' ? 'cost' : 'size'} of the first prompt, median over the conversations started that ${view.history.usage.cacheByDay ? 'day' : 'week'}.`}
        </InfoTip>
        <span className="card-head-spacer" />
        {value !== undefined && (
          <p className="insight-stat">
            <strong>{format(value)}</strong>
            {change !== undefined && (
              <span className="insight-change">
                <Change percent={change} />
                {` on ${previousWords(view.choice, rangeDays(range))}`}
              </span>
            )}
          </p>
        )}
      </div>
      {baseline.buckets.length === 0
        ? <p className="empty insight-none">No conversation started in this period.</p>
        : <BaselinePlot baseline={baseline} metric={metric} phone={phone} view={view} />}
    </section>
  );
}
