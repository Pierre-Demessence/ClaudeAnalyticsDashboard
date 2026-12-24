# Decisions

Non-obvious decisions: what was decided, why, and which alternatives were
rejected. Replace an entry when a decision is reversed.

## Limits from the undocumented usage endpoint, manual readings optional

`GET api.anthropic.com/api/oauth/usage` with Claude Code's OAuth token gives
the real weekly and 5-hour % (the numbers behind `/usage`). Anthropic does not
publish limits in tokens, so this is the only ground truth. Manual readings use
the same snapshot format, as a fallback if the endpoint breaks.

The endpoint is opt-in (`endpointEnabled` defaults to off): a tool that reads
`.credentials.json` without being asked looks like credential theft, whatever it
does with the token. Rejected: on by default, even with the README explaining it.

## Send a `claude-code/<version>` User-Agent

Probed 2026-10-02: an honest `claude-code-analytics` User-Agent got HTTP 429,
`claude-code/2.1.287` got 200 right after. Community tools report the same. The
version is taken from the newest transcript.

## Never refresh the OAuth token

Refreshing would rotate the refresh token Claude Code itself uses and could log
it out. An expired token skips the snapshot; Claude Code refreshes it on its
next start.

## Collect from a Claude Code `Stop` hook, not an OS scheduler

Usage only changes while Claude Code (or claude.ai) is used; the hook works on
any OS and runs async. The endpoint call is throttled to every 15 minutes.
Rejected: Windows Task Scheduler (platform-specific, runs when nothing changes);
a status line (Pierre uses the dashboard, not the terminal).

The hook is a `curl` POST to the Docker dashboard's `/api/hook`, not
`node src/collector/cli.ts`: a hook running the working copy ran whatever branch
was checked out, a contributor's included, as the user after every response.
The container runs only the image built by `docker:up`, with a read-only root and
two mounts. Rejected: running the local collector when the container is down
(brings the risk back); a copy of the collector installed outside the clone
(still runs with the user's full access).

Friends who install the npm package get a second hook: the same POST to
`localhost:4747/api/hook`, then `claude-analytics-dashboard start --background` when
it fails, which is how the server is up whenever Claude Code is used. The reason
the Docker hook has no fallback does not apply: the fallback runs the globally
installed release, never a working copy. Rejected for friends: starting the server at OS
login (different on each OS, and a console window on Windows); a standalone exe
bundling Node (friends have Node).

Docker is the second install, for friends without Node: the published image on port 4747
(see "Always-on dashboard"), with no hook. The server already imports every minute, and a
hook would mean hand-editing `settings.json`, which the container mounts read-only. The
npm package is still the default: it needs no Docker Desktop and its hook keeps the data
fresh after every response.

## API-equivalent cost as the usage unit

Plan limits drain faster on Opus than Sonnet, and cache reads cost far less than
fresh input, so each message is priced at public API rates. Raw token counts
were rejected: cache reads dominate them. Assumption: limits scale with API
price across models.

A budget against a limit is the exception: the Overview gives the week's room
left and the pace so far in % of the weekly limit a day. A subscriber has no feel
for "$104 a day", and the % is the reading divided by the days: turning it into
dollars only adds the calibration's error and hides it without a calibration.
Dollars stay wherever usage is compared or attributed (projects, sessions,
models, past weeks), since a % depends on the plan and does not compare across a
plan change.

Rejected: weighting the token kinds apart, or adding a charge per request, instead of one
`k` on the total API price, with the weights fitted on the readings. Measured with
scripts kept out of the repository on the maintainer's data (12 weekly windows on Pro
and Max, 170 5-hour windows): at each reading the fits take only the readings before it,
and are scored on the rise to later readings of the same window. With output, cache
reads and cache writes (5-minute and 1-hour together) weighted apart, the weekly rise
over the next 24 hours is missed by a median of 0.79 points against 0.90 for the one
`k` (674 predictions), and the 5-hour rise over the next 2 hours by 1.55 against 1.49
(1598). Fresh input costs too little to weigh on its own. A charge per request on top,
one US cent of API price times `k`, brings these to 0.68 and 0.96, but not the
forecasts: replayed through `npm run backtest` with fixed weights, the weekly forecast
misses by 7.5 points against 6.9, the 5-hour one stays at 6.2 (the kinds alone: 6.7 and
5.9). Their error comes from the pace, not the ratio, while every place a cost becomes a
% would need the weighted cost. The weights also disagree between Pro and Max and between
the weekly and 5-hour fits (cache reads 0 to 0.8 of their price), so they are no stable
property of the limit. These figures price Fable 5.2 at the Fable 5 price; at its list
price the comparisons come out the same.

## Calibrate on Claude Code's share of the weekly %

The endpoint's `seven_day_breakdown` gives Claude Code's share of weekly usage;
transcripts only see Claude Code, so the fit uses `weekly × share` and
claude.ai chat usage does not distort it. The fit is a weighted least squares
through the origin, half-life 14 days, current plan only; readings under 5%
and windows older than the first imported message are skipped.

Right after a plan change the current plan has no fit of its own yet (3 readings of
5% or more): the weekly and the 5-hour fits borrow the most recent other plan's,
converted at the advertised multipliers (`borrowedFrom`, said so on the Fit card),
until the plan has its own. Rejected: waiting, which leaves no projection for up to a
day after an upgrade; converting with the measured multipliers, which needs 3
completed weeks on both plans.

## Server-side summary behind `/api/*`, one server for dev, package and container

The browser cannot read `~/.claude`, and a year of message records is around
100 MB, so a Node server computes the summary and serves `/api/*`. The routes are a
Vite plugin (`api.ts`) so `npm run dev` has them; `serve.ts`, a plain `node:http`
server, mounts the same middleware and serves the built `dist/`, so the npm package
and the Docker image run without Vite. It owns the loopback `Host` check that Vite's
`allowedHosts` did. Rejected: shipping raw records to the browser; `vite preview` in
the package (Vite is a dev dependency, and the package has no runtime dependency to
download); a second server implementation (two sets of routes to keep equal).

## Monthly message files

`messages-YYYY-MM.jsonl`, rewritten only for months a run changed: one file
rewritten after every Claude Code response would grow to about 100 MB a year.
SQLite was rejected: `node:sqlite` is still experimental, and a dependency
would be overkill for append-mostly data.

## Local API trust model

The `/api/*` routes run in a server bound to loopback (`serve.ts` in the package and
the container, Vite in `npm run dev`). Writes require `application/json` and an
`Origin` matching `Host`, which blocks cross-site form posts. Reads rely on a `Host`
allow-list (loopback names only: `serve.ts` answers 403 to any other, Vite's
`allowedHosts` does the same in dev), which blocks DNS rebinding, and on CORS rules.
No auth: anyone with local access can already read `~/.claude`.

## One data-dir lock for every writer

Collector runs and the dashboard's writes (settings, manual readings) take the
same lock, so a run cannot overwrite a plan change made during its endpoint
call; the dashboard waits up to 5 s, then answers 409. Refresh waits up to a
minute instead of answering 409, then calls the endpoint even if the run it
waited for just did: one extra call per press, which the press asks for. The
timer and hook runs never wait: they skip, and the next one catches up. A run
takes about a second; a lock older than 2 minutes was left by a crashed run and
is taken over. The lock file holds a random token, so a slow run never deletes
the lock of the run that took over.

A holder touches its lock every 5 s, and a waiter takes over a lock it has seen
unchanged for 20 s: a container stopped mid-run leaves a lock nobody touches.
The 20 s check reads only the waiter's clock. Rejected: checking the holder's
process id, which a host process cannot see in a container and a restarted
container reuses; comparing the lock's time with the clock, which the Docker
Desktop VM can skew from the host's (the 2-minute takeover above does, and
misfires only past 2 minutes of skew). Two waiters taking over the same dead lock at
once share the race accepted under "non-atomic lock on Docker". A run of a release
before the heartbeat that lasts over 20 s can be taken over; such runs are rare
and mixed versions short-lived.

## Read transcripts incrementally

Transcripts are append-only, so the scan state keeps a byte offset per file and
only new bytes are read. A last line without a newline that is not valid JSON
is still being written and is left for the next run. A file that shrank or
changed without growing is read again from the start.

## 5-hour forecast: its own calibration, the tails of past sessions and its own pace

