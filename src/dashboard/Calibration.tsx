import type { ManualReading, SettingsUpdate, Summary } from '@/dashboard/api';

import { CollectionCard } from '@/dashboard/CollectionCard';
import { DriftCard } from '@/dashboard/DriftCard';
import { FitCard } from '@/dashboard/FitCard';
import { PlanHistoryCard } from '@/dashboard/PlanHistoryCard';
import { ReadingsCard } from '@/dashboard/ReadingsCard';

interface Props {
  busy: boolean;
  summary: Summary;
  onAddReading: (reading: ManualReading) => Promise<unknown>;
  onDeleteReading: (ts: string) => Promise<unknown>;
  /** Resolves to whether the settings were saved. */
  onSaveSettings: (settings: SettingsUpdate) => Promise<boolean>;
}

/** Limit drift and the fit, the readings beside the collection status, then the plan history. */
export function Calibration({ busy, onAddReading, onDeleteReading, onSaveSettings, summary }: Props) {
  return (
    <>
      <div className="cal-row">
        <DriftCard summary={summary} />
        <FitCard summary={summary} />
      </div>
      <div className="cal-row cal-row-top">
        <ReadingsCard busy={busy} onAddReading={onAddReading} onDeleteReading={onDeleteReading} summary={summary} />
        <div className="cal-column">
          <CollectionCard summary={summary} />
        </div>
      </div>
      <PlanHistoryCard busy={busy} onSaveSettings={onSaveSettings} summary={summary} />
    </>
  );
}
