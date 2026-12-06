import type { Summary } from '@/dashboard/api';
import type { HistoryView } from '@/dashboard/history';
import type { ShareKey } from '@/dashboard/plansData';
import type { TabId } from '@/dashboard/tabs';

import { canCompare } from '@/dashboard/plansData';
import { RangePicker } from '@/dashboard/RangePicker';
import { LastReading, RefreshButton } from '@/dashboard/Refresh';
import { TABS } from '@/dashboard/tabs';
import { WhatIf } from '@/dashboard/WhatIf';

interface Props {
  busy: boolean;
  /** The Plans tab's what-if share. */
  shareKey: ShareKey;
  summary?: Summary;
  tab: TabId;
  /** The history range of a tab that reads one. */
  view?: HistoryView;
  onRefresh: () => void;
  onShareKeyChange: (key: ShareKey) => void;
}

/** The open tab's name with its controls: the range picker on a history tab, the what-if on Plans, the last reading and Refresh on Overview (the status bar holds them elsewhere). */
export function TitleRow({ busy, onRefresh, onShareKeyChange, shareKey, summary, tab, view }: Props) {
  const label = TABS.find(t => t.id === tab)!.label;
  return (
    <div className="title-row">
      <h1>{label}</h1>
      <span className="title-spacer" />
      {view && <RangePicker view={view} />}
      {tab === 'plans' && summary && canCompare(summary.planFit) && <WhatIf onChange={onShareKeyChange} value={shareKey} />}
      {tab === 'overview' && summary && (
        <>
          <LastReading summary={summary} />
          <RefreshButton busy={busy} endpointEnabled={summary.endpointEnabled} onRefresh={onRefresh} />
        </>
      )}
    </div>
  );
}
