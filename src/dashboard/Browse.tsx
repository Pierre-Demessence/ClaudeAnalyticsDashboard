import { ChevronRight } from 'lucide-react';

import type { Summary } from '@/dashboard/api';
import type { PickedFilters, PickedRanges } from '@/dashboard/tabs';

import { browseValues } from '@/dashboard/browseData';
import { TAB_ICONS } from '@/dashboard/tabIcons';
import { TAB_GROUPS, tabHref, TABS } from '@/dashboard/tabs';
import { useNow } from '@/dashboard/useNow';
import '@/dashboard/browse.css';

interface Props {
  /** The filters and unit picked, carried by the links of the filter tabs. */
  filters?: PickedFilters;
  /** The usage links carry the range picked so far. */
  picked?: PickedRanges;
  summary: Summary;
}

/** The phone's list of the views, in their two groups, each row with what that view says now. */
export function Browse({ filters, picked, summary }: Props) {
  const now = useNow();
  const values = browseValues(summary, now);
  return (
    <>
      {TAB_GROUPS.map(({ id: group, label }) => (
        <section key={group}>
          <h2 className="browse-heading" id={`browse-${group}`}>{label}</h2>
          <nav aria-labelledby={`browse-${group}`} className="browse-list">
            {/* Conversations has its own button in the phone's bar. */}
            {TABS.filter(tab => tab.group === group && tab.id !== 'conversations').map(({ id, label: name }) => {
              const Icon = TAB_ICONS[id];
              const value = values[id];
              return (
                <a className="sheet-item browse-row" href={tabHref(id, picked, filters)} key={id}>
                  <Icon aria-hidden="true" size={20} />
                  {name}
                  {value && <span className="sheet-item-value browse-value" data-kind={value.kind}>{value.text}</span>}
                  <ChevronRight aria-hidden="true" className="browse-chevron" size={16} />
                </a>
              );
            })}
          </nav>
        </section>
      ))}
    </>
  );
}
