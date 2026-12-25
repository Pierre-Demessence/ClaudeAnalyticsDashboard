import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { Calendar, Check, ChevronDown, ChevronLeft, CircleArrowUp, Eye, Moon, Settings, Share2, User } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';

import type { Summary } from '@/dashboard/api';
import type { FilterKind } from '@/dashboard/filtersData';
import type { HistoryView } from '@/dashboard/history';
import type { PickedFilters, PickedRanges, ViewId } from '@/dashboard/tabs';
import type { Theme } from '@/dashboard/theme';
import type { UpdateView } from '@/dashboard/useUpdate';

import { PLAN_LABELS } from '@/core/plans';
import { CheckIcon } from '@/dashboard/CheckUpdate';
import { FiltersButton, FilterSheet, UnitToggle } from '@/dashboard/Filters';
import { pickedCount } from '@/dashboard/filtersData';
import { formatRelative } from '@/dashboard/format';
import { OPTIONS, pickOf, pickSelection } from '@/dashboard/rangePick';
import { RangeDates, RangeStep } from '@/dashboard/RangePicker';
import { RefreshButton } from '@/dashboard/Refresh';
import { Sheet } from '@/dashboard/Sheet';
import { TAB_ICONS } from '@/dashboard/tabIcons';
import { hasFilters, hasRange, tabHref, viewLabel } from '@/dashboard/tabs';
import { UpdateCard } from '@/dashboard/UpdateNotice';
import { CHECK_LABEL, useCheckUpdate } from '@/dashboard/useCheckUpdate';
import { useNow } from '@/dashboard/useNow';
import { CollectorStatus } from '@/dashboard/UserMenu';
import { useTip } from '@/dashboard/useTip';
import { releaseUrl } from '@/dashboard/useUpdate';
import '@/dashboard/phone.css';

type SheetId = 'filters' | 'menu' | 'range';

/** The bottom bar: Summary, Conversations and Browse, which lists every other view. */
const BAR_VIEWS = ['summary', 'conversations', 'browse'] as const;
/** The views whose header shows the plan and the last reading; every other one shows a way back to Browse. */
const META_VIEWS: readonly ViewId[] = BAR_VIEWS;

interface Props {
  anonymous: boolean;
  busy: boolean;
  children: ReactNode;
  summary?: Summary;
  tab: ViewId;
  theme: Theme;
  /** The card of a newer version, and the sheet's update item and version line. */
  update?: UpdateView;
  /** The ranges picked so far, carried by the bar's Conversations link from any view. */
  picked?: PickedRanges;
  /** The filters and unit picked, carried by the bar's links to filter tabs. */
  filters?: PickedFilters;
  /** The open history tab's range; absent on a tab without one. */
  view?: HistoryView;
  /**
   * A page within the tab: its name, the way back to its list and, when the name says where it is, that path. A
   * `sentence` of a name, a conversation's, is smaller than a short one.
   */
  page?: { back: string; title: string; path?: string; sentence?: boolean };
  onChooseTheme: (theme: Theme) => void;
  onOpenSettings: () => void;
  onRefresh: () => void;
  onShare: () => void;
  onToggleAnonymous: () => void;
}

interface ItemProps {
  children: ReactNode;
  disabled?: boolean;
  icon?: LucideIcon;
  /** The row of the current choice. */
  on?: boolean;
  /** Names the update: the row shows in the link color. */
  link?: boolean;
  /** Makes the row a switch in this state. */
  switched?: boolean;
  /** What the row holds now, at its right end. */
  value?: string;
  onClick: () => void;
}

/** A row of a sheet: an icon, its label and, at the right, its current value. */
function SheetItem({ children, disabled, icon: Icon, link, on, onClick, switched, value }: ItemProps) {
  return (
    <button
      aria-checked={switched}
      aria-current={on ? 'true' : undefined}
      className="sheet-item"
      data-link={link ? '' : undefined}
      data-on={on ? '' : undefined}
      disabled={disabled}
      onClick={onClick}
      role={switched === undefined ? undefined : 'switch'}
      type="button"
    >
      {Icon ? <Icon aria-hidden="true" size={20} /> : <span aria-hidden="true" className="sheet-item-gap" />}
      {children}
      {value && <span className="sheet-item-value">{value}</span>}
    </button>
  );
}

