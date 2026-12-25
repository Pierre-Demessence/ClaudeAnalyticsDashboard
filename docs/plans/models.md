# B105 Models page

## Goal

A Models page in Usage says what each model is used for: your prompts, the subagents it runs, its
tokens and its cost, its versions, and how much of your limit an hour on one costs against another.

Started at: e0d132c

## Request

> 2% of Haiku but it's based on tokens amount. [...] maybe in term of "Amount launched" or "Time used
> in session" or idk it's more. [...] would it be worth to show somewhere

> knowing which % of the models are actually the prompt might be nice no ? And maybe same for
> subagents ? Do you think in the end we might need a new view, something like "Models" that give a
> breakdown of how we use the models ? We could even fit the version in there. And maybe the model
> ratios inside calibration (and if I'm not mistaken it's NOT calibration) could go there ?

> I prefer C for desktop. But A for phones. For C I think we should reorder them tho. Maybe Opus,
> Sonnet, Haiku, Fable ?

> Yes but remove "each model with the subagents it launched".

## Source data

Read on one real history: 225,637 calls since 28 September 2026.

- **A prompt or a subagent runs on one model.** Of 5,614 prompts, one had calls of two families; of
  6,497 subagents, none. The first call in the range decides, and shares add up to 100 %.
- **Subagents**: 131,790 calls, all with `agentId` and `agentType`. No `agentId` spans two sessions.
- **Prompts** (`userPrompt`, `quality.ts`): 19,402 main calls are `auto` and 286 have no `promptId`.
  `lacksPrompts` says when too many calls were read before prompts were kept.
- **Model ids** carry a date at times (`claude-haiku-4-5-20251001`); `modelLabel` gives the version.
- **Model ratios count differently** (`activeByFamily`): a subagent's cost and time go to the model
  leading its conversation. From 2 to 25 December, subagents are 31 % of what they count as Opus, and
  Haiku, which rarely leads, is absent. Counted per call, 1 h of Opus is 1.7 h of Sonnet, not 1.5 h.

## Acceptance criteria

- **AC1** Models follows Projects in the Usage menu and in Browse, at `#/models`, with the shared usage
  range. Its Browse value is the family with the most tokens over 4 weeks and its share ("Sonnet 73%").
- **AC2** At 1440 and 1280 px, one card per family used in the range shows the share of its calls made
  by the main agent and by subagents, then the count and share of your prompts, subagents, tokens and
  API cost. No label is cut at 1280 px. With one family, its card takes half the row.
- **AC3** On a phone, one table holds the four shares per family, and the main agent and subagents bars
  sit under it.
- **AC4** Families are always in the order Opus, Sonnet, Haiku, Fable, then Other; versions follow it,
  the newest first within a family. The largest share of each column is bold.
- **AC5** A prompt counts for the family and version of its first call in the range, a subagent for
  those of its own. Each column adds up to 100 % before rounding. A share above 0 and under 1 % reads
  "<1%".
- **AC6** When `lacksPrompts` holds, prompts show a dash, not a share. Without a subagent in the range,
  their shares show a dash, "Subagents launched, by type" is not drawn and Versions takes the full row.
- **AC7** Versions lists each version with its first and last day in the range, and the four shares.
- **AC8** "Subagents launched, by type" lists the six largest types, then "N more types", each bar split
  by family. Its total is the sum of the families' subagents.
- **AC9** Model ratios leaves Calibration for this page, and follows the range and filters. It has no
  subtitle: its info tip alone says that subagents are included. On "Last 4 weeks" without a filter it
  equals `modelRatios` over the same span. Too little use shows the card's existing note.
- **AC10** The page has the Project and Branch filters, no Model filter and no unit switch. A model or
  unit picked on another tab changes nothing here and is still set when going back.
- **AC11** Loading, an error, an empty range and filters matching nothing look as on Projects.
- **AC12** Tokens' "By model" card has an "All models" link, as "By project" has, keeping the range and
  filters.
- **AC13** Page and board side by side show no difference: 1440 light, 1280 dark, phone light and dark.

## Design

Board: `MoChosen`, page "Models" of the canvas
(<https://claude.ai/artifact/Fw9e29WbgMikfa9CK5WyfV#page-models>). `MoB` is rejected; `MoA` counts for
the phone only, `MoC` for the desktop only.

- **Core**: `core/modelUse.ts`, one pass over `callsIn`: per model id the calls, subagent calls, prompts,
  subagents, tokens, cost, first and last call and `uncovered`; subagents per type and family; the
  ratios. It is a section of its own (`ranged.models`, for `view=models`), not named queries: "the first
  call decides" is no measure of `runQuery`, whose `prompts` counts a turn in the row of each of its
  models. The dashboard folds versions into families.
- **Ratios**: `modelRatios` runs on the filtered calls of the range. `Summary.modelRatios` is removed:
  only Calibration reads it. The rule for subagents stays (`docs/decisions.md`, "Pace per active hour").
- **View**: `models` joins `FILTER_VIEWS` and `PROJECT_FILTER_VIEWS`, without the model options. The
  request leaves the model filter out, and `filterKinds` drops Model for this tab. A model filter alone
  never leads to "No usage matches these filters."
- **Dashboard**: `ModelsView.tsx` (`Models.tsx` would collide with `models.ts` on Windows), `modelsData.ts`, `models.css`, icon `Bot`. The cards use their own even
  grid, since `CardGrid` has no quarter span. Main agent in the family's color, subagents in a soft tone
  of it, in both themes; every bar has its figures in text beside it.
- **Info tip of the ratios**: "An hour on the row's model, its subagents included, uses as much of your
  limit as this many hours on the column's." The line on the range stays.
- **Names**: subagent types are not masked by Hide names, as on Insights; the filter options are.
- **Speed**: "All time" on the real data answers no slower than Insights on the same range.

## Checklist

- [x] **B105.1** Core and API: `modelUse.ts`, `ranged.models`, `view=models`, with tests for AC5, AC8 and
  AC9, a turn on two models, a type on two families, a filter, and a range that cuts a prompt.
- [x] **B105.2** Page: the tab, icon, filters, Browse value, desktop cards, phone table, Versions and
  types, with component tests for one family, no subagent, unknown prompts and a model picked elsewhere.
- [x] **B105.3** Moves: Model ratios from Calibration with its new texts, `Summary.modelRatios` removed,
  "All models" on Tokens.
- [x] **B105.4** Docs: `README.md` (fourteen views, a line on Models, the Calibration picture and its
  text), `CHANGELOG.md`, `AGENTS.md` (`modelUse.ts`, the view that takes no model filter), B9 cut to the
  Calibration tab. Then the pictures of AC13.

Visible after: a Models page in the menu, and Calibration without Model ratios.

Needs you: look at your own Models page on a desktop and on a phone (at the end)