The 5-hour window is forecast with the weekly method's shell (`forecastWindow`), with
two inputs of its own. Its % per $ is fitted separately on the 5-hour readings,
since the ratio between the 5-hour and weekly limits is not published; the
endpoint gives no Claude Code share for that window, so claude.ai usage counts
in the fit. Its band is the % used plus the calibrated quartiles of what each
finished session of the last 4 weeks spent from the same elapsed time to its end
(`sessionTailCosts`; sessions are rebuilt from message times); after a plan change, the
sessions since it once there are 3, as for the weekly pace (a smaller plan's limit
cut its sessions short). The band's centre leans toward the session's own pace (used %
over the time elapsed) by the share of the window elapsed (`ownPaceAfterMs` of 5 hours),
keeping the tails' spread around it. The own pace counts from the window's last restart
(`fiveHourRestartAt`, with `windowParts`' rules; a credit is no restart, and its points
are not added back, since none was seen there): the Pro to Max upgrade moved the 5-hour
reset, and the new window started 7 minutes before the upgrade. The 5-hour window is not
split into parts, and its calibration still counts from the window start: the restart
moves both by minutes, a time when the old plan's limit was blocking all usage. Every reading gets the usage since it added back,
not only stale ones: 15 minutes is 5% of a 5-hour window.

Rejected: the quartiles of whole-session $/hour (idle time included) × the hours
left. A session's average mixes its busy start with its idle tail and ignores how far
the window has run, so the band was too narrow and off-centre: 34% of 58 windows ended inside it (half expected), median
error 12.6 points. The tails from the same elapsed time reach 62% (early in the
window 44%, late 76%) and 8.5 points. Also rejected: carrying the uncertainty of `k`
into the band, which moved the coverage only from 34% to 38%; resampling sums of
hours as the weekly forecast does with days, since the hours of a session are not
independent; and daily cost / 24, which would understate the pace of a session that
only exists while working.

The tails alone are not enough: their median is below their mean (many idle tails), so
the median projection seldom reaches 100%. Of 14 windows that hit the limit, "Likely to
hit" (median from 100%) warned for 5 with no false alarm, and "Tight or worse" (median
from `TIGHT_FROM`) for 10 with 2 (backtest, 59 windows, one call each). With the own pace
blended in, "Likely" warns for 11 with 2 false alarms, the median error is 7.2 points and
51% of finals land in the band, about the half a quartile band should hold (62% on the
tails alone: too wide); at one call an hour (76 windows, 337 calls), "Likely"
catches 67% of the calls on windows that hit, against 42%, and is right 84% of the time,
against 96%. The false alarms are sessions that slowed down and ended at 70–84%: a
session starts busier than it ends. Rejected: a faster handover, the own pace alone
after 2 hours (the weekly forecast's share, 3 days of 7). "Likely" then catches 78% of
the calls but is right 77% of the time, and "Tight" adds 2 catches for 19 more false
alarms, so it stops meaning anything. Also rejected, on the tails alone: centring the
band on the mean tail (9 of 14 flagged, median error back to 12.7 points), and calling
a hit from a point of the band between the median and the high end, which recovers
the recall only with a number tuned on 14 hit windows.

## Active use left: pace per active hour, pauses over 15 minutes excluded

The cap time of a forecast is wall-clock time at a pace that averages idle
time in, so it does not say how much work is left. The limit cards also show
the active use left: the % left, turned into dollars with the calibration,
divided by the $ per active hour of the last 4 weeks. Active time is the sum of
the gaps between consecutive messages up to 15 minutes, on one timeline across
sessions since they share the limits; longer gaps are pauses. Counting every
clock hour with a message was rejected: a single message would count a full
hour and understate the pace. The cost of a burst's first message has no
active time before it, which overstates the pace slightly; that errs toward
less time left. Without a calibration, a % cannot become dollars: no value. The
value stops at the reset: the use after it counts toward the next window.

## Estimated weeks and stale readings

A completed week whose last reading is more than 12 h before reset is extended
with the calibrated cost since, marked "est." and capped at 100%. A current
reading older than 30 minutes gets an estimated current % from transcripts. The
projection, the active use left and the room per day start from the reading plus
the usage since it even before then: during a heavy half hour on a small plan, a
reading shown as read trails by several points.

## Manual plan periods win over detection

The collector adds a plan period when Claude Code's login reports a different
plan, unless the active period was set by hand; the dashboard then shows the
mismatch with a one-click switch instead of overriding the user.

## Always-on dashboard: a rebuilt Docker image running the package's server

The container runs `lib/server/cli.js start --host 0.0.0.0`, the npm package's
entry, from an image holding only `package.json`, `dist/` and `lib/`: no dev
dependencies, and no `--configLoader native` workaround for its read-only root
filesystem. Updates go live only on `npm run docker:up`: mounting the working copy
and rebuilding at start was rejected because a half-finished edit would go live at
the next boot. The Claude Code hook asks the container for collector runs.

The same image is published on GHCR at each release, for `docker/compose.yaml` (port
`127.0.0.1:4747`, the npm package's, so the widget and the URL stay the same). The
Traefik setup keeps building locally: it serves the working copy a contributor is
developing (the hook reaches only that image, see Invariants), not a release. The users' file lives in `docker/`, not at the root, since a
root `compose.yaml` wins over `docker-compose.yml` and would hijack `docker:up`. The
image job runs after the npm version is staged, so a release that fails a check
publishes no image; the image, unlike the npm version, goes live without the 2FA wait.

## Tabs as hash links, no router

The dashboard's tabs are `<a href="#/overview">` links read by `useView()`: the back
button and bookmarks work, and the dev/preview server needs no fallback route.
A router library was rejected as a dependency for a few static views.

## Theme: `data-theme` on `<html>`, dark values written twice

With no choice stored, the stylesheet follows `prefers-color-scheme`; a choice
in the user menu is stored in `localStorage` and set as `data-theme`. CSS cannot
share one block between a media query and an attribute selector, so the dark
variables appear twice in `styles.css`; a preprocessor was not worth it. An
inline script in `index.html` applies a stored theme before the first paint,
since a React effect would paint the other theme first.

## Base UI for behavior, our own CSS for the look, Figtree from the bundle

The menu, dialogs, bottom sheets (Drawer, with swipe to close), toasts and switch are Base UI
(`@base-ui/react`): unstyled and accessible, one tree-shaken package, a devDependency
bundled into `dist/` like React, so the package keeps an empty `dependencies`. The look is
the project's own CSS from the chosen "Tiles, revised" tokens. Rejected: shadcn/ui, which
needs Tailwind and copies Tailwind-styled code the chosen look would restyle anyway, a second
styling system for parts Base UI already gives; Radix, Base UI's predecessor by the same team;
a styled kit (MUI, Mantine), whose look fights the chosen one. `useTip` stays: it already
opens on hover, focus and tap, as the tooltip rule asks.

The font, Figtree, comes from `@fontsource-variable/figtree` (OFL), bundled into `dist/`:
a CDN would send a request off the loopback host, which the privacy promise rules out.

## Meter labels measured, not estimated

Each meter label goes inside its segment when the segment is wide enough, else
on the row above the bar. Widths come from off-screen copies of the labels and
the track, watched by one `ResizeObserver`, so the choice holds at phone width
and after font loads; a character-count estimate was rejected as wrong for
proportional fonts. Under 768 px the labels leave the bar: a row under it names its
parts (used, likely range, limit), since a 390 px bar has no room for them and a label
that wraps or overlaps reads worse than a key. "limit 100%" is placed last, in the first free spot: above
the bar by the cap line, below it left of the line, else above with the other
labels moved around it. A fixed spot collided with the range bracket.

## Small charts drawn in HTML, Recharts for the usage bars only

The cache, Peak per week, plan fit and Limit drift charts are plain positioned HTML (a column
per day or week with its bars, dots, stems and labels), not Recharts: each has at most a few
dozen points on a fixed scale, the boards draw them as plain marks, and their tooltips go
through `useTip`, so they open on hover, focus and tap and can be tested in jsdom. Labels that
would overlap are thinned by measured width (`labelStep`). Recharts stays for the Activity
tab's usage bars (`UsageChart.tsx`), which need its axes, grid and stacking. Rejected:
restyling Recharts' `Scatter` and `BarChart` to the boards, whose SVG tooltips need a mouse.

## Phone and desktop shells chosen in JS

The shell is picked by `usePhone` (a `matchMedia` at 767 px), not by CSS alone: the phone shell
holds parts the desktop has not (bottom bar, sheets) and drops the status bar, so hiding one
tree with a media query would mount both. Crossing 768 px remounts the page content.

## Weekly projection without a calibration: typical week, then trend

Without a calibration, a week's own pace is noise for its first 12 hours, so the
projection is the typical past week (median and quartiles of peak %, on the
current plan, never below what is used). After 12 hours the window's own trend
takes over. Only a first week without any history has no projection.

## Weekly forecast: the week's own ratio and pace, days under the current plan, resampled sums

The weekly calibration pools every reading of the current plan, but the current week
uses its own fit (`weekCalibration`) once it has 3 readings of 5% or more, for its
estimate since a stale reading, its forecast and its active time; everything else
(past weeks, Plans, value, the 5-hour side) keeps the pooled fit. Neither ratio wins
on both checks for both people of `share-data/`. On the forecast (`npm run
backtest:shared`, each week projected to the instant it is scored at), the own ratio
misses by a median of 7.2 points and the pooled one by 7.1 on the maintainer's data
(179 calls over 9 weeks, heavily overlapping), and by 8.3 and 6.0 on the friend's (121
calls over 7 weeks). On the rise of the % to a later reading (`-- --ratios`), over the
next 24 hours the own ratio misses by a median of 1.06 points against 0.99 on the
maintainer's data and by 0.70 against 1.11 on the friend's; it runs high (0.5 to 0.8
points a day), the pooled one low (0.5 to 1.3). The estimate since a stale reading and
the active time keep the own ratio too, so that the week's numbers and its forecast
start from one estimate. An earlier forecast check, which projected the week to its
reset and scored it on the % a day before, set the own ratio ahead (6.9 points against
7.5): the extra day hid a forecast that ran low. Rejected: the pooled ratio for the
week, which gains on one person's forecast and loses on their next readings; a blend
leaning on the own ratio as the week's % grows, which scores best on the next readings
for both people together (0.84 points over 24 hours against 0.88 and 1.05), by too
little to give the week a third ratio; and the pooled ratio, or a blend leaning on it, once the week passes
50%: on two people's data (`npm run backtest:shared`) it changes no forecast's median on the
friend's (the centre rests on the week's own pace by then, so only the band moves) and no
score on the maintainer's; with a credit counted as such (its own entry below), the own
ratio misses the next 24 hours past 50% about as much (0.93 points against 0.87 on the
friend's data, 1.05 against 0.99 on the maintainer's).

