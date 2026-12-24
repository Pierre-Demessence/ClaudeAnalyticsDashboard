import type { AchievementsImageData } from '@/dashboard/achievementsData';
import type { ImageProps } from '@/dashboard/ImageFrame';

import { ImageFrame } from '@/dashboard/ImageFrame';
import { BASELINE, besideTitle, INNER, LEFT } from '@/dashboard/imageLayout';

const RING = 118;
const MEDAL = 86;
const ICON = 38;
const ROW_TOPS = [102, 356] as const;

/** Every track's medal in its ring, as on the achievements page, with its figure and its tier, in two rows. */
export function AchievementsImage({ data: { dates, title, tracks }, ...image }: ImageProps & { data: AchievementsImageData }) {
  const { color, measure } = image;
  const first = Math.ceil(tracks.length / 2);
  const column = INNER / first;
  return (
    <ImageFrame {...image} note={{ text: dates, x: besideTitle(title, measure).x }} title={title}>
      {tracks.map(({ id, name, icon: Icon, medal, share, tier, value }, i) => {
        const row = i < first ? 0 : 1;
        // A shorter second row stands in the middle.
        const place = row === 0 ? i : i - first + (2 * first - tracks.length) / 2;
        const x = LEFT + (place + 0.5) * column;
        const y = ROW_TOPS[row] + RING / 2;
        const below = ROW_TOPS[row] + RING;
        const ink = tier > 0 ? color(`--tier-${tier}-ink`) : color('--text-tertiary');
        const ring = { cx: x, cy: y, fill: 'none', r: RING * 0.46, strokeWidth: RING * 0.08 };
        const line = { textAnchor: 'middle', x } as const;
        return (
          <g key={id}>
            <circle {...ring} stroke={color('--track')} />
            {/* In the next tier's color; diamond has none further. */}
            {share > 0 && <circle {...ring} pathLength={100} stroke={color(`--tier-${Math.min(tier + 1, 5)}`)} strokeDasharray={`${share * 100} 100`} transform={`rotate(-90 ${x} ${y})`} />}
            {tier > 0
              ? (
                  <>
                    <circle cx={x} cy={y} fill={color(`--tier-${tier}`)} r={MEDAL / 2} />
                    <circle cx={x} cy={y} fill="none" r={MEDAL / 2 - 5} stroke={ink} strokeWidth={2} />
                  </>
                )
              : <circle cx={x} cy={y} fill="none" r={MEDAL / 2 - 1} stroke={ink} strokeDasharray="5 3.8" strokeWidth={2} />}
            <Icon aria-hidden="true" color={ink} height={ICON} width={ICON} x={x - ICON / 2} y={y - ICON / 2} />
            <text {...line} fill={color('--text-primary')} fontSize={19} fontWeight={600} y={below + 13 + 19 * BASELINE}>{name}</text>
            <text {...line} fill={color('--text-primary')} fontSize={32} fontWeight={700} letterSpacing="-0.02em" y={below + 38 + 32 * BASELINE}>{value}</text>
            <text {...line} fill={color('--text-secondary')} fontSize={19} y={below + 76 + 19 * BASELINE}>{medal}</text>
          </g>
        );
      })}
    </ImageFrame>
  );
}
