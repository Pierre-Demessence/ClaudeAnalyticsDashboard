# B88 Sharing

Status: B88a to B88l built. Waits for the user's look and their "finish".

Step of `docs/plans/usage-views.md` (its Design: "Design per step", "One query", "Hash", "Hide names");
answers its AC3, AC5, AC6, AC9, AC11 and AC12.

## Goal

The dashboard makes something to show others: an image of a period's usage, ready to paste in a chat. It
also gains two pages to look back on: the year in review, and achievements earned from everything stored.

## Changes to the parent (written into it)

- **B88 also answers AC5, AC6 and AC9:** two of its figures need the quality fields, it adds an answer to
  `/api/range` and a route, and each part has an empty state.
- **The year in review and achievements are outside the filter row, the range and the unit switch** (AC1
  lists the views that have them). Both count every call, in tokens; the API value is one figure of the year.
- **Achievements have a route of their own**, as Browse's search has: they read every stored call, whatever
  the range.
- **The share image has a Hide names switch of its own** (AC3), in its preview. It starts as the dashboard's
  Hide names and changes the image alone, so one image can show or hide names without touching the dashboard.
- **Achievements count what is known** (AC5): Prompts and Lines added sum the covered calls and show no "—".
  The figure is then a minimum, so a tier it reaches is earned, though maybe earlier than the day shown.

## What the data holds (2026, first call on 28 September, 222,699 calls)

| Figure | Measured |
| --- | --- |
| Tokens | 35.6bn, $11,425 at API prices; Sep 0.6bn, Oct 5.1bn, Nov 14.4bn, Dec 15.5bn so far |
| Conversations, prompts | 2,340 and 5,470 (13 calls without the quality fields) |
| Active time | 624 h; longest conversation 10.8 h |
| Days | 82 active of 87; longest streak 67 days, still running, one blocked day included; 67 days with a call between 00:00 and 05:00 |
| Busiest day | 6 December, 1.58bn |
| Models | Sonnet 67 %, Opus 30 %, Haiku 2 %, Fable 1 % |
| Hours | 33 % of the tokens between 00:00 and 05:00; Saturday and Sunday 27 % |
| Projects | 68; the first holds 43 % of the tokens |
| Tools | 325,911 tool calls; +576,388 and −47,607 lines |
| Cache hit | 97 % |

A whole year answers `/api/range` in 640 ms for Tokens' queries, against 390 ms for 28 days.

**The image can be made in the browser alone** (tried in headless Chrome): an SVG with Figtree inlined is
drawn on a canvas and saved as a 2400 × 1260 PNG of about 100 KB, in the right font. No library is needed.

## Acceptance criteria

- AC1 The share image and its dialog, the year in review and achievements match the boards chosen in B88b,
  side by side with their pictures, light and dark, at 1920 and 390 px, and fit 1280 × 720 without a clipped
  control (parent AC11). Check: screenshots beside the pictures; the saved PNG beside its board.
- AC2 Share, at the right end of Tokens' title row, opens the dialog with the image of the range, the filters
  and the unit Tokens shows. On the phone, Share in the My dashboard sheet opens it from any view, for the
  usage range, filters and unit last picked, or the Last 4 weeks. Check: view tests of both.
- AC3 The image's figures equal those Tokens and Activity show for the same range, filters and unit. Its
  streak is Activity's current streak or, without one, its longest, each labelled as there; both read every
  stored day, whatever the range. Check: tests against `tokensTiles` and `activityStats`, a past range included.
