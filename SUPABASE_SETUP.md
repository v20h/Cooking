# Set up Kcooks with Supabase

Use these steps from the `feature/supabase-recipe-management` checkout. The production branch and GitHub Pages settings can stay as they are until the hosted checks pass.

## 1. Create the free project

1. Open the [Supabase Dashboard](https://supabase.com/dashboard) and create a free account or sign in.
2. Create or select a **Free** organization. Click **New project**, name it **Kcooks**, and save the generated database password in a password manager.
3. For a household in Germany, choose **Central EU (Frankfurt)**. Select the specific Frankfurt region if you want an explicit EU location. Wait for the project to finish provisioning. [Available regions](https://supabase.com/docs/guides/platform/regions)
4. Open **Connect** and copy the **Project URL**, typically `https://<project-ref>.supabase.co`. Under **Settings → API Keys**, copy the **publishable** key beginning with `sb_publishable_`. These two values go into `supabase-config.js` after migration verification.
5. In **Settings → API Keys**, obtain a private **secret** key beginning with `sb_secret_` for the one-time migration. Keep it in a private environment file outside the checkout. The database password and secret key grant privileged access and belong in your password manager or local environment. [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys)

## 2. Apply the database and Storage migrations

Open **SQL Editor → New query** in the project. Open each file below in a text editor, paste the entire file into its own query, and click **Run** in this order.

1. [20261128000100_recipes.sql](supabase/migrations/20261128000100_recipes.sql) creates recipes, revisions and the administrator allowlist, enables Row Level Security and installs versioned writes.
2. [20261128000200_catalogue.sql](supabase/migrations/20261128000200_catalogue.sql) creates an active-only listing view that inherits recipe permissions.
3. [20261128000300_recipe_storage.sql](supabase/migrations/20261128000300_recipe_storage.sql) creates the private `recipe-media` bucket, enables access to images used by active recipes, limits uploads to administrators, and protects images referenced by recipes and revisions.

In **Table Editor**, confirm the `recipes`, `recipe_revisions` and `recipe_admins` tables are present. In **Storage**, open `recipe-media` and verify it is private, with a 2 MiB limit and WebP/JPEG uploads. Under the Storage policies view, confirm `kcooks_media_read`, `kcooks_media_upload` and `kcooks_media_discard` are present. Public pages obtain short-lived URLs for active recipe images. An already issued URL can work for up to five minutes after a recipe is removed. [RLS](https://supabase.com/docs/guides/database/postgres/row-level-security) · [Storage access policies](https://supabase.com/docs/guides/storage/security/access-control)

## 3. Configure authentication and authorize yourself

1. In **Authentication**, keep the **Email** provider enabled for password sign-in. Under the sign-up configuration, switch off **Allow new users to sign up** and **Allow anonymous sign-ins**. This leaves public browsing available without an account.
2. Go to **Authentication → Users → Add user → Create new user**. Enter your email and a strong, unique password. Auto-confirm the email when creating your own verified account. Copy the user UUID shown in the Users list.
3. In **SQL Editor**, run this statement with your UUID in place of the placeholder.

   ```sql
   insert into public.recipe_admins (user_id)
   values ('PASTE-YOUR-USER-UUID')
   on conflict (user_id) do nothing;
   ```

4. For another administrator, create their confirmed account and repeat the allowlist step with their own UUID. Have each administrator use a separate account so the revision history records the correct user. To revoke access, remove their row from `recipe_admins` in SQL Editor. An Auth account only gains write permissions after allowlisting. [Auth configuration](https://supabase.com/docs/guides/auth/general-configuration) · [Auth users](https://supabase.com/docs/guides/auth/users)

## 4. Migrate and verify the original recipes

Install a current Node.js 22 LTS or later and open PowerShell in the repository. The first command validates the JSON locally without contacting Supabase.

```powershell
node scripts/migrate-recipes.mjs --dry-run
Copy-Item .env.example "$env:TEMP/kcooks-migration.env"
notepad "$env:TEMP/kcooks-migration.env"
```

Replace the example values in the private file with your Project URL and secret key. Save the file and close Notepad, then run both commands before making any test edits.

```powershell
node --env-file="$env:TEMP/kcooks-migration.env" scripts/migrate-recipes.mjs --apply
node --env-file="$env:TEMP/kcooks-migration.env" scripts/migrate-recipes.mjs --verify
```

Expect **515 matches**. The blank authoring template stays in the original file. IDs **25**, **53** and **365** each have two different recipes. The migration reports both titles and preserves both rows, the original IDs and the order. A second `--apply` on the verified baseline submits zero rows. The script stops on edits, deletions, unexpected extra rows or a mismatched source. Use the verification command as a cutover check before editing. Confirm **515** active rows in SQL Editor as well.

```sql
select count(*) as active_recipes from public.recipes where deleted_at is null;
```

## 5. Test the hosted backend from your checkout

1. Edit `supabase-config.js`. Set `enabled: true`, paste the Project URL into `url` and paste the **publishable** key into `publishableKey`. This is the only connection configuration served to the browser.
2. Start a preview server bound to your own computer.

   ```powershell
   node scripts/preview.mjs
   ```

   Open [the local preview](http://127.0.0.1:8000/). Use a regular window for your administrator session and an incognito window for a visitor. To test a second device before deployment, serve the checkout through a trusted HTTPS preview or use the desktop browser’s mobile emulation for layout.
3. Create one confirmed test user through **Authentication → Users** and leave that UUID out of `recipe_admins`. In a private temporary file called `kcooks-access.env`, set these four variables. Delete the private file when finished and remove the test user if you no longer need it.

   ```dotenv
   SUPABASE_URL=https://your-project-ref.supabase.co
   SUPABASE_PUBLISHABLE_KEY=sb_publishable_replace_me
   SUPABASE_TEST_EMAIL=your-test-user@example.com
   SUPABASE_TEST_PASSWORD=replace_with_the_test_password
   ```

   ```powershell
   node --env-file="$env:TEMP/kcooks-access.env" scripts/check-supabase-access.mjs
   ```

4. Verify the existing images, category tabs, filters, search, page navigation, random picks and dark mode. Open old detail links, covering an ID-only link and both named links for one shared ID. Check an ingredient off and scale portions.
5. Sign in as an administrator and verify that the session survives refresh and that logout hides management tools. In the non-administrator session, verify browsing works and editing controls stay hidden.
6. Create a disposable test recipe. In the detail page, scale from four to six portions, open **Rezept bearbeiten**, change two carrots to three and save. Refresh in the incognito window and confirm the original amount saved is three. Reopen the administrator page from another session or after returning to the foreground to check synchronization.
7. In two administrator sessions, edit the same recipe. Save one, then save the stale draft in the other. Check the conflict message and choose **Änderungen abgleichen**. Simulate an offline save in DevTools with the editor open and verify the draft survives. Reconnect and retry.
8. Upload and replace a test image. Confirm the image appears in a visitor session. Duplicate the recipe and confirm the copy has a different ID. Inspect and restore a previous version. Move the test recipe and its copy to the trash, verify public search no longer finds them, and recover one of them to test recovery.
9. Test the JSON import preview with a valid, invalid and duplicate entry. Leave a duplicate skipped, or explicitly merge it into a disposable test recipe. Export the active collection, open the download, and check that trashed recipes are absent. Move any remaining test recipes to the trash before cutover.

## 6. Deploy to GitHub Pages

1. Commit the verified public configuration on the feature branch, push it, and open a pull request into `main` for review. Keep credentials, dumps and test data files outside the repository.
2. After the pre-release checks pass, open **Settings → Pages** in the GitHub repository. Under **Build and deployment → Source**, select **GitHub Actions** before merging. The current branch-based source can start a build automatically when `main` changes. [GitHub Pages publishing sources](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
3. Merge the reviewed pull request and immediately open **Actions → Deploy Kcooks to GitHub Pages**. Run the workflow for `main` and check that it succeeds. The workflow publishes the frontend and existing media. The JSON backup stays in Git. [GitHub Pages workflows](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)
4. Open the URL shown under **Settings → Pages** on a phone and desktop. Confirm the catalogue, an old deep link, and administrator sign-in. Recipe saves write directly to Supabase. Publish future frontend changes with the same workflow.

The original GitHub repository is public and its old JSON and images have already been public. Trash controls visibility in the current site and Supabase. The historical GitHub snapshot remains available.

## 7. Back up and recover

- For a routine backup, sign in and choose **JSON exportieren**. The download keeps all active recipe properties and the original array format. Managed image values like `recipe-media/<file>.webp` are references to separate files.
- Back up the entire private `recipe-media` bucket in **Storage**. Download using the Dashboard or use the authenticated Supabase CLI `storage cp --recursive` command. Keep the original filenames, including older images referenced by revisions. The older `Images/` directory is already preserved in Git. [Storage CLI](https://supabase.com/docs/reference/cli/supabase-storage-cp)
- To recover one recipe, use **Verlauf** on its detail page or **Papierkorb** in the collection. Restoring records a new revision. To recover a set from JSON, upload the referenced photos to the same storage paths first. Then preview the JSON and explicitly resolve duplicates.
- For a full backup with revisions, deleted rows and administrator membership, use the Supabase CLI’s official role, schema and data dump procedure. Store the dumps privately. When creating the data-only dump, also exclude `storage.buckets` and `storage.objects` using `-x` for each. Back up the actual files separately. Test restoration in a new Supabase project using the official restore procedure. After restoring the database, rerun the Kcooks Storage migration to recreate the bucket and policies, then upload all bucket files at their original paths. Repeat the Auth configuration and hosted checks before changing the public configuration to point at the restored project. [Supabase CLI backup and restore](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore)
- If a browser closes or loses its session midway through an upload, use this read-only audit to find files older than one day without any active, trashed or historical references. With recipe editing paused, verify the listed files and remove unused ones through **Storage**. Keep the backup before deleting files.

  ```sql
  select o.name, o.created_at
  from storage.objects o
  where o.bucket_id = 'recipe-media'
    and o.created_at < now() - interval '1 day'
    and not exists (
      select 1 from public.recipes r where r.recipe ->> 'image' = 'recipe-media/' || o.name
    )
    and not exists (
      select 1 from public.recipe_revisions v where v.recipe ->> 'image' = 'recipe-media/' || o.name
    )
  order by o.created_at;
  ```

## Free-tier fit

Supabase Free currently includes a **500 MB database** per project, **1 GB file storage**, **5 GB uncached egress** and **5 GB cached egress**. It supports up to **two active projects** and **50,000 monthly active users**. It does not include automatic database backups or point-in-time recovery. Low activity over seven days can pause a project. Use the Dashboard to restore a paused project. The website will show a retry message while Supabase is unavailable. [Supabase pricing](https://supabase.com/pricing) · [Egress](https://supabase.com/docs/guides/platform/manage-your-usage/egress) · [Project pausing](https://supabase.com/docs/guides/platform/free-project-pausing)

The original recipe JSON occupies about **0.87 MB**, and the existing images stay on GitHub. The database has substantial room for this collection and family editing history. As an estimate, 1,000 new photos averaging 250 KB would use about 250 MB, before older stored replacements. Monitor **Usage** for database, storage and bandwidth as the collection grows.

## Local developer checks

```powershell
node --test scripts/test-ingredients.mjs scripts/test-migration.mjs scripts/test-transfer.mjs
node scripts/migrate-recipes.mjs --dry-run
npm install --no-save --package-lock=false @electric-sql/pglite playwright
npx playwright install chromium
node scripts/test-database.mjs
node scripts/test-browser.cjs
```

For the configured-mode browser tests, download the SDK URL pinned in `recipe-store.js` to a temporary file, set `SUPABASE_SDK_PATH` to its path, then rerun the Chromium test. That mode uses mocked HTTP requests with the real browser SDK. The PostgreSQL test uses local stand-ins for Supabase Auth and Storage tables. The hosted access script and manual device checks above cover the deployed services.
