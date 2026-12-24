begin;
create sequence public.gazi_manuel_iade_numarasi;
create table public.gazi_manuel_iadeler (
  request_id uuid primary key,
  reference text not null unique,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  status text not null default 'creating' check (status in ('creating','created','failed','uncertain')),
  sender jsonb not null,
  note text not null,
  weights jsonb not null,
  label_url text,
  dhl_invoice_id text
);
alter table public.gazi_manuel_iadeler enable row level security;
revoke all on public.gazi_manuel_iadeler, public.gazi_manuel_iade_numarasi from public, anon, authenticated;
grant select, insert, update on public.gazi_manuel_iadeler to service_role;
grant usage on sequence public.gazi_manuel_iade_numarasi to service_role;
grant usage on schema gazi_carrier_private to service_role;
grant select (id, server_key) on gazi_carrier_private.return_connection to service_role;

create function public.gazi_manuel_iade_begin(p_id uuid, p_user uuid, p_sender jsonb, p_note text, p_weights jsonb)
returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  entry public.gazi_manuel_iadeler%rowtype;
  serial text;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_id::text, 0));
  select * into entry from public.gazi_manuel_iadeler where request_id = p_id;
  if found then
    if entry.created_by <> p_user then raise exception 'İade isteği eşleşmedi'; end if;
    return jsonb_build_object('is_new',false,'reference',entry.reference,'status',entry.status,'label_url',entry.label_url);
  end if;
  serial := nextval('public.gazi_manuel_iade_numarasi')::text;
  insert into public.gazi_manuel_iadeler(request_id, reference, created_by, sender, note, weights)
    values (p_id, 'GZ-M' || lpad(serial, greatest(4,length(serial)), '0'), p_user, p_sender, p_note, p_weights)
    returning * into entry;
  return jsonb_build_object('is_new',true,'reference',entry.reference);
end
$$;

create function public.gazi_manuel_iade_gateway()
returns text language sql security invoker set search_path = ''
as $$
  select server_key from gazi_carrier_private.return_connection where id = 1;
$$;
revoke all on function public.gazi_manuel_iade_begin(uuid,uuid,jsonb,text,jsonb) from public, anon, authenticated;
revoke all on function public.gazi_manuel_iade_gateway() from public, anon, authenticated;
grant execute on function public.gazi_manuel_iade_begin(uuid,uuid,jsonb,text,jsonb) to service_role;
grant execute on function public.gazi_manuel_iade_gateway() to service_role;
commit;
