import { Share2 } from 'lucide-react';

import type { Summary } from '@/dashboard/api';
import type { HistoryView } from '@/dashboard/history';
import type { WhatIfState } from '@/dashboard/plansData';
import type { TabId } from '@/dashboard/tabs';

import { canCompare } from '@/dashboard/plansData';
import { RangePicker } from '@/dashboard/RangePicker';
import { LastReading, RefreshButton } from '@/dashboard/Refresh';
import { TABS } from '@/dashboard/tabs';
import { WhatIf } from '@/dashboard/WhatIf';

interface Props {
  busy: boolean;
  summary?: Summary;
  tab: TabId;
  /** The history range of a tab that reads one. */
  view?: HistoryView;
  /** The Plans tab's what-if. */
  whatIf: WhatIfState;
  onRefresh: () => void;
  onShare: () => void;
  onWhatIfChange: (whatIf: WhatIfState) => void;
}

/** The open tab's name with its controls: the range picker on a history tab, with Share on Tokens, the what-if on Plans, the last reading and Refresh on Overview (the status bar holds them elsewhere). */
export function TitleRow({ busy, onRefresh, onShare, onWhatIfChange, summary, tab, view, whatIf }: Props) {
  const label = TABS.find(t => t.id === tab)!.label;
  return (
    <div className="title-row">
      <h1>{label}</h1>
      <span className="title-spacer" />
      {view && <RangePicker view={view} />}
      {tab === 'tokens' && view && (
        <button aria-haspopup="dialog" onClick={onShare} type="button">
          <Share2 aria-hidden="true" size={15} />
          Share
        </button>
      )}
      {tab === 'plans' && summary && canCompare(summary.planFit) && <WhatIf input={summary.planFit} onChange={onWhatIfChange} value={whatIf} />}
      {tab === 'overview' && summary && (
        <>
          <LastReading summary={summary} />
          <RefreshButton busy={busy} endpointEnabled={summary.endpointEnabled} onRefresh={onRefresh} />
        </>
      )}
    </div>
  );
}