A restarted week counts from its restart: its own fit takes the running part's
readings on the current plan, the pace
and the 3-day blend run from the restart, and the typical week is scaled to the
share of the window left after it. The pace comes from the days under
the current plan (at least 3, within the last 28, since the latest period whose plan
differs from the one before: the collector's first detected period changes nothing),
since the idle days before an upgrade say nothing about the usage after it. The forecast resamples the cost of
the days left as a sum of days drawn with replacement (seeded, 1000 draws), and
low/median/high are the quartiles of those sums. Rejected: the median day × the
days left, which is biased low for skewed usage with idle days (the median of a
sum of days is near the days × the mean, not the median day); and a weekly
calibration per model family, since the evidence is two weeks confounded with
time and the 5-hour readings do not confirm it (backlog). The 5-hour forecast
takes the tails of past sessions instead (its own entry): a session's hours are not
independent draws.

The past days are only a prior for the week's pace: they are slow to follow an idle
week or a sudden heavy one. So the centre of the projection blends linearly toward
the week's own pace (used % over the time elapsed) over its first 3 days, and rests
on this week alone after that. The band keeps the spread of the resampled days
around that centre (floored at 0). Rejected: this week only from the start, since one
day extrapolated to a week swings 4× on this data; and a band from blended quartiles
(own pace and resampled ones alike), which collapses to a line as the own pace takes
over, since the week's own pace is a single value.

## Pace per active hour measured per model family, not scaled by price

Each family's $ per active hour is measured on the messages of its
conversations (the gap before a message goes to its family; a subagent's, to its
main thread's). Scaling the pooled pace by each model's price was
rejected: a model can run slower per message, so the ratio of prices is not the
ratio of paces. The price ratio is only the fallback for a family with under 2
active hours in the last 28 days, marked as low-confidence.

A subagent's message counts for the family of its session's main thread: a
subagent is part of the work given to that model, and crediting its own family
let Explore bursts on Haiku take active time from the Opus main thread (over
half of the active time came from subagent messages). The timeline still holds
every message, subagents included. Building it from main-thread messages only
was rejected: a main thread waiting more than 15 minutes on its subagents would
read as a pause, dropping about a fifth of the active time.

## Weekly forecast: the active hours past weeks had until the reset

Once 3 whole weeks of history exist under the current plan, the weekly forecast counts
the time to the reset as the active hours the user usually has in it, not clock days: a
profile of active time per local weekday × hour over the last 8 weeks, counted from the
latest plan change like the paces. Each past week gives the active hours of the slice
left (the current hour pro-rata); paired with
each recent day's $ per active hour, these give a fixed set of projections whose
quartiles are low/median/high. A day with under 15 active minutes gives no pace (a
few seconds between two messages would make it huge), and fewer than 3 paced days
keep the flat pace. The 3-day blend toward the week's own pace stays, with the own
pace per active hour the profile expected so far, so a week busier than usual keeps
its pace. The handover counts in expected active hours too, and both count at
least one, since a start the profile expects to be idle would otherwise turn a few
% into hundreds. The cap
time spreads the median over the profile's mean week.

The weeks under another plan stay out because a smaller plan's limit cuts the active
hours short. After their upgrade from Pro, both people of `share-data/` had 1.4 to 2
times the active hours their last 8 weeks gave, and the forecast ran 9 points low on
average; with the weeks on the plan alone the maintainer's hours are 0.9 to 1.2 times
the profile's, and over every weekly call the bias falls from −9.6 to −3.6 points on
the maintainer's data (mean error 12.3 to 10.1) and from −8.9 to −0.5 on the friend's
(mean error 11.8 to 12.5). Rejected: the 8 weeks until the plan has 3 of its own,
which keeps much of the bias (−8.0 and −5.9 points); and a profile from 1 or 2 weeks
on the plan, which misses by more on the maintainer's data (mean error 13.2 and 11.3
points).

Scored like for like (`npm run backtest:shared`, each week projected to a day before
its reset, the instant of its target), the profile does not beat the flat pace on the
error: at the same instants on both people's data (8 weeks, 107 calls), the median
error is 8.1 points against 7.6. It stays for its bias (−2.0 points against −4.7) and
its band, which holds 46 % of the targets against 38 %. An earlier check projected the
week to its reset and scored it on the % a day before: it credited the profile with
6.9 points against 9.8, the extra day hiding a profile that ran low. The flat pace
stays as the fallback and as the backtest's baseline (`flatForecast`). Rejected: one
percentile day applied to every day left, which ignores that weekends and evenings
differ. Also rejected: carrying the uncertainty of `k` into the band. Fitted on
distinct readings (the endpoint repeats a point while the PC idles), its standard
error is about 0.3 % of `k` (at most 2 %), and the spread of past weeks' own `k` about
2 % (at most 11 %): under a point of a week's rise, against a band over 10 points
wide.

The 5-hour forecast keeps the tails of past sessions: with the profile it caught
2 of 6 windows that hit the limit instead of 5, since a session's own hours are
much busier than the same clock hours averaged over weeks.

## A week without a reading still gets a card

Weekly windows are fixed 7-day blocks, so a week with no reading yet (nothing
used since the reset) follows the last known reset. Its usage is 0 % when the
transcripts show nothing since the start, else the calibrated cost since the
start, shown as an estimate. claude.ai use stays unseen until the first reading;
a plain 0 % was preferred over marking it `≈`.

## Limit status: a tinted tile with an icon and a bold title

Each limit card's Used tile is tinted in the verdict's color (red, amber, green), and its line
under the % carries the verdict's icon (triangle, alert circle, check circle) and bold title
("Cap likely", "Tight", "On track"). A thin colored border was rejected: with deuteranomaly
small colored areas are hard to tell apart. The icon shape and the title carry the same
meaning as the color. A stale reading does not change the color; a warning icon by the
number explains it.

## Session metadata on every record, titles per session

Each record carries `sessionId`, `sidechain`, `effort`, `thinking`,
`entrypoint`, `gitBranch`, `cwd` and `version` (about +70 % size, some 15 MB a
year). A per-session table would save half of that, but the branch and `cwd`
can change within a session, and one file is simpler to keep consistent.
Titles come from three sources: a `custom-title` line (`claude --name`,
`/rename`) beats an `ai-title` line (Claude Code's summary), which beats the
conversation's first real prompt. Within a source the latest line wins, except
the prompt, where only the first counts. Claude Code writes an `ai-title` for
some interactive conversations only and never for `claude -p`, so without the
prompt most conversations would show only their directory. The prompt title is
the one exception to "never message content": its first non-empty line, cut to
80 characters, enough to recognize a conversation, too short to hold much of
it. Rejected: no prompt at all (most conversations untitled) and the whole first
message (content). Any title can name clients or topics and outlive the
transcripts; accepted since the data dir is local, already holds paths and
branch names, and the API is loopback-only. Titles live in `sessions.json` only,
one file to delete to drop them, and Hide names masks them all.

## One-time re-read on a scan-format bump

New record fields would leave every message imported before them empty. When
`scan-state.json`'s `format` is older than `SCAN_FORMAT`, the collector backs up
the message files (`backup-format-<n>/`, made once, through a temp folder),
resets every offset and rescans; `mergeRecord` fills a record lacking
`sessionId` from the copy with the same `output`, since earlier streamed copies
carry a partial `thinking` count. The format is written last, so a crash only
repeats the re-read. Records whose transcripts are gone keep their fields.

## A conversation's project is the directory it started in

The Projects and Conversations views count every message of a conversation, subagents included,
under the working directory of its first message, drive letter lower-cased.
Claude Code moves into subfolders mid-conversation (seen: `node_modules\…`,
`docs\plans\done`), so each message's own directory scattered one project into
junk rows. The transcript folder name was rejected: it is lossy (spaces and
dots become `-`) and only serves as a fallback for records without a directory.

## History tabs fetched on demand through `/api/range`

The usage views (Tokens, Activity, Projects, Conversations, Tools, Insights) and Weeks
read a range that `/api/range` computes from the stored data, their group's own preset
when none is picked: measuring all time on every poll for views opened rarely was wasted
work, and a range is picked by the user, so a loading state per pick is acceptable. A conversation that straddles
the range start is ranked and measured by its messages inside the range only. The 5-hour sessions
view asks the same endpoint for the 7 days it shows, no more: it steps through the whole history
without a range picker, and the usage views' range does not apply to it.

## Tokens and Insights: upgrades by highest version, outliers from $1

An upgrade is a local day on which the highest Claude Code version seen so far
rose: several surfaces run at once (the Python SDK stayed on 2.1.281 while VS
Code ran 2.1.287), so comparing each message with the previous one would mark
false downgrades and upgrades. Markers are short ticks under the x-axis at the
day's bar, or the weekly window's over a long range, with no label: the bar's
tooltip names the version, the latest one when a week saw several. A label per
upgrade overlaps the next one (13 upgrades in 4 weeks).

A call is far above the usual from $1, a fixed amount rather than a percentile,
because it reads plainly and matches what the data shows: the costliest
calls are 1-hour cache rewrites of 200k–550k tokens after a pause. A conversation
is far above it from 20× the median cost of the stored ones, the median its page
compares it with. Insights lists the two apart, under one switch: in one list the
first pages would hold conversations alone, since no call of the maintainer's data
passes $5. A call's reason is its cache write's cause when the writes are its
largest cost, else its largest kind of token by cost; a rewrite after a pause
that outlived the cache also names the pause.

## 5-hour sessions: windows anchored on readings, peaks kept apart

A reading's `fiveHourResetsAt` places its 5-hour window exactly; messages
outside every reading window open estimated windows (first message + 5 h), cut
short where a reading window starts. Real data showed why: readings put windows
at 07:50, 12:50… UTC back to back, while the transcript rebuild starts them at
the first message. An upgrade moves the 5-hour reset, so a reading window can start
before the previous one ends: the previous one ends there, and the messages after
the upgrade join the new window. A reading window's peak is the highest % read in it, never
topped up with an estimate; an estimated window's peak is `k × cost` from the
5-hour calibration, converted to the plan the window ran on like a reading (`k` is
fitted on the current plan), and shown with "~". Rejected: the transcript-only rebuild alone.

A window "hit the limit" when its peak reached the limit threshold (setting,
95% by default, 50–100), not only 100%: close to the limit a new agent run
stops almost at once, so the window is as good as spent. An estimated peak counts
like a reading, as for the weeks: it is capped at the limit, and its "~" keeps the
estimate visible. Rejected: readings only, which drew an estimated "~100%" window as
not hit.

A window a rate limit blocked (a session-scope hit in the transcripts) reads 100%
and hit the limit, whatever its readings or estimate said, without "~": the hit
shows the limit was reached, and the last reading only came before it. Its icon is
the blocked one alone. Rejected: the hit shown apart from the peak, which listed a
blocked window at its last reading, 80% say, as not hit.

A week has its own threshold (setting, 98% by default, 50–100): 5% of a week is
hours of budget, so a run is not stopped at once at 95%, but a week read at 98%
is as good as spent. Only the Weeks tab's "hit" uses it (`weekHistory.ts`). The
forecast, the "Limit reached" verdict and the Plans tab's blocked hours stay at 100%:
they predict or compare against the real wall, not the user's behaviour near it.

A capped window's estimate without the limit (the Plans tab's, as on the Weeks tab) is
shown in the 5-hour sessions view's session list only, never on the timeline: the blocks are narrow and cut at
midnight, so a second number crowds their label, and the list carries it in full. A
finished window of the week in progress gets it too, by the same method, in a list of its
own (`thisWeekSessions`): it neither sets a pace nor counts in a plan's verdict, which
compare finished weeks only.

## Calibration tab: drift against the median, not the fit

The drift chart compares each weekly window's ratio (% of the limit per $100 of
Claude Code usage, from its last reading) with the median of the completed
windows, not with the fit's `k`: the fit already leans toward recent weeks
(half-life 2 weeks), so a real drift would pull the reference toward itself and
hide. A window is off beyond 15%; the alert needs the last two completed
windows off the same way. Windows under 10% are skipped (not the fit's 5%): a
whole-percent rounding is ±0.5 pt, 10% of a 5% reading, close to the threshold.

Deleting a manual reading removes its line from `snapshots.jsonl` under the
data-dir lock and keeps it in `deleted-readings.jsonl`: a manual reading cannot
be typed back, its numbers came from `/usage` at that moment. Marking readings
deleted inside `snapshots.jsonl` was rejected: every reader would need to
filter them. Only manual readings can be deleted; the endpoint's are never
touched.

## Weeks tab: windows follow the readings, estimates hit too

The Weeks tab lists the last 12 weekly windows, cut where `weekStartFor` cuts
them (the first reset after a message), so its weeks match the Activity tab's
weekly chart. A week's peak % is its last reading, shown on the plan of that week
(`planPercent`): a Pro week at its limit reads 100% on a full bar beside the Max
weeks, and its estimate without the limit is on Pro too. No row names its plan, since a label on every row is
too much: the plan-change pill flags the week of the change, and a restarted week that hit
a limit names that plan in its tooltip. The median peak and the Plans tab stay on the current plan (`percent`). Rejected: every row converted to the
current plan, even with the old plan's limit marked on the bar; the rows compare at a
glance, but a week spent to its limit reads 20% on a fifth of a bar. A completed
week without a reading gets `k × cost` (capped at the limit of the plan it ran on, its
90% pressure point read on that plan too, shown with "~"). A week "hit the limit" when
its peak reaches the weekly threshold of its plan, read or estimated (a transcript
estimate, a reading extended to the reset, the running week's estimate): a "~100%" bar
drawn as not hit contradicts itself, and the estimate is capped at the limit, so at the
threshold the transcripts alone already spent the week. The bar is drawn as a hit and its
"~" keeps the estimate visible. Rejected: readings only, which left an estimated
week at the limit blue and out of the count. A reading at 100% is
final however early, not an estimate. The day cells
are fixed 24 h blocks from the reset, not calendar days: the reset is mid-day,
and fixed blocks ignore DST. The Overview's "Past weeks" card was removed: the
tab shows the same windows with more. A week whose usage restarted keeps its one
slot but draws one bar per part, each on its own plan with its own label and tooltip (its
span and estimate without the limit), names the restart on a line under its date ("Pro →
Max", "free reset"), and the list shows each part's peak ("100% → 57%") and estimate without the
limit ("136% → –"); its amounts (cost, sessions) add the parts up, and its unused value
has its own rule (see "Unused value"). The parts' total on the current
plan is shown nowhere, while the median peak and the typical week count it. A total on one plan matches
neither part: the whole week's estimate on Max read 85% for a week whose Pro part alone needed 136%. Rejected:
one bar of the total, which read 77% in red for a week that hit Pro and then ran on Max,
and 126% for a week with a free reset while the Overview read the part since it; and
splitting the week into two rows, which cuts its day cells and makes short "weeks" of the
parts (see the next decision). The estimate without the limit shows only for a week or
part the limit stopped (`hitAt`: a weekly-limit event or a reading at 100%); one that only
reached the threshold, red included, shows none, since nothing held it back. Rejected:
showing it whenever the estimate passes the reading, which put "without the limit" on a
blue 97% week and a red 98% week that nothing stopped.

## A weekly window splits where its usage restarts, and its parts add up

Anthropic restarts the weekly usage before the reset time: on an upgrade (the Pro to
Max switch read 100% then 0%, with the same reset time, and restarted the 5-hour
window too) and on a free reset (100% then 1% on 2026-12-06, same reset time, so no new
window overlaps the old one). Read as one block, the
window's final % covers the new part only while its cost includes the old part's, so
such a week misleads every statistic read as one block. `windowParts` (`restarts.ts`)
splits a window into parts, recomputed from the readings and the plan history on every
summary (nothing stored, so weeks already stored come back). A reading 2 points or more
below the previous one of its window marks a restart, at the latest plan change between
the two readings, else at the later reading, unless it keeps half the % or more without a
plan change (a credit, below); an upgrade (a larger advertised limit)
before the window's first reading splits there, since the first reading already reads
the new part. A plan change without a drop (a downgrade, or one made before a
reading that shows no restart) keeps the window whole. Each reading's cost counts from
its part's start, and a week's % is the sum of its parts' final %, converted to one
plan: only the last part is extended to the reset, the ended ones come from their last
reading, else from the cost on the calibration. The threshold of 2 points is above the
rounding of one reading and well below any real restart (each one seen fell to 2% or
less). Rejected: leaving the week out, which drops one week in every upgrade from the
typical week, the median peak and the plan comparison; cutting it into separate
windows, since `weekSpan` (`planFit.ts`) fills the time it did not observe at the typical
pace and reads a short window as mostly hidden (so the parts stay in one week, each
with its own observed and hidden time); converting the earlier part on the pacing chart,
which would draw a Pro week at a fifth of its height instead of what the Pro limit read.

A drop that keeps half the % or more is a credit, not a restart: the usage goes on. On the
first friend's data the % fell by a third twice with the same reset time (49 to 33 on
2026-11-25, 89.9 to 59.9 on 2026-12-09) and rose about 0.05 points per dollar both before
and after. The window stays whole, and its part records each credit (`credits`, the
drop between the two readings, short of the usage between them): the calibration and
the Calibration tab's drift add the points lost back to every later reading of the
part, and the forecast's own pace counts them, while the projection starts from the %
read. The week's final % stays the last reading, the % Anthropic counts. On the
friend's data the week's own ratio then misses the next 24 hours past 50% by a median
of 0.93 points (2.39 as a restart). Rejected: a restart, which counted the next
readings' 60% against the few dollars since the drop (the week's own % per dollar 4 to
40 times too high, a forecast up to 753%) and added the 89.9% before the drop to the
week's final %; fitting the part on its rise since its first reading, which needs 5
points of rise before it has a fit and drops the readings before the credit.

## Unused value: list prices, a week the limit stopped is worth nothing

The Weeks tab values the weekly limit left unused at each reset at the list price of
the plan the week ran on (`PLAN_PRICES × 12 / 52` a week, each plan of a week with a plan
change prorated to its length), times the % left. The price buys one limit a week and a
free reset gives room on top, so the parts it makes on one plan add their % up: 100% then
0% is worth 0, and 60% then 30% leaves 10%. Rejected: valuing each part's room by its
length, which charged a fully used week for a gift left unused. A week the limit stopped (`hitAt`) is
worth exactly 0, even when its reading stopped short of 100%: that last bit could not be
used. A week that only reached the hit threshold keeps the value of its % left and
counts in the total: the threshold is a setting, and at 95% the room left adds up over
time. Only the weekly all-models limit counts: the 5-hour windows and
the Fable cap sit inside it, so room left there is not money left. Rejected: the billing
cycle (credits for unused time and the billing day change what a month cost, not what a
week of the plan is worth), and valuing every week at the threshold as 0, which hides
real room left whenever the threshold is set lower.

The tile shows the total as a share of the plan's price over the same counted time. A
week the limit stopped keeps its full price there: the plan was paid and fully used.
Rejected: leaving stopped weeks out of the price, which would rate a heavy user's few
light weeks as their whole share.

## Plans tab: fit by time blocked, any model as any other at today's price

Each plan gets the hours a month its limits would have kept the user waiting
(`blockedPerMonth`), not the number of weeks over the limit: a week at the limit an
hour before its reset costs nothing worth paying for, one cut three days short does.
A week that ran on one plan counts the hours from its real hit (the earlier of a
weekly limit event and the first reading at 100% of the plan) to the end of the part
it hit in; any other week, and every window, counts its estimate without the limit,
length × (1 − 100 / estimate). A window counts only before its week ran out, so the
same time is not counted twice. Measured hours are capped by the estimate at every
share, so moving a quarter of the work can clear an hour blocked at the very end of
a week, and the count does not jump at the first share. Rejected: weeks over the
limit (a week touching the limit counted like one cut short, which steered to the
dearest plan), and the Weeks tab's threshold (it marks the user's behaviour near the
wall, not what a plan blocks), so hits are read at 100%.

