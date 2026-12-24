import type { ImageProps } from '@/dashboard/ImageFrame';
import type { Drawing, HoursImageData, KindCard, KindImageData, NumbersImageData, ProjectsImageData } from '@/dashboard/yearData';

import { ImageFrame } from '@/dashboard/ImageFrame';
import { BASELINE, besideTitle, fit, INNER, LEFT, RIGHT, SPACED, textWidth } from '@/dashboard/imageLayout';
import { KIND_ICONS } from '@/dashboard/yearData';

const PROJECT_NAME = { size: 58, spacing: -0.03, weight: 700 };
/** The room a project's tokens have at the right end. */
const TOKENS_ROOM = 150;
/** How strong the lighter shade of a chart is: what a figure leaves out. */
const SOFT = 0.45;

/** The largest projects, each with its share, its tokens, and a bar whose length compares it with the first. */
export function ProjectsImage({ data: { dates, projects, title }, ...image }: ImageProps & { data: ProjectsImageData }) {
  const { color, measure } = image;
  return (
    <ImageFrame {...image} note={{ text: dates, x: besideTitle(title, measure).x }} title={title}>
      {projects.map((project, i) => {
        const top = 118 + i * 162;
        const baseline = top + PROJECT_NAME.size * BASELINE;
        const heading = { fill: color('--text-primary'), fontSize: PROJECT_NAME.size, fontWeight: PROJECT_NAME.weight, letterSpacing: `${PROJECT_NAME.spacing}em`, y: baseline };
        const nameRoom = INNER - TOKENS_ROOM - textWidth(project.share, PROJECT_NAME, measure) - 30;
        return (
          <g key={project.id}>
            <text {...heading} x={LEFT}>{fit(project.name, nameRoom, PROJECT_NAME, measure)}</text>
            <text {...heading} textAnchor="end" x={RIGHT - TOKENS_ROOM}>{project.share}</text>
            <text fill={color('--text-secondary')} fontSize={28} textAnchor="end" x={RIGHT} y={baseline}>{project.total}</text>
            <rect fill={color('--track')} height={34} width={INNER} x={LEFT} y={top + 76} />
            <rect fill={color('--series-1')} height={34} width={INNER * project.width} x={LEFT} y={top + 76} />
          </g>
        );
      })}
    </ImageFrame>
  );
}

const KIND_SIZE = 104;
const LINE_SIZE = 34;
const WHY_SIZE = 28;
const TRAIT_SIZE = 42;
const WORDS_UNDER_SIZE = 24;
/** The space between the two other traits, side by side. */
const TRAIT_GAP = 40;
const TRAIT_WIDTH = (INNER - TRAIT_GAP) / 2;
/** The top of the kind's name, and the bottom of what the image may draw. */
const KIND_TOP = 106;
const FLOOR = 582;
/** The line over the two other traits: under the main drawing, and higher under an All-rounder, which has none. */
const TRAITS_UNDER = 471;
const TRAITS_HIGH = 291;

/** The baseline of a line of text whose box starts at `top` and is `height` sizes tall. */
const baselineAt = (top: number, size: number, height: number) => top + size * ((height - 1) / 2 + BASELINE);

type Colors = Pick<ImageProps, 'color'>;

/** A kind's drawing, stretched over the box. */
function KindDrawing({ blocks, color, height, width, x, y }: Colors & { blocks: Drawing['blocks']; height: number; width: number; x: number; y: number }) {
  return blocks.map((block, i) => (
    <rect
      fill={color('--series-1')}
      fillOpacity={block.soft ? SOFT : 1}
      height={block.height / 100 * height}
      // eslint-disable-next-line react/no-array-index-key -- a block is its place
      key={i}
      rx={block.round ? 3 : 0}
      width={block.width / 100 * width}
      x={x + block.left / 100 * width}
      y={y + (100 - block.bottom - block.height) / 100 * height}
    />
  ));
}

/** What earns a kind: the figure in the ink, then its words. */
function Earned({ color, proof: { figure, words }, size, x, y }: Colors & { proof: NonNullable<KindCard['proof']>; size: number; x: number; y: number }) {
  return (
    <text fill={color('--text-secondary')} fontSize={size} x={x} y={y}>
      <tspan fill={color('--text-primary')} fontWeight={700}>{figure}</tspan>
      {` ${words}`}
    </text>
  );
}

/**
 * The year's kind of user with its line and what proves it, over its other traits. An All-rounder has nothing to
 * prove: the kinds it is nearest to bring their drawings instead.
 */
