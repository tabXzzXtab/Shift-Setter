-- ============================================================================
-- Ärende colours are brand shades (owner, 2026-12-28)
--
-- The eight swatches were blue, teal, violet, green, amber, red, steel and
-- plum. Every colour in the app is a relative of the brand orange now, so the
-- eight are the design tokens', and what was saved is moved one for one: two
-- ärenden that differed still do.
--
-- Apps already installed offer the old eight until they are updated. The
-- trigger turns an old shade into its new one, so saving there still works.
-- ============================================================================
create function app.brand_shade(p_colour text)
returns text language sql immutable set search_path to '' as $$
  select case p_colour
    when '#1b2cc1' then '#e87a46'  -- blue, the old first choice -> orange
    when '#0f6f7a' then '#89867f'  -- teal   -> grey
    when '#6c3fc5' then '#b64e10'  -- violet -> dark orange
    when '#1f7a3d' then '#7c4014'  -- green  -> umber
    when '#8a5300' then '#995b00'  -- amber  -> deep amber
    when '#8e1d15' then '#fc3e15'  -- red    -> red-orange
    when '#0a5ea8' then '#24180f'  -- steel  -> dark ink
    when '#7a3f8f' then '#f5a420'  -- plum   -> amber
    else p_colour
  end
$$;

alter table public.personal_event drop constraint personal_event_colour_in_palette;
update public.personal_event set colour = app.brand_shade(colour)
 where colour <> app.brand_shade(colour);
alter table public.personal_event add constraint personal_event_colour_in_palette
  check (colour in ('#e87a46', '#24180f', '#f5a420', '#7c4014',
                    '#89867f', '#b64e10', '#995b00', '#fc3e15'));

create function app.tg_brand_shade()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  new.colour := app.brand_shade(new.colour);
  return new;
end $$;

create trigger brand_shade
  before insert or update of colour on public.personal_event
  for each row execute function app.tg_brand_shade();