A plan **fits** at 12 h a month or less, is **tight** up to 48 h and **too small**
above; it is **too big** when it fits, its busiest week stays under half the limit
and the next cheaper plan fits. The best plan is the cheapest that fits, else the
cheapest tight one, else the one blocking least; when it blocks an hour a month or
more, the page names the cheapest dearer plan under an hour and the monthly
difference. The smallest plan that holds the weeks fits even when roomy: the weeks
were measured under the smaller plan's limits, so the user likely held back and will
use more once they are lifted. Calling it too big would steer away from the only plan
that works. When a week used on a plan cheaper than the best one reached that plan's
limit, the best plan's line says the numbers may be a minimum, without naming that
plan.

That held-back effect is large. `npm run backtest -- --demand` sets each plan's weeks
side by side. In the maintainer's data, the Max 5x weeks used 88% of Max 5x at the
median a day before the reset. That excludes the end-of-week push. It is 2.0× the plan
fit's estimate for the Pro weeks (45%), and a minimum: one Max week was already at its
limit then, and the Pro weeks' hidden time is filled at a pace pooled with the Max weeks.
The work per week went from about $250 to $1,000 in API dollars at the switch, and stayed
flat on each side of it. Neither the effort level (Medium on most Pro weeks, High on Max)
nor a workload that grew at the same date can be ruled out: a capped Pro week's cost
shows the cap, not what High effort would have cost. Whatever the cause, a smaller plan's
weeks give only a minimum for a bigger plan. The tab keeps them as measured and
warns with the held-back line. Rejected: scaling a smaller plan's demand by the measured
ratio (one user and three Pro weeks set it, and a user who never changed plan has none);
reading a plan's own weeks before their push in the fit (the push reaches the limit in
the last hours, which blocks almost nothing, under an hour a month on Max 5x here, and it
is use the user chose).

