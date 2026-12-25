# Library Components

Presentation components and labels for the asset library page.

See [the canvas components](canvas/README.md) for the current asset grid, filters, keyboard navigation and details panel. [The interaction specification](../../../../docs/design/INTERACTIONS.md#workspace) describes selection, loading, empty states and focus restoration.

`ActiveLibraryControls.tsx` owns the path-free create/open/close/reopen, picker and desktop drop imports. `useTrash.tsx` keeps revision-bound undo for single and bulk moves.
Quick Look stays inside the workspace. Description and prompt drafts use the workspace draft service.

## Entry Files

- [LibraryCanvas](canvas/LibraryCanvas.tsx) renders the current collection and selection.
- [LibraryDetails](canvas/LibraryDetails.tsx) presents asset details.
- [ActiveLibraryControls](ActiveLibraryControls.tsx) manages opening, closing and creating libraries.
- [BulkActionModal](BulkActionModal.tsx) reviews bulk actions.

## Tests

```bash
npm run typecheck
npm run build
npm run test-asset-library-keyboard
npm run test-asset-store-loading
npm run test-active-library-electron-e2e
```

## Change Log

| Version | Time | Change |
| --- | --- | --- |
| v1.0.3 | 2026-07-30 | Routed local text discovery through the shared lexical-only Asset Discovery Module and added bounded match evidence to grid cards. |
| v1.0.2 | 2026-06-04 | Documented shared Asset Display projection ownership for library grid cards. |
| v1.0.1 | 2026-06-04 | Documented shared Library tag sidebar and filter-chip projection ownership. |
| v1.0.0 | 2026-05-31 | Added compact README and extracted library tag group labels. |
