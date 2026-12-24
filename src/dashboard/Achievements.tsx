import { CircleX, LoaderCircle } from 'lucide-react';

import type { Achievements as Answer } from '@/core/achievements';
import type { Loaded } from '@/dashboard/useLoaded';

import { trackRow } from '@/dashboard/achievementsData';
import { ShareButton } from '@/dashboard/ShareButton';
import '@/dashboard/achievements.css';

interface Props {
  ctx: { now: number; timeZone: string };
  state: Loaded<Answer>;
  /** A phone's, above the medals: a wide window has Share in the title's row. */
  onShare?: () => void;
}

/** Every track over everything stored: its medal in a ring that fills toward the next tier. */
export function Achievements({ ctx, onShare, state: { answer, error } }: Props) {
  const alert = error && (
    <p className="error" role="alert">
      <CircleX aria-hidden="true" className="icon-inline" size={16} />
      {error}
    </p>
  );

  if (!answer) {
    return alert || (
      <p className="empty" role="status">
        <LoaderCircle aria-hidden="true" className="icon-inline spin" size={16} />
        Loading…
      </p>
    );
  }
  if (answer.tracks.length === 0)
    return <p className="empty page-empty">No usage yet.</p>;

  return (
    <div className="achievements-page">
      {onShare && <div className="phone-row"><ShareButton onClick={onShare} /></div>}
      {alert}
      <ul className="achievements">
        {answer.tracks.map((track) => {
          const { id, name, icon: Icon, next, reached, share, tier, value } = trackRow(track, ctx);
          return (
            <li className="card achievement" key={id}>
              <span className="achievement-ring">
                <svg aria-hidden="true" viewBox="0 0 100 100">
                  <circle className="achievement-track" cx="50" cy="50" r="46" />
                  {/* In the next tier's color; diamond has none further. */}
                  {share > 0 && <circle className={`achievement-arc tier-${Math.min(tier + 1, 5)}`} cx="50" cy="50" pathLength="100" r="46" strokeDasharray={`${share * 100} 100`} />}
                </svg>
                <span className={tier > 0 ? `medal tier-${tier}` : 'medal'}>
                  <Icon aria-hidden="true" />
                </span>
              </span>
              <h2>{name}</h2>
              <strong>{value}</strong>
              <span className="achievement-reached">{reached}</span>
              {/* A card at diamond keeps the line, so that the cards of all rows are as tall. */}
              <span className="achievement-next">{next ?? '\u00A0'}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