On the plan a week ran on, the tab shows its reading (× (1 − share × shift)),
not the estimate, so the busiest week of a plan that was hit reads 100%. The
thresholds are named constants in `core/planFit.ts`. With 3 weeks compared, one
long block weighs more than with 10; the minimum stays 3.

The what-if re-prices each message's tokens at the newest model of the target family
(the work as it would run today, not on the model of its own generation), for any
ordered pair of Opus, Sonnet, Haiku and Fable. Each week and window the plan fit
reads carries `shifts`, the share of its cost saved per pair (negative when the target
is dearer), so any share between 0 and 1 is linear and the browser recomputes it
without a server round trip. It ignores the Fable cap and assumes limits scale with
API price across models, the least certain for Opus versus Sonnet. Every card, row
and line of the tab keeps its place and height whatever the what-if says (reserved
slots, fixed column and menu widths), so changing it never moves what is under the
pointer.

A week or session that hit its limit only shows what fit under it, so a plan's
demand is `max(reading, % at the cutoff + hidden hours × pace)`. A week's pace is the
typical one; a session's is its own (see below). The
hidden time is what the limit, or a missing subscription, kept out of the
readings: a week's tail after its pressure point (the first reading at 90%, or a
weekly hit) and the rest of each capped 5-hour session inside its observed
time; a week's time before the subscription; a session's tail after its cap. A
week estimated from transcripts also hides its time before the oldest transcript
(`transcriptsFrom`): Claude Code deletes old ones, so the first week of the data is
otherwise a light week. A week with readings needs no such time: the endpoint saw
all of it.
The pace is pooled, Σ % at the cutoff over Σ observed hours across the
comparison, so idle days count and one week cannot set it; under 72 h (weeks) or
10 h (sessions) observed it is not used and the reading stands. The usage after
the pressure point is left out of the pace: it is the slowed tail the estimate
replaces. Rejected: raising a capped week with `k × cost` (that cost stopped at
the same limit and only repeats the reading, without the claude.ai use); the week's
own pre-cap pace (on the Max weeks cut where Pro's limit would have stopped
them, `npm run backtest -- --demand`, it missed the real % a day before the reset
by 28% at the median, too high and too low, against 14% for the typical pace); a
setting for the 90% (no data to tune it with).