/** The refresh icon beside the version in the My dashboard sheet: asks npm now. */
function SheetCheck({ update }: { update: UpdateView }) {
  const { check, checking } = useCheckUpdate(update);
  return (
    <button aria-busy={checking} aria-label={CHECK_LABEL} className="sheet-check" onClick={() => void check()} type="button">
      <CheckIcon checking={checking} />
    </button>
  );
}

/** The plan and when the last reading was taken, above the title. */
function Meta({ summary }: { summary: Summary }) {
  const now = useNow();
  const readAt = summary.current?.readAt;
  return (
    <span className="phone-meta">
      {`${PLAN_LABELS[summary.plan]} · ${readAt ? `last reading ${formatRelative(readAt, now)}` : 'no reading yet'}`}
    </span>
  );
}

/** The way back above a title: to Browse from a view it lists, to its list from a page. */
function Back({ href, to }: { href: string; to: ViewId }) {
  return (
    <a className="phone-back" href={href}>
      <ChevronLeft aria-hidden="true" size={18} />
      {viewLabel(to)}
    </a>
  );
}

/**
 * The range of a history tab: its button (opening the range sheet), the dates with their arrows, and the date fields of
 * a custom range. A tab with filters also has, beside the range button, the one opening their sheet and the unit.
 */
function PhoneRange({ onFilters, onOpen, view }: { onFilters?: () => void; onOpen: () => void; view: HistoryView }) {
  if (!view.choice || !view.range)
    return null;
  const current = OPTIONS.find(([value]) => value === pickOf(view.choice!))![1];
  return (
    <div className={onFilters ? 'phone-range filtered' : 'phone-range'}>
      <button aria-haspopup="dialog" className="phone-range-button" onClick={onOpen} type="button">
        <Calendar aria-hidden="true" size={16} />
        {current}
        <ChevronDown aria-hidden="true" size={16} />
      </button>
      {onFilters && (
        <>
          <FiltersButton count={pickedCount(view.filters, view.projectPage, view.modelsPage)} onOpen={onFilters} />
          {!view.modelsPage && <UnitToggle view={view} />}
        </>
      )}
      <RangeStep view={view} />
      <RangeDates view={view} />
    </div>
  );
}

