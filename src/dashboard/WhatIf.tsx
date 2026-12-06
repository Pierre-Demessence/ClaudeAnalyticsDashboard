import type { NamedFamily } from '@/core/family';
import type { PlanFitInput } from '@/core/planFit';
import type { ShareKey, WhatIfState } from '@/dashboard/plansData';

import { NAMED_FAMILIES } from '@/core/family';
import { FAMILY_LABELS, pairOf, SHARE_OPTIONS, targetsOf, usageChange, usageText, withFrom } from '@/dashboard/plansData';
import { Toggle } from '@/dashboard/Toggle';
import '@/dashboard/plans.css';

interface Props {
  input: PlanFitInput;
  value: WhatIfState;
  onChange: (value: WhatIfState) => void;
}

/**
 * What if a model's work was done by another model: it re-prices the whole Plans tab. Sits in the title row, or atop the
 * content on a phone. The usage slot keeps its width when empty, so nothing around it moves.
 */
export function WhatIf({ input, onChange, value }: Props) {
  const share = Number(value.share);
  return (
    <div className="whatif" role="group" aria-label="What-if">
      <span className="whatif-label">What if</span>
      <select aria-label="Model whose work moves" onChange={e => onChange(withFrom(value, e.target.value as NamedFamily))} value={value.from}>
        {NAMED_FAMILIES.map(family => <option key={family} value={family}>{FAMILY_LABELS[family]}</option>)}
      </select>
      <span className="whatif-label">work was done by</span>
      <select aria-label="Model that does it" onChange={e => onChange({ ...value, to: e.target.value as NamedFamily })} value={value.to}>
        {targetsOf(value.from).map(family => <option key={family} value={family}>{FAMILY_LABELS[family]}</option>)}
      </select>
      <Toggle<ShareKey> label="Share of work moved" onChange={next => onChange({ ...value, share: next })} options={SHARE_OPTIONS} value={value.share} />
      <span className="whatif-usage">{usageText(share, usageChange(input, share, pairOf(value)))}</span>
    </div>
  );
}
