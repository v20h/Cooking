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
- `rezepte.json` is 869,969 bytes with 515 recipes and a blank-ID authoring template. IDs 25, 53 and 365 each identify two distinct recipes. Existing links use ID and name for disambiguation and ID-only links show the first match. Preserve all 515 recipes and report the authoring template, which the current site excludes.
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
12. Added the hosted access check, loopback preview server, setup and recovery guide, and the manually dispatched GitHub Pages workflow. Production packaging requires enabled public Supabase configuration and excludes the legacy JSON backup.

## Relevant files

- Public pages and styling are in `index.html`, `detail.html`, `script.js`, `detail.js`, `common.js` and `style.css`.
- Supabase configuration and access are in `supabase-config.js`, `recipe-store.js`, `recipe-data.js` and `account.js`.
- Editing and administration are in `recipe-editor.js`, `ingredients.js`, `recipe-images.js`, `recipe-management.js` and `recipe-transfer.js`.
- Tables, RLS, database functions and Storage are in the three files under `supabase/migrations/`. Local secret variable names and ignore rules are in `.env.example` and `.gitignore`.
- Migration, readback verification, local preview, hosted access checks and Pages packaging are under `scripts/`. The tests in the same folder cover data, PostgreSQL and Chromium.
- `SUPABASE_SETUP.md` covers account and project setup, migration, permissions, device acceptance, deployment and disaster recovery. `.github/workflows/deploy-pages.yml` publishes a static artifact on manual dispatch from `main`.

## Verification

- The dry-run audited 515 recipes, one authoring template and three shared IDs. The PostgreSQL test inserted all 515 planned rows and compared their recipe documents, original names and ordering exactly.
- Seven Node unit tests passed for ingredient round-trips and calculations, safe assets, migration pagination and overwrite protection, and import structure and conflicts.
- The PostgreSQL contract passed for anonymous, non-administrator and administrator roles, protected writes and reads, stale updates, revisions, trash and Storage policies. It uses local Supabase schema stand-ins.
- Chromium passed real static-source browsing and configured-mode tests with the pinned SDK and mocked Supabase HTTP. Coverage includes account persistence, mobile editing, draft protection, conflict handling, creation, images, duplication, recovery, import/export and visibility across separate browser sessions.
- Local Pages packaging rejected the disabled configuration and excluded the original JSON, SQL, tools and private files from the production artifact. `rezepte.json` and existing images are byte-for-byte unchanged from GitHub main.

## Hosted setup

- The free Kcooks project is active in Central EU (Frankfurt). Applied all three migrations using the dashboard. Confirmed the private `recipe-media` bucket and its three policies.
- Imported 515 recipes in one transaction using the migration plan derived from the unchanged JSON. Both PostgreSQL and an independent public API readback verified every recipe property, original ID and collection order.
- Disabled public registrations and anonymous sign-ins. Kept email sign-in enabled. Hosted PostgreSQL denied writes and restricted reads for the authenticated non-administrator role. Direct anonymous API checks confirmed active catalogue access and denied direct writes, administrator operations and revision reads.
- Enabled the project URL and publishable key on the feature branch after verifying the migration.
- Granted the owner's confirmed application login editing access. Verified that exactly one administrator is allowlisted. Hosted SQL checks passed for that administrator's creation, ingredient updates, conflict detection, revision attribution, soft deletion, public visibility and recovery. The test transaction was rolled back and the active collection remains at 515.
- In the browser preview, verified hosted sign-in, photo compression and upload, recipe creation, display-only portion scaling, a saved ingredient edit across reload, the original version in history, a narrow phone-width layout, and photo access after signing out. The configured production package passed inspection locally.
- With the owner's authorization, moved **Kcooks Funktionstest – Karottensuppe** to the recoverable trash. Verified its retained row as an administrator and confirmed that it is hidden from the public API. An exact public readback matched all 515 original recipes after cleanup.
- Release preflight confirmed the existing production site at `https://v20h.github.io/Cooking/` uses the branch-based Pages source from `main` at the repository root. The cutover guide now switches the source before merge. The Node, PostgreSQL and Chromium suites passed with the checked-in Supabase configuration enabled and browser tests isolated from the hosted service.
- Pushed the feature branch and opened [pull request #1](https://github.com/v20h/Cooking/pull/1) for review.
- The signed-in non-administrator HTTP check passed. Only the isolated Auth test session had its editing access paused. It could browse recipes, received no trash or revision rows, and was denied direct inserts and the save and trash operations. Verified the original database function, owner and grants against the pre-test fingerprint, confirmed the session regained editing access, and signed it out.

## Production deployment

- Reran the Node, PostgreSQL, Chromium and production packaging checks. An exact public API readback still matched all 515 recipes.
- Switched GitHub Pages to GitHub Actions with HTTPS enforced, merged pull request #1 at `9d5d5ecb15bd45e87c930ee601d27d357f6555c6`, and published it with [deployment run 46179950482](https://github.com/v20h/Cooking/actions/runs/46179950482).
- The [live site](https://v20h.github.io/Cooking/) loaded all 515 recipes. Search, the sign-in form, a named legacy link for shared ID 25, and its existing photo worked. The catalogue and detail layouts fit a phone-width browser viewport. The public HTML and Supabase configuration matched the release, and the legacy JSON backup returned HTTP 404.

## Remaining work and limitations

- Phone-width rendering was verified in the browser. A physical phone test has not been performed.
- Active recipes reload on entry and when returning to the page. Open tabs in the same browser also receive change notifications. The site does not use cross-device push notifications.
- Supabase-hosted images use five-minute signed URLs. Historical GitHub files and images were already public and remain in Git. An interrupted browser upload can leave an unused object if cleanup cannot run. The setup guide describes the reference audit and recovery procedure.
- Existing sparsely populated recipes and atypical legacy field values were kept as supplied. Those records can be edited in place or explicitly imported.

## Future deployments

Keep GitHub Pages set to GitHub Actions. After merging a verified release to `main`, dispatch the Pages workflow and check the published site. [SUPABASE_SETUP.md](SUPABASE_SETUP.md) records project setup, migration, deployment and recovery.