/** The layout under 768 px: a large title with Refresh and My dashboard, a bottom bar of Summary, Conversations and Browse, and sheets for My dashboard and the range. */
export function PhoneShell({ anonymous, busy, children, filters, onChooseTheme, onOpenSettings, onRefresh, onShare, onToggleAnonymous, page, picked, summary, tab, theme, update, view }: Props) {
  const [sheet, setSheet] = useState<SheetId>();
  // The filter whose list the Filters sheet shows.
  const [filterKind, setFilterKind] = useState<FilterKind>();
  const barRef = useRef<HTMLElement>(null);
  // A page opened from far down Browse starts at its top; going back to Browse keeps its place.
  const shownTabRef = useRef(tab);
  useLayoutEffect(() => {
    if (shownTabRef.current === 'browse' && tab !== 'browse')
      document.documentElement.scrollTop = 0;
    shownTabRef.current = tab;
  }, [tab]);
  const titleTip = useTip();
  const close = () => setSheet(undefined);
  const openFilters = () => {
    setFilterKind(undefined);
    setSheet('filters');
  };
  // Any view the bar does not hold is reached through Browse, which stays highlighted there.
  const barOn = BAR_VIEWS.find(id => id === tab) ?? 'browse';
  // Back can leave the view under an open sheet: the sheet is dropped with it, or it would come back with the view.
  if ((sheet === 'filters' && (!hasFilters(tab) || !view)) || (sheet === 'range' && (!hasRange(tab) || !view)))
    setSheet(undefined);
  let back = META_VIEWS.includes(tab) ? summary && <Meta summary={summary} /> : <Back href={tabHref('browse')} to="browse" />;
  if (page)
    back = <Back href={page.back} to={tab} />;

  return (
    <div className="phone-shell">
      <header className="phone-header">
        <div className="phone-title">
          {back}
          <h1 className={page?.sentence ? 'phone-page-title' : undefined}{...(page?.path === undefined ? undefined : titleTip(page.path))}>{page ? page.title : viewLabel(tab)}</h1>
        </div>
        {summary && <RefreshButton busy={busy} endpointEnabled={summary.endpointEnabled} iconOnly onRefresh={onRefresh} />}
        <button aria-expanded={sheet === 'menu'} aria-haspopup="dialog" aria-label="My dashboard" className="phone-round" onClick={() => setSheet('menu')} type="button">
          <User aria-hidden="true" size={18} />
        </button>
      </header>
      <main className="phone-main">
        {update?.latest && update.noticeShown && <UpdateCard latest={update.latest} onClose={update.onCloseNotice} onUpdate={update.onOpenDialog} />}
        {view && hasRange(tab) && <PhoneRange onFilters={hasFilters(tab) ? openFilters : undefined} onOpen={() => setSheet('range')} view={view} />}
        {children}
      </main>
      <nav aria-label="Sections" className="phone-bar" ref={barRef}>
        {BAR_VIEWS.map((id) => {
          const Icon = TAB_ICONS[id];
          return (
            <a
              aria-current={id === tab && !page ? 'page' : id === barOn ? 'true' : undefined}
              className="phone-tab"
              data-on={id === barOn ? '' : undefined}
              href={tabHref(id, picked, filters)}
              key={id}
              onClick={close}
            >
              <span className="phone-pill"><Icon aria-hidden="true" size={20} /></span>
              {viewLabel(id)}
            </a>
          );
        })}
      </nav>

      <Sheet label="My dashboard" onClose={close} open={sheet === 'menu'} stayOpenIn={barRef}>
        {summary && (
          <div className="sheet-head">
            <span aria-hidden="true" className="user-avatar"><User size={16} /></span>
            <span className="sheet-head-text">
              <strong>{`${PLAN_LABELS[summary.plan]} plan`}</strong>
              <CollectorStatus summary={summary} />
            </span>
          </div>
        )}
        {update?.latest && (
          <SheetItem
            icon={CircleArrowUp}
            link
            onClick={() => {
              close();
              update.onOpenDialog();
            }}
          >
            {`Update to ${update.latest}`}
          </SheetItem>
        )}
        <SheetItem
          disabled={!summary}
          icon={Share2}
          onClick={() => {
            close();
            onShare();
          }}
        >
          Share
        </SheetItem>
        <SheetItem
          icon={Eye}
          onClick={() => {
            onToggleAnonymous();
            close();
          }}
          switched={anonymous}
          value={anonymous ? 'On' : 'Off'}
        >
          Hide names
        </SheetItem>
        <SheetItem
          icon={Moon}
          onClick={() => {
            onChooseTheme(theme === 'dark' ? 'light' : 'dark');
            close();
          }}
          value={theme === 'dark' ? 'Dark' : 'Light'}
        >
          Theme
        </SheetItem>
        <SheetItem
          disabled={!summary}
          icon={Settings}
          onClick={() => {
            close();
            onOpenSettings();
          }}
        >
          Settings
        </SheetItem>
        {update?.version && (
          <div className="sheet-version-row">
            <a className="sheet-version" href={releaseUrl(update.version)} rel="noreferrer" target="_blank">{`Version ${update.version}`}</a>
            {update.canCheck && <SheetCheck update={update} />}
          </div>
        )}
      </Sheet>

      <FilterSheet kind={filterKind} onClose={close} onKind={setFilterKind} open={sheet === 'filters'} stayOpenIn={barRef} view={view} />

      <Sheet label="Range" onClose={close} open={sheet === 'range'} stayOpenIn={barRef} title="Range">
        {view && OPTIONS.map(([value, label]) => (
          <SheetItem
            icon={view.choice && pickOf(view.choice) === value ? Check : undefined}
            key={value}
            on={view.choice && pickOf(view.choice) === value}
            onClick={() => {
              pickSelection(view, value);
              close();
            }}
          >
            {label}
          </SheetItem>
        ))}
      </Sheet>
    </div>
  );
}
