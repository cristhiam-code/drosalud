/* DROSalud · Compras, documentos y recepción física. */
(() => {
  'use strict';
  const root = document.getElementById('recepcion-mercancia-app');
  if (!root) return;
  const $ = (s, scope=root) => scope.querySelector(s);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money = v => '$' + Number(v || 0).toLocaleString('es-CO',{maximumFractionDigits:2});
  const date = v => v ? new Date(v).toLocaleDateString('es-CO',{year:'numeric',month:'short',day:'2-digit'}) : '—';
  const dayKey = v => { const d=new Date(v); return Number.isNaN(d.getTime())?'sin-fecha':d.toLocaleDateString('es-CO',{year:'numeric',month:'2-digit',day:'2-digit'}); };
  const unitLabel = n => `${Number(n||0).toLocaleString('es-CO')} unidades`;
  const presentationQty = (units, pack) => { const f=Math.max(1,Number(pack)||1),u=Math.max(0,Number(units)||0),boxes=Math.floor(u/f),loose=u%f; return f===1?u+' unidades':boxes+' cajas × '+f+(loose?' + '+loose+' sueltas':'')+' = '+u+' unidades'; };
  const displayName = v => String(v||'—').trim().toLocaleLowerCase('es-CO')==='anonimo'?'Anónimo':String(v||'—');
  const isOverdue = v => Number.isFinite(new Date(v).getTime()) && (Date.now()-new Date(v).getTime())>14*864e5;
  const factor = p => Math.max(1,Number(p?.unidades_por_caja)||1);
  let orders=[], docs=[], receipts=[], costs=[], audit=[], orderAudit=[], busy=false, active='ordenes';

  function status(msg,error=false){
    const el=$('[data-rm-status]');
    if(el){el.textContent=msg||'';el.classList.toggle('rm-error',!!error)}
  }
  function pill(state){
    const map={aprobada:'Pendiente',parcial:'Parcial',recibida:'Recibida',registrado:'Registrado',conciliado:'Conciliado',con_diferencias:'Con diferencias',anulado:'Anulado'};
    const cls=['recibida','conciliado'].includes(state)?'is-loaded':(['con_diferencias','parcial'].includes(state)?'is-review':'is-pending');
    return '<span class="rm-state '+cls+'">'+esc(map[state]||state||'—')+'</span>';
  }
  async function fetchData(){
    const [o,d,l,r,c,a,oa]=await Promise.all([
      sb.from('ordenes_compra').select('id,numero,proveedor_id,estado,documento_proveedor,creado_en,proveedor:proveedores(nombre),items:ordenes_compra_items(id,producto_id,unidades_solicitadas,unidades_recibidas,costo_unitario_base,producto:productos(id,nombre,codigo,unidades_por_caja))').in('estado',['aprobada','parcial','recibida']).order('creado_en',{ascending:false}),
      sb.from('documentos_proveedor').select('id,proveedor_id,tipo_documento,numero_documento,fecha_emision,subtotal,descuentos,impuestos,flete,total,estado,notas,creado_en,proveedor:proveedores(nombre)').order('creado_en',{ascending:false}).limit(300),
      sb.from('documentos_proveedor_items').select('id,documento_id,orden_item_id,producto_id,descripcion_documento,presentacion_documento,unidades_por_presentacion,cantidad_documentada,unidades_documentadas,precio_por_presentacion,costo_unitario_base,producto:productos(nombre,codigo)').order('creado_en',{ascending:true}).limit(1500),
      sb.from('recepciones_compra').select('id,numero,orden_id,proveedor_id,documento_id,documento_proveedor,recibido_en,proveedor:proveedores(nombre),items:recepciones_compra_items(id,orden_item_id,producto_id,unidades,costo_unitario_base,producto:productos(nombre,codigo))').order('recibido_en',{ascending:false}).limit(500),
      sb.from('historial_costos').select('id,producto_id,proveedor_id,costo_unitario_base,costo_presentacion,unidades_por_presentacion,origen,referencia_id,registrado_por,registrado_en').order('registrado_en',{ascending:false}).limit(300),
      esAdminDrosalud() ? sb.from('auditoria_precios').select('id,producto_id,producto_nombre,campo,valor_anterior,valor_nuevo,usuario_email,rol,motivo,creado_en').order('creado_en',{ascending:false}).limit(300) : Promise.resolve({data:[],error:null}),
      esAdminDrosalud() ? sb.from('ordenes_compra_items_auditoria').select('id,orden_item_id,orden_id,producto_id,campo,valor_anterior,valor_nuevo,motivo,cambiado_por,cambiado_en').order('cambiado_en',{ascending:false}).limit(300) : Promise.resolve({data:[],error:null})
    ]);
    for(const x of [o,d,l,r,c,a,oa]) if(x.error) throw x.error;
    orders=o.data||[]; docs=d.data||[]; receipts=r.data||[]; costs=c.data||[]; audit=a.data||[]; orderAudit=oa.data||[];
    const links=await sb.from('documentos_proveedor_ordenes').select('documento_id,orden_id');
    if(links.error) throw links.error;
    const linesByDoc=new Map();
    (l.data||[]).forEach(x=>{if(!linesByDoc.has(x.documento_id))linesByDoc.set(x.documento_id,[]);linesByDoc.get(x.documento_id).push(x)});
    docs=docs.map(x=>({...x,items:linesByDoc.get(x.id)||[],ordenes:(links.data||[]).filter(y=>y.documento_id===x.id).map(y=>y.orden_id)}));
  }
  function exportExcel(){
    if(typeof XLSX==='undefined'||!XLSX.utils?.aoa_to_sheet){status('No está disponible la librería de Excel.',true);return}
    const rows=[['Tipo','Documento','Fecha','Proveedor','Orden','Producto','Cantidad documento','Unidades documento','Precio presentación','Costo por unidad']];
    docs.forEach(d=>(d.items||[]).forEach(i=>rows.push([d.tipo_documento,d.numero_documento,date(d.fecha_emision),d.proveedor?.nombre||'',d.ordenes?.join(', ')||'',i.descripcion_documento,i.cantidad_documentada,i.unidades_documentadas,i.precio_por_presentacion,i.costo_unitario_base])));
    const wb=XLSX.utils.book_new(),ws=XLSX.utils.aoa_to_sheet(rows);
    ws['!cols']=[{wch:14},{wch:22},{wch:15},{wch:28},{wch:30},{wch:42},{wch:18},{wch:18},{wch:20},{wch:18}];
    XLSX.utils.book_append_sheet(wb,ws,'Compras y recepción');XLSX.writeFile(wb,'compras-recepcion-drosalud.xlsx');
  }
  function setupGlobalHeader(){
    const header=document.querySelector('.app-header');
    const back=document.getElementById('back-home');
    const title=document.getElementById('ttl');
    const exit=document.getElementById('out-top');
    if(!header||!back||!title||!exit)return;
    let exportButton=document.getElementById('rm-global-export');
    if(!exportButton){
      exportButton=document.createElement('button');
      exportButton.id='rm-global-export';
      exportButton.type='button';
      exportButton.className='btn alt';
      exportButton.textContent='Exportar Excel';
      exportButton.addEventListener('click',exportExcel);
      header.insertBefore(exportButton,exit);
    }
    back.textContent='← Volver';
    back.setAttribute('aria-label','Volver al inicio');
    title.textContent='Compras y recepción';
    exit.textContent='Salir';
    exit.classList.remove('bad');
    exit.classList.add('rm-exit');
    document.body.classList.add('rm-recepcion-active');
    const view=document.getElementById('v-recepcion');
    if(view&&!view.dataset.rmHeaderObserver){
      view.dataset.rmHeaderObserver='1';
      new MutationObserver(()=>{
        if(view.hidden){
          document.getElementById('rm-global-export')?.remove();
          back.textContent='← Inicio';
          back.setAttribute('aria-label','Volver al inicio');
          exit.classList.remove('rm-exit');
          exit.classList.add('bad');
          document.body.classList.remove('rm-recepcion-active');
          delete view.dataset.rmHeaderObserver;
        }
      }).observe(view,{attributes:true,attributeFilter:['hidden']});
    }
  }
  function render(){
    setupGlobalHeader();
    const openOrders=orders.filter(o=>['aprobada','parcial'].includes(o.estado));
    const groups=new Map();
    openOrders.forEach(order=>{
      const key=dayKey(order.creado_en);
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(order);
    });
    const orderGroups=[...groups.entries()].map(([key,items])=>({key,label:key==='sin-fecha'?'Sin fecha':date(items[0].creado_en),items}));
    root.innerHTML=`
      <section class="rm-module">
        <p class="rm-intro">Separa lo pedido, lo facturado y lo recibido.</p>
        <nav class="rm-tabs" aria-label="Secciones de compras">
          <button data-rm-tab="ordenes" class="${active==='ordenes'?'active':''}">Órdenes <span class="rm-count">${openOrders.length}</span></button>
          <button data-rm-tab="documentos" class="${active==='documentos'?'active':''}">Facturas / remisiones <span class="rm-count">${docs.length}</span></button>
          <button data-rm-tab="recepciones" class="${active==='recepciones'?'active':''}">Recepciones <span class="rm-count">${receipts.length}</span></button>
          <button data-rm-tab="historial" class="${active==='historial'?'active':''}">Historial de costos <span class="rm-count">${costs.length}</span></button>
        </nav>
        <p class="mut sm" data-rm-status role="status"></p>
        <section class="rm-view" data-rm-view="ordenes" ${active!=='ordenes'?'hidden':''}>
          <div class="rm-panel-head"><h3>Órdenes autorizadas por recibir</h3></div>
          ${orderGroups.map(group=>`
            <section class="rm-date-group">
              <h4 class="rm-date-heading">${esc(group.label)}</h4>
              <div class="rm-table-wrap"><table class="rm-table"><thead><tr><th>Orden</th><th>Proveedor</th><th>Productos</th><th>Pendiente</th><th>Acción</th></tr></thead><tbody>
              ${group.items.map(o=>{
                const rem=(o.items||[]).reduce((s,i)=>s+Math.max(0,Number(i.unidades_solicitadas)-Number(i.unidades_recibidas)),0);
                const detail=(o.items||[]).filter(i=>Number(i.unidades_solicitadas)>Number(i.unidades_recibidas)).slice(0,3).map(i=>{const left=Number(i.unidades_solicitadas)-Number(i.unidades_recibidas);return esc(i.producto?.nombre||'Producto')+': '+presentationQty(left,factor(i.producto))}).join('<br>');
                const overdue=isOverdue(o.creado_en);
                return '<tr><td data-label="Orden"><b>OC-'+esc(o.numero)+'</b>'+(overdue?'<span class="rm-overdue">Atrasada</span>':'')+'</td><td data-label="Proveedor">'+esc(displayName(o.proveedor?.nombre))+'</td><td data-label="Productos">'+(o.items||[]).length+'</td><td data-label="Pendiente">'+unitLabel(rem)+(detail?'<small class="rm-note">'+detail+'</small>':'')+'</td><td data-label="Acción">'+(esAdminDrosalud()?'<button class="btn alt rm-secondary-action" data-rm-correct-order="'+esc(o.id)+'">Corregir orden</button> ':'')+'<button class="btn alt rm-secondary-action" data-rm-doc="'+esc(o.id)+'">Registrar factura / remisión</button></td></tr>';
              }).join('')}
              </tbody></table></div>
            </section>`).join('')||'<div class="rm-empty-state">No hay órdenes autorizadas pendientes.</div>'}
        </section>
        <section class="rm-view" data-rm-view="documentos" ${active!=='documentos'?'hidden':''}>
          <div class="rm-panel-head"><h3>Documentos del proveedor</h3></div>
          <div class="rm-table-wrap"><table class="rm-table"><thead><tr><th>Documento</th><th>Emisión</th><th>Proveedor</th><th>Valor</th><th>Orden</th><th>Estado</th><th></th></tr></thead><tbody>
          ${docs.map(d=>{const linkedOrder=orders.find(o=>d.ordenes?.includes(o.id));const canReceive=d.tipo_documento!=='nota_credito'&&linkedOrder&&['aprobada','parcial'].includes(linkedOrder.estado)&&!['conciliado','anulado'].includes(d.estado);return '<tr><td data-label="Documento"><b>'+esc(d.tipo_documento.toUpperCase())+' '+esc(d.numero_documento)+'</b></td><td data-label="Emisión">'+date(d.fecha_emision)+'</td><td data-label="Proveedor">'+esc(displayName(d.proveedor?.nombre))+'</td><td data-label="Valor">'+money(d.total)+'</td><td data-label="Orden">'+esc(d.ordenes?.map(id=>{const x=orders.find(o=>o.id===id);return x?'OC-'+x.numero:'Orden asociada'}).join(', ')||'—')+'</td><td data-label="Estado">'+pill(d.estado)+'</td><td data-label="Acción">'+(canReceive?'<button class="btn alt full" data-rm-receive="'+esc(d.id)+'">Registrar recepción</button>':(d.tipo_documento==='nota_credito'?'<span class="rm-note">Nota crédito: no genera entrada de inventario</span>':(linkedOrder?.estado==='recibida'?'<span class="rm-note">Orden completa: diferencia pendiente de ajuste</span>':'—')))+'</td></tr>'}).join('')||'<tr><td colspan="7" class="rm-empty">Todavía no hay facturas o remisiones registradas.</td></tr>'}
          </tbody></table></div>
        </section>
        <section class="rm-view" data-rm-view="recepciones" ${active!=='recepciones'?'hidden':''}>
          <div class="rm-panel-head"><h3>Mercancía aceptada e ingresada</h3></div>
          <div class="rm-table-wrap"><table class="rm-table"><thead><tr><th>Recepción</th><th>Fecha</th><th>Proveedor</th><th>Documento</th><th>Productos</th><th>Unidades aceptadas</th></tr></thead><tbody>
          ${receipts.map(r=>'<tr><td data-label="Recepción"><b>REC-'+esc(r.numero)+'</b></td><td data-label="Fecha">'+date(r.recibido_en)+'</td><td data-label="Proveedor">'+esc(displayName(r.proveedor?.nombre))+'</td><td data-label="Documento">'+esc(r.documento_proveedor||'—')+'</td><td data-label="Productos">'+(r.items||[]).length+'</td><td data-label="Unidades aceptadas">'+unitLabel((r.items||[]).reduce((s,i)=>s+Number(i.unidades||0),0))+'</td></tr>').join('')||'<tr><td colspan="6" class="rm-empty">No hay recepciones registradas.</td></tr>'}
          </tbody></table></div>
        </section>
        <section class="rm-view" data-rm-view="historial" ${active!=='historial'?'hidden':''}>
          <div class="rm-panel-head"><h3>Historial de costos de compra</h3></div>
          <div class="rm-table-wrap"><table class="rm-table"><thead><tr><th>Fecha</th><th>Producto</th><th>Origen</th><th>Proveedor</th><th>Costo unidad</th><th>Costo empaque</th><th>Presentación</th></tr></thead><tbody>
          ${costs.map(c=>'<tr><td data-label="Fecha">'+date(c.registrado_en)+'</td><td data-label="Producto"><b>'+esc((P.find(p=>p.id===c.producto_id)||{}).nombre||c.producto_id)+'</b></td><td data-label="Origen">'+esc(c.origen)+'</td><td data-label="Proveedor">'+esc(displayName((docs.find(d=>d.proveedor_id===c.proveedor_id)||{}).proveedor?.nombre))+'</td><td data-label="Costo unidad">'+money(c.costo_unitario_base)+'</td><td data-label="Costo empaque">'+money(c.costo_presentacion)+'</td><td data-label="Presentación">'+esc(c.unidades_por_presentacion)+' und.</td></tr>').join('')||'<tr><td colspan="7" class="rm-empty">No hay cambios de costo registrados.</td></tr>'}
          </tbody></table></div>
          \${esAdminDrosalud()?(
            '<div class="rm-panel-head"><h3>Auditoría de correcciones de órdenes</h3></div><div class="rm-table-wrap"><table class="rm-table"><thead><tr><th>Fecha</th><th>Orden</th><th>Producto</th><th>Campo</th><th>Antes</th><th>Ahora</th><th>Motivo</th></tr></thead><tbody>'+
            (orderAudit.map(a=>'<tr><td data-label="Fecha">'+date(a.cambiado_en)+'</td><td data-label="Orden">OC-'+esc((orders.find(o=>o.id===a.orden_id)||{}).numero||'—')+'</td><td data-label="Producto">'+esc((P.find(p=>p.id===a.producto_id)||{}).nombre||a.producto_id)+'</td><td data-label="Campo">'+esc(a.campo==='unidades_solicitadas'?'Unidades autorizadas':'Costo por unidad')+'</td><td data-label="Antes">'+(a.campo==='unidades_solicitadas'?esc(a.valor_anterior):money(a.valor_anterior))+'</td><td data-label="Ahora">'+(a.campo==='unidades_solicitadas'?esc(a.valor_nuevo):money(a.valor_nuevo))+'</td><td data-label="Motivo">'+esc(a.motivo)+'</td></tr>').join('')||'<tr><td colspan="7" class="rm-empty">No hay correcciones registradas.</td></tr>')+
            '</tbody></table></div>'+
            '<div class="rm-panel-head"><h3>Auditoría de precios del catálogo</h3></div><div class="rm-table-wrap"><table class="rm-table"><thead><tr><th>Fecha</th><th>Producto</th><th>Campo</th><th>Antes</th><th>Ahora</th><th>Usuario</th><th>Motivo</th></tr></thead><tbody>'+
            (audit.map(a=>'<tr><td data-label="Fecha">'+date(a.creado_en)+'</td><td data-label="Producto"><b>'+esc(a.producto_nombre||a.producto_id)+'</b></td><td data-label="Campo">'+esc(a.campo==='precio_compra'?'Costo compra':'Precio venta')+'</td><td data-label="Antes">'+money(a.valor_anterior)+'</td><td data-label="Ahora">'+money(a.valor_nuevo)+'</td><td data-label="Usuario">'+esc(a.usuario_email||'—')+'</td><td data-label="Motivo">'+esc(a.motivo||'No indicado en el registro anterior')+'</td></tr>').join('')||'<tr><td colspan="7" class="rm-empty">No hay cambios de precios registrados.</td></tr>')+
            '</tbody></table></div>'
          ):'<p class="rm-note">La auditoría detallada de cambios de precio está disponible para administración.</p>'}
          <p class="rm-note">Los registros antiguos no tienen motivo porque antes el sistema no lo solicitaba. Los cambios nuevos hechos mediante el formulario de actualización con motivo sí quedarán identificados.</p>
        </section>
      </section>`;
  }
  function openCorrection(order){
    if(!esAdminDrosalud()){status('Solo administración puede corregir una orden.',true);return}
    root.insertAdjacentHTML('beforeend',`
      <div class="rm-overlay" data-rm-overlay><section class="rm-dialog" role="dialog" aria-modal="true">
        <h2>Corregir orden de compra</h2>
        <p class="mut sm">OC-${esc(order.numero)} · ${esc(order.proveedor?.nombre||'Proveedor')}</p>
        <p class="rm-note">Cada cambio queda guardado con usuario, fecha, valor anterior, valor nuevo y motivo. Las cantidades no pueden quedar por debajo de lo recibido o documentado. El costo se registra por unidad base (tableta, sobre, etc.).</p>
        ${(order.items||[]).map(i=>'<article class="rm-line" data-corr-card="'+esc(i.id)+'"><b>'+esc(i.producto?.nombre||'Producto')+'</b><small>Actual: '+esc(i.unidades_solicitadas)+' unidades · Recibidas: '+esc(i.unidades_recibidas)+' · Costo base: '+money(i.costo_unitario_base)+'</small><label>Unidades autorizadas</label><input type="number" min="'+Math.max(1,Number(i.unidades_recibidas)||0)+'" step="1" value="'+esc(i.unidades_solicitadas)+'" data-corr-units><label>Costo por unidad base (COP)</label><input type="number" min="0" step=".01" value="'+esc(i.costo_unitario_base)+'" data-corr-cost><label>Motivo de la corrección</label><textarea rows="2" maxlength="500" data-corr-reason placeholder="Explica por qué se corrige la cantidad o el costo"></textarea><p class="rm-error" data-corr-msg role="alert" hidden></p><button type="button" class="btn alt full" data-corr-save data-item-id="'+esc(i.id)+'">Guardar corrección de esta línea</button></article>').join('')}
        <div class="rm-actions"><button class="btn alt full" data-rm-close>Cerrar</button></div>
      </section></div>`);
  }
  async function saveOrderCorrection(button){
    const overlay=button.closest('[data-rm-overlay]'),card=button.closest('[data-corr-card]');
    const itemId=button.dataset.itemId;
    const msg=card?.querySelector('[data-corr-msg]');
    const showError=value=>{if(msg){msg.textContent=value;msg.hidden=false}};
    const units=Number(card?.querySelector('[data-corr-units]')?.value);
    const cost=Number(card?.querySelector('[data-corr-cost]')?.value);
    const reason=card?.querySelector('[data-corr-reason]')?.value.trim()||'';
    if(!Number.isInteger(units)||units<=0||!Number.isFinite(cost)||cost<0||reason.length<5){showError('Revisa las unidades, el costo y escribe un motivo de al menos 5 caracteres.');return}
    button.disabled=true;button.textContent='Guardando…';
    try{
      const {data,error}=await sb.rpc('corregir_item_orden_compra',{p_orden_item_id:itemId,p_unidades_solicitadas:units,p_costo_unitario_base:cost,p_motivo:reason});
      if(error)throw error;
      for(const order of orders){const item=(order.items||[]).find(x=>x.id===itemId);if(item){item.unidades_solicitadas=units;item.costo_unitario_base=cost;break}}
      const small=card.querySelector('small');
      if(small)small.textContent='Actualizado: '+units.toLocaleString('es-CO')+' unidades · Costo base: '+money(cost);
      if(msg){msg.textContent='Corrección guardada y auditada.';msg.hidden=false;msg.classList.remove('rm-error')}
      button.textContent='Corrección guardada';button.disabled=true;
    }catch(err){showError(err.message||'No se pudo corregir la orden.');button.disabled=false;button.textContent='Reintentar corrección'}
  }
  function openDocument(order){
    const rows=(order.items||[]).map(i=>{
      const f=factor(i.producto),remaining=Math.max(0,Number(i.unidades_solicitadas)-Number(i.unidades_recibidas));
      return {i,f,remaining};
    });
    root.insertAdjacentHTML('beforeend',`
      <div class="rm-overlay" data-rm-overlay><section class="rm-dialog" role="dialog" aria-modal="true">
        <h2>Registrar factura o remisión</h2><p class="mut sm">Orden OC-${esc(order.numero)} · ${esc(order.proveedor?.nombre||'Proveedor')}</p>
        <div class="rm-form-grid">
          <div><label>Tipo</label><select data-doc-type><option value="factura">Factura</option><option value="remision">Remisión</option><option value="otro">Otro</option></select></div>
          <div><label>Número del documento</label><input data-doc-number maxlength="120" placeholder="Ej. DFPS204606"></div>
          <div><label>Fecha de emisión</label><input data-doc-date type="date" value="${new Date().toLocaleDateString('en-CA',{timeZone:'America/Bogota'})}"></div>
          <div><label>Subtotal (COP)</label><input data-doc-sub type="number" min="0" step=".01"></div>
          <div><label>Descuentos</label><input data-doc-discount type="number" min="0" step=".01" value="0"></div>
          <div><label>Impuestos</label><input data-doc-tax type="number" min="0" step=".01" value="0"></div>
          <div><label>Flete</label><input data-doc-freight type="number" min="0" step=".01" value="0"></div>
          <div><label>Total del documento</label><input data-doc-total type="number" min="0" step=".01"></div>
        </div>
        <h3>Productos que aparecen en el documento</h3>
        <p class="mut sm">Registra las cantidades tal como aparecen en el documento del proveedor. Ejemplo: 3 cajas × 20 tabletas = 60 unidades. Escribe el precio de cada caja; Drosalud convierte automáticamente a unidades para el inventario.</p>
        <p class="rm-error" data-rm-dialog-error role="alert" hidden></p>
        <div class="rm-lines">
        ${rows.map(({i,f,remaining})=>'<article class="rm-line"><b>'+esc(i.producto?.nombre||'Producto')+'</b><small>Código '+esc(i.producto?.codigo||'—')+' · Pedido pendiente: '+presentationQty(remaining,f)+'</small><label>Cantidad facturada (cajas/empaques de '+f+' unidades)</label><input type="number" min="0" step="1" value="'+Math.floor(remaining/f)+'" data-doc-qty="'+esc(i.id)+'"><small data-doc-equivalent="'+esc(i.id)+'">Equivalencia: '+(Math.floor(remaining/f)*f)+' unidades</small><label>Precio por caja/empaque (COP)</label><input type="number" min="0" step=".01" value="'+Number(i.costo_unitario_base||0)*f+'" data-doc-price="'+esc(i.id)+'"></article>').join('')}
        </div>
        <label>Observaciones</label><textarea data-doc-notes rows="2" maxlength="500" placeholder="Descuentos, diferencias o notas del proveedor"></textarea>
        <p class="rm-note">Guardar el documento no modifica inventario ni el costo vigente. El costo se actualiza al confirmar la recepción aceptada.</p>
        <div class="rm-actions"><button class="btn full" data-doc-save>Guardar documento</button><button class="btn alt full" data-rm-close>Cancelar</button></div>
      </section></div>`);
    const overlay=$('[data-rm-overlay]');
    overlay.addEventListener('input',e=>{const input=e.target.closest('[data-doc-qty]');if(!input)return;const row=rows.find(x=>x.i.id===input.dataset.docQty),out=$('[data-doc-equivalent="'+input.dataset.docQty+'"]',overlay);if(row&&out)out.textContent='Equivalencia: '+(Math.max(0,Number(input.value)||0)*row.f)+' unidades';});
    $('[data-rm-close]',overlay).onclick=()=>overlay.remove();
    $('[data-doc-save]',overlay).onclick=async e=>{
      if(busy)return;
      const b=e.currentTarget,number=$('[data-doc-number]',overlay).value.trim();
      if(!number){const el=$('[data-rm-dialog-error]',overlay);if(el){el.textContent='Escribe el número de factura o remisión.';el.hidden=false;}else status('Escribe el número de factura o remisión.',true);return}
      const dialogError = message => {const el=$('[data-rm-dialog-error]',overlay);if(el){el.textContent=message;el.hidden=false;}else status(message,true);};
      if(rows.some(({i,f,remaining})=>Number($('[data-doc-qty="'+i.id+'"]',overlay).value)*f>remaining)){
        dialogError('La cantidad del documento supera lo autorizado en la orden. Corrige la cantidad de la orden antes de registrar una caja completa.');
        return;
      }
      const items=rows.map(({i,f})=>({orden_item_id:i.id,descripcion_documento:i.producto?.nombre||'Producto',presentacion_documento:'Empaque x '+f,unidades_por_presentacion:f,cantidad_documentada:Number($('[data-doc-qty="'+i.id+'"]',overlay).value),precio_por_presentacion:Number($('[data-doc-price="'+i.id+'"]',overlay).value)})).filter(x=>x.cantidad_documentada>0);
      if(!items.length||items.some(x=>!Number.isInteger(x.cantidad_documentada)||x.cantidad_documentada<1||!Number.isFinite(x.precio_por_presentacion)||x.precio_por_presentacion<0)){dialogError('Revisa las cantidades y los precios de las líneas.');return}
      const vals=['[data-doc-sub]','[data-doc-discount]','[data-doc-tax]','[data-doc-freight]','[data-doc-total]'].map(s=>$(s,overlay).value);
      if(vals.some(v=>v!==''&&(!Number.isFinite(Number(v))||Number(v)<0))){dialogError('Los importes no pueden ser negativos.');return}
      busy=true;b.disabled=true;b.textContent='Guardando documento…';
      try{
        const {error}=await sb.rpc('registrar_documento_proveedor',{p_orden_id:order.id,p_tipo_documento:$('[data-doc-type]',overlay).value,p_numero_documento:number,p_fecha_emision:$('[data-doc-date]',overlay).value||null,p_subtotal:vals[0]===''?null:Number(vals[0]),p_descuentos:Number(vals[1]||0),p_impuestos:Number(vals[2]||0),p_flete:Number(vals[3]||0),p_total:vals[4]===''?null:Number(vals[4]),p_notas:$('[data-doc-notes]',overlay).value.trim()||null,p_items:items});
        if(error)throw error;
        overlay.remove();active='documentos';await load();status('Documento guardado. Aún no se ha modificado el inventario.');
      }catch(err){dialogError(err.message||'No se pudo guardar el documento.');b.disabled=false;b.textContent='Reintentar guardar'}
      finally{busy=false}
    };
  }
  function openReception(doc){
    if(doc.tipo_documento==='nota_credito'){status('Una nota crédito no es mercancía recibida y no puede generar entradas al inventario.',true);return}
    const linked=orders.find(o=>doc.ordenes?.includes(o.id)) || null;
    const items=doc.items||[];
    const op=crypto.randomUUID();
    const receivedFor=orderItemId=>receipts.filter(r=>r.documento_id===doc.id).flatMap(r=>r.items||[]).filter(i=>i.orden_item_id===orderItemId).reduce((s,i)=>s+Number(i.unidades||0),0);
    root.insertAdjacentHTML('beforeend',`
      <div class="rm-overlay" data-rm-overlay><section class="rm-dialog" role="dialog" aria-modal="true">
        <h2>Confirmar recepción física</h2><p class="mut sm">${esc(doc.tipo_documento.toUpperCase())} ${esc(doc.numero_documento)} · ${esc(doc.proveedor?.nombre||'Proveedor')}</p>
        <p class="rm-note">Solo registra las unidades que llegaron y fueron aceptadas. No incluyas faltantes, averías ni mercancía rechazada como si hubiera ingresado.</p>
        <p class="rm-error" data-rm-dialog-error role="alert" hidden></p>
        <div class="rm-lines">${items.map(i=>{
          const got=receivedFor(i.orden_item_id),left=Math.max(0,Number(i.unidades_documentadas)-got),orderItem=linked?.items?.find(x=>x.id===i.orden_item_id),orderLeft=orderItem?Math.max(0,Number(orderItem.unidades_solicitadas)-Number(orderItem.unidades_recibidas)):left,max=Math.min(left,orderLeft);
          const f=Math.max(1,Number(i.unidades_por_presentacion)||1),maxBoxes=Math.floor(max/f),maxLoose=max%f;
          return '<article class="rm-line"><b>'+esc(i.descripcion_documento||i.producto?.nombre||'Producto')+'</b><small>En el documento: '+presentationQty(i.unidades_documentadas,f)+' · Ya aceptadas: '+presentationQty(got,f)+' · Costo: '+money(i.precio_por_presentacion)+' por empaque</small><label>Cajas/empaques aceptados hoy ('+f+' unidades cada uno)</label><input type="number" min="0" max="'+maxBoxes+'" step="1" value="'+maxBoxes+'" data-rcv-boxes="'+esc(i.orden_item_id)+'"><label>Unidades sueltas aceptadas hoy</label><input type="number" min="0" max="'+Math.max(0,f-1)+'" step="1" value="'+maxLoose+'" data-rcv-loose="'+esc(i.orden_item_id)+'"><small data-rcv-equivalent="'+esc(i.orden_item_id)+'">Equivalencia: '+(maxBoxes*f+maxLoose)+' unidades · Máximo: '+max+' unidades</small></article>';
        }).join('')}</div>
        <label>Observaciones de recepción</label><textarea data-rcv-notes rows="2" maxlength="500" placeholder="Ej. llegaron 2 de 3 cajas; una queda pendiente"></textarea>
        <div class="rm-actions"><button class="btn full" data-rcv-save>Confirmar unidades aceptadas e ingresar al inventario</button><button class="btn alt full" data-rm-close>Cancelar</button></div>
      </section></div>`);
    const overlay=$('[data-rm-overlay]');
    overlay.addEventListener('input',e=>{const input=e.target.closest('[data-rcv-boxes],[data-rcv-loose]');if(!input)return;const id=input.dataset.rcvBoxes||input.dataset.rcvLoose,i=items.find(x=>x.orden_item_id===id),f=Math.max(1,Number(i?.unidades_por_presentacion)||1),boxes=Number($('[data-rcv-boxes="'+id+'"]',overlay).value)||0,loose=Number($('[data-rcv-loose="'+id+'"]',overlay).value)||0,out=$('[data-rcv-equivalent="'+id+'"]',overlay);if(out)out.textContent='Equivalencia: '+(boxes*f+loose)+' unidades';});
    $('[data-rm-close]',overlay).onclick=()=>overlay.remove();
    $('[data-rcv-save]',overlay).onclick=async e=>{
      if(busy)return;const b=e.currentTarget;
      const invalid=items.some(i=>{const f=Math.max(1,Number(i.unidades_por_presentacion)||1),boxes=Number($('[data-rcv-boxes="'+i.orden_item_id+'"]',overlay).value)||0,loose=Number($('[data-rcv-loose="'+i.orden_item_id+'"]',overlay).value)||0,got=receivedFor(i.orden_item_id),left=Math.max(0,Number(i.unidades_documentadas)-got),orderItem=linked?.items?.find(x=>x.id===i.orden_item_id),orderLeft=orderItem?Math.max(0,Number(orderItem.unidades_solicitadas)-Number(orderItem.unidades_recibidas)):left,max=Math.min(left,orderLeft);return boxes<0||loose<0||loose>=f||boxes*f+loose>max});
      const dialogError = message => {const el=$('[data-rm-dialog-error]',overlay);if(el){el.textContent=message;el.hidden=false;}else status(message,true);};
      if(invalid){dialogError('Revisa las cajas y unidades sueltas: la cantidad supera lo pendiente o las unidades sueltas no corresponden.');return}
      const payload=items.map(i=>{const f=Math.max(1,Number(i.unidades_por_presentacion)||1),boxes=Number($('[data-rcv-boxes="'+i.orden_item_id+'"]',overlay).value)||0,loose=Number($('[data-rcv-loose="'+i.orden_item_id+'"]',overlay).value)||0;return {orden_item_id:i.orden_item_id,unidades:boxes*f+loose,costo_unitario_base:Number(i.costo_unitario_base)}}).filter(x=>x.unidades>0);
      if(!payload.length||payload.some(x=>!Number.isInteger(x.unidades)||x.unidades<1)){dialogError('Indica al menos una cantidad aceptada válida.');return}
      busy=true;b.disabled=true;b.textContent='Registrando recepción…';
      try{
        const {error}=await sb.rpc('registrar_recepcion_compra_documentada',{p_orden_id:linked?.id||doc.ordenes?.[0],p_documento_id:doc.id,p_items:payload,p_operacion_id:op,p_notas:$('[data-rcv-notes]',overlay).value.trim()||null});
        if(error)throw error;
        overlay.remove();active='recepciones';await load();window.invCargarDatos?.();status('Recepción confirmada. Las unidades aceptadas ingresaron al inventario y Kardex.');
      }catch(err){dialogError(err.message||'No se pudo registrar la recepción.');b.disabled=false;b.textContent='Reintentar recepción'}
      finally{busy=false}
    };
  }
  async function load(){
    status('Consultando órdenes, documentos y recepciones…');
    try{await fetchData();render();status('Información actualizada. Los documentos y las recepciones se consultan por separado.')}
    catch(e){console.error('Compras y recepción:',e);root.innerHTML='<p class="rm-error">No se pudo cargar Compras y recepción: '+esc(e.message||'Error de conexión')+'</p>'}
  }
  root.addEventListener('click',e=>{
    const tab=e.target.closest('[data-rm-tab]');if(tab){active=tab.dataset.rmTab;render();return}
    if(e.target.closest('[data-rm-back]')){if(typeof show==='function')show('pedidos');return}
    if(e.target.closest('[data-rm-export]')){exportExcel();return}
    const correctionBtn=e.target.closest('[data-rm-correct-order]');if(correctionBtn){const order=orders.find(o=>o.id===correctionBtn.dataset.rmCorrectOrder);if(order)openCorrection(order);return}
    const correctionSave=e.target.closest('[data-corr-save]');if(correctionSave){saveOrderCorrection(correctionSave);return}
    const docBtn=e.target.closest('[data-rm-doc]');if(docBtn){const order=orders.find(o=>o.id===docBtn.dataset.rmDoc);if(order)openDocument(order);return}
    const recBtn=e.target.closest('[data-rm-receive]');if(recBtn){const d=docs.find(x=>x.id===recBtn.dataset.rmReceive);if(d)openReception(d);return}
    if(e.target.closest('[data-rm-close]'))$('[data-rm-overlay]')?.remove();
  });
  window.DrosaludRecepcionMercancia=Object.freeze({load});
})();