A capped 5-hour session is filled at its own pace, not the typical one: `c %` after
`T` hours gives `c / T` %/hour, slowed by `s`, the way the busiest uncapped sessions
slow down after their first `T` hours (their cost per hour after `T` over their cost
per hour before, pooled). The demand is `max(peak, c + (c / T) × hidden hours × s)`.
Busy means a cost in the first `T` hours above 0 and at or above the 75th percentile
of the compared weeks' uncapped sessions longer than `T`; `s` is computed per capped
session, since `T` differs, from the sessions' dollars (`costBetween`). With fewer
than 5 busy sessions the typical session pace (above) fills the time instead, and the
Session list's tooltip says which one was used (`FitSession.pace`). A session capped
within minutes gets no floor on `T`: its `s` comes from the busy sessions' same first
minutes, which slow down the most. The weeks keep the typical pace. Rejected: the typical pace for sessions (a session that capped in
38 minutes read 125%, while the busiest uncapped starts ended at 4.5× their first 40
minutes, not 1.3×); the plain own pace without a slowdown (1.6× too high on average);
a low–high range (too wide to read).

## Accepted risks: append-only transcripts, non-atomic lock on Docker

The scan resumes each transcript from its stored byte offset and never checks
that the bytes before it are unchanged, so a transcript rewritten to a larger
size would be read from the middle of a line. Claude Code only appends, and
every scanned transcript has an offset on a line end with no malformed lines.
A checksum of the bytes before the offset would catch it; rejected as code for a
case that does not occur.

The data-dir lock (`wx` create) is shared by the host (`npm run dev`, `collect`)
and the Docker dashboard through Docker Desktop's file sharing, where exclusive create is not
strictly atomic, so two simultaneous runs could both take it. Accepted: runs
last about a second, writes are atomic (temp file, then rename), and a lost
write is imported again by the next scan because offsets only advance after a
save. A read-back of the lock file would narrow the race without closing it and
cannot be tested. Revisit if malformed lines or missing messages ever appear.

## Rate-limit hits from the structured error entries, in their own file

A limit hit is a transcript entry with `isApiErrorMessage`, `error:
'rate_limit'` and `quotaLimits.rateLimitType` / `resetsAt`; the exact window
end comes from `resetsAt`, so a hit lands in its 5-hour window without
guessing. The message text ("You've hit your session limit") is only a
fallback classifier and is never stored. Hits, overloads and compactions go to
`events.jsonl` (a few lines), not into the monthly message files: they are not
usage records and `parseTranscriptLine` drops `<synthetic>` models on purpose.
Rejected: matching the English text alone (the wording varies: "session",
"plan", "usage limit reached").

## A cache write is a rewrite only when the lost read is written back

Each call that wrote to the cache has one cause (`core/cacheWrites.ts`): its chain's
first call, the first after a compaction, a rewrite after a model switch, after a pause
longer than the cache lives or for no known reason, else the growth of a live cache.
It is a rewrite only when it read under half of the previous call's prompt and wrote at
least half of what it no longer read. Without the second half, `/clear` and compactions
(context shrinks, nothing is rebuilt) flagged 24 of 104 "flushes" on the local data,
some of 473 tokens. Rejected: the plain read-drop rule of the
AeternaLabsHQ/claude-code-stats reference.

Causes are worked out on each chain apart: the main conversation, and every
subagent by the `agentId` its calls carry. Parallel subagents of one session
interleave their turns, so read as one chain, a subagent's first turn read as a
rewrite (54 of the 80 flushes found on the local data were subagent turns, but only
$3.60 of the $38.44). A subagent's call without an id (its transcript deleted
before the id was kept) is in no chain and reads as growth.

Only the three rewrites count as money lost: a first call and the call after a
compaction write new content, and growth is what a live cache writes too. A
rewrite's extra cost counts the tokens written again only: the previous call's
prompt, less what the call still read from the cache, at the write price instead of
the read price. The rest of the write is the call's new tokens, which a live cache
writes as well.

The tip on pauses leaves subagents' pauses out, which the card by cause counts: a
subagent pauses while it waits for a slow tool, so compacting before a break or
starting a new conversation changes nothing for it.

## Output split by tool: weighted by input size, per scan

Claude Code writes one transcript line per content block, each with the whole
message's `output_tokens`, so no tool call has a size of its own. A message's
non-thinking output is split across its tool calls in proportion to the
characters of their input plus a fixed overhead per call (largest remainder, so
parts sum exactly) and shown as an estimate. Only the character count of each
call's input is stored (`toolInput`), never the input, so the content stays out
of the data dir. A record without sizes splits evenly per call. Text written
beside the calls is not sized and goes to the tools too.

A skill owns the messages from the line that starts it (a slash command, or a
`Skill` tool call) to the user's next real prompt. The active skill is kept per
transcript in the scan state so an incremental scan resumes inside a turn.

A subagent's transcript starts no skill of its own, so its messages take, at
aggregation time, the skill of the conversation's latest main-agent message
at or before them. Rejected: linking each `Agent` call to its subagent file (needs
the call and result ids stored, and a scan order between files). The cost is
that a background subagent still running after the user's next prompt joins
that prompt's skill.

Tool counts from the copies of one message are added when the line continues
a message already met in the scan or lies after the stored offset; the first
copy met when a transcript is read from its start replaces the stored count, so
the re-read after a `SCAN_FORMAT` bump does not double them.

## Context added per tool: sizes stored, tokens estimated at display

A tool result sits on a later `user` line that names only the call's id, so the
scan joins it to the `tool_use` of the assistant line, and keeps the calls still
waiting for their result per transcript in the scan state (the hook scans right
after a response, so the result usually arrives in the next run). The record
stores characters, screenshots and result counts per tool, not tokens: the
estimate (characters per token by the message's tokenizer, 1,600 per screenshot)
lives in `core/contextAdded.ts` and can change without a re-read. Screenshot size is a
single figure because the image dimensions would mean decoding base64. A
`tool_reference` block (a deferred tool's name) counts as nothing.

What stays in the context also charges a result for each later call of its chain
that reads it, at that call's cache-read price, until a compaction or a call whose
prompt is under half the previous one's (`core/cacheWrites.ts`). It is a model, not
an observation, since the API bills the whole context and no tool's part of it, so
the card says it is an estimate. Reads past the range's end count too: the range
picks what was added, not when it was read. Rejected: charging every later call of
the conversation, which bills a result that a compaction or `/clear` already dropped.

## Plan cost: prorated per day, from the subscription start

The Tokens view sets a range's API value against what the plan cost for the same days: each
local day counts a seventh of the weekly list price (the monthly price × 12 / 52) of the plan
active on it, from the latest of the range's start, the first message and the subscription
start, to the range's end or now. A plan change applies from the next local day. Prorating by
day makes the figure follow the picker (a week costs a week, "All time" the whole history) and
needs no rule for upgrades. Assumes list prices, in dollars before VAT.

Rejected: charging the list price on each billing date, which the "Subscription vs API prices" card did. A range of
a few days then held none or a whole month, and an upgrade needed the invoice's rules (a new
cycle at the new plan's full price less a credit for the unused time, found from an invoice;
a downgrade assumed to wait for the next billing date). Days before the first message are
not counted either: Claude Code deletes transcripts after `cleanupPeriodDays` (30 by default),
so a subscription older than that would set every charge since it began against one month of
usage. Rejected: counting from the subscription start alone, since nothing tells deleted
transcripts from days without usage.

The start is the first plan period's when it was set by hand, else
`oauthAccount.subscriptionCreatedAt` in `~/.claude.json`, which can predate the
first payment (a failed one sets it). A detected first period only marks when the
collector first saw the plan. The plan history's starts are editable, so it is
the one place to correct; a separate subscription-date setting was rejected as a
second source for the same fact.

## The taskbar widget is a native Rust process drawing an SVG

The widget is one Win32 process: `resvg` renders `widget.svg` (the look, with
placeholders) into a bitmap that a layered window shows (`UpdateLayeredWindow`),
about 10 MB: a child of the taskbar when docked, a window of its own when floating
as a card, topmost unless "Always on top" is off. As a native child of the taskbar it gets real mouse messages, so
no mouse hook is needed and its right click never reaches the taskbar's own menu.
Rejected: WebView2 through Tauri (95 MB in 6 processes, and
Chromium never got real mouse input inside the taskbar, which forced a system-wide
`WH_MOUSE_LL` hook); Blitz (HTML/CSS, but pre-alpha and drawn on the GPU); Slint (its
winit-owned window is an unproven fit for reparenting into the taskbar); GDI text on a color key or alpha
bitmap (no antialiased text on transparency). The exe is installed by copying it, with
no installer, and "Start with Windows" is a `Run` registry value.

## The widget shrinks, since nothing can reserve taskbar space

Windows 11 gives a program no room of its own on the taskbar (it dropped desk bands),
and lays the window buttons out as if the docked widget were not there. So the widget
reads what the buttons leave and takes the size that fits, and can leave the taskbar
as a card. Rejected: a Windhawk mod that makes Explorer keep the room (a second tool to
install, running inside Explorer, where a Windows update can break it); blank tray
icons as spacers (Windows 11 puts a new icon in the overflow until the user drags each
one out).

## The taskbar widget fetches over plain HTTP on loopback and polls `/api/widget`

The widget's one request is a hand-written HTTP/1.0 `GET` to loopback with the
dashboard's real `Host`: Windows does not resolve `*.localhost` subdomains (only
browsers do), and Traefik routes on the `Host` header. It tries Traefik
(`127.0.0.1:80`, `analytics.claudecode.localhost`) then the npm server
(`127.0.0.1:<port>`, `localhost:<port>`), the one that answered last first. HTTP/1.0
means the answer is never chunked. Rejected: an HTTP client crate (`reqwest` is most of
the build for one request); a hosts-file entry, which lives outside the repo.
The npm server's port is the one it recorded in the data dir's `server.json`, then
4747: the record holds a port number only, so the address is still built in
`fetch.rs`, and it outlives its server, so the default port is always tried too.
Rejected: a port setting in the widget (a second place to change the port, and a
first settings screen for the widget); reading `CCA_PORT` in the
widget (Windows starts it without the variables of the user's terminal, and `--port`
has no variable; `CCA_DATA_DIR` has the same limit, but the data dir is rarely
moved and a variable set for the Windows user is seen); asking `/api/health` on a
range of ports (requests to programs that are not the dashboard).
The widget polls a dedicated route rather than reading the usage data itself, so the
token and the data stay with the dashboard. The route answers from the stored data
without running the collector: the server's own timer collects every minute, and a
run can outlast the widget's 10-second timeout (on Docker for Windows, listing the
transcript folders through the bind mount takes several seconds), which showed the
widget offline. Its transcript-based numbers lag by up to about two minutes (the timer
plus the widget's own poll), and a fresh data dir shows no reading until the first
timer run, a minute after the server starts. Rejected: collecting before answering
(fresher, but offline whenever the run is slow); a longer timeout (hides the delay,
which grows with the history).

## Plan ids `max5` and `max20` stay under the labels Max and Ultra

The ids are stored in `settings.json` plan histories, snapshots and backups, and
Max and Ultra are the labels of the plans advertised as Max 5× and Max 20×, at
the same prices. Only `PLAN_LABELS` carries them. Rejected: renaming the ids to `max` and `ultra`, which needs
a migration of the stored data for no visible change.

## The rename keeps internal names

The app is "Claude Analytics Dashboard" wherever a user reads it. Kept as they were:
the data dir `~/.claude-code-analytics` (it holds users' history, and moving it
needs a migration for no visible gain), the `CCA_*` variables, the `cca-theme` key,
the widget's mutex and window class (an old and a new build still exclude each
other), the Docker network and `analytics.claudecode.localhost`.

