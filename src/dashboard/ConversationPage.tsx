import type { ReactNode } from 'react';

import { CircleX, LoaderCircle } from 'lucide-react';
import { useLayoutEffect } from 'react';

import type { ConversationPage as Conversation } from '@/core/conversation';
import type { NamedFigure } from '@/dashboard/conversationPageData';
import type { HistoryView } from '@/dashboard/history';
import type { Metric } from '@/dashboard/usageData';
import type { ConversationState } from '@/dashboard/useConversation';

import { timesMedian } from '@/core/conversation';
import { CardGrid, Cell } from '@/dashboard/CardGrid';
import { ConversationChart } from '@/dashboard/ConversationChart';
import { conversationName, conversationPlace, lostShare, skillFigures, spanText, toolFigures } from '@/dashboard/conversationPageData';
import { UnitToggle } from '@/dashboard/Filters';
import { formatDuration, formatInteger, formatPercent } from '@/dashboard/format';
import { PageHead } from '@/dashboard/PageHead';
import { RankCard } from '@/dashboard/RankCards';
import { tabHref } from '@/dashboard/tabs';
import { lacksPrompts } from '@/dashboard/tokensData';
import { Reasons } from '@/dashboard/ToolsCard';
import { TrendTile } from '@/dashboard/TrendTile';
import { formatAmount, metricOf, tokensOf } from '@/dashboard/usageData';
import { UsageEmpty } from '@/dashboard/UsageEmpty';
import { useTip } from '@/dashboard/useTip';
import '@/dashboard/conversationPage.css';

/** "6× your median", from 2× the median of all stored conversations; nothing under it. */
function MedianBadge({ median, value }: { median?: number; value: number }) {
  const tip = useTip();
  const times = timesMedian(value, median);
  if (times === undefined)
    return null;
  return <span className="median-badge" {...tip('Against the median of all your conversations.')}>{`${formatInteger(times)}× your median`}</span>;
}

function Tiles({ page }: { page: Conversation }) {
  const hover = useTip();
  const { compactions, grade, totals, usual } = page;
  const tokens = tokensOf(totals);
  const input = totals.input + totals.cacheWrite + totals.cacheRead;
  const span = spanText(totals.firstCall, totals.lastCall, Intl.DateTimeFormat().resolvedOptions().timeZone);
  let prompts = `${formatInteger(totals.prompts)} ${totals.prompts === 1 ? 'prompt' : 'prompts'}`;
  if (lacksPrompts(totals))
    prompts = '— prompts';
  const tile = (label: string, value: string, foot?: ReactNode) => <TrendTile className="card" foot={foot} label={label} value={value} />;
  const when = (
    <span>
      {span.weekday && <span className="conversation-weekday">{`${span.weekday} `}</span>}
      <span className="conversation-end">{span.text}</span>
      {span.until && ' '}
      {span.until && <span className="conversation-end">{span.until}</span>}
    </span>
  );
  const hit = input > 0 ? formatPercent(totals.cacheRead / input * 100) : '—';
  const usualHit = usual.cacheHit === undefined ? undefined : `your usual ${formatPercent(usual.cacheHit * 100)}`;
  return (
    <section aria-label="Conversation totals" className="trend-row">
      <div className="trend-grid">
        {tile('Tokens', formatAmount('tokens')(tokens), <MedianBadge median={usual.tokens} value={tokens} />)}
        {tile('Cost', formatAmount('cost')(totals.cost), <MedianBadge median={usual.cost} value={totals.cost} />)}
        {tile('Active time', formatDuration(totals.activeMs), when)}
        {tile('Calls', formatInteger(totals.calls), prompts)}
        <TrendTile
          className="card"
          foot={lostShare(grade) ?? usualHit}
          label="Cache hit"
          tip={grade && hover('Lost: what writing the cache again cost beyond reading it, after a pause, a model switch or no known reason.')}
          value={grade
            ? (
                <>
                  {hit}
                  <span className="cache-grade" data-grade={grade.letter}>
                    <span className="visually-hidden">grade </span>
                    {grade.letter}
                  </span>
                </>
              )
            : hit}
        />
        {tile('Compactions', formatInteger(compactions.length))}
      </div>
    </section>
  );
}

