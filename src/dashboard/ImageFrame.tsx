import type { ReactNode, Ref } from 'react';

import type { Measure } from '@/dashboard/sharePng';

import { LEFT, NOTE_SIZE, RIGHT, TITLE_BASELINE, TITLE_STYLE } from '@/dashboard/imageLayout';
import { IMAGE_FONT, IMAGE_HEIGHT, IMAGE_WIDTH } from '@/dashboard/sharePng';

import brand from '../../brand.json';

/** What every share image takes beside its data. */
export interface ImageProps {
  /** What the image says, read out in its place. */
  label: string;
  /** A CSS variable to its value in the theme shown. */
  color: (variable: string) => string;
  /** The `@font-face` rules, their files inlined: the image exported needs them, a small picture of it does not. */
  fontCss?: string;
  measure: Measure;
  ref?: Ref<SVGSVGElement>;
}

interface Props extends Omit<ImageProps, 'measure'> {
  children: ReactNode;
  /** The dates, beside the title or under it. */
  note?: { text: string; x: number; y?: number };
  title: string;
}

/**
 * A share image, 1200 × 630, with its title, its dates and the dashboard's name: the dialog shows this very SVG and
 * the PNG is drawn from it. Its colors are written into it and its font travels with it.
 */
export function ImageFrame({ children, color, fontCss, label, note, ref, title }: Props) {
  const muted = color('--text-secondary');
  return (
    <svg
      aria-label={label}
      fontFamily={`${IMAGE_FONT}, 'Figtree Variable', sans-serif`}
      ref={ref}
      role="img"
      style={{ fontVariantNumeric: 'tabular-nums' }}
      viewBox={`0 0 ${IMAGE_WIDTH} ${IMAGE_HEIGHT}`}
      xmlns="http://www.w3.org/2000/svg"
    >
      {fontCss !== undefined && <style>{fontCss}</style>}
      <rect fill={color('--image-ground')} height={IMAGE_HEIGHT} width={IMAGE_WIDTH} />

      <text fill={color('--text-primary')} fontSize={TITLE_STYLE.size} fontWeight={TITLE_STYLE.weight} letterSpacing={`${TITLE_STYLE.spacing}em`} x={LEFT} y={TITLE_BASELINE}>{title}</text>
      {note && <text fill={muted} fontSize={NOTE_SIZE} x={note.x} y={note.y ?? TITLE_BASELINE}>{note.text}</text>}
      <text fill={muted} fontSize={NOTE_SIZE} textAnchor="end" x={RIGHT} y={TITLE_BASELINE}>{brand.name}</text>
      {children}
    </svg>
  );
}
