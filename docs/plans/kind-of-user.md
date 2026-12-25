# B104 Kind of user

## Goal

Everyone's year in review names a kind of user, picked by what stands out most and shown with
up to two more traits, a drawing that proves each, and an image of its own to share.

## Request

> A friend doesn't have any "kind of user" at the end of his year in review, in which case can it happen ?

> Ok so we should make the whole thing better. First everyone should get a kind, that's mandatory, otherwise ppl feel left out. But more generally, how can we enhance this kind of user feature ?

> Agree with all, let's go

(Agreed: the strongest trait instead of the first match, new kinds about how people work, a main
kind with up to two more traits, a better place with its own image, the playful names.)

> I like everything. But I think if we use C, then we still need a title somewhere to say "Kind of user" or "Your profile". So let's go

(Agreed: option C on the page and in the image, after the three numbers, the playful lines.)

## Source data

Measured on two real histories of about three months, whole and cut into two-week slices.

- **Scripts make conversations.** In one history 4,149 of 4,686 conversations come from an
  entrypoint starting with `sdk` (`sdk-cli`, `sdk-ts`), in the other 628 of 2,376 (`sdk-py`,
  `sdk-cli`). With them, a usual day of the first history has 41 conversations; without them, 8.
  One call in the two histories has no `entrypoint`.
- **Most projects are tiny.** One history has 68 projects, 15 of them above 1 % of the tokens.
- **A high effort level is common**: 88 % of the main conversation's tokens in one history, 34 % in
  the other, so it says little. Thinking is 44 % and 35 % of the output, and up to 56 % in a slice.
  Every call that wrote output has the `thinking` field.
- `subagentTokens` is a measure of `usageQuery.ts`; thinking is not one yet.
- **The rule below was tried on both**: one history gets five kinds over the year, the other one;
  the 13 slices give 10 of the 11 kinds with a rule (never Early bird), and no slice is without one.

## Acceptance criteria

- **AC1** A year with at least one token has a main kind. A year without a call keeps its empty page.
- **AC2** Each kind has a figure, a start and an end (table below). A kind holds when its figure
  reaches its start. Its strength is `(figure − start) / (end − start)`, and may pass 1.
- **AC3** The main kind is the strongest that holds, then up to two more in order of strength. A tie
  goes to the earlier row of the table.
- **AC4** When none holds, the main kind is All-rounder, followed by up to two kinds whose figure is at
  least 75 % of their start, nearest first, written "Almost juggler".
- **AC5** Juggler leaves out the conversations whose entrypoint starts with `sdk`; a call without an
  entrypoint counts. Its days are local days with at least one such conversation.
- **AC6** The section "Kind of user" stands between the three numbers and Every day, as board
  `KdC.dc.html` draws it: the title, icon, name, line, figure and drawing, then the other traits
  with a smaller drawing. With one kind alone there is no second row. Checked against the board's
  pictures, light and dark, desktop and phone.
- **AC7** Each kind's drawing is the one of `KdKinds.dc.html`, from the figures of the year shown. A
  label that would not fit under its part of a strip is left out.
- **AC8** The Hours section and the Hours image hold their chart alone, every hour in the solid
  series color: none is singled out.
- **AC9** The share dialog offers five images: Year, Kind of user, Projects, Hours, Numbers. The new
  one follows `KdImage.dc.html` (option `proof`) in every case it draws: three kinds, All-rounder with
  two, one kind alone, and All-rounder alone, which is the name and its line. It says "of the tokens"
  where the page says "of your tokens". Its file is `claude-kind-<from>-<to>.png`.
- **AC10** The five small pictures fit the dialog in one row, and the phone's strip swipes through
  them, as with four.
- **AC11** The Year image keeps its "Kind of user" line, with the main kind.
- **AC12** Nothing of the feature shows a project's name, so Hide names changes nothing in it.

## Design

