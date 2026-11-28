# Kcooks Supabase progress

## Objective

Manage the existing GitHub Pages recipe collection from the website using Supabase. Preserve public browsing, the current visual design, existing URLs and the original JSON and images.

## Architecture

- Keep the framework-free GitHub Pages frontend. Enable Supabase only after migration verification. In Supabase mode a failed request shows a retry state.
- Keep recipe properties in a JSONB document. Give each row an internal key and preserve the original public IDs, original names used in links and collection order.
- Read active recipes with bounded, ordered queries. Use Supabase Auth and a database allowlist for administrator access. Save through version-checked database operations, with transactional revision history and soft deletion.
- Continue using the GitHub image paths. Store new compressed images in Supabase Storage and keep older images available for revisions and duplicates.

## Repository analysis and plan

- Base is GitHub `v20h/Cooking` main at `cd245a7`. The original checkout at `D:\Coding\Cooking` retains its two uncommitted changes. The copied edits are also in a local stash.
- `index.html`, `script.js` and `style.css` provide search, combined filters, categories, random selection and nine-card pagination. `detail.html`, `detail.js` and `common.js` provide named and ID-only detail links, checkable ingredients, screen wake lock and shared dark mode. The GitHub version has no portion calculator, so add one using the original ingredient strings.
- `rezepte.json` is 869,969 bytes with 515 recipes and a blank-ID authoring template. IDs 25, 53 and 365 each identify two distinct recipes. Existing links use ID and name for disambiguation and ID-only links show the first match. Preserve all 515; report the template, which the current site excludes.
- The ingredient list is an ordered array of strings, usually `Name: MengeEinheit`. Existing data includes empty ingredient lists, blank instructions, optional fields and legacy spellings or value types. Preserve them in migration and validate new recipe input separately. All existing local image paths resolve.
- Implement database and permissions, migration and verification, public reads and auth, editor and creation, storage and duplication, recovery and import/export. Finish with local tests and a hosted acceptance checklist.

## Completed phases

1. Audited the production base and documented the integration.
2. Added the recipe schema, administrator allowlist, row-level permissions, version-checked writes and revision triggers. Added a local PostgreSQL contract test.

3. Implemented the dry-run, repeat-safe migration and exact readback verification. The three shared IDs use independent row keys and preserve their names and ordering.

4. Connected public browsing to paginated catalogue queries and single-recipe reads. Preserved ID-only and named legacy URLs and added cross-tab and foreground refresh.

5. Added sign-in, sign-out, Supabase session persistence and an administrator permission check on both pages.

6. Added mobile quick editing, ingredient rows, display-only portion scaling and field-level reconciliation for concurrent changes. Original ingredient strings round-trip unchanged.

7. Extended the editor to all known fields, optional values and unknown JSON fields. Added new recipe creation with UUIDs and immediate catalogue refresh.

8. Added private image storage, safe signed reads, image selection, compression, replacement and guarded cleanup. Current, trashed and historical images are protected from deletion.

9. Added duplication from the original recipe into the creation editor, sharing image references and preserving all fields except the generated ID.

10. Added revision viewing and restoration, confirmed soft deletion and a recoverable trash. Trashed recipes are excluded from public reads and signed media access.

11. Added JSON preview for one or many recipes, invalid-record feedback, duplicate detection, confirmed merge, new IDs on demand and complete active export.

## Test results and setup

Schema inventory, duplicate analysis, and existing image-path checks completed against latest GitHub main. Local PostgreSQL tests passed for the original collection, visitor and administrator permissions, stale saves, revision author and recovery. The migration dry-run found 515 eligible recipes and no malformed rows. Mock REST tests passed for pagination, reseeding and refusing changed data. Chromium passed the public workflows on the legacy source. Chromium with a mocked Supabase HTTP service passed paginated reads, both account roles, session persistence, logout and network-error retry. Ingredient unit tests and the mobile editing browser test passed, including save failure, draft preservation and concurrent edits. Chromium passed full editing, creation, field preservation and new-recipe discovery against mocked HTTP. PostgreSQL storage-policy tests and Chromium compression, replacement, retry and signed-read checks passed locally. The Chromium duplication check confirmed that the original row is unchanged. Chromium revision and trash tests passed, including public visibility in a separate browser session. Transfer unit and browser checks passed for original-format JSON, duplicate decisions, merged fields and complete active export. Hosted setup and end-to-end verification are pending because no Supabase project is configured.

## Next step

Finish Supabase and GitHub Pages setup documentation, hosted acceptance tools and the final audit.