## The server keeps the parsed month files in memory between requests

Reading and parsing the month files (80 MB, 137,500 messages) took 0.35 s on the host and
0.7 s in the container, on every request. The server now keeps each file's records while its
size and modification time are the same: about 105 MB for that history, about 35 MB more per
month. Rejected: caching the built summary (the widget, the history ranges and each time zone
ask for different views, and a new message every minute invalidates it), a database or binary
format (a stored-format change and a new dependency for a saving the cache gives already),
and reading per request as before.

## The server's collector scans recent transcripts, and every transcript once an hour

In the Docker container, listing and stating all 6,527 transcripts took about 4 s of a 4.7 s
run: each call is a round trip over the bind mount. Between full scans the server's collector
lists and stats only the transcripts last scanned within 3 days (or never scanned), and looks
inside a session folder only when its main transcript is one of them. A transcript idle for
longer and picked up again is imported at the next full scan, within the hour (the first run
of the server process is a full one). Rejected: skipping by directory modification time (it
does not change when a file inside grows), a larger thread pool (`UV_THREADPOOL_SIZE` up to 128
only halves the time: the mount serializes the calls), and the hook's payload naming the
changed transcript (every user would have to reinstall the hook). `npm run collect` always
scans in full.

## `katex` overridden to 0.18 in `package.json`

`katex` reaches the project only through the lint toolchain (`@antfu/eslint-config` →
`@eslint/markdown` → `micromark-extension-math`, which asks for `^0.16.0`), and the 0.16 version
that range resolves to carries an advisory that `npm audit` reports. Lint parses Markdown with the math
syntax extension only and never renders math, so 0.18 changes nothing it uses. Remove the
override once that chain asks for 0.18 or later. Rejected: `npm audit fix --force`, which
downgrades `@antfu/eslint-config`; leaving the audit failing.

## The Release workflow pushes the release commit to `main` itself

A release is started with a version, and the workflow writes it in, checks the result and
pushes the commit and its tag (`docs/technical/release.md`), so no version is ever edited by
hand. It pushes with the workflow's own token, which a required status check would refuse:
`main`'s ruleset keeps only the deletion and force-push rules. The gate moves into the
workflow instead: it releases only a commit CI passed on. The release commit gets no CI run
of its own, since that token starts no workflow, but it changes only version lines, and the
workflow ran lint, tests and builds on its files before the push. Rejected: a tag pushed by hand after a hand-made release
commit (five files to keep in step); a release pull request (a second step for one
maintainer); a deploy key or personal token allowed past the required checks (a stored secret
that can push to `main`).

## The update check is on by default and reads npm only

The server asks the npm registry once a day for the latest version (`docs/technical/updates.md`),
and the "Check for new versions" setting is on unless the user turns it off. Unlike the usage
endpoint, the request holds no token or identifier and goes to a public registry, and an update
notice nobody turned on would never reach the friends it is for. npm is the one source for
both installs: the GitHub Release is published before the staged npm version is approved, so
it would announce a version that `npm install -g` cannot yet fetch.

Rejected: opt-in, like the usage endpoint (the notice would reach no one); the GitHub
Releases API (announces before npm can install it, and an unauthenticated rate limit);
one source per install kind (the Docker image would announce a version npm users lack).

## Update now runs npm from the server, on a global npm install only

The dialog's Update now makes the server run `npm install -g <name>@<version>`, then start the
installed release, which stops the old server (`docs/technical/updates.md`). The version is the
one the daily check found: the request carries nothing, so a page cannot choose what is
installed. Every other install keeps its commands, since each has something the server cannot
do: the Docker image is read-only with no Docker socket, a clone's update is `git pull` and a
build, and an npx or project-local install has no global package to replace. The dialog cannot be
closed while npm runs: it is the one place that shows the failure or reloads the page.

Rejected: `@latest` in the command (npm could install a release newer than the one the dialog
names); an update the server starts on its own (an install the user did not ask for); a
Docker update through the socket (it would give the container the host's Docker).

## History tabs lead with tokens

The history tabs show tokens by default, with a Tokens | API $ switch (the dollars are API
prices, not what the plan costs); the limit views (Overview, Weeks, Plans, Calibration) stay in
% and dollars. Users count their usage in tokens, and every other Claude Code dashboard leads
with them (`docs/design/references/other-dashboards.md`). Dollars remain the common unit of the
forecasts and the plan fit, since they weigh each model by its price. Rejected: dollars
everywhere (a unit users must translate before reading a chart).

## A stored record is shown as a call, not a message

A record is one model reply, and each tool step makes one, so a prompt makes several: the
dashboard counts them as "Calls". "Messages" reads as what the user sent, which is a prompt.
The code keeps the name `messages` for the stored field.

## The scan derives labels from text it does not keep

Quality views (B87) need facts that live in text: whether a tool call failed and why, an
interruption, the kind of a Bash command, lines changed. The scan reads that text, as it already
reads every transcript, and stores only a flag, a count or a label from a fixed list; the text
itself is never stored. Rejected: storing the text (the data dir must hold no message content) and
leaving these views out (they are what tells a user what to change, not only how much they used).

## A record carries the scan format it was read with

`format` on each call is the `SCAN_FORMAT` it was read with, and `hasQualityFields` (`core/quality.ts`)
tells from it whether the quality fields cover the call. A transcript can vanish per file, so a
bump leaves old calls beside new ones, and an absent count reads 0 and unknown alike. Rejected:
inferring coverage from the fields (a call with no failed tool and one never checked look the same)
and a date cutoff (transcripts are deleted per file, not by date).

## One menu with Limits and Usage groups; the phone lands on Summary

The desktop side menu lists every view under two headings, Limits (Overview, Weeks, 5-hour
sessions, Plans, Calibration) and Usage (Tokens, Activity, Projects, Conversations, Tools,
Insights): each view stays one click away, and the heading says which unit it leads with. The
5-hour sessions leave Activity for Limits: they measure the 5-hour limit, which counts every
project and model, so the usage filters do not apply to them. The view keeps "5-hour" in its
name: Claude Code calls a conversation a session, so "Sessions" alone reads as the chats. Tokens says how much (the one
per-day chart) and Activity says when (the year calendar, streaks, the hour × weekday grid),
each with the page's one Tokens | API $ switch. The phone bar holds Summary, Conversations and
Browse: Summary answers "will I last, and how much did I use" on one screen, and Browse lists
every view with its current value. Overview stays the desktop landing page. Canvas page "Usage
layout (B83)". Rejected: a Limits | Usage switch above the menu (a click each time you cross
over), four sections with the views as tabs (Weeks, Plans and Calibration one level down), a
phone More sheet (six views hidden, with no values), phone section chips (three rows of controls
before the first card), and the 5-hour sessions on Activity (under filters that do not apply to
them).

