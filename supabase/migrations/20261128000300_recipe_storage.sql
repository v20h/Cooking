begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('recipe-media', 'recipe-media', false, 2097152, array['image/webp', 'image/jpeg'])
on conflict (id) do update set
  public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create index if not exists recipes_image_ref on public.recipes ((recipe ->> 'image'));
create index if not exists revisions_image_ref on public.recipe_revisions ((recipe ->> 'image'));

create or replace function public.kcooks_can_read_media(p_name text)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select public.kcooks_is_admin() or exists (
    select 1 from public.recipes where deleted_at is null and recipe ->> 'image' = 'recipe-media/' || p_name
  );
$$;

create or replace function public.kcooks_can_discard_media(p_name text)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
  if not public.kcooks_is_admin() then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('recipe-media:' || p_name, 0));
  return not exists (select 1 from public.recipes where recipe ->> 'image' = 'recipe-media/' || p_name)
    and not exists (select 1 from public.recipe_revisions where recipe ->> 'image' = 'recipe-media/' || p_name);
end;
$$;

revoke all on function public.kcooks_can_read_media(text), public.kcooks_can_discard_media(text)
from public, anon, authenticated, service_role;
grant execute on function public.kcooks_can_read_media(text) to anon, authenticated;
grant execute on function public.kcooks_can_discard_media(text) to authenticated;

drop policy if exists kcooks_media_read on storage.objects;
drop policy if exists kcooks_media_upload on storage.objects;
drop policy if exists kcooks_media_discard on storage.objects;

create policy kcooks_media_read on storage.objects for select to anon, authenticated using (
  bucket_id = 'recipe-media' and public.kcooks_can_read_media(name)
);
create policy kcooks_media_upload on storage.objects for insert to authenticated with check (
  bucket_id = 'recipe-media' and (select public.kcooks_is_admin())
  and name ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.(webp|jpg)$'
);
create policy kcooks_media_discard on storage.objects for delete to authenticated using (
  bucket_id = 'recipe-media' and owner_id = (select auth.uid()::text) and public.kcooks_can_discard_media(name)
);

-- An upload must exist before it can be referenced. Deletion checks the same lock and
-- considers active, deleted and historical recipe versions.
create or replace function kcooks_private.check_recipe_media()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  image_ref text := new.recipe ->> 'image';
  file_name text;
begin
  if image_ref is null or btrim(image_ref) not like 'recipe-media/%' then return new; end if;
  if tg_op = 'UPDATE' and image_ref is not distinct from old.recipe ->> 'image' then return new; end if;
  if image_ref !~ '^recipe-media/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.(webp|jpg)$' then
    raise exception 'Invalid recipe image reference' using errcode = '22023';
  end if;
  file_name := substr(image_ref, length('recipe-media/') + 1);
  perform pg_advisory_xact_lock(hashtextextended('recipe-media:' || file_name, 0));
  if not exists (select 1 from storage.objects where bucket_id = 'recipe-media' and name = file_name) then
    raise exception 'Recipe image has not been uploaded' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function kcooks_private.check_recipe_media() from public;
drop trigger if exists check_recipe_media on public.recipes;
create trigger check_recipe_media before insert or update of recipe on public.recipes
for each row execute function kcooks_private.check_recipe_media();

commit;
