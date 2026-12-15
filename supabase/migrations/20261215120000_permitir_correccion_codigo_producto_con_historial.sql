-- Permitir corrección controlada de códigos de barras con historial.
-- Solo administradores; el Kardex y sus movimientos no se modifican.
begin;

create table if not exists public.auditoria_cambios_codigo_producto (
  id bigint generated always as identity primary key,
  producto_id uuid not null references public.productos(id) on delete restrict,
  codigo_anterior text,
  codigo_nuevo text,
  cambiado_por uuid not null references auth.users(id) on delete restrict,
  cambiado_en timestamptz not null default now()
);

alter table public.auditoria_cambios_codigo_producto enable row level security;
revoke all on table public.auditoria_cambios_codigo_producto from public, anon, authenticated;

-- Evita códigos de barras duplicados. Los productos sin código pueden seguir existiendo.
create unique index if not exists productos_codigo_barras_unico
  on public.productos (codigo)
  where codigo is not null and btrim(codigo) <> '';

create or replace function public.proteger_presentacion_con_movimientos()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.inventario_movimientos im
    where im.producto_id = old.id
  ) then
    if new.codigo is distinct from old.codigo then
      if auth.uid() is null or not public.es_admin_drosalud() then
        raise exception 'Solo el administrador puede corregir el codigo de un producto con historial.'
          using errcode = '42501';
      end if;

      if new.codigo is null or btrim(new.codigo) = '' then
        raise exception 'El codigo nuevo no puede quedar vacio en un producto con historial.'
          using errcode = '23514';
      end if;

      insert into public.auditoria_cambios_codigo_producto
        (producto_id, codigo_anterior, codigo_nuevo, cambiado_por)
      values
        (old.id, old.codigo, new.codigo, auth.uid());
    end if;

    if new.unidades_por_caja is distinct from old.unidades_por_caja
       and not (
         old.fraccionable = false
         and new.fraccionable = true
         and coalesce(current_setting('drosalud.habilitar_fraccionamiento', true), '') = 'on'
       ) then
      raise exception
        'Este producto ya tiene movimientos en el Kardex. La equivalencia de la caja no se puede cambiar.'
        using errcode = '23514';
    end if;

    if new.fraccionable is distinct from old.fraccionable
       and not (
         old.fraccionable = false
         and new.fraccionable = true
         and coalesce(current_setting('drosalud.habilitar_fraccionamiento', true), '') = 'on'
       ) then
      raise exception
        'Este producto ya tiene movimientos en el Kardex. Use la activacion controlada del fraccionamiento.'
        using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.proteger_presentacion_con_movimientos() from public, anon, authenticated;

commit;
