begin;

-- Project the catalogue fields without sending full recipe bodies.
create view public.recipe_catalogue with (security_invoker = true) as
select recipe_key, sort_order, jsonb_build_object(
  'id', public_id, 'name', recipe -> 'name', 'category', recipe -> 'category',
  'image', recipe -> 'image', 'level', recipe -> 'level', 'prepTime', recipe -> 'prepTime',
  'country', recipe -> 'country', 'type', recipe -> 'type', 'mainDish', recipe -> 'mainDish',
  'sideDish', recipe -> 'sideDish', 'mittwochsklassiker', recipe -> 'mittwochsklassiker'
) as recipe
from public.recipes
where deleted_at is null;

revoke all on public.recipe_catalogue from public, anon, authenticated, service_role;
grant select on public.recipe_catalogue to anon, authenticated;

commit;
