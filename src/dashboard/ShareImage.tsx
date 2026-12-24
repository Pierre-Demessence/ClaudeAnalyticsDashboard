import type { Ref } from 'react';

import type { ImageFigure, ShareImageData } from '@/dashboard/shareImageData';
import type { Measure } from '@/dashboard/sharePng';

import { IMAGE_FONT, IMAGE_HEIGHT, IMAGE_WIDTH } from '@/dashboard/sharePng';

import brand from '../../brand.json';

const LEFT = 56;
const RIGHT = IMAGE_WIDTH - LEFT;
const INNER = RIGHT - LEFT;
const CHART_BASE = 456;
const CHART_HEIGHT = 196;
/** The baseline of a line under the title, and how far the figures move down to leave it room. */
const NOTE_BELOW = 97;
const NOTE_DROP = 8;
/** How far below the top of a line of text its baseline sits, as a share of the size. */
const BASELINE = 0.85;
const FIGURE_SIZE = 108;
const LABEL_SIZE = 22;
const SPACED = -0.045;

interface Props {
  /** A CSS variable to its value in the theme shown. */
  data: ShareImageData;
  color: (variable: string) => string;
  /** The `@font-face` rules, their files inlined. */
  fontCss: string;
  measure: Measure;
  ref?: Ref<SVGSVGElement>;
}

/** `text`, cut with an ellipsis where it would be wider than `room`. */
function fit(text: string, room: number, size: number, measure: Measure): string {
  if (measure(text, size, 400) <= room)
    return text;
  let shown = text;
  while (shown.length > 0 && measure(`${shown}…`, size, 400) > room)
    shown = shown.slice(0, -1);
  return `${shown.trimEnd()}…`;
}

/**
 * The dates and what is picked: beside the title where they fit, else whole on a line under it, where projects and
 * branches are counted if their names would not fit there either. The dates and the models are never cut.
 */
function noteOf({ dates, picked, pickedCounted, title }: ShareImageData, measure: Measure) {
  const lineOf = (values?: string) => [dates, values].filter(Boolean).join('  ·  ');
  const named = lineOf(picked);
  if (!named)
    return undefined;
  const width = measure(named, 21, 400);
  const titleWidth = measure(title, 30, 700) - 0.02 * 30 * title.length;
  if (width <= INNER - titleWidth - 14 - measure(brand.name, 21, 400) - 24)
    return { text: named, x: LEFT + titleWidth + 14, y: 67 };
  return { text: fit(width <= INNER ? named : lineOf(pickedCounted), INNER, 21, measure), x: LEFT, y: NOTE_BELOW };
}

/** The three headline numbers, spread over the width, each with its label beside it. */
function figuresOf(figures: readonly ImageFigure[], measure: Measure) {
  const widthOf = (text: string, size: number) => measure(text, size, 700) + SPACED * size * text.length;
  const labels = figures.map(({ label }) => Math.max(...label.map(line => measure(line, LABEL_SIZE, 400))));
  const units = figures.reduce((sum, { value }) => sum + widthOf(value, 1), 0);
  const fixed = labels.reduce((sum, width) => sum + 14 + width, 0);
  // Long figures shrink so that the three stay apart.
  const size = Math.min(FIGURE_SIZE, (INNER - 90 - fixed) / units);
  const widths = figures.map(({ value }, i) => ({ label: labels[i]!, value: widthOf(value, size) }));
  const gap = (INNER - widths.reduce((sum, { label, value }) => sum + value + 14 + label, 0)) / (figures.length - 1);
  let x = LEFT - 4;
  return {
    size,
    at: widths.map(({ label, value }, i) => {
      const placed = { figure: figures[i]!, labelX: x + value + 14, x };
      x += value + 14 + label + gap;
      return placed;
    }),
  };
}

/** The parts of every bar, each model stacked on those used more; one too thin to see is left out. */
function barRects({ bars, models }: ShareImageData, step: number, gap: number, most: number) {
  return bars.flatMap((values, bar) => {
    let y = CHART_BASE;
    return values.flatMap((value, slot) => {
      const height = most > 0 ? value / most * CHART_HEIGHT : 0;
      if (height < 0.4)
        return [];
      y -= height;
      return [{ height, model: models[slot]!, x: LEFT + bar * step + gap / 2, y }];
    });
  });
}

/**
 * The share image, 1200 × 630: the dialog shows this very SVG and the PNG is drawn from it. Its colors are written
 * into it and its font travels with it.
 */
