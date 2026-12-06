import type { ShareKey } from '@/dashboard/plansData';

import { SHARE_OPTIONS } from '@/dashboard/plansData';
import { InfoTip } from '@/dashboard/Tip';
import { Toggle } from '@/dashboard/Toggle';
import '@/dashboard/plans.css';

interface Props {
  value: ShareKey;
  onChange: (value: ShareKey) => void;
}

/** What if part of the Opus work ran on Sonnet: it re-prices the whole Plans tab. Sits in the title row, or atop the content on a phone. */
export function WhatIf({ onChange, value }: Props) {
  return (
    <div className="whatif">
      <span className="whatif-label">What if Opus ran on Sonnet?</span>
      <InfoTip label="About the what-if">Re-prices the whole tab with Sonnet prices for the moved share. Approximate.</InfoTip>
      <Toggle label="Share of Opus work moved to Sonnet" onChange={onChange} options={SHARE_OPTIONS} value={value} />
    </div>
  );
}
