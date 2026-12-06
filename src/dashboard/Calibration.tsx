import type { ManualReading, SettingsUpdate, Summary } from '@/dashboard/api';

import { CardGrid, Cell } from '@/dashboard/CardGrid';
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
      <CardGrid>
        <Cell span={8}>
          <DriftCard summary={summary} />
        </Cell>
        <Cell span={4}>
          <FitCard summary={summary} />
        </Cell>
      </CardGrid>
      <CardGrid>
        <Cell span={8}>
          <ReadingsCard busy={busy} onAddReading={onAddReading} onDeleteReading={onDeleteReading} summary={summary} />
        </Cell>
        <Cell span={4}>
          <CollectionCard summary={summary} />
        </Cell>
      </CardGrid>
      <PlanHistoryCard busy={busy} onSaveSettings={onSaveSettings} summary={summary} />
    </>
  );
}