export function ShareImage({ color, data, fontCss, measure, ref }: Props) {
  const ink = color('--text-primary');
  const muted = color('--text-secondary');
  const note = noteOf(data, measure);
  const drop = note?.y === NOTE_BELOW ? NOTE_DROP : 0;
  const figures = figuresOf(data.figures, measure);

  const step = INNER / Math.max(1, data.bars.length);
  const gap = step > 20 ? 5 : step > 8 ? 3 : step > 4 ? 1 : 0.5;
  const totals = data.bars.map(values => values.reduce((sum, value) => sum + value, 0));
  const most = Math.max(0, ...totals);
  const peakX = data.peak ? LEFT + (data.peak.bar + 0.5) * step : 0;
  // A name of the busiest bar near the right end reads to its left.
  const flipped = data.peak !== undefined && data.peak.bar > data.bars.length * 0.6;

  let legendX = LEFT;
  const legend = data.models.map((model) => {
    const x = legendX;
    const nameWidth = measure(model.name, 22, 400);
    legendX += 23 + nameWidth + 7 + measure(model.share, 22, 700) + 28;
    return { model, shareX: x + 23 + nameWidth + 7, x };
  });

  // A month starting just after the label before it is pushed past it.
  let axisEnd = -Infinity;
  const axis = data.axis.map((label) => {
    let x = LEFT + label.bar * step;
    if (!label.end) {
      x = Math.max(x, axisEnd + 14);
      axisEnd = x + measure(label.text, 19, 400);
    }
    return { ...label, x };
  });

  return (
    <svg
      aria-label={`${data.title}: ${data.figures.map(({ label, value }) => `${value} ${label.filter(Boolean).join(' ')}`).join(', ')}`}
      fontFamily={`${IMAGE_FONT}, 'Figtree Variable', sans-serif`}
      ref={ref}
      role="img"
      style={{ fontVariantNumeric: 'tabular-nums' }}
      viewBox={`0 0 ${IMAGE_WIDTH} ${IMAGE_HEIGHT}`}
      xmlns="http://www.w3.org/2000/svg"
    >
      <style>{fontCss}</style>
      <rect fill={color('--image-ground')} height={IMAGE_HEIGHT} width={IMAGE_WIDTH} />

      <text fill={ink} fontSize={30} fontWeight={700} letterSpacing="-0.02em" x={LEFT} y={67}>{data.title}</text>
      {note && <text fill={muted} fontSize={21} x={note.x} y={note.y}>{note.text}</text>}
      <text fill={muted} fontSize={21} textAnchor="end" x={RIGHT} y={67}>{brand.name}</text>

      {figures.at.map(({ figure, labelX, x }) => (
        <g key={figure.label.join(' ')}>
          <text fill={ink} fontSize={figures.size} fontWeight={700} letterSpacing={`${SPACED}em`} x={x} y={98 + drop + FIGURE_SIZE * BASELINE}>{figure.value}</text>
          {figure.label.map((line, i) => line && (
            <text fill={muted} fontSize={LABEL_SIZE} key={line} x={labelX} y={134 + drop + 27 * i + LABEL_SIZE * BASELINE}>{line}</text>
          ))}
        </g>
      ))}

      {barRects(data, step, gap, most).map(({ height, model, x, y }) => <rect fill={color(model.color)} height={height} key={`${x}-${model.name}`} width={step - gap} x={x} y={y} />)}
      <rect fill={color('--text-tertiary')} height={1} width={INNER} x={LEFT} y={CHART_BASE} />
      {data.peak && (
        <>
          <rect fill={ink} height={24} width={2} x={peakX - 1} y={CHART_BASE - CHART_HEIGHT - 28} />
          <text fill={ink} fontSize={21} fontWeight={700} textAnchor={flipped ? 'end' : 'start'} x={peakX + (flipped ? -10 : 10)} y={CHART_BASE - CHART_HEIGHT - 30 + 21 * BASELINE}>{data.peak.text}</text>
        </>
      )}
      {axis.map(label => (
        <text fill={muted} fontSize={19} key={`${label.bar}-${label.text}`} textAnchor={label.end ? 'end' : 'start'} x={label.x} y={CHART_BASE + 12 + 19 * BASELINE}>{label.text}</text>
      ))}

      {legend.map(({ model, shareX, x }) => (
        <g key={model.name}>
          <rect fill={color(model.color)} height={15} rx={3} width={15} x={x} y={518} />
          <text fill={ink} fontSize={22} x={x + 23} y={514 + 22 * BASELINE}>{model.name}</text>
          <text fill={ink} fontSize={22} fontWeight={700} x={shareX} y={514 + 22 * BASELINE}>{model.share}</text>
        </g>
      ))}

      <rect fill={color('--border')} height={1} width={INNER} x={LEFT} y={554} />
      <text fontSize={22} x={LEFT} y={574 + 22 * BASELINE}>
        {data.facts.map((fact, i) => [
          <tspan dx={i === 0 ? 0 : 44} fill={muted} key={fact.label}>{fact.label}</tspan>,
          <tspan dx={9} fill={ink} fontWeight={700} key={`${fact.label}-value`}>{fact.value}</tspan>,
        ])}
      </text>
    </svg>
  );
}
