-- Unifica el ingreso de mercancía mediante documentos del proveedor.
-- La recepción directa queda reservada para la función interna del flujo documentado.

REVOKE ALL ON FUNCTION public.registrar_recepcion_compra(uuid, text, jsonb, uuid, text)
FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.registrar_documento_proveedor(
  p_orden_id uuid,
  p_tipo_documento text,
  p_numero_documento text,
  p_fecha_emision date,
  p_subtotal numeric,
  p_descuentos numeric DEFAULT 0,
  p_impuestos numeric DEFAULT 0,
  p_flete numeric DEFAULT 0,
  p_total numeric DEFAULT NULL,
  p_notas text DEFAULT NULL,
  p_items jsonb DEFAULT '[]'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_doc uuid;
  v_proveedor uuid;
  v_item jsonb;
  v_orden_item public.ordenes_compra_items%rowtype;
  v_producto public.productos%rowtype;
  v_factor integer;
  v_cantidad integer;
  v_precio numeric;
  v_ya_documentado integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.es_usuario_drosalud() THEN
    RAISE EXCEPTION 'Usuario no autorizado';
  END IF;

  IF p_orden_id IS NULL
     OR p_tipo_documento NOT IN ('factura','remision','nota_credito','otro')
     OR NULLIF(pg_catalog.btrim(p_numero_documento),'') IS NULL
     OR p_items IS NULL
     OR pg_catalog.jsonb_typeof(p_items) <> 'array'
     OR pg_catalog.jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Completa tipo, número, orden y detalle del documento';
  END IF;

  IF COALESCE(p_descuentos,0) < 0 OR COALESCE(p_impuestos,0) < 0
     OR COALESCE(p_flete,0) < 0
     OR (p_subtotal IS NOT NULL AND p_subtotal < 0)
     OR (p_total IS NOT NULL AND p_total < 0) THEN
    RAISE EXCEPTION 'Los valores del documento no pueden ser negativos';
  END IF;

  SELECT proveedor_id INTO v_proveedor
  FROM public.ordenes_compra
  WHERE id = p_orden_id AND estado IN ('aprobada','parcial')
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'La orden no existe, ya fue cerrada o no está habilitada para asociar documentos';
  END IF;

  FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(p_items) LOOP
    SELECT * INTO v_orden_item
    FROM public.ordenes_compra_items
    WHERE id = (v_item->>'orden_item_id')::uuid
      AND orden_id = p_orden_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Una línea no pertenece a la orden seleccionada';
    END IF;

    SELECT * INTO v_producto
    FROM public.productos
    WHERE id = v_orden_item.producto_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Producto inexistente';
    END IF;

    v_factor := GREATEST(COALESCE(v_producto.unidades_por_caja,1),1);
    v_cantidad := (v_item->>'cantidad_documentada')::integer;
    v_precio := (v_item->>'precio_por_presentacion')::numeric;

    IF COALESCE((v_item->>'unidades_por_presentacion')::integer,0) <> v_factor
       OR v_cantidad IS NULL OR v_cantidad <= 0
       OR v_precio IS NULL OR v_precio < 0 THEN
      RAISE EXCEPTION 'Revisa cantidad, precio y equivalencia de presentación para %', v_producto.nombre;
    END IF;

    IF EXISTS (
      SELECT 1
      FROM pg_catalog.jsonb_array_elements(p_items) x
      WHERE x->>'orden_item_id' = v_item->>'orden_item_id'
      GROUP BY x->>'orden_item_id'
      HAVING count(*) > 1
    ) THEN
      RAISE EXCEPTION 'No repitas una línea de orden en el documento';
    END IF;

    -- Una factura/remisión adicional solo puede documentar lo que aún no
    -- se ha documentado en otros documentos vigentes de la misma orden.
    -- Las notas crédito no representan mercancía adicional.
    IF p_tipo_documento <> 'nota_credito' THEN
      SELECT COALESCE(pg_catalog.sum(di.unidades_documentadas),0)::integer
      INTO v_ya_documentado
      FROM public.documentos_proveedor_items di
      JOIN public.documentos_proveedor d ON d.id = di.documento_id
      WHERE di.orden_item_id = v_orden_item.id
        AND d.estado <> 'anulado'
        AND d.tipo_documento <> 'nota_credito';

      IF v_ya_documentado + (v_cantidad * v_factor) > v_orden_item.unidades_solicitadas THEN
        RAISE EXCEPTION
          'El documento supera lo pendiente de documentar para %. Pedido: %, ya documentado: %, nuevo documento: %',
          v_producto.nombre,
          v_orden_item.unidades_solicitadas,
          v_ya_documentado,
          v_cantidad * v_factor;
      END IF;
    END IF;
  END LOOP;

  INSERT INTO public.documentos_proveedor(
    proveedor_id,tipo_documento,numero_documento,fecha_emision,
    subtotal,descuentos,impuestos,flete,total,notas,creado_por
  ) VALUES (
    v_proveedor,p_tipo_documento,pg_catalog.btrim(p_numero_documento),p_fecha_emision,
    p_subtotal,COALESCE(p_descuentos,0),COALESCE(p_impuestos,0),
    COALESCE(p_flete,0),p_total,NULLIF(pg_catalog.btrim(p_notas),''),auth.uid()
  ) RETURNING id INTO v_doc;

  INSERT INTO public.documentos_proveedor_ordenes(documento_id,orden_id)
  VALUES (v_doc,p_orden_id);

  FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(p_items) LOOP
    SELECT * INTO v_orden_item
    FROM public.ordenes_compra_items
    WHERE id = (v_item->>'orden_item_id')::uuid
      AND orden_id = p_orden_id;

    SELECT * INTO v_producto
    FROM public.productos
    WHERE id = v_orden_item.producto_id;

    v_factor := GREATEST(COALESCE(v_producto.unidades_por_caja,1),1);

    INSERT INTO public.documentos_proveedor_items(
      documento_id,orden_item_id,producto_id,descripcion_documento,
      presentacion_documento,unidades_por_presentacion,cantidad_documentada,precio_por_presentacion
    ) VALUES (
      v_doc,v_orden_item.id,v_orden_item.producto_id,
      COALESCE(NULLIF(pg_catalog.btrim(v_item->>'descripcion_documento'),''),v_producto.nombre),
      COALESCE(NULLIF(pg_catalog.btrim(v_item->>'presentacion_documento'),''),'Caja x '||v_factor),
      v_factor,(v_item->>'cantidad_documentada')::integer,
      (v_item->>'precio_por_presentacion')::numeric
    );
  END LOOP;

  RETURN v_doc;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'Ya existe un documento con ese número, tipo y proveedor';
END
$function$;
