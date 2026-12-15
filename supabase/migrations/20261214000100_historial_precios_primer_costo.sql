-- Permite registrar el primer costo de un producto sin inventar un precio anterior.
-- El trigger de historial_precios conserva precio_anterior = NULL cuando el producto
-- no tenía un costo previo. Los cambios posteriores siguen guardando ambos valores.
alter table public.historial_precios
  alter column precio_anterior drop not null;
