# QA: corrección de cantidades y costos de compras

Rama de pruebas: `qa-entorno-seguro-ci`

## Alcance
- Las cantidades de órdenes se guardan en unidades base.
- El costo enviado al generador de órdenes se convierte desde costo por caja/empaque a costo por unidad base.
- Las correcciones administrativas de una línea de orden requieren motivo y quedan en `ordenes_compra_items_auditoria`.
- La recepción solo permite cantidades documentadas y autorizadas.
- Los errores de guardar documento y registrar recepción se muestran dentro del modal.

## Pruebas manuales requeridas
1. Crear un pedido QA con BONSONO 2 mg * 20 TAB: 20 unidades.
2. Autorizarlo y generar una orden para 20 unidades, ingresando costo por caja de $25.000.
3. Confirmar que la orden almacena costo base de $1.250 por tableta.
4. Registrar una factura/remisión de 1 caja (20 tabletas) a $25.000.
5. Recibir 1 caja y verificar inventario +20, Kardex, historial de costos ($1.250 por unidad / $25.000 por empaque) y documento conciliado.
6. Probar un documento que exceda las unidades autorizadas: debe bloquearse y mostrar el error en el modal.
7. Corregir una línea de orden desde administración: el cambio debe quedar visible en la auditoría con usuario, fecha, valores anteriores/nuevos y motivo.

No se realizan cambios en producción desde esta rama.
