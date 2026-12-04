# Landing

Public marketing surface for Clarity Invoice, shown when there is no session.

## Files

- `LandingPage.tsx` — the full one-page statement: nav, hero, invoice specimen, features,
  payment terms, plan, closing CTA and footer.
- `InvoiceSpecimen.tsx` — the working sample invoice; “Mark as paid” toggles the stamp.
- `landing.css` — scoped `.clarity-site` styles, type, responsive rules and reduced-motion guard.

## Notes

- The landing is intentionally light (paper/ink) while the app shell stays dark.
- Auth is opened from here; `App.tsx` owns the `authMode` switch.
- No dead links: nav only points to sections that exist.