/** Lines of a name, a bar against the largest, the figure and, on a tool with failed calls, how many and why. */
function FigureLines({ format, rows }: { format: (value: number) => string; rows: readonly NamedFigure[] }) {
  const tip = useTip();
  const largest = Math.max(0, ...rows.map(row => row.value));
  return rows.map(({ name, failures, muted, value }) => (
    <li className={muted ? 'rank-row muted' : 'rank-row'} key={name} {...failures ? tip(<Reasons row={{ name, reasons: failures.reasons }} />) : {}}>
      {/* The readout of a line that has one already gives the whole name. */}
      <span className="rank-name" {...failures ? {} : tip(name, { whenClipped: true })}>{name}</span>
      <span className="rank-track"><span className="rank-fill" style={{ width: `${largest > 0 ? value / largest * 100 : 0}%` }} /></span>
      <span className="rank-value">{format(value)}</span>
      {failures && <span className="rank-failed">{`${formatInteger(failures.count)} failed`}</span>}
    </li>
  ));
}

/** The tools and the skills of the conversation, each card only when there is something on it. */
function Cards({ metric, page }: { metric: Metric; page: Conversation }) {
  const tools = toolFigures(page.tools, !lacksPrompts(page.totals));
  const skills = skillFigures(page.skills, metric);
  if (tools.length === 0 && skills.length === 0)
    return null;
  // A column for the failures only when a line has some.
  const failed = tools.some(tool => tool.failures);
  return (
    <div className="conversation-cards">
      <CardGrid>
        {tools.length > 0 && (
          <Cell span={6}>
            <RankCard className={failed ? 'conversation-figures with-failures' : 'conversation-figures'} head={<span className="card-subtitle">by calls</span>} title="Tools">
              <FigureLines format={formatInteger} rows={tools} />
            </RankCard>
          </Cell>
        )}
        {skills.length > 0 && (
          <Cell span={6}>
            <RankCard className="conversation-figures" title="Skills and commands">
              <FigureLines format={formatAmount(metric)} rows={skills} />
            </RankCard>
          </Cell>
        )}
      </CardGrid>
    </div>
  );
}

interface Props {
  phone: boolean;
  state: ConversationState;
  /** For the unit, and for the range and filters the link back to the list carries. */
  view: HistoryView;
}

/**
 * One conversation, whole whatever range and filters are picked: its figures, its calls, its tools and skills. On a
 * desktop it heads itself; on a phone the shell's header holds the way back and the name.
 */
export function ConversationPage({ phone, state: { error, missing, page }, view }: Props) {
  const tip = useTip();
  const metric = metricOf(view.filters?.unit);
  const place = page && conversationPlace(page);

  // Opened from far down the list, it starts at its top.
  useLayoutEffect(() => {
    document.documentElement.scrollTop = 0;
  }, []);

  return (
    <>
      {!phone && (
        <div className="title-row">
          <PageHead href={tabHref('conversations', view.picked, view.filters)} list="conversations">
            {/* Without a title the name already says where it ran, so it holds the path. */}
            <h1 {...(page && !place ? tip(page.project.path) : undefined)}>{page ? conversationName(page) : 'Conversation'}</h1>
            {place && <span className="conversation-place" {...tip(page.project.path)}>{place}</span>}
          </PageHead>
          {page && <UnitToggle view={view} />}
        </div>
      )}
      {phone && page && (
        <div className="conversation-place-row">
          {place && <span className="conversation-place" {...tip(page.project.path)}>{place}</span>}
          <UnitToggle view={view} />
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          <CircleX aria-hidden="true" className="icon-inline" size={16} />
          {error}
        </p>
      )}
      {missing && <UsageEmpty message="No such conversation." />}
      {page && (
        <>
          <Tiles page={page} />
          {/* Anew when a reload brings the first subagent: the chart measures the plot it mounted with, and the rows are another. */}
          <ConversationChart key={`${page.sessionId}:${page.agents.some(agent => agent.subagent === true)}`} metric={metric} page={page} phone={phone} />
          <Cards metric={metric} page={page} />
        </>
      )}
      {!page && !missing && !error && (
        <p className="empty" role="status">
          <LoaderCircle aria-hidden="true" className="icon-inline spin" size={16} />
          Loading…
        </p>
      )}
    </>
  );
}
