# Card

Cards group one topic; pages are a column of cards and grids of cards.

- Header: `card-title` + optional `small` description + actions on the right. Body padding `space-5`.
- Tables sit edge to edge in a card (no body padding).
- Stat card: label (`caption`), value (`stat-value`), one muted sub line, optional meter. Grids use `repeat(auto-fit, minmax(200px, 1fr))` with `space-4` gaps.
- Elevation is border + `shadow-xs`; no left-border accents, no gradients.
