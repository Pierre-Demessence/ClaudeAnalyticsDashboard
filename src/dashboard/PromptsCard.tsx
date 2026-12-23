import type { PromptCalls } from '@/core/toolUse';

import { shareText } from '@/dashboard/conversationsData';
import { formatInteger } from '@/dashboard/format';
import { SpreadPlot } from '@/dashboard/SpreadPlot';
import '@/dashboard/list.css';
import '@/dashboard/tools.css';

/** The bands of `PROMPT_CALL_EDGES`, under the chart. */
const BAND_LABELS = ['1', '2–5', '6–10', '11–25', '26–50', '51–100', '> 100'];

interface Props {
  interrupted: number;
  /** As on the tiles. */
  known: boolean;
  phone: boolean;
  prompts: PromptCalls;
}

/** How many calls the prompts took, with the interruptions: the share of the prompts in each band beside the share of their calls. */
export function PromptsCard({ interrupted, known, phone, prompts }: Props) {
  const { bands, count, p90 } = prompts;
  return (
    <section className="card spread-card prompts-card">
      <div className="card-head">
        <h2>Calls per prompt</h2>
        {known && (
          <>
            <span className="card-head-spacer" />
            <p className="spread-stats">
              {count > 0 && (
                <span>
                  {'90% under '}
                  <strong>{p90 === undefined ? '—' : formatInteger(p90)}</strong>
                </span>
              )}
              <span>
                {'Interrupted '}
                <strong>{interrupted === 1 ? '1 time' : `${formatInteger(interrupted)} times`}</strong>
              </span>
            </p>
          </>
        )}
      </div>
      {known && count > 0
        ? (
            <SpreadPlot
              bands={bands}
              height={phone ? 96 : 104}
              labels={BAND_LABELS}
              of={['prompts', 'calls']}
              spoken={(band, i) => `${BAND_LABELS[i]!.replace('>', 'Over')} ${i === 0 ? 'call' : 'calls'}: ${shareText(band.count, '0%')} of prompts, ${shareText(band.sum, '0%')} of calls`}
              // Seven pairs of bars leave a phone no room for the percent signs: the legend carries them.
              write={phone ? share => shareText(share).replace('%', '') : undefined}
            />
          )
        : <p className="empty list-none">{known ? 'No prompt in this period.' : 'Not recorded for all of this period.'}</p>}
    </section>
  );
}
