import { CircleX } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { Summary } from '@/dashboard/api';
import type { WhatIfState } from '@/dashboard/plansData';

import { checksForUpdates } from '@/core/versions';
import { Achievements } from '@/dashboard/Achievements';
import { Activity } from '@/dashboard/Activity';
import { anonymizeSummary, useAnonymize } from '@/dashboard/anonymize';
import { addReading, deleteReading, loadAchievements, loadStoredSummary, loadSummary, refreshNow, saveSettings } from '@/dashboard/api';
import { Browse } from '@/dashboard/Browse';
import { Calibration } from '@/dashboard/Calibration';
import { ConversationPage } from '@/dashboard/ConversationPage';
import { conversationName, conversationPlace } from '@/dashboard/conversationPageData';
import { Conversations } from '@/dashboard/Conversations';
import { NEW_LIST } from '@/dashboard/conversationsData';
import { FilterRow } from '@/dashboard/Filters';
import { useHistoryView } from '@/dashboard/history';
import { Insights } from '@/dashboard/Insights';
import { NEW_FEED_LIST } from '@/dashboard/insightsData';
import { ModelsView } from '@/dashboard/ModelsView';
import { Overview } from '@/dashboard/Overview';
import { PhoneShell } from '@/dashboard/PhoneShell';
import { Plans } from '@/dashboard/Plans';
import { DEFAULT_WHAT_IF } from '@/dashboard/plansData';
import { ProjectPage } from '@/dashboard/ProjectPage';
import { Projects } from '@/dashboard/Projects';
import { isMissingProject, NEW_PROJECT_LIST } from '@/dashboard/projectsData';
import { Sessions } from '@/dashboard/Sessions';
import { SettingsDialog } from '@/dashboard/SettingsDialog';
import { ShareDialog } from '@/dashboard/ShareDialog';
import { SideMenu } from '@/dashboard/SideMenu';
import { StatusBar } from '@/dashboard/StatusBar';
import { SummaryView } from '@/dashboard/Summary';
import { defaultChoice, hasFilters, hasRange, tabHref, useHashYear, usePageKey, useView } from '@/dashboard/tabs';
import { useTheme } from '@/dashboard/theme';
import { TipProvider } from '@/dashboard/Tip';
import { TitleRow } from '@/dashboard/TitleRow';
import { ToastProvider } from '@/dashboard/Toasts';
import { Tokens } from '@/dashboard/Tokens';
import { Tools } from '@/dashboard/Tools';
import { NEW_TOOL_LIST } from '@/dashboard/toolsData';
import { UpdateDialog } from '@/dashboard/UpdateDialog';
import { UpdateBar } from '@/dashboard/UpdateNotice';
import { useConversation } from '@/dashboard/useConversation';
import { useLoaded } from '@/dashboard/useLoaded';
import { usePhone } from '@/dashboard/usePhone';
import { useSearch } from '@/dashboard/useSearch';
import { useUpdate } from '@/dashboard/useUpdate';
import { Weeks } from '@/dashboard/Weeks';
import { Year } from '@/dashboard/Year';
import { yearChoice } from '@/dashboard/yearData';
import '@/dashboard/shell.css';

const RELOAD_MS = 5 * 60_000;
const RETRY_MS = 30_000;

