import type { CSSProperties, PointerEvent, RefObject } from 'react';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import type { ConversationPage } from '@/core/conversation';
import type { BarSlot, Lane } from '@/dashboard/conversationPageData';
import type { Metric } from '@/dashboard/usageData';

import { axisText, barValue, conversationLanes, gridStep, groupCalls, otherDays, tickText } from '@/dashboard/conversationPageData';
import { formatInteger } from '@/dashboard/format';
import { Legend, Swatch } from '@/dashboard/Legend';
import { SERIES } from '@/dashboard/models';
import { formatAmount } from '@/dashboard/usageData';
import { useWidth } from '@/dashboard/useWidth';

/** A bar per this many px of plot, at most; the phone's plain chart is finer, so that it holds 115 on a 390 px one. */
const BAR_PITCH = 3;
const PHONE_PLAIN_PITCH = 2.45;
/** The bars that fit before the plot is measured. */
const UNMEASURED = { desk: { lanes: 350, plain: 520 }, phone: { lanes: 95, plain: 115 } };
/** The fewest bar places a plot is cut into, so that a few calls do not stretch into slabs. */
const FEWEST_PLACES = { desk: 60, phone: 14 };
/** Heights (px) of the main agent's plot, which sets the scale of every other, and of the one plain chart. */
const MAIN_HEIGHT = { desk: 96, phone: 72 };
const PLAIN_HEIGHT = 170;
/** The least height (px) of a subagent's plot. */
const LANE_HEIGHT = 22;
/** Room (px) a compaction's word takes beside its line, and the readout's width. */
const WORD_WIDTH = 75;
const READOUT_WIDTH = 160;

interface Scale {
  /** Height (px) of the figure `top`. */
  height: number;
  /** The figure at the top of that height. */
  top: number;
}

/** The bars of the agents `shown`, one path per model family; a bar is the average of its calls. */
function Bars({ barWidth, height, scale, shown, slots, units }: { barWidth: number; height: number; scale: Scale; shown: number; slots: readonly BarSlot[]; units: number }) {
  const paths = new Map<string, string>();
  for (const [place, slot] of slots.entries()) {
    const share = slot.agents[shown];
    if (!share)
      continue;
    let y = height;
    for (const { series, sum } of share.parts) {
      const size = sum / share.calls / scale.top * scale.height;
      y -= size;
      paths.set(series.color, `${paths.get(series.color) ?? ''}M${place} ${y.toFixed(1)}h${barWidth}v${size.toFixed(1)}h-${barWidth}z`);
    }
  }
  return (
    <svg aria-hidden="true" className="chart-bars" height={height} preserveAspectRatio="none" viewBox={`0 0 ${units} ${height}`} width="100%">
      {[...paths].map(([color, d]) => <path d={d} key={color} style={{ fill: color }} />)}
    </svg>
  );
}

/** The gridlines at `values`, each with its figure in the left gutter. */
function Grid({ metric, scale, step, values }: { metric: Metric; scale: Scale; step: number; values: readonly number[] }) {
  return values.map(value => (
    <span aria-hidden="true" className={value === 0 ? 'chart-line base' : 'chart-line'} key={value} style={{ bottom: value / scale.top * scale.height }}>
      <span>{value === 0 ? '0' : tickText(value, step, metric)}</span>
    </span>
  ));
}

/** A dashed line at each compaction, with its word where it fits before the next one or the plot's end. */
function Compactions({ slots, units, width }: { slots: readonly BarSlot[]; units: number; width?: number }) {
  const places = slots.flatMap((slot, i) => (slot.compacted ? [i] : []));
  return places.map((place, i) => (
    <span className="chart-compaction" key={place} style={{ left: `${place / units * 100}%` }}>
      {(width === undefined || ((places[i + 1] ?? units) - place) / units * width >= WORD_WIDTH) && <span>Compacted</span>}
    </span>
  ));
}

