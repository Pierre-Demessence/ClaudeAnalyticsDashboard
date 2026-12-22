import { Combobox } from '@base-ui/react/combobox';
import { CircleX, LoaderCircle } from 'lucide-react';

import type { ListRow } from '@/dashboard/ListRows';
import type { PickedFilters, PickedRanges } from '@/dashboard/tabs';
import type { SearchState } from '@/dashboard/useSearch';

import { listedName, listedRows } from '@/dashboard/conversationsData';
import { formatInteger, formatTokenCount } from '@/dashboard/format';
import { ListRows } from '@/dashboard/ListRows';
import { projectLine } from '@/dashboard/projectsData';
import { tabHref } from '@/dashboard/tabs';
import { useNow } from '@/dashboard/useNow';

const PROJECTS_SHOWN = 3;
const CONVERSATIONS_SHOWN = 10;

interface Props {
  filters?: PickedFilters;
  picked?: PickedRanges;
  /** The text typed, without its outer spaces. */
  query: string;
  search: SearchState;
}

/** One kind of match: its first rows, then how many more there are. */
function Found({ heading, rows, total }: { heading: string; rows: readonly ListRow[]; total: number }) {
  return (
    <section className="card list-card">
      <div className="card-head">
        <h2>{heading}</h2>
      </div>
      <ListRows rows={rows} />
      {total > rows.length && <p className="browse-more">{`${formatInteger(total - rows.length)} more match`}</p>}
    </section>
  );
}

/** The projects, then the conversations, whose shown name holds what is typed, each list latest first. */
export function BrowseResults({ filters, picked, query, search: { answer, error } }: Props) {
  const now = useNow();
  // Base UI's filter, as the Conversations search uses it: case and accents ignored.
  const { contains } = Combobox.useFilter();

  if (!answer) {
    return error
      ? (
          <p className="error" role="alert">
            <CircleX aria-hidden="true" className="icon-inline" size={16} />
            {error}
          </p>
        )
      : (
          <p className="empty" role="status">
            <LoaderCircle aria-hidden="true" className="icon-inline spin" size={16} />
            Loading…
          </p>
        );
  }

  const projects = answer.projects.filter(project => contains(project.name, query));
  const conversations = answer.conversations.filter(conversation => contains(listedName(conversation), query));
  if (projects.length === 0 && conversations.length === 0)
    return <p className="empty list-none">No match</p>;

  return (
    <>
      {projects.length > 0 && (
        <Found
          heading="Projects"
          rows={projects.slice(0, PROJECTS_SHOWN).map(project => ({
            id: project.key,
            name: project.name,
            href: tabHref('projects', picked, filters, project.key),
            sub: projectLine(project.conversations, project.last, now),
            value: formatTokenCount(project.tokens),
          }))}
          total={projects.length}
        />
      )}
      {conversations.length > 0 && (
        <Found
          heading="Conversations"
          rows={listedRows(conversations.slice(0, CONVERSATIONS_SHOWN), now, id => tabHref('conversations', picked, filters, id))}
          total={conversations.length}
        />
      )}
    </>
  );
}
