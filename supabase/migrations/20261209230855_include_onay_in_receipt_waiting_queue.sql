-- Add free/zero-value orders awaiting Gazi operations approval to the existing receipt queue.
create or replace function public.gazi_operation_approval_queue()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $function$
with pending as (
  select
    o.siparis_no,
    coalesce(o.bolunme_ana_siparis_no,o.siparis_no) as split_sort,
    case
      when trim(o.kargo_adet) ~ '^[0-9]{1,9}$' then trim(o.kargo_adet)::bigint
      else 0
    end as parcels
  from public.gazi_siparisler o
  where (select public.seller_is_gazi_admin())
    and coalesce(o.kargo_durumu,'') in ('Bekliyor','Hazırlandı')
    and not (coalesce(o.odeme_sekli,'') ~* '\m(eft|iban|havale|fast)\M')
    and (
      coalesce(o.odeme_sekli,'') ~* '\m(bedelsiz|ücretsiz|ucretsiz)\m'
      or coalesce(o.toplam_tutar,'') ~* '^[[:space:]]*0+([.,]0+)*[[:space:]]*(TL|TRY|₺)?[[:space:]]*$'
    )
    and not exists (
      select 1
      from gazi_shipping.approvals a
      where a.order_id=o.siparis_no
        and a.fingerprint=gazi_shipping.fingerprint(o)
    )
    and not exists (
      select 1
      from public.gazi_order_list l
      where l.siparis_no=o.siparis_no
        and l.dekont_bekliyor
    )
)
select jsonb_build_object(
  'ids',coalesce(jsonb_agg(siparis_no order by split_sort desc,siparis_no asc),'[]'::jsonb),
  'count',count(*),
  'parcels',coalesce(sum(parcels),0)
)
from pending;
$function$;

revoke all on function public.gazi_operation_approval_queue() from public,anon;
grant execute on function public.gazi_operation_approval_queue() to authenticated,service_role;
notify pgrst,'reload schema';
