alter table public.gazi_siparisler
  add column iade_notu text check (char_length(iade_notu) <= 500);

alter table public.gazi_iade_islemleri
  add column iade_notu text check (char_length(iade_notu) <= 500);

-- Keep the existing return lock, reference handling and carrier settings.
do $$
declare
  definition text := pg_get_functiondef('public.gazi_iade_internal(text,integer,jsonb)'::regprocedure);
  original text;
  previous text;
  replacement text;
  change text[];
  changes text[][] := array[
    array[$old$iade_parca_adet',o.iade_parca_adet)$old$, $new$iade_parca_adet',o.iade_parca_adet,'iade_notu',o.iade_notu)$new$],
    array[$old$status,iade_parca_adet)$old$, $new$status,iade_parca_adet,iade_notu)$new$],
    array[$old$values(p_id,ref,'creating',return_count)$old$, $new$values(p_id,ref,'creating',return_count,nullif(btrim(p_data->>'iade_notu'),''))$new$],
    array[$old$iade_parca_adet=excluded.iade_parca_adet,error$old$, $new$iade_parca_adet=excluded.iade_parca_adet,iade_notu=excluded.iade_notu,error$new$],
    array[$old$iade_parca_adet=r.iade_parca_adet where$old$, $new$iade_parca_adet=r.iade_parca_adet,iade_notu=r.iade_notu where$new$],
    array[$old$iade_parca_adet',r.iade_parca_adet)$old$, $new$iade_parca_adet',r.iade_parca_adet,'iade_notu',r.iade_notu)$new$]
  ];
begin
  foreach change slice 1 in array changes loop
    previous := change[1];
    replacement := change[2];
    original := replace(definition, previous, '');
    if length(definition)-length(original) <> length(previous) then
      raise exception 'Unexpected return function definition: %', previous;
    end if;
    definition := replace(definition, previous, replacement);
  end loop;
  execute definition;
end $$;

-- Add the note to the list without changing existing columns or permissions.
do $$
declare
  definition text := pg_get_viewdef('public.gazi_order_list'::regclass,true);
  outer_from integer := position(' FROM ( SELECT o.siparis_no' in definition);
begin
  if outer_from=0 or position('o.iade_parca_adet,' in definition)=0 then
    raise exception 'Unexpected order list definition';
  end if;
  definition := rtrim(left(definition,outer_from-1))||', v.iade_notu'||substr(definition,outer_from);
  definition := replace(definition,'o.iade_parca_adet,','o.iade_parca_adet, o.iade_notu,');
  execute 'create or replace view public.gazi_order_list with (security_invoker=true) as '||definition;
end $$;

notify pgrst, 'reload schema';
