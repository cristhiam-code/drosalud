create table if not exists public.ordenes_compra_items_auditoria (
  id uuid primary key default gen_random_uuid(),
  orden_item_id uuid not null references public.ordenes_compra_items(id) on delete restrict,
  orden_id uuid not null references public.ordenes_compra(id) on delete restrict,
  producto_id uuid not null references public.productos(id) on delete restrict,
  campo text not null check (campo in ('unidades_solicitadas','costo_unitario_base')),
  valor_anterior numeric(14,4) not null,
  valor_nuevo numeric(14,4) not null,
  motivo text not null check (length(btrim(motivo)) between 5 and 500),
  cambiado_por uuid not null,
  cambiado_en timestamptz not null default now()
);
create index if not exists idx_ordenes_compra_items_auditoria_item_fecha
  on public.ordenes_compra_items_auditoria (orden_item_id, cambiado_en desc);
alter table public.ordenes_compra_items_auditoria enable row level security;
revoke all on public.ordenes_compra_items_auditoria from anon, authenticated;
grant select on public.ordenes_compra_items_auditoria to authenticated;
drop policy if exists ordenes_compra_items_auditoria_admin_select on public.ordenes_compra_items_auditoria;
create policy ordenes_compra_items_auditoria_admin_select
  on public.ordenes_compra_items_auditoria for select to authenticated
  using (public.es_admin_drosalud());
create or replace function public.corregir_item_orden_compra(
  p_orden_item_id uuid,p_unidades_solicitadas integer,p_costo_unitario_base numeric,p_motivo text
) returns jsonb language plpgsql security definer set search_path to ''
as $function$
declare
  v_item public.ordenes_compra_items%rowtype;
  v_order public.ordenes_compra%rowtype;
  v_documentadas integer;
begin
  if auth.uid() is null or not public.es_admin_drosalud() then
    raise exception 'Solo el administrador puede corregir una orden de compra';
  end if;
  if p_orden_item_id is null or p_unidades_solicitadas is null or p_unidades_solicitadas <= 0
     or p_costo_unitario_base is null or p_costo_unitario_base < 0
     or nullif(btrim(p_motivo), '') is null
     or length(btrim(p_motivo)) < 5 or length(btrim(p_motivo)) > 500 then
    raise exception 'Indica cantidades, costo por unidad y un motivo válido';
  end if;
  select * into v_item from public.ordenes_compra_items where id=p_orden_item_id for update;
  if not found then raise exception 'La línea de orden no existe'; end if;
  select * into v_order from public.ordenes_compra
   where id=v_item.orden_id and estado in ('aprobada','parcial') for update;
  if not found then raise exception 'Solo se pueden corregir órdenes aprobadas o parciales'; end if;
  select coalesce(sum(di.unidades_documentadas),0)::integer into v_documentadas
  from public.documentos_proveedor_items di
  join public.documentos_proveedor d on d.id=di.documento_id
  where di.orden_item_id=p_orden_item_id and d.estado<>'anulado' and d.tipo_documento<>'nota_credito';
  if p_unidades_solicitadas < greatest(v_item.unidades_recibidas,v_documentadas) then
    raise exception 'La nueva cantidad no puede ser menor que lo recibido o documentado (%)',
      greatest(v_item.unidades_recibidas,v_documentadas);
  end if;
  if v_item.unidades_solicitadas is distinct from p_unidades_solicitadas then
    insert into public.ordenes_compra_items_auditoria
      (orden_item_id,orden_id,producto_id,campo,valor_anterior,valor_nuevo,motivo,cambiado_por)
    values (v_item.id,v_item.orden_id,v_item.producto_id,'unidades_solicitadas',
      v_item.unidades_solicitadas,p_unidades_solicitadas,btrim(p_motivo),auth.uid());
  end if;
  if v_item.costo_unitario_base is distinct from p_costo_unitario_base then
    insert into public.ordenes_compra_items_auditoria
      (orden_item_id,orden_id,producto_id,campo,valor_anterior,valor_nuevo,motivo,cambiado_por)
    values (v_item.id,v_item.orden_id,v_item.producto_id,'costo_unitario_base',
      v_item.costo_unitario_base,p_costo_unitario_base,btrim(p_motivo),auth.uid());
  end if;
  update public.ordenes_compra_items
   set unidades_solicitadas=p_unidades_solicitadas,costo_unitario_base=p_costo_unitario_base
   where id=p_orden_item_id;
  return jsonb_build_object('orden_item_id',v_item.id,'unidades_anteriores',v_item.unidades_solicitadas,
    'unidades_nuevas',p_unidades_solicitadas,'costo_unitario_anterior',v_item.costo_unitario_base,
    'costo_unitario_nuevo',p_costo_unitario_base,'unidades_documentadas',v_documentadas,
    'unidades_recibidas',v_item.unidades_recibidas);
end;
$function$;
revoke all on function public.corregir_item_orden_compra(uuid,integer,numeric,text) from public,anon;
grant execute on function public.corregir_item_orden_compra(uuid,integer,numeric,text) to authenticated;
