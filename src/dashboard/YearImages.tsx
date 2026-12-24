import type { ImageProps } from '@/dashboard/ImageFrame';
import type { HoursImageData, NumbersImageData, ProjectsImageData } from '@/dashboard/yearData';

import { ImageFrame } from '@/dashboard/ImageFrame';
import { BASELINE, besideTitle, fit, INNER, LEFT, RIGHT, SPACED, textWidth } from '@/dashboard/imageLayout';
import { KIND_ICONS } from '@/dashboard/yearData';

const PROJECT_NAME = { size: 58, spacing: -0.03, weight: 700 };
/** The room a project's tokens have at the right end. */
const TOKENS_ROOM = 150;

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

const KIND_SIZE = 112;
const KIND_LEFT = LEFT + 126;
const KIND_STYLE = { spacing: SPACED, weight: 700 };
const WHY_SIZE = 28;
const HOURS_BASE = 546;
const HOURS_GAP = 8;

/** The kind of user large, above the tokens of each hour of the day; without a kind, the hours alone, taller. */
export function HoursImage({ data: { dates, hours, kind, marked, title }, ...image }: ImageProps & { data: HoursImageData }) {
  const { color, measure } = image;
  const muted = color('--text-secondary');
  const height = kind ? 262 : 410;
  const step = (INNER + HOURS_GAP) / 24;
  const most = Math.max(1, ...hours);

  let heading;
  if (kind) {
    const Icon = KIND_ICONS[kind.id];
    // A long kind shrinks to leave what earns it room.
    const whyWidth = Math.max(...kind.why.map(line => measure(line, WHY_SIZE, 400)));
    const size = Math.min(KIND_SIZE, (RIGHT - KIND_LEFT - 26 - whyWidth) / textWidth(kind.label, { ...KIND_STYLE, size: 1 }, measure));
    const whyX = KIND_LEFT + textWidth(kind.label, { ...KIND_STYLE, size }, measure) + 26;
    const whyTop = kind.why.length > 1 ? 137 : 154;
    heading = (
      <>
        <Icon aria-hidden="true" color={color('--link')} height={104} width={104} x={LEFT} y={100} />
        <text fill={color('--link')} fontSize={size} fontWeight={KIND_STYLE.weight} letterSpacing={`${SPACED}em`} x={KIND_LEFT} y={96 + KIND_SIZE * BASELINE - (KIND_SIZE - size) * 0.35}>{kind.label}</text>
        {kind.why.map((line, i) => <text fill={muted} fontSize={WHY_SIZE} key={line} x={whyX} y={whyTop + 34 * i + WHY_SIZE * BASELINE}>{line}</text>)}
      </>
    );
  }

  return (
    <ImageFrame {...image} note={{ text: dates, x: besideTitle(title, measure).x }} title={title}>
      {heading}
      {hours.map((value, hour) => {
        const tall = value / most * height;
        const opacity = marked && hour >= marked[0] && hour < marked[1] ? 1 : 0.42;
        // eslint-disable-next-line react/no-array-index-key -- an hour is its place
        return <rect fill={color('--series-1')} fillOpacity={opacity} height={tall} key={hour} width={step - HOURS_GAP} x={LEFT + hour * step} y={HOURS_BASE - tall} />;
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
