# Roadmap

Order of the milestones. A milestone that needs design gets its own plan in
`docs/plans/`, and is deleted from here when done. The items themselves live in
`docs/backlog.md`.

## Next

- **B26**: check the weekly forecast band against the % a day before the reset.
- **B27**: forecast accuracy, stage 3 (`docs/plans/forecast-accuracy.md`); comes
  after B26, whose target its gate scores against.
- **B11**: the calibration's uncertainty in the weekly forecast band; comes after
  B26, which gives the band its score.
- **B24**: backtest the week's own % per dollar against the pooled one.
- **B74**: fit the limit per token kind.
- **B25**: check the uncapped-demand estimate on the Max weeks.
- **B36**: compare the demand of Pro and Max weeks; comes after B25, whose
  estimate it uses for capped weeks.