export function App() {
  const [summary, setSummary] = useState<Summary>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const phone = usePhone();
  const open = useView(phone);
  // Summary and Browse are phone pages without a tab: the data work below follows Overview, its tab.
  const tab = open === 'summary' || open === 'browse' ? 'overview' : open;
  const [settingsOpen, setSettingsOpen] = useState(false);
  // What the Share dialog shows: the images of a year, the achievements', else the period's. It keeps them while it closes.
  const [sharing, setSharing] = useState<{ achievements?: true; open: boolean; year?: number }>({ open: false });
  // The Plans tab's what-if lives here: its menus are in the title row, outside the tab's content. It starts again from Opus on Sonnet, None moved, on each visit.
  const [whatIf, setWhatIf] = useState<WhatIfState>(DEFAULT_WHAT_IF);
  if (tab !== 'plans' && whatIf !== DEFAULT_WHAT_IF)
    setWhatIf(DEFAULT_WHAT_IF);
  // The lists' search, sort and page live here: they outlive their tabs.
  const [conversationList, setConversationList] = useState(NEW_LIST);
  const [projectList, setProjectList] = useState(NEW_PROJECT_LIST);
  const [toolList, setToolList] = useState(NEW_TOOL_LIST);
  // And which of Insights' two feed lists is open, at which page.
  const [feedList, setFeedList] = useState(NEW_FEED_LIST);
  // So does Browse's search; undefined until its field is used.
  const [browseQuery, setBrowseQuery] = useState<string>();
  const { choose: chooseTheme, theme } = useTheme();
  const { anonymous, toggle: toggleAnonymous } = useAnonymize();
  const shown = useMemo(() => summary && (anonymous ? anonymizeSummary(summary) : summary), [anonymous, summary]);
  // A page within a tab heads itself, without the tab's title row. A conversation's has no filters and no range; a
  // project's follows both.
  const pageKey = usePageKey();
  const onPage = pageKey !== undefined;
  const projectKey = tab === 'projects' ? pageKey : undefined;
  const view = useHistoryView(shown, anonymous, tab, pageKey);
  const conversation = useConversation(tab === 'conversations' ? pageKey : undefined, anonymous, summary?.generatedAt);
  const search = useSearch(open === 'browse' && browseQuery !== undefined, anonymous, summary?.generatedAt);
  // Browse's row says the highest tier reached.
  const achievements = useLoaded(loadAchievements, open === 'achievements' || open === 'browse', summary?.generatedAt);
  const { closeDialog: closeUpdate, dialogOpen: updateOpen, install, view: update } = useUpdate(summary);

  // Overlapping requests (auto-reload during a save) may finish out of order: only the latest one counts.
  const latestRequestRef = useRef(0);

  /** Resolves to whether the action succeeded, even when a newer request supersedes its result. */
  const run = useCallback(async (action: () => Promise<Summary>): Promise<boolean> => {
    const request = ++latestRequestRef.current;
    setBusy(true);
    try {
      const next = await action();
      if (request === latestRequestRef.current) {
        setSummary(next);
        setError(undefined);
      }
      return true;
    }
    catch (e) {
      if (request === latestRequestRef.current)
        setError(e instanceof Error ? e.message : String(e));
      return false;
    }
    finally {
      if (request === latestRequestRef.current)
        setBusy(false);
    }
  }, []);

  useEffect(() => {
    // Paint the stored data at once, then import new transcripts and replace it.
    // `run` never rejects, so a failed first request still leads to the full one.
    // A refresh or save started meanwhile is newer: the full load must not supersede it.
    let cancelled = false;
    const storedRequest = latestRequestRef.current + 1;
    void run(loadStoredSummary).then(() => {
      if (!cancelled && latestRequestRef.current === storedRequest)
        void run(loadSummary);
    });
    return () => {
      cancelled = true;
    };
  }, [run]);

  // Without a usable token the collector only reads a file, so look again soon: the
  // reading should resume as soon as Claude Code has refreshed the token.
  const result = summary?.status.endpointResult;
  const waitingForToken = summary?.endpointEnabled && (result === 'expired' || result === 'no-token');
  useEffect(() => {
    const timer = setInterval(() => void run(loadSummary), waitingForToken ? RETRY_MS : RELOAD_MS);
    return () => clearInterval(timer);
  }, [run, waitingForToken]);

  const refresh = () => void run(refreshNow);

  const askedYear = useHashYear();
  const viewCtx = view?.ctx;
  const year = useMemo(() => shown && viewCtx && yearChoice(shown.usage.days, viewCtx, askedYear), [askedYear, shown, viewCtx]);

  // The period's image is of the usage range, filters and unit last picked, from whichever view asks.
  const usageChoice = useMemo(() => view?.picked?.usage ?? defaultChoice('tokens'), [view?.picked]);
  // Right after the first call, the achievements can be there before the summary's days.
  const firstDay = shown?.usage.days[0];
  const shareRequest = view && shown && {
    anonymous,
    choice: usageChoice,
    ctx: view.ctx,
    filters: view.filters,
    generatedAt: shown.generatedAt,
    seen: view.seen,
    onClearFilters: () => {
      // Only a history tab can write the filters to the hash.
      location.hash = tabHref('tokens', view.picked, view.filters?.unit ? { unit: view.filters.unit } : undefined).slice(1);
    },
    ...sharing.achievements && achievements.answer && firstDay !== undefined && { achievements: { answer: achievements.answer, since: firstDay } },
    ...sharing.year !== undefined && { year: sharing.year },
  };
  const openShare = () => setSharing({ open: true });
  const openAchievementsShare = achievements.answer?.tracks.length && firstDay !== undefined ? () => setSharing({ achievements: true, open: true }) : undefined;
  const openYearShare = (shared: number) => setSharing({ open: true, year: shared });

  const body = (
    <>
      {error && (
        <p className="error" role="alert">
          <CircleX aria-hidden="true" className="icon-inline" size={16} />
          {error}
        </p>
      )}
      {shown && view
        ? (
            <>
              {open === 'summary' && <SummaryView filters={view.filters} picked={view.picked} summary={shown} />}
              {open === 'browse' && <Browse achievements={achievements.answer} filters={view.filters} onQuery={setBrowseQuery} picked={view.picked} query={browseQuery ?? ''} search={search} summary={shown} />}
              {open === 'overview' && <Overview phone={phone} summary={shown} />}
              {tab === 'weeks' && <Weeks summary={shown} view={view} />}
              {tab === 'sessions' && <Sessions anonymous={anonymous} summary={shown} />}
              {tab === 'plans' && <Plans onWhatIfChange={setWhatIf} phone={phone} summary={shown} whatIf={whatIf} />}
              {tab === 'calibration' && (
                <Calibration
                  busy={busy}
                  onAddReading={reading => run(() => addReading(reading))}
                  onDeleteReading={ts => run(() => deleteReading(ts))}
                  onSaveSettings={settings => run(() => saveSettings(settings))}
                  summary={shown}
                />
              )}
              {tab === 'tokens' && <Tokens view={view} />}
              {tab === 'activity' && <Activity view={view} />}
              {tab === 'projects' && (projectKey === undefined
                ? <Projects list={projectList} onList={setProjectList} phone={phone} view={view} />
                : <ProjectPage key={projectKey} pageKey={projectKey} phone={phone} view={view} />)}
              {tab === 'models' && <ModelsView phone={phone} view={view} />}
              {tab === 'conversations' && (pageKey === undefined
                ? <Conversations list={conversationList} onList={setConversationList} phone={phone} view={view} />
                : <ConversationPage key={pageKey} phone={phone} state={conversation} view={view} />)}
              {tab === 'tools' && <Tools list={toolList} onList={setToolList} phone={phone} view={view} />}
              {tab === 'insights' && <Insights list={feedList} onList={setFeedList} phone={phone} view={view} />}
              {tab === 'year' && year && <Year anonymous={anonymous} choice={year} ctx={view.ctx} generatedAt={shown.generatedAt} onShare={openYearShare} phone={phone} />}
              {tab === 'achievements' && <Achievements ctx={view.ctx} onShare={phone ? openAchievementsShare : undefined} state={achievements} />}
            </>
          )
        : !error && <p className="empty">Loading…</p>}
    </>
  );

  const { page } = conversation;
  const project = view?.history?.project;
  // A project's page keeps the range and the filters; no project by that key, nothing for them to pick from.
  const projectControls = view !== undefined && projectKey !== undefined && !isMissingProject(projectKey, view);
  // What the phone's header says on a page: the way back to the list, as it was left, and what the page is about.
  let phonePage;
  if (projectKey !== undefined) {
    phonePage = {
      back: tabHref('projects', view?.picked, view?.filters),
      path: project && project.path !== project.name ? project.path : undefined,
      title: project?.name ?? 'Project',
    };
  }
  else if (onPage) {
    phonePage = {
      back: tabHref('conversations', view?.picked, view?.filters),
      path: page && !conversationPlace(page) ? page.project.path : undefined,
      sentence: true,
      title: page ? conversationName(page) : 'Conversation',
    };
  }

  return (
    <TipProvider>
      <ToastProvider>
        {phone
          ? (
              <PhoneShell
                anonymous={anonymous}
                busy={busy}
                onChooseTheme={chooseTheme}
                onOpenSettings={() => setSettingsOpen(true)}
                onRefresh={refresh}
                onShare={openShare}
                onToggleAnonymous={toggleAnonymous}
                filters={view?.filters}
                page={phonePage}
                picked={view?.picked}
                summary={shown}
                tab={open}
                theme={theme}
                update={update}
                view={hasRange(tab) && (!onPage || projectControls) ? view : undefined}
              >
                {body}
              </PhoneShell>
            )
          : (
              <div className="app-shell">
                <SideMenu
                  anonymous={anonymous}
                  onChooseTheme={chooseTheme}
                  onOpenSettings={() => setSettingsOpen(true)}
                  onPage={onPage}
                  onToggleAnonymous={toggleAnonymous}
                  filters={view?.filters}
                  picked={view?.picked}
                  summary={shown}
                  tab={tab}
                  theme={theme}
                  update={update}
                />
                <div className="app-column">
                  {update.latest && update.noticeShown && <UpdateBar latest={update.latest} onClose={update.onCloseNotice} onUpdate={update.onOpenDialog} />}
                  {shown && tab !== 'overview' && <StatusBar busy={busy} onRefresh={refresh} summary={shown} />}
                  <main>
                    {!onPage && <TitleRow busy={busy} onRefresh={refresh} onShare={openShare} onShareAchievements={openAchievementsShare} onShareYear={openYearShare} onWhatIfChange={setWhatIf} summary={shown} tab={tab} view={hasRange(tab) ? view : undefined} whatIf={whatIf} year={year} />}
                    {view && hasFilters(tab) && !onPage && <FilterRow view={view} />}
                    {body}
                  </main>
                </div>
              </div>
            )}
        <ShareDialog onClose={() => setSharing(last => ({ ...last, open: false }))} open={sharing.open} phone={phone} request={shareRequest} />
        {update.latest && update.version && install && (
          <UpdateDialog install={install} latest={update.latest} onClose={closeUpdate} open={updateOpen} version={update.version} />
        )}
        {shown && (
          <SettingsDialog
            busy={busy}
            checksForUpdates={install !== undefined && checksForUpdates(install)}
            error={error}
            onClose={() => setSettingsOpen(false)}
            onSaveSettings={settings => run(() => saveSettings(settings))}
            open={settingsOpen}
            summary={shown}
          />
        )}
      </ToastProvider>
    </TipProvider>
  );
}
