import { ChevronRight } from 'lucide-react';

import type { Tip } from '@/core/insights';
import type { HistoryView } from '@/dashboard/history';

import { listedName } from '@/dashboard/conversationsData';
import { formatUsdAmount } from '@/dashboard/format';
import { tipText } from '@/dashboard/insightsData';
import { tabHref } from '@/dashboard/tabs';
import { useTip } from '@/dashboard/useTip';
import '@/dashboard/list.css';
import '@/dashboard/insights.css';

/** Where a tip cost the most: the page its row opens and the link's words, `lead` in the text's color before `name`. */
function placeOf(tip: Tip, { filters, picked }: HistoryView): { href: string; lead?: string; name: string } | undefined {
  if (tip.kind === 'project')
    return { name: 'Open project', href: tabHref('projects', picked, filters, tip.project.key) };
  if (tip.kind === 'prompts' || !tip.conversation)
    return undefined;
  return { name: listedName(tip.conversation), href: tabHref('conversations', picked, filters, tip.conversation.sessionId), lead: 'Most in ' };
}

/** A tip's amount, then what was found over what to do about it. */
export function TipLines({ tip }: { tip: Tip }) {
  const { advice, title } = tipText(tip);
  return (
    <>
      <strong className="insight-tip-amount">{formatUsdAmount(tip.amount)}</strong>
      <span className="insight-tip-text">
        <strong>{title}</strong>
        <span className="secondary">{advice}</span>
      </span>
    </>
  );
}

/** A row with a place opens it wherever it is clicked: the place's link stretches over the row (`list.css`). */
function TipRow({ tip, view }: { tip: Tip; view: HistoryView }) {
  const hover = useTip();
  const place = placeOf(tip, view);
  const nameTip = hover(place?.name, { focusable: false, whenClipped: true });
  return (
    <li className={place ? 'insight-tip opens' : 'insight-tip'}>
      <TipLines tip={tip} />
      {place && (
        // The keyboard reaches the link, not the name inside it: the link's focus shows the name once cut off.
        <a className="row-link insight-tip-place" href={place.href} onBlur={nameTip.onBlur} onFocus={nameTip.onFocus}>
          {place.lead && <span className="secondary">{place.lead}</span>}
          <span className="insight-tip-name" {...nameTip}>{place.name}</span>
          <ChevronRight aria-hidden="true" size={14} />
        </a>
      )}
    </li>
  );
}

/** What would save the most over the range, largest first; a row with a place to look opens it. */
export function TipsCard({ tips, view }: { tips: readonly Tip[]; view: HistoryView }) {
  return (
    <section className="card insight-card insight-tips-card">
      <div className="card-head">
        <h2>What to change</h2>
      </div>
      {tips.length === 0
        ? <p className="empty insight-none">Nothing stands out in this period.</p>
        : (
            <ul className="insight-tips">
              {tips.map(tip => <TipRow key={tip.kind} tip={tip} view={view} />)}
            </ul>
          )}
    </section>
  );
}
