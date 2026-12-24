import { ChevronRight, Search } from 'lucide-react';

import type { Achievements } from '@/core/achievements';
import type { Summary } from '@/dashboard/api';
import type { PickedFilters, PickedRanges } from '@/dashboard/tabs';
import type { SearchState } from '@/dashboard/useSearch';

import { browseValues } from '@/dashboard/browseData';
import { BrowseResults } from '@/dashboard/BrowseResults';
import { TAB_ICONS } from '@/dashboard/tabIcons';
import { TAB_GROUPS, tabHref, TABS } from '@/dashboard/tabs';
import { useNow } from '@/dashboard/useNow';
import '@/dashboard/filters.css';
import '@/dashboard/browse.css';

interface Props {
  /** The achievements' answer, once it has loaded. */
  achievements?: Achievements;
  /** The filters and unit picked, carried by the links of the filter tabs. */
  filters?: PickedFilters;
  /** The usage links carry the range picked so far. */
  picked?: PickedRanges;
  summary: Summary;
  /** What is typed in the search field; the views are listed while it is empty. */
  query: string;
  search: SearchState;
  /** Also called as the field takes focus: what it searches is asked from then. */
  onQuery: (query: string) => void;
}

/** The phone's search, then its list of the views, in their two groups, each row with what that view says now. */
export function Browse({ achievements, filters, onQuery, picked, query, search, summary }: Props) {
  const now = useNow();
  const values = browseValues(summary, now, achievements);
  const typed = query.trim();
  return (
    <>
      <label className="filter-search phone-search">
        <Search aria-hidden="true" size={16} />
        <input aria-label="Search projects and conversations" onChange={e => onQuery(e.target.value)} onFocus={() => onQuery(query)} placeholder="Projects and conversations" type="search" value={query} />
      </label>
      {typed
        ? <BrowseResults filters={filters} picked={picked} query={typed} search={search} />
        : TAB_GROUPS.map(({ id: group, label }) => (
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