export function KindImage({ data: { dates, kinds: [main, ...others], title }, ...image }: ImageProps & { data: KindImageData }) {
  const { color, measure } = image;
  const Icon = main && KIND_ICONS[main.id];
  const traitsAt = main?.proof ? TRAITS_UNDER : TRAITS_HIGH;
  // Under a line, a proof or two names; otherwise the drawing reaches the floor.
  const drawingTop = 329;
  const drawingBottom = others.length > 0 ? TRAITS_UNDER - 28 : FLOOR - 28;
  return (
    <ImageFrame {...image} note={{ text: dates, x: besideTitle(title, measure).x }} title={title}>
      {main && Icon && (
        <>
          <Icon aria-hidden="true" color={color('--link')} height={KIND_SIZE} width={KIND_SIZE} x={LEFT} y={KIND_TOP} />
          <text fill={color('--link')} fontSize={KIND_SIZE} fontWeight={700} letterSpacing={`${SPACED}em`} x={LEFT + KIND_SIZE * 1.2} y={baselineAt(KIND_TOP, KIND_SIZE, 1)}>{main.name}</text>
          <text fill={color('--text-primary')} fontSize={LINE_SIZE} fontWeight={500} letterSpacing="-0.02em" x={LEFT} y={baselineAt(220, LINE_SIZE, 1.2)}>{main.line}</text>
        </>
      )}
      {main?.proof && (
        <>
          <Earned color={color} proof={main.proof} size={WHY_SIZE} x={LEFT} y={baselineAt(283, WHY_SIZE, 1.3)} />
          <KindDrawing blocks={main.proof.drawing.blocks} color={color} height={drawingBottom - drawingTop} width={INNER} x={LEFT} y={drawingTop} />
        </>
      )}
      {others.length > 0 && <rect fill={color('--nav-border')} height={1} width={INNER} x={LEFT} y={traitsAt} />}
      {others.map(({ id, name, proof }, i) => {
        const x = LEFT + i * (TRAIT_WIDTH + TRAIT_GAP);
        const top = traitsAt + (main?.proof ? 27 : 29);
        const Trait = KIND_ICONS[id];
        const words = top + TRAIT_SIZE * 1.1 + (main?.proof ? 6 : 10);
        const drawn = words + WORDS_UNDER_SIZE * 1.3 + 10;
        return (
          <g key={id}>
            <Trait aria-hidden="true" color={color('--text-primary')} height={TRAIT_SIZE} width={TRAIT_SIZE} x={x} y={top + 2} />
            <text fill={color('--text-primary')} fontSize={TRAIT_SIZE} fontWeight={700} letterSpacing="-0.03em" x={x + TRAIT_SIZE * 1.3} y={baselineAt(top, TRAIT_SIZE, 1.1)}>{name}</text>
            {proof && <Earned color={color} proof={proof} size={WORDS_UNDER_SIZE} x={x} y={baselineAt(words, WORDS_UNDER_SIZE, 1.3)} />}
            {proof && !main?.proof && <KindDrawing blocks={proof.drawing.blocks} color={color} height={FLOOR - drawn} width={TRAIT_WIDTH} x={x} y={drawn} />}
          </g>
        );
      })}
    </ImageFrame>
  );
}

const HOURS_BASE = 546;
const HOURS_GAP = 8;
const HOURS_HEIGHT = 410;

/** The tokens of each hour of the day. */
export function HoursImage({ data: { dates, hours, title }, ...image }: ImageProps & { data: HoursImageData }) {
  const { color, measure } = image;
  const muted = color('--text-secondary');
  const step = (INNER + HOURS_GAP) / 24;
  const most = Math.max(1, ...hours);

  return (
    <ImageFrame {...image} note={{ text: dates, x: besideTitle(title, measure).x }} title={title}>
      {hours.map((value, hour) => {
        const tall = value / most * HOURS_HEIGHT;
        // eslint-disable-next-line react/no-array-index-key -- an hour is its place
        return <rect fill={color('--series-1')} fillOpacity={SOFT} height={tall} key={hour} width={step - HOURS_GAP} x={LEFT + hour * step} y={HOURS_BASE - tall} />;
      })}
      <rect fill={color('--text-tertiary')} height={1} width={INNER} x={LEFT} y={HOURS_BASE} />
      {['00:00', '06:00', '12:00', '18:00'].map((label, i) => (
        <text fill={muted} fontSize={22} key={label} x={LEFT + i * 6 * step} y={HOURS_BASE + 14 + 22 * BASELINE}>{label}</text>
      ))}
    </ImageFrame>
  );
}

const NUMBER_SIZE = 78;
const NUMBER_STYLE = { spacing: SPACED, weight: 700 };
const WORDS_SIZE = 27;
/** Where each of the two columns of numbers starts and ends. */
const COLUMNS = [[LEFT, 608], [632, RIGHT]] as const;

/** The year's other figures in two columns, all in one size, the largest at which each fits beside its words. */
export function NumbersImage({ data: { dates, numbers, title }, ...image }: ImageProps & { data: NumbersImageData }) {
  const { color, measure } = image;
  const size = Math.min(NUMBER_SIZE, ...numbers.map(({ label, value }, i) => {
    const [from, to] = COLUMNS[i % 2]!;
    return (to - from - 14 - measure(label, WORDS_SIZE, 400)) / textWidth(value, { ...NUMBER_STYLE, size: 1 }, measure);
  }));
  return (
    <ImageFrame {...image} note={{ text: dates, x: besideTitle(title, measure).x }} title={title}>
      {numbers.map(({ label, value }, i) => {
        const [x] = COLUMNS[i % 2]!;
        const top = 122 + Math.floor(i / 2) * 121;
        const baseline = top + NUMBER_SIZE * BASELINE;
        return (
          <g key={label}>
            {i > 1 && i % 2 === 0 && <rect fill={color('--border')} height={1} width={INNER} x={LEFT} y={top - 22} />}
            <text fill={color('--text-primary')} fontSize={size} fontWeight={NUMBER_STYLE.weight} letterSpacing={`${SPACED}em`} x={x - 3} y={baseline}>{value}</text>
            <text fill={color('--text-secondary')} fontSize={WORDS_SIZE} x={x + textWidth(value, { ...NUMBER_STYLE, size }, measure) + 14} y={baseline}>{label}</text>
          </g>
        );
      })}
    </ImageFrame>
  );
}