Boards: page "Kind of user" of the canvas (<https://claude.ai/artifact/Fw9e29WbgMikfa9CK5WyfV#page-kind>).
`KdC`, `KdKinds`, `KdPart` and `KdImage` with option `proof` are chosen; `KdA` and `KdB` are rejected.

| Kind | Figure | Start | End | Line |
| --- | --- | --- | --- | --- |
| Night owl | % of tokens, 00:00–05:00 | 25 | 50 | The best ideas come after midnight. |
| Early bird | % of tokens, 05:00–09:00 | 25 | 50 | Done before the first meeting. |
| Nine-to-fiver | % of tokens, Monday to Friday, 09:00–18:00 | 45 | 85 | Laptop closed, day done. |
| Weekender | % of tokens, Saturday and Sunday | 40 | 80 | Monday to Friday is just the warm-up. |
| Homebody | % of tokens on the largest project | 60 | 130 | There is no place like the main project. |
| Explorer | projects above 1 % of the tokens | 10 | 30 | There is always room for one more project. |
| Juggler | median conversations of an active day | 10 | 40 | Never just one conversation at a time. |
| Marathoner | hours of the longest conversation | 8 | 24 | One more prompt, for hours. |
| Conductor | % of tokens spent by subagents | 40 | 90 | Why play when you can conduct? |
| Deep thinker | % of the output that is thinking | 50 | 80 | Never in a hurry to answer. |
| One-model fan | % of tokens on one named family | 80 | 130 | Why change a winning model? |
| All-rounder | none holds | | | A bit of everything, at any hour. |

- The end is where a habit is about as strong as it gets. Homebody and One-model fan end above 100
  on purpose: someone with a single project or model reaches 100 % without a habit, and would
  otherwise always get those two.
- `core/year.ts`: `userKind` becomes `userKinds(figures)`, returning `{ id, value, almost? }[]`, main
  kind first. `YearSummary.kind` becomes `kinds`. `/api/range?view=year` is internal to the
  dashboard, so the change needs no compatibility.
- `usageQuery.ts` gains the measure `thinking`; `yearTotals` asks it and `subagentTokens`. The
  conversations per day are counted in `buildYear`, over the range's slice of the index.
- `dashboard/yearData.ts` turns each kind into its name, icon, line, the words of its figure and its
  drawing, one description (bars, strip or blocks, as shares of a box) that both the page (HTML) and
  the image (SVG) draw. Icons are the board's Lucide ones.
- Edge cases: a family `other` never makes a One-model fan; an output of 0 makes no Deep thinker;
  blocks are capped at 40, the figure stays exact.

## Checklist

- [x] **B104.1** Core: the figures, `userKinds`, the `thinking` measure, `yearTotals`, `YearSummary.kinds`,
  with tests at each start and just under it, for the order, ties, All-rounder with 0, 1 and 2 near
  kinds, and scripted conversations. The page and images read `kinds[0]` meanwhile.
- [x] **B104.2** Page: the section and the twelve drawings, and the Hours section without its kind
  (`Year.tsx`, `Year.css`, `yearData.ts`).
  Decided during the run: an "Almost" figure is written as the rest of the page writes it, so a
  44.6 % share reads 45 %, its kind's start, which the page never shows. The alternative, rounding
  it down to 44 %, contradicts the same figure elsewhere on the page. To change: `figureOf` in
  `yearData.ts`.
- [x] **B104.3** Image: the "Kind of user" image, the Hours image alone, five images in the dialog and
  in the phone's strip (`YearImages.tsx`, `sharedImages.ts`, `SharedImageView.tsx`, `share.css`).
- [x] **B104.4** Docs: `README.md` (five images), `CHANGELOG.md`, `AGENTS.md` if a convention changes,
  `docs/decisions.md` (kinds ranked by strength, scripts left out of Juggler; "four images" in the
  share image entry), the backlog entry deleted.

Visible after: Year in review shows a "Kind of user" section for everyone, and Share has a fifth image.

Needs you: look at your own year page and its new image (at the end)
