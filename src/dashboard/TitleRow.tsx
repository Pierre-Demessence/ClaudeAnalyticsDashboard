import { Share2 } from 'lucide-react';

import type { Summary } from '@/dashboard/api';
import type { HistoryView } from '@/dashboard/history';
import type { WhatIfState } from '@/dashboard/plansData';
import type { TabId } from '@/dashboard/tabs';
import type { YearChoice } from '@/dashboard/yearData';

import { canCompare } from '@/dashboard/plansData';
import { RangePicker } from '@/dashboard/RangePicker';
import { LastReading, RefreshButton } from '@/dashboard/Refresh';
import { ShareButton } from '@/dashboard/ShareButton';
import { TABS } from '@/dashboard/tabs';
import { WhatIf } from '@/dashboard/WhatIf';
import { YearControls, YearSubtitle } from '@/dashboard/Year';

interface Props {
  busy: boolean;
  summary?: Summary;
  tab: TabId;
  /** The history range of a tab that reads one. */
  view?: HistoryView;
  /** The Plans tab's what-if. */
  whatIf: WhatIfState;
  /** The year in review's year, on its tab. */
  year?: YearChoice;
  onRefresh: () => void;
  onShare: () => void;
  /** Absent while there are no achievements to share. */
  onShareAchievements?: () => void;
  onShareYear: (year: number) => void;
  onWhatIfChange: (whatIf: WhatIfState) => void;
}

/** The open tab's name with its controls: the range picker on a history tab, with Share on Tokens, the year and Share on the year in review, Share on achievements, the what-if on Plans, the last reading and Refresh on Overview (the status bar holds them elsewhere). */
export function TitleRow({ busy, onRefresh, onShare, onShareAchievements, onShareYear, onWhatIfChange, summary, tab, view, whatIf, year }: Props) {
  const label = TABS.find(t => t.id === tab)!.label;
  return (
    <div className="title-row">
      <h1>{label}</h1>
      {tab === 'year' && year && <YearSubtitle choice={year} />}
      <span className="title-spacer" />
      {tab === 'year' && year && <YearControls choice={year} onShare={onShareYear} />}
      {tab === 'achievements' && onShareAchievements && <ShareButton onClick={onShareAchievements} />}
      {view && tab !== 'tokens' && <RangePicker view={view} />}
      {view && tab === 'tokens' && (
        <div className="title-share">
          <RangePicker view={view} />
          <button aria-haspopup="dialog" aria-label="Share" onClick={onShare} type="button">
            <Share2 aria-hidden="true" size={15} />
            <span>Share</span>
          </button>
        </div>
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