## A day the weekly limit took keeps the streak

A day without a call counts in the streak when the weekly limit took at least 18 of its hours
(`blockedDays.ts`), and the calendar stripes it; "Active days" leaves it out. It adds one rather
than only bridging the gap, so the number matches the "since" date beside it. The block starts at a
hit or a reading at 100% and ends at the reset, a restart, a credit or the next call (an upgrade or
extra usage let it through); an estimated week proves no block. Rejected: only days blocked from
00:00 to 23:59, which the reset day never is, since the reset frees its last hours; and days near
the limit (98%), which still had room.

## The record index is one slot, compared by identity

`indexOf` (`src/core/recordIndex.ts`) keeps the last index with the array it was built from.
The same array and length gives that index back; an array that starts with the same objects
in the same places and goes on in time order extends it, which is what a collector run gives,
since the record cache replaces only the newest month's objects. Parsing and pricing every
record was 330 ms of a 920 ms build at 1.95M messages, paid again by each page load and widget
poll. The price is a contract: an array given to a build is never changed in place afterwards,
except by `push`. The slot keeps the previous array alive until the next build (small in the
server, where arrays share their records), and it also serves one-shot callers such as the
backtest, which only rebuild. Rejected: a `WeakMap` by array (an extension needs the previous
index, which a new array has no key for), an index the server passes in (every caller of
`prepareSummary` would carry it), and indexing per month file (the shared prefix gives the
same for a write to the newest month; an older month changing, as in a `SCAN_FORMAT` bump,
still indexes everything, which is rare).

## The server answers named usage queries, the client composes none

`usageQueries.ts` lists each usage card's query by name (`totals`, `byProject`, `days`) with the
views that read it. `GET /api/range` takes the view and answers that view's queries that apply to
the range in `usage`; without a view it answers only the queries no view claims. The client reads
an answer by name and sends, at most, the view, a project page's key, a filter and the previous
period. One fetch serves
a view's range, the server bounds the cost of what it computes, and there is no query language to
validate or to keep from walking every record. Rejected: the client sending a query (measures,
dimension and grain) per card, which needs a validated query format, one request per card and a
cost the server cannot predict; answering every query on every fetch, which makes each view pay
for the other views' cards; and each card summing the records its own way, which makes every new
card another pass and another rule for what a conversation or a project is.

Two things are no measure × dimension: what Insights works out from single calls, whole
conversations or events (tips, cache writes by cause, first calls, the feed, savings,
carrying cost, overloads), and what Tools counts per tool, per command kind and per prompt,
since a call can hold several tool calls and so has no one tool. Each is a section of the
range's answer (`insights`, `tools`), computed for its view alone, under the same filters.
The cards a query can answer (cache hit per day, Who spends it, the tool calls and lines
changed on Tools, skills and commands) stay named queries. Rejected: stretching the queries
to single calls, conversations and tool calls, which is the query language above; and a
route of its own, a second fetch for the same range and filters.

A conversation page and Browse's search have routes of their own (`/api/conversation`,
`/api/search`): the page lists calls one by one, and the search names every project and
conversation of all time, which as a named query would cost a range's full build. Searching,
sorting and paging happen in the browser, over the whole answer: the Conversations and Projects
lists get every row of the range, Browse's search every name of all time. A search answers as the
user types, and even all time is small to hold (about 2,300 conversations for 217,000 calls on
the maintainer's data). Rejected: searching, sorting and paging on the server, a request per
keystroke or click that would also send what is typed.

## A change compares the same elapsed span

A range's change compares it with the period just before: the same preset one step back, or as
many days before a custom range. While the range includes now, both are cut to the time elapsed
in the range, so "This week" on its third day compares with the first three days of last week.
Rejected: comparing with the whole previous period, which reads every running period as a drop;
and projecting the running period to its end, which shows a change from usage nobody made.

## A usage offer weighs the usage, not the rate

During an offer such as "2× usage", a dollar spent takes half its usual % of the limits. The % per
dollar (`k`) keeps meaning the normal rate, and what is multiplied by it is weighed instead: past
usage in limit dollars, the hours of a forecast in limit time, and on the Plans tab a week's % turned
back to the normal rate (`rate`). One `k` then holds before, during and after an offer, and a reading
from any of them can be fitted with the others. The multiplier is the published one, in `OFFERS`; an
offer that starts or ends early is an edit there, and a past one stays, since its weeks are still read.
An account Anthropic leaves out of an offer is not told apart: nothing the collector reads says so.
Rejected: learning the multiplier from the readings (the Opus and Sonnet 5.6 models came out as the
first offer began, and readings cannot separate the two, B96), and dropping an offer's weeks from the
fits and the plan comparison (two or three weeks without a fit of their own, and Plans would lose
them for 12 weeks).

## "Your usual" is everything stored, not what is on screen

The figures a conversation or a project is read beside cover every stored call, whatever range and
filters are picked (`usualFigures`, `core/conversations.ts`): "N× your median" is against the median
tokens or cost of all stored conversations, and "your usual" cache hit, on both pages, is the share
read from the cache over all stored calls. A conversation page has no range or filters to follow, and
a baseline that followed them would change with each pick; on a project page, whose filter is the
project itself, it would be the very figure it is read beside. It is a median since a few very long
conversations lift an average far above the typical one. Rejected: the picked range and filters; the
project's own history, which cannot show that a project caches worse than the others; and the last
4 weeks, which move with every light or heavy month.

## Summary works out the tips during its own load

Summary's Biggest lever and Browse's tip count come from Insights' tip rules, run inside the summary
(`summaryUsage`, `core/usageQueries.ts`) on this week and the last 4 weeks. The price is a slower
load right after new usage, about 0.1 s on the maintainer's data, which is hard to notice and only
follows new usage. Rejected: keeping each tip's figures between writes (more code, and kept figures
that must follow the data); and a request of their own for the lever and the count (a change of the
API, and both would appear after the page).

## The baseline is a first call's whole prompt

Insights' baseline, what a conversation carries from its start (CLAUDE.md, MCP servers, the system
prompt), is the whole prompt of its first main call. A new conversation already reads much of that
prompt from a cache another one wrote, about 45 % at the median on the maintainer's data. Rejected:
that call's cache write alone, which leaves the part read out and shows the baseline at about half.

## The biggest lever is the week's first tip

Summary names the first tip Insights has for this week, not the week's costliest single event. On the
maintainer's data that event costs $2.50 and the tip it belongs to about $32. Rejected: the event.

## A command kind's share of failures is read from the calls of that kind alone

A call stores its failures per tool and its shell commands per kind, not the two together. When all
the commands of a call are of one kind, its shell failures are of that kind, which holds for 92 % of
the commands and 93 % of the shell failures on the maintainer's data. So Tools gives a kind's share of
failures, measured on those calls, and no count of them, which would miss the mixed calls.
Rejected: storing the failures per kind, which adds only the last 8 % of the commands, for a
`SCAN_FORMAT` bump that re-reads every transcript and leaves the calls whose transcript is gone
unknown.

## A share image is a set of small ones, with a Hide names switch of its own

Others read a shared image, in a chat that shows it small. So the year in review has five images to
pick from (`sharedImages.ts`), each readable at that size, and achievements have theirs on their own
page: they count everything since the first call, not one year. The dialog's Hide names switch starts
as the dashboard's and changes the images alone, so one can show or hide names without touching the
dashboard. Hidden projects are numbered by rank there, since the dashboard's own numbers mean nothing
to others. Rejected: one tall image, which a chat shrinks until nothing can be read; every image at
once, each with its own buttons; and a Share button on each section of the page.

## Achievements sum the calls whose figures are known

Prompts and Lines added need fields that calls read before the quality scan may lack. The other views
show "—" for a period with too many such calls; achievements sum the others instead. The figure is
then a minimum: a tier it reaches is earned, though maybe earlier than the day shown. Rejected: "—",
which one lost month would leave there for good, since achievements cover all time.

## A year's kind of user is its strongest trait

Each kind's figure holds from a start and has an end, where the habit is about as strong as it gets
(`KIND_SCALES`, `core/year.ts`). Its strength is how far it is along that way, so a share, a count and
hours compare. Juggler counts no conversation a script opened, which are most of some histories.
Rejected: the first rule that holds, in a fixed order, which hid stronger traits and left some years
with no kind.
