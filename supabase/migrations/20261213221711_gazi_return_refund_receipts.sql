-- Include stored return notes in the existing access-scoped mobile responses.
do $$
declare
  definition text := pg_get_functiondef('public.seller_order_safe(public.gazi_siparisler)'::regprocedure);
  marker constant text := '''iade_parca_adet'',o.iade_parca_adet';
begin
  if length(definition) - length(replace(definition, marker, '')) <> length(marker) then
    raise exception 'Unexpected seller order projection';
  end if;
  execute replace(definition, marker, marker || ',''iade_notu'',o.iade_notu');
end $$;

create table public.gazi_return_refunds (
  siparis_no integer primary key references public.gazi_siparisler(siparis_no),
  object_path text not null unique,
  refunded_at timestamptz not null default now(),
  recorded_by uuid not null
);
alter table public.gazi_return_refunds enable row level security;
revoke all on public.gazi_return_refunds from public, anon, authenticated;
grant select on public.gazi_return_refunds to authenticated;
create policy gazi_return_refunds_admin_read
  on public.gazi_return_refunds for select to authenticated
  using ((select public.seller_is_gazi_admin()));

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('gazi-return-refunds','gazi-return-refunds',false,10485760,
  array['application/pdf','image/jpeg','image/png','image/webp']);

create policy gazi_return_refund_file_upload
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'gazi-return-refunds'
    and (select public.seller_is_gazi_admin())
    and owner_id = (select auth.uid())::text
    and name ~ '^[1-9][0-9]*/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](pdf|jpg|png|webp)$'
    and exists (
      select 1 from public.gazi_siparisler o
      where o.siparis_no::text = split_part(name,'/',1)
        and (nullif(btrim(o.iade_kodu),'') is not null or o.iade_teslim_tarihi is not null)
    )
  );

create policy gazi_return_refund_file_read
  on storage.objects for select to authenticated
  using (
    bucket_id = 'gazi-return-refunds'
    and (select public.seller_is_gazi_admin())
    and exists (
      select 1 from public.gazi_return_refunds r where r.object_path = name
    )
  );

create function public.gazi_record_return_refund(p_id integer, p_object_path text)
returns timestamptz
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  order_row public.gazi_siparisler%rowtype;
  refund public.gazi_return_refunds%rowtype;
begin
  if actor is null or not public.seller_is_gazi_admin() then
    raise exception 'Gazi yönetici erişimi gerekli.' using errcode = '42501';
  end if;
  if p_id is null or p_id < 1 or p_object_path is null
     or p_object_path !~ ('^' || p_id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](pdf|jpg|png|webp)$') then
    raise exception 'Dekont ve sipariş eşleşmiyor.' using errcode = '22023';
  end if;

  select * into order_row from public.gazi_siparisler where siparis_no = p_id for update;
  if not found then
    raise exception 'Sipariş bulunamadı.' using errcode = '22023';
  end if;
  select * into refund from public.gazi_return_refunds where siparis_no = p_id;
  if found then
    if refund.object_path = p_object_path and refund.recorded_by = actor then
      return refund.refunded_at;
    end if;
    raise exception 'Bu siparişin para iadesi zaten kayıtlı.' using errcode = '23505';
  end if;
  if nullif(btrim(order_row.iade_kodu),'') is null and order_row.iade_teslim_tarihi is null then
    raise exception 'İade fişi veya iade teslim kaydı bulunamadı.' using errcode = '22023';
  end if;
  if not exists (
    select 1 from storage.objects
    where bucket_id = 'gazi-return-refunds' and name = p_object_path and owner_id = actor::text
  ) then
    raise exception 'Yüklenen dekont bulunamadı.' using errcode = '22023';
  end if;

  insert into public.gazi_return_refunds (siparis_no,object_path,recorded_by)
  values (p_id,p_object_path,actor)
  returning refunded_at into refund.refunded_at;
  return refund.refunded_at;
end $$;

revoke all on function public.gazi_record_return_refund(integer,text) from public, anon, authenticated;
grant execute on function public.gazi_record_return_refund(integer,text) to authenticated;
notify pgrst, 'reload schema';