- AC4 The preview has a Hide names switch. Each time it opens, the switch is as the dashboard's Hide names; it
  changes the preview, the download and the copy of every image the dialog offers, never the dashboard's setting. The
  achievements' image holds no name, and its dialog no switch. With names shown, the image
  names the top project (not when a project is picked, already named) and the picked projects and branches;
  hidden, it leaves the top project out (a year's Projects image numbers its projects by rank, "Project 1" to "Project 3", not as the dashboard does) and gives the picked ones as a count ("1 project"), since a "Project 1"
  says nothing outside the dashboard. A picked value without a call in the period is counted too. The period's dates
  and the picked models always show; a conversation title or a path never does. Check: view tests of both starts
  and both changes, the dashboard's
  setting unchanged; a test that with names hidden the exported SVG of an answer seeded with names holds none.
- AC5 Download saves the image as a PNG, 2400 × 1260, named `claude-usage-<from>-<to>.png` (`claude-projects-…`, `claude-hours-…`, `claude-numbers-…` and `claude-achievements-…` for the others); Copy puts the
  same PNG on the clipboard and says "Copied". Where the browser refuses the copy, a toast says to download
  it instead. When the image cannot be made, the dialog says so and offers neither. Check: view tests with a
  stubbed canvas and clipboard, and that the exported SVG holds the font; a headless Chrome run that reads the
  saved file's size, and a look at the file.
- AC6 Nothing is uploaded: making, saving and copying the image send no request but the dashboard's own
  `/api/range` and its font file. Check: the headless run's list of requests.
- AC7 The year in review covers one local calendar year, up to today for the current one, and says since when
  the data goes when it starts after 1 January. It opens on the current year, or on the previous one in January
  when that year has a call; without a call in the year it would open on, it opens on the latest with one. The
  other years with a call can be picked, and the hash keeps the year; a year without a call in the hash reads
  "No usage in 2025." with the years to pick. Check: tests at 31 December and 1 January in two time zones;
  `tabs` tests; a view test of a year without a call.
- AC8 The year's figures ("The year's figures" below) equal those of the usage views over the same dates. Its
  streak is the longest within the year, cut at both ends, blocked days counted as on Activity. The kind of user shown follows "Kinds of user" below, and none shows when no rule holds. Check: core
  tests against the named queries; a test per rule at and under its threshold, and of their order.
- AC9 The year in review has a Share button that opens the same dialog with four images of that year ("The
  year's images" below), their figures those of the page, under AC4 to AC6. On a wide window a small picture of each
  is under the preview; on a phone they are swiped. The one picked is the one copied and downloaded. With Hide names
  on, the page's projects read as on Projects. Check: a view test; an `anonymize` test.
- AC10 Achievements shows every track of "Tracks" below with its tier, the day that tier was reached and what
  the next one takes; a track without a tier shows its first goal, and one at diamond no goal. The ring around the
  medal is the figure as a share of the next goal, from zero, in the next tier's color; it is full at diamond.
  The streak counts blocked days, so that it equals Activity's longest.  Its Share button, absent without any stored call, opens the dialog with one image of every track's medal, figure
  and tier, made of the page's answer without a request. Check: core tests per track at, under and over a
  threshold, and of the streak over a blocked day; view tests.
- AC11 In the year in review, prompts and lines read "—" once 1 call in 100 lacks the quality fields
  (`lacksPrompts`). In achievements they sum the covered calls; with none covered, the two tracks are absent.
  Check: core and view tests at and over the limit, and without a covered call.
- AC12 `view=year` and `view=share` on `/api/range`, and `/api/achievements`, read the stored data only and
  keep the loopback rules; the last takes no parameter but `tz` (parent AC6). Check: `api` tests.
- AC13 Filters matching nothing, and a period without usage, read as on Tokens in the dialog, without an
  image or its buttons. Clear filters there works from any view of the phone: it opens Tokens without them, since
  only a history tab can write them to the hash. Without any stored call, the year in review and achievements say "No usage yet." Check: a
  test each, that of Clear filters from `#/summary`.
- AC14 `npm run bench` gains the share image, the year and achievements. After a write, the first two take at
  most 15 % longer than Tokens over the same dates, achievements at most as long as Tokens over 28 days, and
  `summary` at most 5 % longer than before. Check: the bench output, before in B88c's commit message, after once,
  in the commit that ends the run.
- AC15 Each item adds its CHANGELOG lines and passes its related tests and the type check. `npm run lint`,
  `npm test` and `npm run build` run after the last item and again after the review fixes, with no new warning;
  the headless run and the screenshots come with the first of those. `package.json` gains no dependency (parent
  AC12). Check: the commands; the diff.

## Design

- **Two design gates.** The share image and the year in review are a kind of screen with a look of its own
  (Spotify Wrapped, GitHub's yearly recaps), which the dashboard lacks. So B88a shows real examples by
  direction and the user picks a direction, before B88b draws options in it.
- **Questions of B88b**: the look of the image and of the year in review, one option per direction at the user's
  request; the look of achievements; the place of both pages (a menu entry, a page of Activity, or an entry of My
  dashboard). Every other point takes the answer given in this plan.
- **The image** is one landscape size, 1200 × 630 at 2×, a common shape for link previews. It
  follows the dashboard's theme. It holds the period and its dates, the picked filters, the tokens (or API $),
  conversations and active days as three large numbers, a bar per day stacked by model with the busiest day
  named, each model family's share, the streak, the top project (AC4) and the dashboard's name (`brand.json`).
  A period over 62 days has a bar per weekly window, as Tokens' chart, and names its busiest week.
- **The year's images**, in tokens, all of one size. Year holds the same as the period's: a bar per day whatever its
  length, from the first stored day when that is after 1 January, its longest streak and the kind of user. Projects
  holds the three largest with a bar each; Hours the kind of user and what earns it above the bar per hour, or the bars
  alone without a kind; Numbers the other figures of the page. Each says "of the tokens", never "of your tokens".
- **The year's figures:** tokens in all and per month, the API value, conversations, prompts, active time, active
  days, the longest streak, the busiest day, the usual hours (a bar per hour of the day), each model family's share,
  the three largest projects, the longest conversation's active time (no title), tool calls, lines changed, the
  cache hit, and the kind of user. The chosen page, Report, keeps them all.
- **Making it** (`dashboard/sharedImages.ts` lists the images; `ShareImage.tsx`, `YearImages.tsx` and
  `AchievementsImage.tsx` draw them in an `ImageFrame`; `shareImageData.ts`, `sharePng.ts`; `core/share.ts` is something
  else, the final weekly % of past weeks). The dialog's preview is the SVG that is exported. A
  detached SVG sees neither the page's CSS variables nor its fonts: the colors are read from the theme and
  written into it, and the bundled Figtree file is inlined. The PNG is made when the dialog opens, so that Copy
  runs within the click, as browsers require.
- **Data.** `share` and `year` join `USAGE_VIEWS`, each with `blockedDays`, as Activity has.
  - The dialog asks for its own answer, of `share` or `year`, through `useRangeData` with its own switch: that hook
    keeps the names and masks what it returns, so the switch can bring them back, and no name reaches a hidden image.
  - `share` joins the views of `totals`, `chartByDay` and `chartByWeek` (the bars; summed by model, the shares), `byProject`, `byBranch`
    (the names of the picked branches) and `days`. Active days
    are counted from the `days` rows, as on Activity, whose whole days differ from the exact range on This week.
  - `year` joins those of `days`, `hours` and `projectList`, and has new queries for its totals (those of
    Tokens and Tools, `activeMs`) and for its days by model, without `chartByDay`'s limit of 62 days. Months are summed from the days in the browser. The longest
    conversation is a figure of a `year` section (`core/year.ts`, with the year's bounds and the kinds of user),
    since a query by conversation answers thousands of rows with their titles.
  - The options of the filters (`branchOptions`, `modelOptions`) leave these two views, which have no filter
    row: listed for every view today, they would be worked out for nothing.
- **Kinds of user**, the first rule that holds: Night owl (25 % of the tokens between 00:00 and 05:00), Early
  bird (25 % between 05:00 and 09:00), Weekender (40 % on Saturday and Sunday), Marathoner (a conversation of 8
  active hours), Explorer (20 projects), One-model fan (80 % on one model family). On the data above: Night owl.
- **Tracks** (`core/achievements.ts`), five tiers from bronze to diamond; the tier in bold is the one reached
  on the data above:

  | Track | Bronze | Silver | Gold | Platinum | Diamond |
  | --- | --- | --- | --- | --- | --- |
  | Tokens | 100M | 1bn | **10bn** | 100bn | 1,000bn |
  | Tokens in a day | 10M | 100M | 500M | **1bn** | 5bn |
  | Longest streak, days | 3 | 7 | **30** | 100 | 365 |
  | Active days | 7 | **30** | 100 | 365 | 1,000 |
  | Nights (a call between 00:00 and 05:00) | 1 | 10 | **50** | 150 | 365 |
  | Conversations | 10 | 100 | **1,000** | 5,000 | 20,000 |
  | Longest conversation, active hours | 1 | 2 | 4 | **8** | 12 |
  | Prompts | 100 | 1,000 | **5,000** | 20,000 | 100,000 |
  | Projects | 3 | 10 | 25 | **50** | 100 |
  | Tool calls | 1,000 | 10,000 | **100,000** | 1M | 10M |
  | Lines added | 1,000 | 10,000 | **100,000** | 1M | 10M |

  One pass over the calls in time order gives each figure and the day it crossed each tier, kept with the
  record index (`index.derived`, its key holding the time zone, as `daysCube`'s). The streak is worked out
  apart, on each request: blocked days come from readings and limit hits, which change without a new call. The
  route loads the summary's input for them (`prepareSummary`). Nothing is stored: no scan change, no new file.
- **Known limit.** B102 applies here as on every history tab: without a stored weekly reset time (the endpoint
  off), the three answers take seconds longer on a large data dir. It stays in the backlog, being a fix of
  `weekWindows.ts` that helps every view.
- **Not included:** a notice when a tier is reached (it would need a stored "seen" state), a
  public link or upload, and a comparison with the previous year, which no stored data has.

## Checklist

- [x] **B88a** Real examples of share images, yearly recaps and achievement pages on the canvas page "Sharing
  references (B88)" (<https://claude.ai/artifact/Fw9e29WbgMikfa9CK5WyfV#page-sharing-refs>; sources in
  `.design/sharing/`), grouped in four directions (Stat card, Poster, Report, Object), each picture with its source link and the traits that make it read that
  way (`claude-design` skill, "References before a look"). The user picks one direction for the image and the
  year in review; achievements follow the dashboard's own look unless the user says otherwise. Check: the
  skill's board checks. Visible after: the canvas only. Needs you: pick a direction (stops the run).
  Picked: Report, as recommended, with all the image's figures kept, a chart of the days in place of the
  calendar, and the year's charts starting at the first stored day. Under Report, Poster and Object, B88b
  updates "The image" and "The year's image" to what its chosen boards hold.
- [x] **B88b** Options for the three questions on a new page "Sharing (B88)", with the figures above, in both
  themes, desktop and phone; four months of data and twelve; the year's image beside the period's; the states of
  AC4, AC7, AC10, AC11 and AC13; the dialog and the sheet, names shown and
  hidden; what the plan leaves to be seen (one image size, no filters on the two pages, "Not included") said in
  the page's note, for the user to confirm or change; colors of the tiers checked with `color-pairs`. Record here the chosen boards, their pictures
  (`.design/sharing/boards/`), the places and the hashes. Depends on: B88a. Check: the skill's board checks.
  Visible after: the canvas only. Needs you: choose the boards, the places, the tracks and the kinds of user
  (stops the run).
  The options are on <https://claude.ai/artifact/Fw9e29WbgMikfa9CK5WyfV#page-sharing> (sources in `.design/sharing/src/`,
  `all.sh` renders them). Chosen: `ShLookA` (Report) for the image and the year in review; `ShAchD` (a medal in a ring
  that shows how close the next tier is) for achievements; `ShPlaceA` (the last two entries of the menu's Usage group,
  and of Browse on the phone), at `#/year` (`?year=2025` for another year) and `#/achievements`; the dialog `ShShare`
  and the states `ShStates`; the tracks, the kinds of user and the fixed answers as written above. The pictures are in
  `.design/sharing/boards/`, `<screen>-<width>-<theme>.png` and `image-<what>-<theme>.png` (`src/frames.cjs` lists them,
  `r.sh boards f.json` makes them). Tier colors, the same in both themes and checked with `color-pairs`: bronze
  `#a8623a`, silver `#98a1af`, gold `#d9a514`, platinum `#2f8f9d`, diamond `#7a5fe0`.
- [x] **B88c** The bench before any change; the `share` view, `blockedDays` for it, and `shareImageData.ts`
  (AC3, AC4, AC12, AC14). Depends on: B88b. Check: `usageQueries`, `ranged`, `api` and data tests. Visible
  after: nothing: no button yet. Needs you: nothing.
  Decided during the run: a preset stepped back or a custom range titles the image with its dates, since "Last 4
  weeks" would be wrong; change it in `shareImageData`.
  Decided during the run: each filter names two picked values and counts the others (`dashboard +2`), and a value
  whose name the dashboard does not know is counted, so that the line fits; change `PICKED_NAMED`.
- [x] **B88d** The image, its export and the dialog; Share on Tokens and in the My dashboard sheet (AC1, AC2,
  AC4 to AC6, AC13). Depends on: B88c. Check: view tests; the headless run; screenshots. Visible after: Share
  works on both. Needs you: nothing.
  Decided during the run: the image's dates and file name stop at today, although the page's range ends with the
  week, so that a shared image claims no day to come; change `shown` in `shareImageData`.
  Decided during the run: Clear filters in the dialog keeps it open on the image without filters, which shows what
  the click did; close it in `onClearFilters` in `App.tsx`.
  Decided during the run: where the dates and picked values do not fit beside the image's title, they take a line under
  it, with projects and branches counted if their names would not fit there either; change `noteOf` in `ShareImage.tsx`.
  Decided during the run: below 1320 px Tokens' Share shows its icon alone, so that the Last 12 months range stays on
  the title's line; change the media query in `shell.css`.
  Changed after the run, at the user's request: the dialog's Hide names switch sits beside its label, where the board
  `ShShare` puts it at the far right.
- [x] **B88e** The `year` view and section, the year's bounds and the kinds of user (AC7, AC8, AC11, AC12, AC14). Depends
  on: B88c. Check: core and `api` tests. Visible after: nothing: no page yet. Needs you: nothing.
- [x] **B88f** The year in review at its chosen place, with its Share button (AC1, AC7, AC9, AC11, AC13).
  Depends on: B88d, B88e. Check: view, `tabs` and `anonymize` tests; screenshots. Visible after: the year in
  review. Needs you: nothing.
  Decided during the run: the year's charts have no readout on hover or tap, the board drawing a report to read;
  add them to `Days` and the hours in `Year.tsx`.
- [x] **B88g** `core/achievements.ts` and `GET /api/achievements`, with its place in the `AGENTS.md` line that
  lists the stored-data routes (AC10 to AC12, AC14). Depends on: B88c (the bench before any change).
  Check: core and `api` tests. Visible after: nothing: no page yet. Needs you: nothing.
- [x] **B88h** Achievements at its chosen place (AC1, AC10, AC13). Depends on: B88g. Check: view and `tabs`
  tests; screenshots. Visible after: achievements. Needs you: nothing.
  Decided during the run: a tier reached before this year reads with its day and year ("3 Mar 2027"), where the
  board shows the month alone, since AC10 asks for the day; change `trackRow`.
- [x] **B88i** README: the three features, a picture of a share image, and in "Privacy" that the image is made
  in the browser, sent nowhere, and hides names with its own switch. `AGENTS.md`, edited in place since it is at its 200 lines:
  the new files, and the image's own switch on the Hide names line. On "finish": B88 out of the backlog and the roadmap, this plan and the parent deleted, B88 being its last
  step. Depends on: B88f, B88h. Check: the diff; `npm run lint`, `npm test`, `npm run build`. Visible
  after: the README. Needs you: look at the three on your data, and paste an image in a chat you use (at the
  end).
- [x] **B88j** More to share, asked by the user after the build: "it feels weird to see many things but be able to
  share only the top part. You can't share the top three projects, the hours, the details at the bottom and not the
  achievements." Options on <https://claude.ai/artifact/Fw9e29WbgMikfa9CK5WyfV#page-sharing-more> (sources in
  `.design/sharing/src/`: `boards-more.cjs` and `index-more.cjs`): the new images (Projects, Hours, Numbers,
  Achievements) and three questions: how one is picked, a set or one tall image, where the achievements are shared.
  Chosen, as recommended: small pictures under the preview, swiped on a phone (`SmPickA`); a set of separate images;
  achievements shared from their own page (`SmMedalA`). Visible after: the canvas only.
- [x] **B88k** The images of `SmImages` and the year's dialog of `SmPickA` (AC1, AC4 to AC6, AC9). Depends on: B88j.
  Check: data and view tests; screenshots beside the boards; the saved files; swipes in a headless phone. Visible
  after: Share on the year in review offers four images. Needs you: nothing.
  Decided during the run: with names hidden, Projects numbers them by rank, as the board draws them, where the page
  says Project 5 or Project 11; change `yearImagesData`.
  Decided during the run: the year's dialog moves up on a window lower than 808 px, to fit 1280 × 720 as drawn; the
  others stay where every dialog opens; change `.share-set` in `share.css`. Hide names and the buttons share one row
  in every Share dialog, Tokens' too, as `SmDialog` draws it.
- [x] **B88l** Share on Achievements, as `SmMedalA` (AC1, AC5, AC10). Depends on: B88k. Check: view tests; screenshots.
  Visible after: the button and its image. Needs you: look at the new images on your data.
