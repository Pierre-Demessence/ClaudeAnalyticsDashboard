import type { ManualReading, SettingsUpdate, Summary } from '@/dashboard/api';

import { CardGrid, Cell } from '@/dashboard/CardGrid';
import { DriftCard } from '@/dashboard/DriftCard';
import { FitCard } from '@/dashboard/FitCard';
import { ModelRatiosCard } from '@/dashboard/ModelRatios';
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

/** Limit drift beside the calibration and collection status, then the model ratios, the readings and the plan history, each on its own row. */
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
      <ModelRatiosCard ratios={summary.modelRatios} />
      <ReadingsCard busy={busy} onAddReading={onAddReading} onDeleteReading={onDeleteReading} summary={summary} />
      <PlanHistoryCard busy={busy} onSaveSettings={onSaveSettings} summary={summary} />
    </>
  );
}
