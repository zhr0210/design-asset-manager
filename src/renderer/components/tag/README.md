# Tag Components

Tag display, input and selection share search, labels and colors from the [asset tagging workflow](../../../shared/workflows/asset-tagging.workflow.ts).

## Entry Files

- `TagChip.tsx`: tag display chip.
- `TagInput.tsx`: tag input.
- `TagSelector.tsx`: tag selection.
- [TagManagerPage](../../routes/TagManagerPage.tsx) manages labels, aliases and parent tags.

## Tests

```bash
npm run typecheck
npm run build
```

## Change Log

| Version | Time | Change |
| --- | --- | --- |
| v1.0.6 | 2026-06-05 | Moved TagEditDialog and TagChip local color/type configuration and mappings into shared workflow constants. |
| v1.0.5 | 2026-06-05 | Documented shared smart-tagging panel state, category option, and model toggle ownership. |
| v1.0.4 | 2026-06-04 | Documented shared tag picker/input projection ownership for tag selection and merge dialogs. |
| v1.0.3 | 2026-06-04 | Documented shared suggestion review item ownership for AI smart-tagging. |
| v1.0.2 | 2026-06-04 | Added shared task submission projection guidance for AI smart-tagging. |
| v1.0.1 | 2026-06-04 | Documented shared workflow ownership for AI suggestion routing and pending suggestion projection. |
| v1.0.0 | 2026-05-31 | Rewrote README as compact tag component map with change log. |
