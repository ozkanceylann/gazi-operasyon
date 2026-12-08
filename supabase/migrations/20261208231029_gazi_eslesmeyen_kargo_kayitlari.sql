create table public.gazi_eslesmeyen_kargolar (
  id uuid primary key default gen_random_uuid(),
  shipment_id text not null unique check (shipment_id ~ '^[0-9]{12}$'),
  reference text,
  status_code smallint not null check (status_code between 1 and 8),
  status text,
  delivered boolean not null default false,
  delivery_to text,
  delivery_date text,
  description text,
  tracking_url text,
  raw jsonb not null default '{}'::jsonb,
  last_source text not null default 'unknown' check (last_source in ('hourly','manual','unknown')),
  match_status text not null default 'unmatched' check (match_status in ('unmatched','ambiguous','resolved')),
  matched_order_no integer,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  seen_count integer not null default 1 check (seen_count > 0),
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index gazi_eslesmeyen_kargolar_open_seen_idx
  on public.gazi_eslesmeyen_kargolar (last_seen_at desc)
  where match_status <> 'resolved';
alter table public.gazi_eslesmeyen_kargolar enable row level security;
revoke all on public.gazi_eslesmeyen_kargolar from anon;
grant select on public.gazi_eslesmeyen_kargolar to authenticated;
grant all on public.gazi_eslesmeyen_kargolar to service_role;
create policy gazi_admin_read_eslesmeyen_kargolar
  on public.gazi_eslesmeyen_kargolar for select to authenticated
  using ((select public.seller_is_gazi_admin()));
CREATE OR REPLACE FUNCTION public.gazi_dhl_bulk_apply(p_shipments jsonb, p_from text, p_to text, p_checked_at text, p_request_count integer, p_dry_run boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
 SET statement_timeout TO '120s'
AS $function$
declare checked_at timestamptz:=p_checked_at::timestamptz; from_day date:=p_from::date; to_day date:=p_to::date;
 today date:=(now() at time zone 'Europe/Istanbul')::date;
 received integer; matched integer; updated integer; duplicates integer; result jsonb;
begin
 if current_user not in ('postgres','service_role') then raise exception 'Service role required';end if;
 if jsonb_typeof(p_shipments)<>'array' or jsonb_array_length(p_shipments)>10000 then raise exception 'Invalid shipment list';end if;
 if checked_at is null or checked_at>now()+interval '5 minutes' then raise exception 'Invalid check time';end if;
 if from_day is null or to_day is null or from_day>to_day or to_day>today or to_day-from_day>6 or p_request_count<>to_day-from_day+1 then raise exception 'Incomplete date range';end if;
 if exists(select 1 from jsonb_to_recordset(p_shipments) x(shipment_id text,code integer) where shipment_id !~ '^[0-9]{12}$' or code is null or code not between 1 and 8) then raise exception 'Invalid status record';end if;
 perform pg_advisory_xact_lock(20261012,8128);
 received:=jsonb_array_length(p_shipments);
 with source as (
 select * from jsonb_to_recordset(p_shipments) x(shipment_id text,reference text,code integer,status text,delivered boolean,delivery_to text,delivery_date text,description text,tracking_url text,raw jsonb,source text)
 ), pairs_base as (
 select g.siparis_no,s.*,count(*) over(partition by s.shipment_id) as n,
 public.gazi_dhl_json(g.kargo_api_yanit) as api,
 trim(coalesce(g.kargo_takip_kodu,''))=s.shipment_id or (nullif(g.kargo_takip_kodu,'') is null and g.kargo_siparis_no=s.reference) as is_primary,
 g."shipmentStatusCode" as old_code,g."shipmentStatus" as old_status,g."isDelivered" as old_delivered,
 g.teslimat_aciklama as old_description,g.kargo_takip_url as old_url,g.kargo_siparis_no as old_reference
 from source s join public.gazi_siparisler g on g.siparis_no in (
 select m.siparis_no from public.gazi_siparisler m where trim(coalesce(m.kargo_takip_kodu,''))=s.shipment_id
 union select m.siparis_no from public.gazi_siparisler m where nullif(s.reference,'') is not null and trim(coalesce(m.kargo_siparis_no,''))=s.reference
 union select m.siparis_no from public.gazi_siparisler m where m.kargo_api_yanit like '%one_time_reconciliation%' and (public.gazi_dhl_json(m.kargo_api_yanit)->'one_time_reconciliation'->'shipment_links') ? s.shipment_id
 )
 where public.dhl_import_norm(g.kargo_durumu) not in ('IPTAL','SILINDI')
 and coalesce(public.gazi_dhl_json(g.kargo_api_yanit)->>'environment','production')<>'test'
 and (coalesce(g.kargo_gunc_saat,'')='' or g.kargo_gunc_saat::timestamptz<=checked_at)
 ), pairs as (
 select *,case when is_primary then
 (nullif(reference,'') is not null and old_reference is distinct from reference)
 or (raw ? 'movements' and (api->'tracking'->'movements') is distinct from (raw->'movements'))
 or old_code is distinct from code or old_status is distinct from status or old_delivered is distinct from delivered
 or coalesce(old_description,'')<>description or (tracking_url<>'' and coalesce(old_url,'')<>tracking_url)
 else (api->'one_time_reconciliation'->'shipment_statuses'->shipment_id->'raw') is distinct from raw end as changed
 from pairs_base
 ), stats as (
 select count(*) filter(where n=1)::integer as m,
 count(distinct siparis_no) filter(where n=1 and changed)::integer as u,
 count(distinct shipment_id) filter(where n>1)::integer as d from pairs
 ), statuses as (
 select siparis_no,bool_or(changed) as changed,
 jsonb_object_agg(shipment_id,jsonb_build_object('raw',raw,'code',code,'status',status,'delivered',delivered,'description',description,'checkedAt',checked_at)) as all_statuses
 from pairs where n=1 group by siparis_no
 ), chosen as (
 select distinct on (siparis_no) * from pairs where n=1 order by siparis_no,is_primary desc,shipment_id
 ), write_rows as (
 update public.gazi_siparisler g set
 kargo_siparis_no=case when p.is_primary then coalesce(nullif(p.reference,''),g.kargo_siparis_no) else g.kargo_siparis_no end,
 kargo_takip_kodu=case when p.is_primary then p.shipment_id else g.kargo_takip_kodu end,
 "shipmentStatusCode"=case when p.is_primary then p.code else g."shipmentStatusCode" end,
 "shipmentStatus"=case when p.is_primary then p.status else g."shipmentStatus" end,
 "isDelivered"=case when p.is_primary then p.delivered else g."isDelivered" end,
 kargo_takip_url=case when p.is_primary then coalesce(nullif(p.tracking_url,''),g.kargo_takip_url) else g.kargo_takip_url end,
 teslimat_aciklama=case when p.is_primary then p.description else g.teslimat_aciklama end,
 kargo_gunc_saat=checked_at::text,
 kargo_api_yanit=(
 p.api
 ||case when p.is_primary then jsonb_build_object('bulk_tracking',jsonb_build_object('environment','production','checkedAt',checked_at,'status',p.raw,'from',from_day,'to',to_day)) else '{}'::jsonb end
 ||case when p.is_primary and p.raw ? 'movements' then jsonb_build_object('tracking',jsonb_build_object('environment','production','checkedAt',checked_at,'status',p.raw-'movements','movements',p.raw->'movements','movementError',p.raw->'movementError')) else '{}'::jsonb end
 ||case when p.api ? 'one_time_reconciliation' then
 jsonb_build_object('one_time_reconciliation',(p.api->'one_time_reconciliation')||jsonb_build_object('shipment_statuses',coalesce(p.api->'one_time_reconciliation'->'shipment_statuses','{}')||ss.all_statuses))
 else '{}'::jsonb end
 )::text
 from chosen p join statuses ss using(siparis_no)
 where g.siparis_no=p.siparis_no and ss.changed and not p_dry_run
 returning g.siparis_no
 )
 select m,case when p_dry_run then u else (select count(*) from write_rows)::integer end,d into matched,updated,duplicates from stats;
 if not p_dry_run then
  with source_rows as (
    select distinct on (x.shipment_id) x.*
    from jsonb_to_recordset(p_shipments) x(
      shipment_id text,reference text,code integer,status text,delivered boolean,
      delivery_to text,delivery_date text,description text,tracking_url text,raw jsonb,source text
    )
    order by x.shipment_id
  ), match_counts as (
    select s.shipment_id,count(distinct g.siparis_no)::integer as match_count,min(g.siparis_no)::integer as matched_order_no
    from source_rows s
    left join public.gazi_siparisler g on g.siparis_no in (
      select m.siparis_no from public.gazi_siparisler m where trim(coalesce(m.kargo_takip_kodu,''))=s.shipment_id
      union select m.siparis_no from public.gazi_siparisler m where nullif(trim(s.reference),'') is not null and trim(coalesce(m.kargo_siparis_no,''))=trim(s.reference)
      union select m.siparis_no from public.gazi_siparisler m where m.kargo_api_yanit like '%one_time_reconciliation%' and (public.gazi_dhl_json(m.kargo_api_yanit)->'one_time_reconciliation'->'shipment_links') ? s.shipment_id
    )
    and coalesce(public.dhl_import_norm(g.kargo_durumu),'') not in ('IPTAL','SILINDI')
    and coalesce(public.gazi_dhl_json(g.kargo_api_yanit)->>'environment','production')<>'test'
    group by s.shipment_id
  )
  insert into public.gazi_eslesmeyen_kargolar(
    shipment_id,reference,status_code,status,delivered,delivery_to,delivery_date,
    description,tracking_url,raw,last_source,match_status,matched_order_no,
    first_seen_at,last_seen_at,seen_count
  )
  select s.shipment_id,nullif(trim(s.reference),''),s.code,s.status,coalesce(s.delivered,false),
    s.delivery_to,s.delivery_date,s.description,s.tracking_url,coalesce(s.raw,'{}'::jsonb),
    coalesce(nullif(s.source,''),'unknown'),
    case when m.match_count=0 then 'unmatched' else 'ambiguous' end,
    null,checked_at,checked_at,1
  from source_rows s join match_counts m using(shipment_id)
  where m.match_count<>1
  on conflict(shipment_id) do update set
    reference=coalesce(excluded.reference,gazi_eslesmeyen_kargolar.reference),
    status_code=excluded.status_code,status=excluded.status,delivered=excluded.delivered,
    delivery_to=excluded.delivery_to,delivery_date=excluded.delivery_date,
    description=excluded.description,tracking_url=excluded.tracking_url,raw=excluded.raw,
    last_source=excluded.last_source,match_status=excluded.match_status,matched_order_no=null,
    first_seen_at=least(gazi_eslesmeyen_kargolar.first_seen_at,excluded.first_seen_at),
    seen_count=gazi_eslesmeyen_kargolar.seen_count+
      (gazi_eslesmeyen_kargolar.last_seen_at is distinct from excluded.last_seen_at)::integer,
    last_seen_at=greatest(gazi_eslesmeyen_kargolar.last_seen_at,excluded.last_seen_at),
    resolved_at=null,updated_at=now();

  with source_rows as (
    select distinct on (x.shipment_id) x.*
    from jsonb_to_recordset(p_shipments) x(
      shipment_id text,reference text,code integer,status text,delivered boolean,
      delivery_to text,delivery_date text,description text,tracking_url text,raw jsonb,source text
    )
    order by x.shipment_id
  ), match_counts as (
    select s.shipment_id,count(distinct g.siparis_no)::integer as match_count,min(g.siparis_no)::integer as matched_order_no
    from source_rows s
    left join public.gazi_siparisler g on g.siparis_no in (
      select m.siparis_no from public.gazi_siparisler m where trim(coalesce(m.kargo_takip_kodu,''))=s.shipment_id
      union select m.siparis_no from public.gazi_siparisler m where nullif(trim(s.reference),'') is not null and trim(coalesce(m.kargo_siparis_no,''))=trim(s.reference)
      union select m.siparis_no from public.gazi_siparisler m where m.kargo_api_yanit like '%one_time_reconciliation%' and (public.gazi_dhl_json(m.kargo_api_yanit)->'one_time_reconciliation'->'shipment_links') ? s.shipment_id
    )
    and coalesce(public.dhl_import_norm(g.kargo_durumu),'') not in ('IPTAL','SILINDI')
    and coalesce(public.gazi_dhl_json(g.kargo_api_yanit)->>'environment','production')<>'test'
    group by s.shipment_id
  )
  update public.gazi_eslesmeyen_kargolar e set
    reference=nullif(trim(s.reference),''),status_code=s.code,status=s.status,delivered=coalesce(s.delivered,false),
    delivery_to=s.delivery_to,delivery_date=s.delivery_date,description=s.description,tracking_url=s.tracking_url,
    raw=coalesce(s.raw,'{}'::jsonb),last_source=coalesce(nullif(s.source,''),'unknown'),
    match_status='resolved',matched_order_no=m.matched_order_no,resolved_at=checked_at,
    first_seen_at=least(e.first_seen_at,checked_at),seen_count=e.seen_count+(e.last_seen_at is distinct from checked_at)::integer,
    last_seen_at=greatest(e.last_seen_at,checked_at),updated_at=now()
  from source_rows s join match_counts m using(shipment_id)
  where e.shipment_id=s.shipment_id and m.match_count=1;
end if;
result:=jsonb_build_object('success',true,'environment','production','mode','bulk','dry_run',p_dry_run,
 'received',received,'matched',matched,'updated',updated,'unchanged',matched-updated,'unmatched',received-matched-duplicates,'ambiguous',duplicates,
 'request_count',p_request_count,'from',from_day,'to',to_day,'checked_at',checked_at,'has_more',to_day<today);
 if not p_dry_run then
 insert into public.gazi_dhl_bulk_state(id,last_date,last_checked_at,last_completed_at,summary)
 values(1,to_day,checked_at,now(),result)
 on conflict(id) do update set last_date=greatest(public.gazi_dhl_bulk_state.last_date,excluded.last_date),
 last_checked_at=greatest(public.gazi_dhl_bulk_state.last_checked_at,excluded.last_checked_at),last_completed_at=now(),summary=excluded.summary;
 end if;
 return result;
end;$function$