/** What one bar holds: the calls' numbers, then each agent's average per call. */
function CallsReadout({ gutter, lanes, metric, slot, units, width, x }: { gutter: number; lanes: readonly Lane[]; metric: Metric; slot: BarSlot; units: number; width?: number; x: number }) {
  const ref = useRef<HTMLDivElement>(null);
  // It hangs from the row pointed at, which may run past an edge of the window: moved back inside.
  useLayoutEffect(() => {
    const element = ref.current!;
    element.style.translate = '';
    const { bottom, top } = element.getBoundingClientRect();
    const shift = Math.max(-top, Math.min(0, window.innerHeight - bottom));
    if (shift)
      element.style.translate = `0 ${shift}px`;
  });
  // Beside the line, on the side where it fits.
  let left: CSSProperties['left'] = `calc(${x / units * 100}% + 10px)`;
  if (width !== undefined) {
    const at = x / units * width;
    left = at + 10 + READOUT_WIDTH <= width ? at + 10 : Math.max(-gutter, at - 10 - READOUT_WIDTH);
  }
  return (
    <div className="chart-tooltip chart-readout" ref={ref} role="tooltip" style={{ left, width: READOUT_WIDTH }}>
      <strong>{slot.to > slot.from ? `Calls ${formatInteger(slot.from)}–${formatInteger(slot.to)}` : `Call ${formatInteger(slot.from)}`}</strong>
      <ul>
        {lanes.map((lane) => {
          const share = slot.agents[lane.agent];
          if (!share)
            return null;
          const largest = share.parts.reduce((most, part) => (part.sum > most.sum ? part : most));
          return (
            <li key={lane.agent}>
              <Swatch series={largest.series} />
              {lane.kind}
              <span>{formatAmount(metric)(barValue(share))}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * The bar pointed at and the row it is pointed at in: hovered or tapped, and closed like a tooltip. `plot` is any one
 * of the plots: they all span the same width, so it says where the pointer is in each.
 */
function usePointed(plot: RefObject<HTMLElement | null>, units: number, count: number) {
  const [at, setAt] = useState<number>();
  const [row, setRow] = useState<number>();
  const bodyRef = useRef<HTMLDivElement>(null);
  const shown = at !== undefined;

  useEffect(() => {
    if (!shown)
      return;
    const close = () => setAt(undefined);
    const onPointerDown = (e: Event) => {
      if (!(e.target instanceof Node && bodyRef.current?.contains(e.target)))
        close();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape')
        close();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [shown]);

  const point = (e: PointerEvent) => {
    const box = plot.current!.getBoundingClientRect();
    const place = Math.floor((e.clientX - box.left) / box.width * units);
    setAt(place >= 0 && place < count ? place : undefined);
    const agent = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-agent]')?.dataset.agent : undefined;
    setRow(agent === undefined ? undefined : Number(agent));
  };
  return {
    at: at !== undefined && at < count ? at : undefined,
    row,
    body: {
      ref: bodyRef,
      onPointerLeave: (e: PointerEvent) => {
        if (e.pointerType === 'mouse')
          setAt(undefined);
      },
      onPointerMove: (e: PointerEvent) => {
        if (e.pointerType === 'mouse')
          point(e);
      },
      onPointerUp: (e: PointerEvent) => {
        if (e.pointerType !== 'mouse')
          point(e);
      },
    },
  };
}

interface Props {
  metric: Metric;
  page: ConversationPage;
  phone: boolean;
}

/**
 * The calls in order, each a bar of its tokens or cost: a row per agent on one scale, or one plain chart without
 * subagents.
 */
export function ConversationChart({ metric, page, phone }: Props) {
  const device = phone ? 'phone' : 'desk';
  const alone = !page.agents.some(agent => agent.subagent);
  const lanes = conversationLanes(page, metric);
  const { ref: plotRef, width } = useWidth();
  const pitch = phone && alone ? PHONE_PLAIN_PITCH : BAR_PITCH;
  const cap = width ? Math.max(1, Math.floor(width / pitch)) : UNMEASURED[device][alone ? 'plain' : 'lanes'];
  const slots = groupCalls(page, metric, cap);
  const units = Math.max(slots.length, FEWEST_PLACES[device]);
  const { at, body, row } = usePointed(plotRef, units, slots.length);

  const tallest = Math.max(0, ...slots.flatMap(slot => slot.agents.map(share => (share ? barValue(share) : 0))));
  const step = gridStep(tallest);
  const scale: Scale = { height: alone ? PLAIN_HEIGHT : MAIN_HEIGHT[device], top: step * 2.25 };
  const barWidth = slots.length > cap * 0.6 ? 0.74 : 0.82;
  const title = `${metric === 'cost' ? 'API $' : 'Tokens'} per call`;
  const gutter = alone ? 48 : 40;

  const slot = at === undefined ? undefined : slots[at];
  // The middle of the bar's place.
  const x = (at ?? 0) + 0.4;
  const cross = slot && <span className="chart-cross" style={{ left: `${x / units * 100}%` }} />;
  const readout = slot && <CallsReadout gutter={gutter} lanes={lanes} metric={metric} slot={slot} units={units} width={width} x={x} />;

  const first = page.totals.firstCall;
  const last = page.totals.lastCall;
  const dated = otherDays(first, last, Intl.DateTimeFormat().resolvedOptions().timeZone);
  // The axis spans the bars alone, and dates as many of them as have room.
  const filled = slots.length / units;
  const middle = slots[Math.floor(slots.length / 2)]!.ms;
  const times = [{ id: 'first', ms: first }, ...(filled >= 0.75 ? [{ id: 'middle', ms: middle }] : []), ...(filled >= 0.25 ? [{ id: 'last', ms: last }] : [])];
  const axis = (
    <div aria-hidden="true" className="chart-axis" style={{ width: `${filled * 100}%` }}>
      {times.map(({ id, ms }) => <span key={id}>{axisText(ms, dated)}</span>)}
    </div>
  );

  if (alone) {
    const families = new Set(lanes.flatMap(lane => lane.families.map(series => series.family)));
    return (
      <section className="card calls-card">
        <h2>{title}</h2>
        <div className="plain-chart" {...body}>
          <div aria-label={`${title} of the conversation`} className="chart-plot" ref={plotRef} role="img" style={{ height: PLAIN_HEIGHT }}>
            <Grid metric={metric} scale={scale} step={step} values={[0, step, step * 2]} />
            <Bars barWidth={barWidth} height={PLAIN_HEIGHT} scale={scale} shown={lanes[0]!.agent} slots={slots} units={units} />
            <Compactions slots={slots} units={units} width={width} />
            {cross}
            {readout}
          </div>
          {axis}
        </div>
        <Legend series={SERIES.filter(series => families.has(series.family))} />
      </section>
    );
  }

  const unitClass = (of: Metric) => (of === metric ? 'lane-figure lane-unit' : 'lane-figure lane-other');
  return (
    <section className="card calls-card">
      <h2>Main agent and subagents</h2>
      <div aria-label="Main agent and subagents" className="lanes" role="table">
        <div className="lane lane-head" role="row">
          <span role="columnheader">Who</span>
          <span role="columnheader">Model</span>
          <span className="lane-figure" role="columnheader">Calls</span>
          <span className="lane-figure" role="columnheader">Tokens</span>
          <span className="lane-figure" role="columnheader">Cost</span>
          <span role="columnheader">{title}</span>
        </div>
        <div role="rowgroup" {...body}>
          {lanes.map((lane, i) => {
            const tallestOwn = Math.max(0, ...slots.map(s => (s.agents[lane.agent] ? barValue(s.agents[lane.agent]!) : 0)));
            const height = i === 0 ? scale.height : Math.max(LANE_HEIGHT, Math.ceil(tallestOwn / scale.top * scale.height) + 2);
            return (
              <div className="lane" data-agent={lane.agent} key={lane.agent} role="row">
                <span className="lane-name" role="rowheader">{lane.name}</span>
                <span className="lane-model" role="cell">
                  {lane.families.map(series => (
                    <span key={series.family}>
                      <Swatch series={series} />
                      {series.label}
                    </span>
                  ))}
                </span>
                <span className="lane-figure lane-calls" role="cell">
                  {formatInteger(lane.calls)}
                  <span className="lane-word">{lane.calls === 1 ? ' call' : ' calls'}</span>
                </span>
                <span className={unitClass('tokens')} role="cell">{formatAmount('tokens')(lane.tokens)}</span>
                <span className={unitClass('cost')} role="cell">{formatAmount('cost')(lane.cost)}</span>
                <div className="lane-plot" role="cell">
                  <div className="chart-plot" ref={i === 0 ? plotRef : undefined} style={{ height }}>
                    {i === 0 && <Grid metric={metric} scale={scale} step={step} values={[step, step * 2]} />}
                    <Bars barWidth={barWidth} height={height} scale={scale} shown={lane.agent} slots={slots} units={units} />
                    {i === 0 && <Compactions slots={slots} units={units} width={width} />}
                    {cross}
                    {lane.agent === (row ?? lanes[0]!.agent) && readout}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        <div aria-hidden="true" className="lane lane-foot">
          <div className="lane-plot">{axis}</div>
        </div>
      </div>
    </section>
  );
}
