/* Floyd Bebidas · stock y ventas — versión en la nube (Firebase) */

/* ================= Utilidades ================= */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmtN = new Intl.NumberFormat('es-AR',{maximumFractionDigits:2});
const money = n => (n < 0 ? '−$ ' : '$ ') + new Intl.NumberFormat('es-AR',{minimumFractionDigits:0,maximumFractionDigits:2}).format(Math.abs(Math.round((n||0)*100)/100));
const num = v => { const n = parseFloat(String(v).replace(',', '.')); return isNaN(n) ? 0 : n; };
const r3 = n => Math.round(n*1000)/1000;
const ymd = d => { const x = new Date(d); return x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0'); };
// Horas siempre en formato 24 h: "04/12/26 23:00 hs"
const dos = n => String(n).padStart(2, '0');
const hhmm = d => dos(d.getHours()) + ':' + dos(d.getMinutes()) + ' hs';
const fechaHora = iso => { const d = new Date(iso); return `${dos(d.getDate())}/${dos(d.getMonth() + 1)}/${String(d.getFullYear()).slice(-2)} ${hhmm(d)}`; };
const norm = s => String(s||'').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'');
const isoDesde = d => new Date(d+'T00:00:00').toISOString();
const isoHasta = h => { const x = new Date(h+'T00:00:00'); x.setDate(x.getDate()+1); return x.toISOString(); };
function toast(msg){ const t=$('#toast'); t.textContent=msg; t.classList.add('on'); clearTimeout(t._h); t._h=setTimeout(()=>t.classList.remove('on'),2600); }
function download(name, text, type='text/plain'){
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text],{type})); a.download = name; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href), 1000);
}
const csvCell = v => { const s = String(v ?? ''); return /[;"\n]/.test(s) ? '"'+s.replace(/"/g,'""')+'"' : s; };
const toCsv = rows => '﻿' + rows.map(r => r.map(csvCell).join(';')).join('\r\n');
const lsGet = k => { try{ return localStorage.getItem(k); }catch(e){ return null; } };
const lsSet = (k,v) => { try{ localStorage.setItem(k,v); }catch(e){} };

/* ================= Firebase ================= */
const CFG = window.FIREBASE_CONFIG || {};
const DUENO = String(window.DUENO || '').toLowerCase();
let fdb, auth, USER = null, CONFIG = null;
const DB = {productos:[], movs:[]};
const VENTAS = {hoy:null, rep:null, hist:null};
let subs = {};
const col = n => fdb.collection('tienda').doc('datos').collection(n);
const cfgRef = () => fdb.collection('tienda').doc('config');
const newId = n => col(n).doc().id;
const inc = n => firebase.firestore.FieldValue.increment(n);
const mail = () => String(USER?.email || '').toLowerCase();
const esDueno = () => mail() === DUENO || (CONFIG?.duenos || []).includes(mail());

const prodById = id => DB.productos.find(p => p.id === id);
// Busca por código de barras o por código interno (en ese orden)
const prodByCode = c => { const s = String(c ?? '').trim(); if(!s) return undefined; return DB.productos.find(p => p.barras === s) || DB.productos.find(p => p.codigo === s); };
const prodByInterno = c => { const s = String(c ?? '').trim(); return s ? DB.productos.find(p => p.codigo === s) : undefined; };
const prodByBarras = c => { const s = String(c ?? '').trim(); return s ? DB.productos.find(p => p.barras === s) : undefined; };
const codTxt = p => p ? (p.codigo ? 'Int. ' + p.codigo : '') + (p.barras ? ' · ' + p.barras : '') : '';
const rubros = () => [...new Set(DB.productos.map(p => p.rubro).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'es'));

function pantalla(estado, msg){
  document.body.classList.toggle('app', estado === 'app');
  $('#pLogo').src = $('header h1 img').src;
  $('#pMsg').innerHTML = msg || '';
  $('#entrar').style.display = estado === 'login' ? '' : 'none';
  $('#pSalir').style.display = estado === 'sinacceso' ? '' : 'none';
}
function pararTodo(){ Object.values(subs).forEach(s => { try{ (s.off || s)(); }catch(e){} }); subs = {}; VENTAS.hoy = VENTAS.rep = VENTAS.hist = null; DB.productos = []; DB.movs = []; RECEP = null; rhKey = ''; CAJA = undefined; CAJA_V = CAJA_G = null; CAJAS_HIST = null; Object.keys(RANGO).forEach(k => RANGO[k] = null); }
function errEscritura(e){ console.error(e); alert('No se pudo guardar en la nube: ' + (e.code === 'permission-denied' ? 'tu cuenta no tiene permiso.' : e.message)); }
function errLectura(e){ console.error(e); if(e.code === 'permission-denied'){ pararTodo(); pantalla('sinacceso', `La cuenta <b>${esc(USER?.email)}</b> no tiene acceso al sistema.<br>Pedile al dueño que la agregue en Ajustes.`); } }

function iniciar(){
  if(!CFG.apiKey){ pantalla('sincfg', 'Falta configurar la conexión con la nube (firebase-config.js).'); return; }
  firebase.initializeApp(CFG);
  auth = firebase.auth(); fdb = firebase.firestore();
  fdb.enablePersistence({synchronizeTabs:true}).catch(() => {});
  auth.getRedirectResult().catch(e => pantalla('login', 'No se pudo entrar: ' + esc(e.message)));
  auth.onAuthStateChanged(async u => {
    pararTodo(); USER = u;
    if(!u){ pantalla('login', 'Sistema de stock y ventas.<br>Entrá con tu cuenta de Google.'); return; }
    pantalla('cargando', 'Entrando…');
    try{
      let snap = await cfgRef().get();
      if(!snap.exists){
        if(mail() !== DUENO) throw {code:'permission-denied'};
        await cfgRef().set({usuarios:[DUENO], duenos:[DUENO], creado:new Date().toISOString()});
      }
    }catch(e){ errLectura(e.code ? e : {code:'permission-denied'}); return; }
    subs.cfg = cfgRef().onSnapshot(s => { CONFIG = s.data() || {}; if(vista === 'respaldo') renderRespaldo(); }, errLectura);
    subs.prod = col('productos').onSnapshot({includeMetadataChanges:true}, s => {
      DB.productos = s.docs.map(d => ({id:d.id, ...d.data()})).filter(p => p.codigo);
      DB.productos.forEach(p => { p.stock = num(p.stock); p.precio = num(p.precio); p.costo = num(p.costo); p.min = num(p.min); });
      pendientes = s.metadata.hasPendingWrites; estadoSync();
      if(!document.body.classList.contains('app')){ pantalla('app'); ir(vista); } else renderSuave();
    }, errLectura);
    subs.movs = col('movs').orderBy('fecha','desc').limit(30).onSnapshot(s => { DB.movs = s.docs.map(d => ({id:d.id, ...d.data()})); if(vista === 'stock') renderStock(); }, errLectura);
    // Caja del día: la que está abierta (si hay) y los últimos cierres
    subs.cajaAb = col('cajas').where('estado','==','abierta').onSnapshot(s => {
      const abiertas = s.docs.map(d => ({id:d.id, ...d.data()})).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
      CAJA = abiertas[0] || null; cajaEscuchar(); renderCajaRel();
    }, errLectura);
    subs.cajaHist = col('cajas').orderBy('fecha','desc').limit(40).onSnapshot(s => { CAJAS_HIST = s.docs.map(d => ({id:d.id, ...d.data()})); if(vista === 'cajadia') renderSuave(); }, errLectura);
    $('#userMail').textContent = u.email;
  });
}
$('#entrar').addEventListener('click', async () => {
  const prov = new firebase.auth.GoogleAuthProvider(); prov.setCustomParameters({prompt:'select_account'});
  try{ await auth.signInWithPopup(prov); }
  catch(e){
    if(/popup|operation-not-supported/.test(e.code || '')){ try{ await auth.signInWithRedirect(prov); return; }catch(e2){ e = e2; } }
    if(e.code !== 'auth/cancelled-popup-request' && e.code !== 'auth/popup-closed-by-user') pantalla('login', 'No se pudo entrar: ' + esc(e.message));
  }
});
$('#salir').addEventListener('click', () => { if(!cart.length || confirm('Hay un ticket sin cobrar. ¿Salir igual?')) auth.signOut(); });
$('#pSalir').addEventListener('click', () => auth.signOut());

let pendientes = false;
function estadoSync(){
  const on = navigator.onLine;
  const el = $('#sync');
  el.classList.toggle('off', !on || pendientes);
  el.textContent = !on ? 'Sin internet (se guarda y se sube solo)' : pendientes ? 'Subiendo…' : 'En línea';
}
addEventListener('online', estadoSync); addEventListener('offline', estadoSync);

/* Ventas: se escuchan por rango de fechas, no todas juntas */
function escucharVentas(k, d, h){
  const key = d + '|' + h;
  if(subs['v_'+k]?.key === key) return;
  subs['v_'+k]?.off();
  VENTAS[k] = null;
  let q = col('ventas');
  if(d) q = q.where('fecha','>=', isoDesde(d));
  if(h) q = q.where('fecha','<', isoHasta(h));
  const off = q.orderBy('fecha').onSnapshot(s => {
    VENTAS[k] = s.docs.map(x => ({id:x.id, ...x.data()}));
    if((k === 'hoy' && vista === 'caja') || (k === 'rep' && vista === 'reportes') || (k === 'hist' && vista === 'ventas')) renderSuave();
  }, errLectura);
  subs['v_'+k] = {key, off};
}

/* ================= Navegación ================= */
let vista = 'caja';
$('#nav').addEventListener('click', e => { const b = e.target.closest('button'); if(b) ir(b.dataset.v); });
function ir(v){
  vista = v;
  $$('#nav button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  $$('.view').forEach(s => s.classList.toggle('on', s.id === 'v-'+v));
  render();
  if(v === 'caja') $('#scan').focus();
}
function render(){
  if(!document.body.classList.contains('app')) return;
  ({caja:renderCaja, cajadia:renderCajaDia, productos:renderProductos, stock:renderStock, recepcion:renderRecepcion, reportes:renderReportes, ventas:renderVentas, respaldo:renderRespaldo})[vista]();
}
/* Re-dibuja por cambios que llegan de otro dispositivo, sin pisar lo que se está escribiendo */
function renderSuave(){
  const a = document.activeElement;
  if(a && a.closest && a.closest('#cart, #sSel, #rcItems') && a.matches('input,select')) return;
  render();
}

/* ================= Búsqueda / autocompletado ================= */
function buscar(q, lim=12){
  const t = norm(q).split(/\s+/).filter(Boolean); if(!t.length) return [];
  return DB.productos.filter(p => { const h = norm(p.codigo+' '+(p.barras||'')+' '+p.desc+' '+p.rubro); return t.every(w => h.includes(w)); }).slice(0, lim);
}
function stockPill(p){
  if(p.stock <= 0) return `<span class="pill out">${fmtN.format(p.stock)}</span>`;
  if(p.stock <= (p.min||0)) return `<span class="pill low">${fmtN.format(p.stock)}</span>`;
  return `<span class="pill">${fmtN.format(p.stock)}</span>`;
}
function setupSugg(input, box, onPick){
  let items = [], hi = 0;
  const draw = () => {
    if(!items.length){ box.style.display='none'; return; }
    box.style.display='block';
    box.innerHTML = items.map((p,i) => `<div data-i="${i}" class="${i===hi?'h':''}"><span>${esc(p.desc)} <span class="muted">· ${esc(codTxt(p))}</span></span><span>${money(p.precio)} · ${stockPill(p)}</span></div>`).join('');
  };
  input.addEventListener('input', () => {
    const q = input.value.replace(/^\d+(?:[.,]\d+)?\*/, '');
    items = q.length >= 2 && !/^\d{6,}$/.test(q) ? buscar(q) : []; hi = 0; draw();
  });
  input.addEventListener('keydown', e => {
    if(e.key === 'ArrowDown' && items.length){ hi = (hi+1)%items.length; draw(); e.preventDefault(); }
    else if(e.key === 'ArrowUp' && items.length){ hi = (hi-1+items.length)%items.length; draw(); e.preventDefault(); }
    else if(e.key === 'Escape'){ items=[]; draw(); }
    else if(e.key === 'Enter'){
      e.preventDefault();
      const raw = input.value.trim(); if(!raw) return;
      const m = raw.match(/^(\d+(?:[.,]\d+)?)\*(.*)$/); const qty = m ? num(m[1]) : 1; const q = m ? m[2].trim() : raw;
      const exact = prodByCode(q);
      const pick = exact || (items.length ? items[hi] : null);
      if(pick){ onPick(pick, qty); input.value=''; items=[]; draw(); }
      else onPick(null, qty, q);
    }
  });
  box.addEventListener('mousedown', e => {
    const d = e.target.closest('[data-i]'); if(!d) return; e.preventDefault();
    const raw = input.value.trim(); const m = raw.match(/^(\d+(?:[.,]\d+)?)\*/);
    onPick(items[+d.dataset.i], m ? num(m[1]) : 1); input.value=''; items=[]; draw(); input.focus();
  });
}

/* ================= Caja ================= */
let cart = [];
setupSugg($('#scan'), $('#sugg'), (p, qty, code) => {
  if(!p){
    if(confirm(`No existe un producto con "${code}". ¿Querés darlo de alta ahora?`)) abrirProducto(null, /^\d+$/.test(code) ? code : '', () => { const np = prodByCode(code); if(np) agregar(np, qty); $('#scan').focus(); });
    return;
  }
  agregar(p, qty);
});
function agregar(p, qty){
  const it = cart.find(i => i.pid === p.id);
  if(it) it.cant += qty; else cart.push({pid:p.id, cant:qty, precio:p.precio, dto:0, dtoTipo:'%'});
  renderCaja();
}
// Ajuste de un renglón del ticket. dtoTipo: '%' / '$' restan (descuento), '+%' / '+$' suman (recargo).
// El valor en $ es el monto total del renglón; el % es sobre el renglón.
const r2 = n => Math.round(n*100)/100;
const esRecargo = it => String(it.dtoTipo || '').startsWith('+');
function ajusteMonto(it){
  const bruto = it.precio*it.cant, v = num(it.dto);
  if(!(v > 0) || bruto <= 0) return 0;
  const enPesos = String(it.dtoTipo).endsWith('$');
  if(esRecargo(it)) return r2(enPesos ? v : bruto * v / 100);
  return r2(enPesos ? Math.min(v, bruto) : bruto * Math.min(v, 100) / 100);
}
const dtoLinea = it => esRecargo(it) ? 0 : ajusteMonto(it);   // lo que se descuenta
const recLinea = it => esRecargo(it) ? ajusteMonto(it) : 0;   // lo que se suma
const netoLinea = it => r2(it.precio*it.cant - dtoLinea(it) + recLinea(it));
const dtoTxt = it => num(it.dto) > 0 ? (esRecargo(it) ? '+' : '−') + (String(it.dtoTipo).endsWith('$') ? money(it.dto) : fmtN.format(it.dto) + '%') : '';
function renderCaja(){
  const hoy = ymd(new Date()); escucharVentas('hoy', hoy, hoy);
  bannerCaja();
  const tb = $('#cart');
  if(!cart.length) tb.innerHTML = `<tr><td colspan="6" class="empty">Escaneá un producto para empezar</td></tr>`;
  else tb.innerHTML = cart.map((it,i) => {
    const p = prodById(it.pid);
    const aviso = !p ? ' <span class="pill out">borrado</span>' : p.stock < it.cant ? ` <span class="pill out" title="Stock insuficiente">stock ${fmtN.format(p.stock)}</span>` : '';
    return `<tr><td>${esc(p?.desc || '(producto borrado)')}${aviso}<div class="muted" style="font-size:12px">${esc(codTxt(p))}</div></td>
      <td class="n">${money(it.precio)}</td>
      <td class="n"><input class="qty" type="number" step="any" min="0" value="${it.cant}" data-i="${i}" data-k="cant"></td>
      <td class="n"><span class="dtobox"><input type="number" step="any" min="0" value="${num(it.dto) || ''}" placeholder="0" data-i="${i}" data-k="dto" title="Descuento"><select data-i="${i}" data-k="dtoTipo" title="Restar (descuento) o sumar (recargo), en % o en $">${[['%','− %'],['$','− $'],['+%','+ %'],['+$','+ $']].map(([v, t]) => `<option value="${v}"${(it.dtoTipo || '%') === v ? ' selected' : ''}>${t}</option>`).join('')}</select></span></td>
      <td class="n">${ajusteMonto(it) ? `<s class="muted" style="font-size:12px">${money(it.precio*it.cant)}</s><br><b>${money(netoLinea(it))}</b><br>${esRecargo(it) ? `<span class="dtopill rec">+${money(recLinea(it))}</span>` : `<span class="dtopill">−${money(dtoLinea(it))}</span>`}` : money(it.precio*it.cant)}</td>
      <td><button class="b sm d" data-del="${i}" title="Quitar">✕</button></td></tr>`;
  }).join('');
  const tot = cartTotal(), dtoTot = r2(cart.reduce((s,i) => s + dtoLinea(i), 0)), recTot = r2(cart.reduce((s,i) => s + recLinea(i), 0));
  $('#cartTotal').textContent = money(tot);
  const u = cart.reduce((s,i)=>s+i.cant,0);
  $('#cartCount').innerHTML = fmtN.format(u) + (u===1?' artículo':' artículos') + (dtoTot ? ` · <span style="color:var(--gold)">descuento −${money(dtoTot)}</span>` : '') + (recTot ? ` · <span style="color:#fb923c">recargo +${money(recTot)}</span>` : '');
  calcVuelto();
  const vh = VENTAS.hoy;
  let porMedio = {};
  (vh || []).forEach(v => Object.entries(pagosDe(v)).forEach(([k, m]) => porMedio[k] = (porMedio[k] || 0) + m));
  const detalle = Object.entries(porMedio).sort((a, b) => b[1] - a[1]).map(([k, m]) => `${esc(k)}: <b style="color:var(--ink)">${money(m)}</b>`).join('<br>');
  $('#hoyResumen').innerHTML = vh == null ? 'Cargando…' : vh.length ? `<b style="color:var(--ink);font-size:20px">${money(vh.reduce((s,v)=>s+v.total,0))}</b><br>${vh.length} ${vh.length===1?'venta':'ventas'} (todas las cajas)<div style="margin-top:8px;font-size:13px">${detalle}</div>` : 'Todavía no hay ventas hoy.';
}
// Cuánto entró por cada medio en una venta (las ventas mixtas traen el detalle en "pagos")
const pagosDe = v => v.pagos && Object.keys(v.pagos).length ? v.pagos : {[v.pago || 'Sin dato']: v.total};
const pagoTxt = v => v.pago === 'Mixto' && v.pagos ? `Mixto<div class="muted" style="font-size:12px">${Object.entries(v.pagos).map(([k, m]) => `${esc(k)} ${money(m)}`).join(' + ')}</div>` : esc(v.pago);
$('#cart').addEventListener('change', e => {
  const i = e.target.dataset.i; if(i == null) return;
  const k = e.target.dataset.k || 'cant', it = cart[+i]; if(!it) return;
  if(k === 'cant'){ const v = num(e.target.value); if(v <= 0) cart.splice(+i, 1); else it.cant = v; }
  else if(k === 'dto'){
    let v = Math.max(0, num(e.target.value));
    if(it.dtoTipo === '%' && v > 100){ v = 100; toast('El descuento en % no puede pasar de 100'); }
    if(it.dtoTipo === '$' && v > it.precio*it.cant){ v = r2(it.precio*it.cant); toast('El descuento no puede ser mayor que el renglón'); }
    it.dto = v;   // los recargos (+% / +$) no tienen tope
  }
  else if(k === 'dtoTipo'){ it.dtoTipo = e.target.value; if(it.dtoTipo === '%' && num(it.dto) > 100) it.dto = 100; }
  renderCaja();
});
$('#cart').addEventListener('keydown', e => { if(e.key === 'Enter' && e.target.matches('input')){ e.preventDefault(); e.target.blur(); $('#scan').focus(); } });
$('#cart').addEventListener('click', e => { const d=e.target.closest('[data-del]'); if(d){ cart.splice(+d.dataset.del,1); renderCaja(); $('#scan').focus(); }});
const cartTotal = () => r2(cart.reduce((s,i) => s + netoLinea(i), 0));
function setPago(p){
  $('#pago').value = p;
  $$('#pagoSeg button').forEach(b => b.classList.toggle('on', b.dataset.p === p));
  calcVuelto();
  if(p === 'Mixto') $('#mxTransf').focus(); else if(p === 'Efectivo') $('#pagaCon').focus();
}
$('#pagoSeg').addEventListener('click', e => { const b = e.target.closest('[data-p]'); if(b) setPago(b.dataset.p); });
// Lee el pago mixto: si el efectivo queda vacío, se toma lo que resta
function leerMixto(tot){
  const t = num($('#mxTransf').value), eVacio = $('#mxEfec').value.trim() === '';
  const e = eVacio ? Math.max(0, tot - t) : num($('#mxEfec').value);
  return {t, e, eVacio, suma: t + e};
}
function calcVuelto(){
  const p = $('#pago').value, tot = cartTotal();
  $('#pagaConWrap').style.display = p === 'Efectivo' ? '' : 'none';
  $('#mixtoWrap').style.display = p === 'Mixto' ? 'flex' : 'none';
  let html = '';
  if(p === 'Efectivo'){
    const pc = num($('#pagaCon').value);
    if(pc > 0) html = pc >= tot ? `Vuelto: <b style="color:var(--ink);font-size:18px">${money(pc-tot)}</b>` : `<span style="color:var(--bad)">Faltan ${money(tot-pc)}</span>`;
  } else if(p === 'Mixto'){
    const {t, e, eVacio, suma} = leerMixto(tot);
    $('#mxEfec').placeholder = tot - t > 0 ? `Resta ${money(tot - t)}` : 'Lo que resta';
    if(t > tot) html = `<span style="color:var(--bad)">La transferencia es mayor que el total</span>`;
    else if(t > 0 || !eVacio){
      html = `Transferencia <b style="color:var(--ink)">${money(t)}</b> + Efectivo <b style="color:var(--ink)">${money(Math.min(e, tot - t))}</b>`;
      html += suma < tot ? `<br><span style="color:var(--bad)">Faltan ${money(tot - suma)}</span>`
            : suma > tot ? `<br>Vuelto: <b style="color:var(--ink);font-size:18px">${money(suma - tot)}</b>`
            : `<br><span class="okpago">Pago completo ✓</span>`;
    } else html = `Total ${money(tot)}: cargá cuánto pasa por transferencia y cuánto en efectivo.`;
  }
  $('#vuelto').innerHTML = html;
}
['#pagaCon','#mxTransf','#mxEfec'].forEach(s => $(s).addEventListener('input', calcVuelto));
['#pagaCon','#mxTransf','#mxEfec'].forEach(s => $(s).addEventListener('keydown', e => {
  if(e.key !== 'Enter') return; e.preventDefault();
  if(s === '#mxTransf') $('#mxEfec').focus(); else cobrar();
}));
$('#vaciar').addEventListener('click', () => { if(cart.length && confirm('¿Cancelar el ticket actual?')){ cart=[]; renderCaja(); $('#scan').focus(); }});
$('#cobrar').addEventListener('click', cobrar);
document.addEventListener('keydown', e => { if(e.key === 'F2' && vista === 'caja' && document.body.classList.contains('app')){ e.preventDefault(); cobrar(); }});
function cobrar(){
  if(!cart.length){ toast('El ticket está vacío'); return; }
  if(cart.some(it => !prodById(it.pid))){ alert('Hay un producto que se borró desde otro dispositivo. Quitalo del ticket.'); return; }
  const faltan = cart.filter(it => prodById(it.pid).stock < it.cant);
  if(faltan.length && !confirm(`Hay ${faltan.length} producto(s) con stock insuficiente en el sistema. ¿Cobrar igual? (el stock quedará negativo)`)) return;
  // "precio" queda como precio unitario final (con descuento o recargo), así los reportes y la ganancia salen reales
  const items = cart.map(it => {
    const p = prodById(it.pid), d = dtoLinea(it), rc = recLinea(it);
    const item = {pid:p.id, codigo:p.codigo, barras:p.barras||'', desc:p.desc, rubro:p.rubro, cant:it.cant, precio: (d || rc) ? netoLinea(it) / it.cant : it.precio, costo:p.costo||0};
    if(d || rc){ item.precioLista = it.precio; item.dto = dtoTxt(it); }
    if(d) item.descuento = d;
    if(rc) item.recargo = rc;
    return item;
  });
  const total = cartTotal(), descuento = r2(items.reduce((s,i) => s + (i.descuento||0), 0)), recargo = r2(items.reduce((s,i) => s + (i.recargo||0), 0));
  const pago = $('#pago').value;
  let pagos, vuelto = 0;
  if(pago === 'Mixto'){
    const {t, e, suma} = leerMixto(total);
    if(t <= 0){ alert('En el pago mixto cargá cuánto pasa por transferencia.'); $('#mxTransf').focus(); return; }
    if(t > total){ alert('La transferencia no puede ser mayor que el total.'); $('#mxTransf').focus(); return; }
    if(suma < total){ alert(`Faltan ${money(total - suma)} para completar el pago.`); $('#mxEfec').focus(); return; }
    if(t >= total){ alert('La transferencia cubre todo el total: elegí "Transferencia" en vez de pago mixto.'); return; }
    pagos = {Transferencia: t, Efectivo: Math.round((total - t)*100)/100};
    vuelto = Math.round((suma - total)*100)/100;
  } else {
    pagos = {[pago]: total};
    if(pago === 'Efectivo'){ const pc = num($('#pagaCon').value); if(pc > 0 && pc < total){ alert(`Con ${money(pc)} faltan ${money(total - pc)}.`); return; } if(pc > total) vuelto = Math.round((pc - total)*100)/100; }
  }
  const b = fdb.batch();
  b.set(col('ventas').doc(newId('ventas')), {fecha:new Date().toISOString(), items, total, descuento, recargo, pago, pagos, vuelto, usuario:mail()});
  items.forEach(i => b.set(col('productos').doc(i.pid), {stock:inc(-i.cant)}, {merge:true}));
  b.commit().catch(errEscritura);   // sin internet queda guardado y se sube solo
  cart=[]; ['#pagaCon','#mxTransf','#mxEfec'].forEach(s => $(s).value = ''); setPago('Efectivo'); renderCaja();
  toast('Venta registrada: ' + money(total) + (vuelto ? ' · vuelto ' + money(vuelto) : '')); $('#scan').focus();
}

/* ================= Productos ================= */
let pSort = {k:'desc', d:1};
$('#pBuscar').addEventListener('input', renderProductos);
$('#pRubro').addEventListener('change', renderProductos);
$$('#v-productos th.s').forEach(th => th.addEventListener('click', () => { pSort = {k:th.dataset.k, d: pSort.k===th.dataset.k ? -pSort.d : 1}; renderProductos(); }));
function fillRubroSelect(sel, todos='Todos los rubros'){
  const v = sel.value; sel.innerHTML = `<option value="">${todos}</option>` + rubros().map(r => `<option>${esc(r)}</option>`).join(''); sel.value = rubros().includes(v) ? v : '';
}
function renderProductos(){
  fillRubroSelect($('#pRubro'));
  const q = $('#pBuscar').value, r = $('#pRubro').value;
  let list = q.trim() ? buscar(q, 100000) : DB.productos.slice();
  if(r) list = list.filter(p => p.rubro === r);
  const {k,d} = pSort;
  list.sort((a,b) => typeof a[k] === 'number' ? (a[k]-b[k])*d : String(a[k]||'').localeCompare(String(b[k]||''),'es',{numeric:true})*d);
  $('#pTabla').innerHTML = list.length ? list.map(p => `<tr>
    <td>${esc(p.codigo)}</td><td>${p.barras ? esc(p.barras) : '<span class="muted">—</span>'}</td><td>${esc(p.desc)}</td><td><span class="pill">${esc(p.rubro)}</span></td>
    <td class="n">${p.costo ? money(p.costo) : '<span class="muted">—</span>'}</td><td class="n"><b>${money(p.precio)}</b></td><td class="n">${stockPill(p)}</td>
    <td class="n"><button class="b sm" data-ed="${p.id}">Editar</button> <button class="b sm d" data-rm="${p.id}">Borrar</button></td></tr>`).join('')
    : `<tr><td colspan="8" class="empty">${DB.productos.length ? 'Sin resultados' : 'Todavía no hay productos. Tocá “+ Nuevo producto”.'}</td></tr>`;
}
$('#pTabla').addEventListener('click', e => {
  const ed = e.target.closest('[data-ed]'), rm = e.target.closest('[data-rm]');
  if(ed) abrirProducto(prodById(ed.dataset.ed));
  if(rm){ const p = prodById(rm.dataset.rm); if(p && confirm(`¿Borrar "${p.desc}"? Las ventas ya registradas se conservan.`)) col('productos').doc(p.id).delete().catch(errEscritura); }
});
$('#pNuevo').addEventListener('click', () => abrirProducto(null));
$('#pCsv').addEventListener('click', () => {
  download('productos.csv', toCsv([['codigo','descripcion','rubro','costo','precio','stock','minimo','codigo_barras'], ...DB.productos.map(p => [p.codigo,p.desc,p.rubro,p.costo||'',p.precio,p.stock,p.min||0,p.barras||''])]), 'text/csv');
});

let editando = null, despuesDeGuardar = null;
const esBarras = c => /^\d{7,}$/.test(String(c||'').trim());   // los códigos de barras tienen 8 a 14 dígitos
function proximoInterno(){
  let n = 0; DB.productos.forEach(p => { if(/^\d+$/.test(p.codigo)) n = Math.max(n, +p.codigo); });
  return String(n + 1);
}
function abrirProducto(p, codigo='', cb=null){
  editando = p ? p.id : null; despuesDeGuardar = cb;
  $('#fTitulo').textContent = p ? 'Editar producto' : 'Nuevo producto';
  if(p){ $('#fCodigo').value = p.codigo || ''; $('#fBarras').value = p.barras || ''; }
  else if(esBarras(codigo)){ $('#fBarras').value = codigo; $('#fCodigo').value = proximoInterno(); }
  else { $('#fCodigo').value = codigo || proximoInterno(); $('#fBarras').value = ''; }
  $('#fDesc').value = p?.desc ?? ''; $('#fRubro').value = p?.rubro ?? '';
  $('#fCosto').value = p?.costo || ''; $('#fPrecio').value = p?.precio ?? ''; $('#fMin').value = p?.min ?? 0; $('#fStock').value = p?.stock ?? 0;
  $('#fStockWrap').style.display = p ? 'none' : '';
  $('#rubrosList').innerHTML = rubros().map(r => `<option value="${esc(r)}">`).join('');
  margen(); $('#dlgProd').showModal(); (p || codigo ? $('#fDesc') : $('#fBarras')).focus();
}
function margen(){
  const c = num($('#fCosto').value), pr = num($('#fPrecio').value);
  $('#fMargen').textContent = c > 0 && pr > 0 ? `Margen: ${fmtN.format((pr-c)/c*100)} % (${money(pr-c)} por unidad)` : '';
}
$('#fCosto').addEventListener('input', margen); $('#fPrecio').addEventListener('input', margen);
$('#fCancel').addEventListener('click', () => $('#dlgProd').close());
$('#fCodigo').addEventListener('keydown', e => { if(e.key==='Enter'){ e.preventDefault(); $('#fBarras').focus(); }});
$('#fBarras').addEventListener('keydown', e => { if(e.key==='Enter'){ e.preventDefault(); $('#fDesc').focus(); }});   // el lector manda Enter al final
$('#fGen').addEventListener('click', () => { $('#fCodigo').value = proximoInterno(); });
$('#fProd').addEventListener('submit', e => {
  e.preventDefault();
  const codigo = $('#fCodigo').value.trim(), barras = $('#fBarras').value.trim(), desc = $('#fDesc').value.trim(), rubro = $('#fRubro').value.trim();
  const choque = [prodByInterno(codigo), prodByBarras(codigo), barras && prodByBarras(barras), barras && prodByInterno(barras)].find(o => o && o.id !== editando);
  if(choque){ alert(`Ese código ya lo usa "${choque.desc}" (${codTxt(choque)}).`); return; }
  const rub = rubros().find(r => norm(r) === norm(rubro)) || rubro;
  const datos = {codigo, barras, desc, rubro:rub, costo:num($('#fCosto').value), precio:num($('#fPrecio').value), min:num($('#fMin').value)};
  if(editando) col('productos').doc(editando).set(datos, {merge:true}).catch(errEscritura);
  else {
    const id = newId('productos'), stock = num($('#fStock').value), alta = new Date().toISOString();
    const b = fdb.batch();
    b.set(col('productos').doc(id), {...datos, stock, alta});
    if(stock) b.set(col('movs').doc(newId('movs')), {fecha:alta, pid:id, desc, tipo:'Stock inicial', cant:stock, nota:'', usuario:mail()});
    b.commit().catch(errEscritura);
  }
  $('#dlgProd').close(); toast('Producto guardado');
  if(despuesDeGuardar){ const f = despuesDeGuardar; despuesDeGuardar = null; setTimeout(f, 50); }
});

/* ================= Stock ================= */
let sSel = null;
setupSugg($('#sScan'), $('#sSugg'), (p, qty, code) => {
  if(!p){ if(confirm(`No existe "${code}". ¿Darlo de alta?`)) abrirProducto(null, /^\d+$/.test(code)?code:''); return; }
  sSel = p.id; renderSel();
});
function renderSel(){
  const p = sSel && prodById(sSel);
  if(!p){ $('#sSel').innerHTML=''; return; }
  $('#sSel').innerHTML = `<div style="border:1px solid var(--line);border-radius:8px;padding:12px">
    <div><b>${esc(p.desc)}</b> <span class="muted">· ${esc(codTxt(p))} · ${esc(p.rubro)}</span></div>
    <div class="muted" style="margin:4px 0 10px">Stock actual: ${stockPill(p)}</div>
    <div class="row">
      <label>Tipo<select id="mTipo"><option value="aj">Ajuste a cantidad exacta (conteo)</option><option value="baja">Baja / rotura / vencido (resta)</option></select></label>
      <label>Cantidad<input id="mCant" type="number" step="any" style="width:110px"></label>
      <label>Nuevo costo (opcional)<input id="mCosto" type="number" step="any" style="width:130px" placeholder="${p.costo||''}"></label>
      <label style="flex:1;min-width:140px">Nota<input id="mNota" placeholder="Proveedor, remito…"></label>
      <button class="b p" id="mOk">Registrar</button>
    </div></div>`;
  $('#mCant').focus();
  $('#mCant').addEventListener('keydown', e => { if(e.key==='Enter') $('#mOk').click(); });
  $('#mOk').addEventListener('click', () => {
    const p = prodById(sSel); if(!p) return;
    const t = $('#mTipo').value, c = num($('#mCant').value);
    if(!$('#mCant').value){ toast('Ingresá una cantidad'); return; }
    let delta, tipo, cambio;
    if(t==='ing'){ delta = c; tipo='Ingreso'; cambio = {stock:inc(delta)}; }
    else if(t==='baja'){ delta = -Math.abs(c); tipo='Baja'; cambio = {stock:inc(delta)}; }
    else { delta = r3(c - p.stock); tipo='Ajuste'; cambio = {stock:c}; }
    if($('#mCosto').value) cambio.costo = num($('#mCosto').value);
    const b = fdb.batch();
    b.set(col('productos').doc(p.id), cambio, {merge:true});
    b.set(col('movs').doc(newId('movs')), {fecha:new Date().toISOString(), pid:p.id, desc:p.desc, tipo, cant:delta, nota:$('#mNota').value.trim(), usuario:mail()});
    b.commit().catch(errEscritura);
    toast(`${tipo} registrado. Stock: ${fmtN.format(r3(t==='aj' ? c : p.stock + delta))}`); sSel=null; $('#sSel').innerHTML=''; $('#sScan').focus();
  });
}
function renderStock(){
  const valCosto = DB.productos.reduce((s,p)=>s+Math.max(0,p.stock)*(p.costo||0),0);
  const valVenta = DB.productos.reduce((s,p)=>s+Math.max(0,p.stock)*p.precio,0);
  const bajo = DB.productos.filter(p => p.stock <= (p.min||0)).sort((a,b)=>(a.stock-(a.min||0))-(b.stock-(b.min||0)));
  const sin = DB.productos.filter(p => p.stock <= 0).length;
  $('#sKpis').innerHTML = [
    ['Productos', fmtN.format(DB.productos.length)], ['Valor del stock (costo)', money(valCosto)], ['Valor del stock (venta)', money(valVenta)],
    ['Para reponer', fmtN.format(bajo.length)], ['Sin stock', fmtN.format(sin)]
  ].map(([l,v]) => `<div class="kpi"><div class="l">${l}</div><div class="v">${v}</div></div>`).join('');
  $('#sBajo').innerHTML = bajo.length ? bajo.map(p => `<tr><td>${esc(p.desc)}<div class="muted" style="font-size:12px">${esc(p.rubro)}</div></td><td class="n">${stockPill(p)}</td><td class="n">${fmtN.format(p.min||0)}</td></tr>`).join('') : `<tr><td colspan="3" class="empty">Todo en orden 👍</td></tr>`;
  const mv = DB.movs;
  $('#sMovs').innerHTML = mv.length ? mv.map(m => `<tr><td>${fechaHora(m.fecha)}</td><td>${esc(prodById(m.pid)?.desc || m.desc)}</td><td>${esc(m.tipo)}</td><td class="n">${m.cant>0?'+':''}${fmtN.format(m.cant)}</td><td class="muted">${esc(m.nota)}</td></tr>`).join('') : `<tr><td colspan="5" class="empty">Sin movimientos</td></tr>`;
  const p = sSel && prodById(sSel);
  if(p && !$('#sSel').contains(document.activeElement)) renderSel();
}

/* ================= Caja del día: apertura, gastos y cierre ================= */
// CAJA: undefined = cargando, null = no hay caja abierta, objeto = caja abierta
let CAJA = undefined, CAJA_V = null, CAJA_G = null, CAJAS_HIST = null;
const RANGO = {};   // listas por rango de fechas (gastos para Reportes y para el historial)
const TIPOS_GASTO_OPERATIVO = ['Gasto del local', 'Pago a empleado', 'Otro egreso'];   // los que restan de la ganancia en Reportes
const horaTxt = iso => hhmm(new Date(iso));

function escucharRango(clave, coleccion, d, h, alCambiar){
  const key = coleccion + '|' + d + '|' + h;
  if(subs['r_' + clave]?.key === key) return;
  subs['r_' + clave]?.off(); RANGO[clave] = null;
  let q = col(coleccion);
  if(d) q = q.where('fecha', '>=', isoDesde(d));
  if(h) q = q.where('fecha', '<', isoHasta(h));
  const off = q.orderBy('fecha').onSnapshot(s => { RANGO[clave] = s.docs.map(x => ({id:x.id, ...x.data()})); alCambiar && alCambiar(); }, errLectura);
  subs['r_' + clave] = {key, off};
}
// Ventas y movimientos de la caja abierta
function cajaEscuchar(){
  const id = CAJA ? CAJA.id : '';
  if(subs.cajaV && subs.cajaV.key === id) return;
  subs.cajaV?.off(); subs.cajaG?.off(); delete subs.cajaV; delete subs.cajaG; CAJA_V = CAJA_G = null;
  if(!CAJA) return;
  const offV = col('ventas').where('fecha', '>=', CAJA.fecha).orderBy('fecha').onSnapshot(s => { CAJA_V = s.docs.map(x => ({id:x.id, ...x.data()})); renderCajaRel(); }, errLectura);
  const offG = col('gastos').where('cajaId', '==', CAJA.id).onSnapshot(s => { CAJA_G = s.docs.map(x => ({id:x.id, ...x.data()})).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha))); renderCajaRel(); }, errLectura);
  subs.cajaV = {key:id, off:offV}; subs.cajaG = {key:id, off:offG};
}
function renderCajaRel(){ if(vista === 'cajadia' || vista === 'caja') renderSuave(); }

// Cuenta del efectivo: inicial + ventas en efectivo + ingresos − gastos/retiros en efectivo
function resumenCaja(caja = CAJA, ventas = CAJA_V || [], gastos = CAJA_G || []){
  let ventasEf = 0, ventasTr = 0, ventasOtros = 0, egresos = 0, ingresos = 0, egresosTr = 0, ingresosTr = 0, nTr = 0;
  ventas.forEach(v => Object.entries(pagosDe(v)).forEach(([k, m]) => { if(k === 'Efectivo') ventasEf += m; else if(k === 'Transferencia'){ ventasTr += m; nTr++; } else ventasOtros += m; }));
  gastos.forEach(g => {
    const ef = g.medio === 'Efectivo';
    if(g.signo > 0){ if(ef) ingresos += g.monto; else ingresosTr += g.monto; }
    else { if(ef) egresos += g.monto; else egresosTr += g.monto; }
  });
  const inicial = num(caja?.apertura?.monto);
  return {inicial, ventasEf:r2(ventasEf), ventasTr:r2(ventasTr), ventasOtros:r2(ventasOtros), ventasTot:r2(ventasEf + ventasTr + ventasOtros), nVentas:ventas.length, nTr,
    egresos:r2(egresos), ingresos:r2(ingresos), esperado:r2(inicial + ventasEf + ingresos - egresos),
    egresosTr:r2(egresosTr), ingresosTr:r2(ingresosTr), netoTr:r2(ventasTr + ingresosTr - egresosTr), egresosOtros:r2(egresosTr)};
}

// Aviso arriba del cobro, en la pestaña Caja
function bannerCaja(){
  const el = $('#cajaEstado'); if(!el) return;
  if(CAJA === undefined){ el.innerHTML = ''; return; }
  if(!CAJA){ el.innerHTML = `<div class="card" style="border-color:var(--warn);padding:12px 16px"><b style="color:var(--warn)">La caja del día está cerrada.</b> <span class="muted" style="font-size:13px">Las ventas se guardan igual, pero abrila para controlar el efectivo.</span><div style="margin-top:8px"><button class="b sm p" data-ir="cajadia">Abrir caja</button></div></div>`; return; }
  const r = resumenCaja();
  el.innerHTML = `<div class="card" style="padding:10px 16px;display:flex;align-items:center;gap:10px;flex-wrap:wrap"><span class="pill ok">Caja abierta</span><span class="muted" style="font-size:13px">desde las ${horaTxt(CAJA.fecha)}</span><span class="spacer"></span><span class="muted" style="font-size:13px">Efectivo en caja</span><b>${CAJA_V == null || CAJA_G == null ? '…' : money(r.esperado)}</b><button class="b sm" data-ir="cajadia">Ver</button></div>`;
}
document.addEventListener('click', e => { const b = e.target.closest('[data-ir]'); if(b){ e.preventDefault(); ir(b.dataset.ir); } });

function difTxt(dif){
  if(Math.abs(dif) < 0.005) return `<span class="okpago">Cierra justo ✓</span>`;
  return dif > 0 ? `<span style="color:var(--gold);font-weight:600">Sobran ${money(dif)}</span>` : `<span style="color:var(--bad);font-weight:600">Faltan ${money(-dif)}</span>`;
}
function calcDif(){
  const v = $('#ciContado').value.trim();
  $('#ciDif').innerHTML = v === '' || !CAJA ? '' : difTxt(r2(num(v) - resumenCaja().esperado));
}
$('#ciContado').addEventListener('input', calcDif);

function renderCajaDia(){
  $('#cdCerrada').style.display = CAJA === null ? '' : 'none';
  $('#cdAbierta').style.display = CAJA ? '' : 'none';
  if(CAJA){
    const r = resumenCaja(), cargando = CAJA_V == null || CAJA_G == null;
    const ed = CAJA.apertura?.ediciones || [], ult = ed[ed.length - 1];
    $('#cdInfo').textContent = `desde el ${fechaHora(CAJA.fecha)} · la abrió ${CAJA.apertura?.usuario || '—'}${CAJA.apertura?.nota ? ' · ' + CAJA.apertura.nota : ''}`
      + (ult ? ` · efectivo inicial corregido de ${money(ed[0].anterior)} a ${money(ult.nuevo)} (${horaTxt(ult.fecha)})` : '');
    const sub = t => `<div class="muted" style="font-size:12px;font-weight:400">${t}</div>`;
    const k = [
      ['Efectivo inicial', money(r.inicial)],
      ['Ventas en efectivo', money(r.ventasEf) + sub(`${r.nVentas} ${r.nVentas === 1 ? 'venta' : 'ventas'} en total`)],
      ['Gastos y retiros en efectivo', `<span style="color:var(--bad)">−${money(r.egresos)}</span>`]
    ];
    if(r.ingresos) k.push(['Ingresos de dinero en efectivo', '+' + money(r.ingresos)]);
    if(r.ventasOtros) k.push(['Otros medios', money(r.ventasOtros)]);
    k.push(['Efectivo que debería haber', `<span style="color:var(--gold)">${cargando ? '…' : money(r.esperado)}</span>`]);
    const kt = [
      ['Ventas por transferencia', money(r.ventasTr) + sub(`${r.nTr} ${r.nTr === 1 ? 'cobro' : 'cobros'}`)],
      ['Gastos y pagos por transferencia', `<span style="color:var(--bad)">−${money(r.egresosTr)}</span>`]
    ];
    if(r.ingresosTr) kt.push(['Ingresos por transferencia', '+' + money(r.ingresosTr)]);
    kt.push(['Neto en transferencias', `<span style="color:${r.netoTr >= 0 ? '#60a5fa' : 'var(--bad)'}">${cargando ? '…' : money(r.netoTr)}</span>` + sub('lo que quedó en la cuenta hoy')]);
    const kpiHtml = arr => arr.map(([l, v]) => `<div class="kpi"><div class="l">${l}</div><div class="v">${v}</div></div>`).join('');
    $('#cdKpis').innerHTML = kpiHtml(k);
    $('#cdKpisTr').innerHTML = kpiHtml(kt);
    $('#cdEsperado').textContent = cargando ? '…' : money(r.esperado);
    const movs = (CAJA_G || []).slice().reverse();
    $('#cdMovs').innerHTML = CAJA_G == null ? `<tr><td colspan="6" class="empty">Cargando…</td></tr>` : movs.length ? movs.map(g => `<tr>
      <td>${horaTxt(g.fecha)}</td><td>${esc(g.tipo)}</td><td>${esc(g.detalle || '—')}<div class="muted" style="font-size:12px">${esc(g.usuario || '')}</div></td>
      <td>${g.medio === 'Efectivo' ? 'Efectivo' : '<span class="muted">' + esc(g.medio) + '</span>'}</td>
      <td class="n"><b style="color:${g.signo > 0 ? '#4ade80' : 'var(--bad)'}">${g.signo > 0 ? '+' : '−'}${money(g.monto)}</b></td>
      <td><button class="b sm d" data-delg="${g.id}" title="Borrar este movimiento">✕</button></td></tr>`).join('')
      : `<tr><td colspan="6" class="empty">Todavía no hay gastos ni retiros en esta caja</td></tr>`;
    calcDif();
  }
  // cierres anteriores
  const cerradas = (CAJAS_HIST || []).filter(c => c.estado === 'cerrada');
  $('#cdHist').innerHTML = CAJAS_HIST == null ? `<tr><td colspan="9" class="empty">Cargando…</td></tr>` : cerradas.length ? cerradas.map(c => {
    const ci = c.cierre || {}, r = ci.resumen || {};
    const egrTr = num(r.egresosTr ?? r.egresosOtros), entTr = r2(num(r.ventasTr) + num(r.ingresosTr)), netoTr = r.netoTr ?? r2(entTr - egrTr);
    return `<tr><td>${fechaHora(c.fecha)}<div class="muted" style="font-size:12px">${esc(c.apertura?.usuario || '')}</div></td>
      <td>${ci.fecha ? fechaHora(ci.fecha) : '—'}<div class="muted" style="font-size:12px">${esc(ci.usuario || '')}</div></td>
      <td class="n">${money(r.inicial)}</td><td class="n">${money(r.ventasEf)}</td>
      <td class="n" style="color:var(--bad)">${money(-num(r.egresos))}${num(r.ingresos) ? `<div class="muted" style="font-size:12px">+${money(r.ingresos)} ingresado</div>` : ''}</td><td class="n">${money(ci.esperado)}</td><td class="n"><b>${money(ci.contado)}</b></td>
      <td class="n">${difTxt(num(ci.diferencia))}${ci.nota ? `<div class="muted" style="font-size:12px">${esc(ci.nota)}</div>` : ''}</td>
      <td class="n"><span class="muted" style="font-size:12px">${money(entTr)} − ${money(egrTr)}</span><br><b style="color:#60a5fa">${money(netoTr)}</b></td></tr>`;
  }).join('') : `<tr><td colspan="9" class="empty">Todavía no se cerró ninguna caja</td></tr>`;
  // historial de gastos por fechas
  escucharRango('gh', 'gastos', $('#ghDesde').value, $('#ghHasta').value, () => { if(vista === 'cajadia') renderSuave(); });
  const gs = RANGO.gh;
  if(gs == null){ $('#ghTabla').innerHTML = `<tr><td colspan="5" class="empty">Cargando…</td></tr>`; $('#ghResumen').textContent = ''; }
  else {
    const egr = gs.filter(g => g.signo < 0), porTipo = {};
    egr.forEach(g => porTipo[g.tipo] = (porTipo[g.tipo] || 0) + g.monto);
    const egrEf = egr.filter(g => g.medio === 'Efectivo').reduce((s, g) => s + g.monto, 0), egrTr = egr.filter(g => g.medio !== 'Efectivo').reduce((s, g) => s + g.monto, 0);
    $('#ghResumen').innerHTML = egr.length ? `Total gastado: <b style="color:var(--ink)">${money(egr.reduce((s, g) => s + g.monto, 0))}</b> (💵 efectivo ${money(egrEf)} · 🏦 transferencia ${money(egrTr)})<br>` + Object.entries(porTipo).sort((a, b) => b[1] - a[1]).map(([t, m]) => `${esc(t)} ${money(m)}`).join(' · ') : '';
    $('#ghTabla').innerHTML = gs.length ? gs.slice().reverse().map(g => `<tr><td>${fechaHora(g.fecha)}</td><td>${esc(g.tipo)}</td><td>${esc(g.detalle || '—')}</td><td>${esc(g.medio)}</td>
      <td class="n" style="color:${g.signo > 0 ? '#4ade80' : 'var(--bad)'}">${g.signo > 0 ? '+' : '−'}${money(g.monto)}</td></tr>`).join('') : `<tr><td colspan="5" class="empty">No hay gastos en estas fechas</td></tr>`;
  }
}
$('#ghDesde').value = ymd(new Date(Date.now() - 29*864e5)); $('#ghHasta').value = ymd(new Date());
['#ghDesde', '#ghHasta'].forEach(s => $(s).addEventListener('change', renderCajaDia));

$('#apAbrir').addEventListener('click', async () => {
  const txt = $('#apMonto').value.trim(), monto = num(txt);
  if(txt === '' && !confirm('No cargaste el efectivo inicial. ¿Abrir la caja con $0?')) return;
  if(monto < 0){ toast('El monto no puede ser negativo'); return; }
  try{ const ya = await col('cajas').where('estado', '==', 'abierta').get(); if(!ya.empty){ toast('Ya hay una caja abierta'); return; } }catch(e){ /* sin conexión: se sigue */ }
  const ahora = new Date().toISOString();
  col('cajas').doc(newId('cajas')).set({estado:'abierta', fecha:ahora, apertura:{monto, usuario:mail(), nota:$('#apNota').value.trim()}}).catch(errEscritura);
  $('#apMonto').value = ''; $('#apNota').value = '';
  toast('Caja abierta con ' + money(monto));
});

$('#apEditar').addEventListener('click', () => {
  if(!CAJA) return;
  const actual = num(CAJA.apertura?.monto);
  const txt = prompt(`Efectivo inicial de la caja (ahora: ${money(actual)}).\nEscribí el monto correcto:`, String(actual));
  if(txt == null) return;
  const nuevo = num(txt.replace(/\./g, '').replace(',', '.'));
  if(txt.trim() === '' || nuevo < 0 || isNaN(nuevo)){ toast('Monto no válido'); return; }
  if(nuevo === actual){ toast('Quedó igual'); return; }
  const ediciones = (CAJA.apertura?.ediciones || []).concat({fecha:new Date().toISOString(), usuario:mail(), anterior:actual, nuevo});
  col('cajas').doc(CAJA.id).set({apertura:{...CAJA.apertura, monto:nuevo, ediciones}}, {merge:true}).catch(errEscritura);
  toast(`Efectivo inicial: ${money(actual)} → ${money(nuevo)}`);
});
$('#gTipo').addEventListener('change', () => {
  const ing = $('#gTipo').value === 'Ingreso de dinero';
  $('#gMedio').options[0].text = ing ? 'Efectivo (entra a la caja)' : 'Efectivo de la caja';
  $('#gMedio').options[1].text = ing ? 'Transferencia (entra a la cuenta)' : 'Transferencia (sale de la cuenta)';
});
$('#gMonto').addEventListener('keydown', e => { if(e.key === 'Enter'){ e.preventDefault(); $('#gGuardar').click(); } });
$('#gGuardar').addEventListener('click', () => {
  if(!CAJA){ toast('Primero abrí la caja'); return; }
  const monto = r2(num($('#gMonto').value)), tipo = $('#gTipo').value, detalle = $('#gDetalle').value.trim();
  if(!(monto > 0)){ toast('Cargá el monto'); $('#gMonto').focus(); return; }
  const signo = tipo === 'Ingreso de dinero' ? 1 : -1, medio = $('#gMedio').value;
  if(signo < 0 && medio === 'Efectivo'){
    const hay = resumenCaja().esperado;
    if(monto > hay && !confirm(`En la caja debería haber ${money(hay)} y vas a sacar ${money(monto)}. ¿Registrar igual?`)) return;
  }
  if(!detalle && tipo !== 'Ingreso de dinero' && !confirm('No pusiste el detalle (para qué fue). ¿Registrar igual?')) return;
  col('gastos').doc(newId('gastos')).set({fecha:new Date().toISOString(), cajaId:CAJA.id, tipo, detalle, monto, medio, signo, usuario:mail()}).catch(errEscritura);
  $('#gMonto').value = ''; $('#gDetalle').value = '';
  toast(`${tipo}: ${signo > 0 ? '+' : '−'}${money(monto)}${medio === 'Efectivo' ? '' : ' (por ' + medio.toLowerCase() + ')'}`);
});
$('#cdMovs').addEventListener('click', e => {
  const b = e.target.closest('[data-delg]'); if(!b) return;
  const g = (CAJA_G || []).find(x => x.id === b.dataset.delg); if(!g) return;
  if(confirm(`¿Borrar "${g.tipo}${g.detalle ? ' · ' + g.detalle : ''}" por ${money(g.monto)}?`)) col('gastos').doc(g.id).delete().catch(errEscritura);
});

$('#ciCerrar').addEventListener('click', () => {
  if(!CAJA) return;
  if(CAJA_V == null || CAJA_G == null){ toast('Esperá a que terminen de cargar las ventas'); return; }
  const txt = $('#ciContado').value.trim();
  if(txt === ''){ toast('Contá el efectivo y cargalo en "Efectivo contado"'); $('#ciContado').focus(); return; }
  const contado = r2(num(txt)), r = resumenCaja(), dif = r2(contado - r.esperado);
  const resumenTxt = `Efectivo inicial: ${money(r.inicial)}\nVentas en efectivo: ${money(r.ventasEf)}\nVentas por transferencia: ${money(r.ventasTr)} (no están en la caja)\nGastos y retiros en efectivo: −${money(r.egresos)}${r.ingresos ? '\nIngresos de dinero en efectivo: +' + money(r.ingresos) : ''}\n\nDebería haber: ${money(r.esperado)}\nContado: ${money(contado)}\n` + (Math.abs(dif) < 0.005 ? 'Cierra justo.' : dif > 0 ? `Sobran ${money(dif)}.` : `Faltan ${money(-dif)}.`)
    + `\n\nTransferencias: entró ${money(r2(r.ventasTr + r.ingresosTr))}, salió ${money(r.egresosTr)} → neto ${money(r.netoTr)}`;
  if(!confirm('¿Cerrar la caja?\n\n' + resumenTxt)) return;
  col('cajas').doc(CAJA.id).set({estado:'cerrada', cierre:{fecha:new Date().toISOString(), usuario:mail(), contado, esperado:r.esperado, diferencia:dif, nota:$('#ciNota').value.trim(), resumen:r}}, {merge:true}).catch(errEscritura);
  $('#ciContado').value = ''; $('#ciNota').value = '';
  toast('Caja cerrada' + (Math.abs(dif) < 0.005 ? ': cierra justo' : dif > 0 ? ': sobran ' + money(dif) : ': faltan ' + money(-dif)));
});

/* ================= Recepción de mercadería ================= */
// Borrador de la recepción en curso (queda guardado en este dispositivo si se recarga la página)
const LS_RC = 'floyd_recepcion_borrador';
let rc = (() => { try{ return JSON.parse(lsGet(LS_RC)) || null; }catch(e){ return null; } })() || {items:[]};
let RECEP = null, rhKey = '';
const guardarBorrador = () => {
  rc.prov = $('#rcProv').value; rc.tipo = $('#rcTipo').value; rc.nro = $('#rcNro').value; rc.fecha = $('#rcFecha').value; rc.act = $('#rcActCosto').checked;
  lsSet(LS_RC, JSON.stringify(rc));
};
function cargarBorrador(){
  $('#rcProv').value = rc.prov || ''; $('#rcTipo').value = rc.tipo || 'Factura A'; $('#rcNro').value = rc.nro || '';
  $('#rcFecha').value = rc.fecha || ymd(new Date()); $('#rcActCosto').checked = rc.act !== false;
}
cargarBorrador();
['#rcProv','#rcTipo','#rcNro','#rcFecha','#rcActCosto'].forEach(s => $(s).addEventListener('change', guardarBorrador));
$('#rhDesde').value = ymd(new Date(Date.now()-29*864e5)); $('#rhHasta').value = ymd(new Date());
['#rhDesde','#rhHasta'].forEach(s => $(s).addEventListener('change', renderRecepcion));

setupSugg($('#rcScan'), $('#rcSugg'), (p, qty, code) => {
  if(!p){
    if(confirm(`No existe un producto con "${code}". ¿Querés darlo de alta ahora?`)) abrirProducto(null, /^\d+$/.test(code) ? code : '', () => { const np = prodByCode(code); if(np) rcAgregar(np, qty); $('#rcScan').focus(); });
    return;
  }
  rcAgregar(p, qty);
});
function rcAgregar(p, qty){
  const it = rc.items.find(i => i.pid === p.id);
  if(it) it.cant = r3(it.cant + qty); else rc.items.push({pid:p.id, cant:qty, costo:p.costo || 0});
  guardarBorrador(); renderRecepcion();
  setTimeout(() => { const inp = $(`#rcItems input[data-k="cant"][data-i="${rc.items.findIndex(i => i.pid === p.id)}"]`); if(inp){ inp.focus(); inp.select(); } }, 0);
}
$('#rcItems').addEventListener('change', e => {
  const i = e.target.dataset.i, k = e.target.dataset.k; if(i == null) return;
  const v = num(e.target.value);
  if(k === 'cant' && v <= 0) rc.items.splice(+i, 1); else rc.items[+i][k] = v;
  guardarBorrador(); renderRecepcion();
});
$('#rcItems').addEventListener('keydown', e => { if(e.key === 'Enter' && e.target.matches('input')){ e.target.blur(); $('#rcScan').focus(); } });
$('#rcItems').addEventListener('click', e => { const d = e.target.closest('[data-del]'); if(d){ rc.items.splice(+d.dataset.del, 1); guardarBorrador(); renderRecepcion(); }});
$('#rcCancelar').addEventListener('click', () => {
  if(rc.items.length && !confirm('¿Descartar esta recepción? No se carga nada al stock.')) return;
  rc = {items:[]}; lsSet(LS_RC, ''); cargarBorrador(); $('#rcProv').value = ''; $('#rcNro').value = ''; renderRecepcion();
});

function renderRecepcion(){
  // en curso
  const tb = $('#rcItems');
  tb.innerHTML = rc.items.length ? rc.items.map((it, i) => {
    const p = prodById(it.pid);
    return `<tr><td>${esc(p?.desc || '(producto borrado)')}<div class="muted" style="font-size:12px">${esc(codTxt(p))}</div></td>
      <td class="n">${p ? stockPill(p) : '—'}</td>
      <td class="n"><input class="qty" type="number" step="any" min="0" value="${it.cant}" data-i="${i}" data-k="cant"></td>
      <td class="n"><input class="qty" style="width:100px" type="number" step="any" min="0" value="${it.costo}" data-i="${i}" data-k="costo"></td>
      <td class="n">${money(it.cant * it.costo)}</td>
      <td class="n"><b>${p ? fmtN.format(r3(p.stock + it.cant)) : '—'}</b></td>
      <td><button class="b sm d" data-del="${i}" title="Quitar">✕</button></td></tr>`;
  }).join('') : `<tr><td colspan="7" class="empty">Escaneá o buscá los productos que llegaron</td></tr>`;
  const tot = rc.items.reduce((s, i) => s + i.cant * i.costo, 0), uni = rc.items.reduce((s, i) => s + i.cant, 0);
  $('#rcTotal').textContent = money(tot);
  $('#rcCount').textContent = `${fmtN.format(uni)} unidades · ${rc.items.length} ${rc.items.length === 1 ? 'producto' : 'productos'}`;
  // historial
  const d = $('#rhDesde').value, h = $('#rhHasta').value, key = d + '|' + h;
  if(rhKey !== key){
    rhKey = key; subs.recep?.(); RECEP = null;
    let q = col('recepciones');
    if(d) q = q.where('fecha', '>=', isoDesde(d));
    if(h) q = q.where('fecha', '<', isoHasta(h));
    subs.recep = q.orderBy('fecha').onSnapshot(s => { RECEP = s.docs.map(x => ({id:x.id, ...x.data()})); if(vista === 'recepcion') renderSuave(); }, errLectura);
  }
  if(RECEP == null){ $('#rhTabla').innerHTML = `<tr><td colspan="6" class="empty">Cargando…</td></tr>`; return; }
  const provs = [...new Set(RECEP.map(r => r.proveedor).filter(Boolean))].sort();
  $('#provList').innerHTML = provs.map(p => `<option value="${esc(p)}">`).join('');
  const rs = RECEP.slice().reverse();
  $('#rhResumen').textContent = `${rs.length} recepciones · ${money(rs.reduce((s, r) => s + r.total, 0))}`;
  $('#rhTabla').innerHTML = rs.length ? rs.map(r => `<tr>
    <td>${fechaHora(r.fecha)}${r.usuario ? `<div class="muted" style="font-size:12px">${esc(r.usuario)}</div>` : ''}</td>
    <td>${esc(r.proveedor || '—')}</td>
    <td>${esc(r.tipo)}${r.numero ? ` <b>${esc(r.numero)}</b>` : ''}${r.fechaComprobante ? `<div class="muted" style="font-size:12px">del ${r.fechaComprobante.split('-').reverse().join('/')}</div>` : ''}</td>
    <td>${r.items.map(i => `${fmtN.format(i.cant)} × ${esc(i.desc)} <span class="muted">(${money(i.costo)})</span>`).join('<br>')}</td>
    <td class="n"><b>${money(r.total)}</b></td>
    <td><button class="b sm d" data-anrc="${r.id}">Anular</button></td></tr>`).join('') : `<tr><td colspan="6" class="empty">No hay recepciones en estas fechas</td></tr>`;
}

$('#rcConfirmar').addEventListener('click', async () => {
  guardarBorrador();
  if(!rc.items.length){ toast('No hay productos en la recepción'); return; }
  if(rc.items.some(i => !prodById(i.pid))){ alert('Hay un producto que se borró desde otro dispositivo. Quitalo de la lista.'); return; }
  const prov = $('#rcProv').value.trim(), tipo = $('#rcTipo').value, nro = $('#rcNro').value.trim(), fechaComp = $('#rcFecha').value;
  if(!prov && !confirm('No cargaste el proveedor. ¿Confirmar igual?')) return;
  if(tipo !== 'Sin comprobante' && !nro && !confirm(`No cargaste el número de ${tipo}. ¿Confirmar igual?`)) return;
  if(nro){
    try{
      const dup = (await col('recepciones').where('numero', '==', nro).get()).docs.map(x => x.data()).filter(r => r.tipo === tipo && norm(r.proveedor) === norm(prov));
      if(dup.length && !confirm(`Ya hay una recepción con ${tipo} ${nro} de ${prov || 'este proveedor'} (cargada el ${fechaHora(dup[0].fecha)}). ¿Cargarla igual? Se sumaría el stock dos veces.`)) return;
    }catch(e){ /* sin conexión: se sigue */ }
  }
  const items = rc.items.map(i => { const p = prodById(i.pid); return {pid:p.id, codigo:p.codigo, barras:p.barras||'', desc:p.desc, rubro:p.rubro, cant:i.cant, costo:i.costo, stockAntes:p.stock}; });
  const total = items.reduce((s, i) => s + i.cant * i.costo, 0);
  const resumen = items.map(i => `${fmtN.format(i.cant)} × ${i.desc}`).join('\n');
  if(!confirm(`Confirmar recepción de ${prov || 'sin proveedor'} · ${tipo}${nro ? ' ' + nro : ''}\n\n${resumen}\n\nTotal: ${money(total)}\n\nSe suma todo al stock.`)) return;
  const act = $('#rcActCosto').checked, ahora = new Date().toISOString(), rid = newId('recepciones');
  const nota = `${tipo}${nro ? ' ' + nro : ''}${prov ? ' · ' + prov : ''}`;
  const b = fdb.batch();
  b.set(col('recepciones').doc(rid), {fecha:ahora, fechaComprobante:fechaComp, proveedor:prov, tipo, numero:nro, items, total, actualizoCosto:act, usuario:mail()});
  items.forEach(i => {
    const cambio = {stock:inc(i.cant)}; if(act && i.costo > 0) cambio.costo = i.costo;
    b.set(col('productos').doc(i.pid), cambio, {merge:true});
    b.set(col('movs').doc(newId('movs')), {fecha:ahora, pid:i.pid, desc:i.desc, tipo:'Recepción', cant:i.cant, nota, recepcionId:rid, usuario:mail()});
  });
  b.commit().catch(errEscritura);
  rc = {items:[]}; lsSet(LS_RC, ''); $('#rcNro').value = ''; guardarBorrador(); renderRecepcion();
  toast(`Recepción cargada: ${fmtN.format(items.reduce((s, i) => s + i.cant, 0))} unidades sumadas al stock`); $('#rcScan').focus();
});
$('#rhTabla').addEventListener('click', e => {
  const b = e.target.closest('[data-anrc]'); if(!b) return;
  const r = (RECEP || []).find(x => x.id === b.dataset.anrc); if(!r) return;
  if(!confirm(`¿Anular la recepción ${r.tipo} ${r.numero || ''} de ${r.proveedor || 'sin proveedor'} (${money(r.total)})?\n\nSe descuentan del stock las unidades que se habían sumado. Los costos no se vuelven atrás.`)) return;
  const bt = fdb.batch(), ahora = new Date().toISOString();
  bt.delete(col('recepciones').doc(r.id));
  r.items.forEach(i => {
    if(prodById(i.pid)) bt.set(col('productos').doc(i.pid), {stock:inc(-i.cant)}, {merge:true});
    bt.set(col('movs').doc(newId('movs')), {fecha:ahora, pid:i.pid, desc:i.desc, tipo:'Anulación recepción', cant:-i.cant, nota:`${r.tipo} ${r.numero || ''}`.trim(), usuario:mail()});
  });
  bt.commit().catch(errEscritura);
  toast('Recepción anulada');
});

/* ================= Reportes ================= */
let rTodos = false;
function preset(p){
  const h = new Date(); let d = new Date(h), a = new Date(h);
  if(p==='ayer'){ d.setDate(h.getDate()-1); a = new Date(d); }
  else if(p==='7'){ d.setDate(h.getDate()-6); }
  else if(p==='30'){ d.setDate(h.getDate()-29); }
  else if(p==='mes'){ d = new Date(h.getFullYear(), h.getMonth(), 1); }
  else if(p==='mesant'){ d = new Date(h.getFullYear(), h.getMonth()-1, 1); a = new Date(h.getFullYear(), h.getMonth(), 0); }
  $('#rDesde').value = ymd(d); $('#rHasta').value = ymd(a);
  $$('#rPresets button').forEach(b => b.classList.toggle('on', b.dataset.p===p));
  render();
}
$('#rPresets').addEventListener('click', e => { const b = e.target.closest('button'); if(b) preset(b.dataset.p); });
['#rDesde','#rHasta'].forEach(s => $(s).addEventListener('change', () => { $$('#rPresets button').forEach(b=>b.classList.remove('on')); renderReportes(); }));
$('#rRubro').addEventListener('change', renderReportes); $('#rOrden').addEventListener('change', renderReportes);
$('#rMas').addEventListener('click', () => { rTodos = !rTodos; renderReportes(); });

function datosReporte(){
  const d = $('#rDesde').value, h = $('#rHasta').value, rub = $('#rRubro').value;
  escucharVentas('rep', d, h);
  const ventas = VENTAS.rep || [];
  const lineas = [];
  ventas.forEach(v => v.items.forEach(i => { if(!rub || i.rubro === rub) lineas.push({...i, fecha:v.fecha, pago:v.pago, pagos:v.pagos, vtotal:v.total, vid:v.id}); }));
  return {d, h, rub, ventas, lineas, cargando: VENTAS.rep == null};
}
function renderReportes(){
  fillRubroSelect($('#rRubro'));
  const {d, h, rub, lineas, cargando} = datosReporte();
  if(cargando){ $('#rKpis').innerHTML = '<div class="kpi"><div class="l">Cargando ventas…</div><div class="v">—</div></div>'; return; }
  const imp = lineas.reduce((s,l)=>s+l.precio*l.cant,0);
  const uni = lineas.reduce((s,l)=>s+l.cant,0);
  const gan = lineas.reduce((s,l)=>s+(l.costo ? (l.precio-l.costo)*l.cant : 0),0);
  const tickets = new Set(lineas.map(l=>l.vid)).size;
  // gastos del local y sueldos del período (no cuenta pagos a proveedores ni retiros del dueño)
  escucharRango('rep', 'gastos', d, h, () => { if(vista === 'reportes') renderSuave(); });
  const gastosOp = RANGO.rep == null ? null : RANGO.rep.filter(g => g.signo < 0 && TIPOS_GASTO_OPERATIVO.includes(g.tipo)).reduce((s, g) => s + g.monto, 0);
  const kpis = [
    ['Total vendido', money(imp)], ['Unidades', fmtN.format(uni)], ['Tickets', fmtN.format(tickets)],
    ['Ticket promedio', money(tickets ? imp/tickets : 0)], ['Ganancia estimada', money(gan)],
    ['Descuentos dados', money(lineas.reduce((s,l) => s + (l.descuento||0), 0))],
    ['Recargos cobrados', money(lineas.reduce((s,l) => s + (l.recargo||0), 0))]
  ];
  if(!rub) kpis.push(['Gastos del local y sueldos', gastosOp == null ? '…' : `<span style="color:var(--bad)">−${money(gastosOp)}</span>`],
                     ['Resultado (ganancia − gastos)', gastosOp == null ? '…' : `<span style="color:${gan - gastosOp >= 0 ? '#4ade80' : 'var(--bad)'}">${money(gan - gastosOp)}</span>`]);
  $('#rKpis').innerHTML = kpis.map(([l,v]) => `<div class="kpi"><div class="l">${l}${rub?' · '+esc(rub):''}</div><div class="v">${v}</div></div>`).join('');

  const porDia = {}; lineas.forEach(l => { const f = ymd(l.fecha); porDia[f] = (porDia[f]||0) + l.precio*l.cant; });
  const dias = []; if(d && h){ for(let x = new Date(d+'T12:00'); ymd(x) <= h && dias.length < 400; x.setDate(x.getDate()+1)) dias.push(ymd(x)); }
  const maxD = Math.max(1, ...dias.map(k => porDia[k]||0));
  $('#rChart').innerHTML = dias.length ? dias.map(k => `<div class="c" title="${k.split('-').reverse().join('/')}: ${money(porDia[k]||0)}"><div style="height:${(porDia[k]||0)/maxD*100}%"></div><span>${dias.length<=31 || k.endsWith('-01') || k.endsWith('-15') ? k.slice(8)+'/'+k.slice(5,7) : ''}</span></div>`).join('') : '<div class="empty">Elegí un rango de fechas</div>';

  const porProd = {};
  lineas.forEach(l => { const o = porProd[l.pid] ||= {pid:l.pid, desc:l.desc, codigo:l.codigo, rubro:l.rubro, cant:0, imp:0, gan:0}; o.cant += l.cant; o.imp += l.precio*l.cant; o.gan += l.costo ? (l.precio-l.costo)*l.cant : 0; });
  const ord = $('#rOrden').value;
  const top = Object.values(porProd).sort((a,b) => b[ord]-a[ord]);
  const maxT = Math.max(1, ...top.map(t=>t[ord]));
  const vis = rTodos ? top : top.slice(0,15);
  $('#rTop').innerHTML = vis.length ? vis.map((t,i) => `<tr><td class="muted">${i+1}</td><td>${esc(prodById(t.pid)?.desc || t.desc)}</td><td><span class="pill">${esc(t.rubro)}</span></td><td class="n">${fmtN.format(t.cant)}</td><td class="n">${money(t.imp)}</td><td class="n">${money(t.gan)}</td><td class="barcell"><div class="bar" style="width:${Math.max(0,t[ord])/maxT*100}%"></div></td></tr>`).join('') : `<tr><td colspan="7" class="empty">No hay ventas en este período</td></tr>`;
  $('#rMas').style.display = top.length > 15 ? '' : 'none';
  $('#rMas').textContent = rTodos ? 'Ver solo los 15 primeros' : `Ver todos (${top.length})`;

  const porRub = {}; lineas.forEach(l => { const o = porRub[l.rubro||'(sin rubro)'] ||= {cant:0, imp:0}; o.cant += l.cant; o.imp += l.precio*l.cant; });
  const rr = Object.entries(porRub).sort((a,b) => b[1].imp - a[1].imp); const maxR = Math.max(1, ...rr.map(r=>r[1].imp));
  $('#rRubros').innerHTML = rr.length ? rr.map(([r,o]) => `<tr><td>${esc(r)}</td><td class="n">${fmtN.format(o.cant)}</td><td class="n">${money(o.imp)}</td><td class="n">${fmtN.format(imp? o.imp/imp*100 : 0)}%</td><td class="barcell"><div class="bar" style="width:${o.imp/maxR*100}%"></div></td></tr>`).join('') : `<tr><td colspan="5" class="empty">—</td></tr>`;

  // por medio de pago: las ventas mixtas se reparten en proporción a lo que entró por cada medio
  const porPago = {};
  lineas.forEach(l => { const imp = l.precio*l.cant, ps = pagosDe({pago:l.pago, pagos:l.pagos, total:l.vtotal}); const tv = Object.values(ps).reduce((s, m) => s + m, 0) || 1;
    Object.entries(ps).forEach(([k, m]) => porPago[k] = (porPago[k]||0) + imp * m / tv); });
  $('#rPagos').innerHTML = Object.entries(porPago).sort((a,b)=>b[1]-a[1]).map(([k,v]) => `<tr><td>${esc(k)}</td><td class="n">${money(v)}</td><td class="n muted">${fmtN.format(imp? v/imp*100:0)}%</td></tr>`).join('') || `<tr><td class="empty">—</td></tr>`;

  const nombres = ['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado'];
  const dow = Array(7).fill(0); lineas.forEach(l => dow[new Date(l.fecha).getDay()] += l.precio*l.cant);
  const maxW = Math.max(1, ...dow);
  $('#rDow').innerHTML = imp ? [1,2,3,4,5,6,0].map(i => `<tr><td style="width:90px">${nombres[i]}</td><td class="n" style="width:110px">${money(dow[i])}</td><td><div class="bar" style="width:${dow[i]/maxW*100}%"></div></td></tr>`).join('') : `<tr><td class="empty">—</td></tr>`;

  const vendidos = new Set(lineas.map(l=>l.pid));
  const sin = DB.productos.filter(p => (!rub || p.rubro===rub) && !vendidos.has(p.id)).sort((a,b)=>Math.max(0,b.stock)*(b.costo||b.precio) - Math.max(0,a.stock)*(a.costo||a.precio));
  $('#rSinN').textContent = `(${sin.length})`;
  $('#rSin').innerHTML = sin.length ? sin.slice(0,50).map(p => `<tr><td>${esc(p.codigo)}</td><td>${esc(p.desc)}</td><td><span class="pill">${esc(p.rubro)}</span></td><td class="n">${stockPill(p)}</td><td class="n">${money(Math.max(0,p.stock)*(p.costo||p.precio))}</td></tr>`).join('') : `<tr><td colspan="5" class="empty">Todos los productos tuvieron ventas</td></tr>`;
}
$('#rCsv').addEventListener('click', () => {
  const {d, h, lineas} = datosReporte(); const m = {};
  lineas.forEach(l => { const o = m[l.pid] ||= [l.codigo, l.desc, l.rubro, 0, 0, 0]; o[3]+=l.cant; o[4]+=l.precio*l.cant; o[5]+=l.costo?(l.precio-l.costo)*l.cant:0; });
  const rows = Object.values(m).sort((a,b)=>b[3]-a[3]).map(r => [r[0],r[1],r[2],String(r[3]).replace('.',','),r[4].toFixed(2).replace('.',','),r[5].toFixed(2).replace('.',',')]);
  download(`ventas_${d}_a_${h}.csv`, toCsv([['codigo','producto','rubro','unidades','importe','ganancia'], ...rows]), 'text/csv');
});

/* ================= Historial de ventas ================= */
$('#vDesde').value = ymd(new Date(Date.now()-6*864e5)); $('#vHasta').value = ymd(new Date());
['#vDesde','#vHasta'].forEach(s => $(s).addEventListener('change', renderVentas));
function renderVentas(){
  const d = $('#vDesde').value, h = $('#vHasta').value;
  escucharVentas('hist', d, h);
  if(VENTAS.hist == null){ $('#vTabla').innerHTML = `<tr><td colspan="5" class="empty">Cargando…</td></tr>`; return; }
  const vs = VENTAS.hist.slice().reverse();
  $('#vResumen').textContent = `${vs.length} ventas · ${money(vs.reduce((s,v)=>s+v.total,0))}`;
  $('#vTabla').innerHTML = vs.length ? vs.slice(0,500).map(v => `<tr><td>${fechaHora(v.fecha)}${v.usuario?`<div class="muted" style="font-size:12px">${esc(v.usuario)}</div>`:''}</td>
    <td>${v.items.map(i => `${fmtN.format(i.cant)} × ${esc(i.desc)}${i.descuento ? ` <span class="dtopill">−${money(i.descuento)}${i.dto && i.dto.endsWith('%') ? ' (' + esc(i.dto.replace(/^[−+]/, '')) + ')' : ''}</span>` : ''}${i.recargo ? ` <span class="dtopill rec">+${money(i.recargo)}${i.dto && i.dto.endsWith('%') ? ' (' + esc(i.dto.replace(/^[−+]/, '')) + ')' : ''}</span>` : ''}`).join('<br>')}</td><td>${pagoTxt(v)}</td>
    <td class="n"><b>${money(v.total)}</b></td><td><button class="b sm d" data-anular="${v.id}">Anular</button></td></tr>`).join('') : `<tr><td colspan="5" class="empty">Sin ventas en el período</td></tr>`;
}
$('#vTabla').addEventListener('click', e => {
  const b = e.target.closest('[data-anular]'); if(!b) return;
  const v = (VENTAS.hist||[]).find(x => x.id === b.dataset.anular); if(!v) return;
  if(!confirm(`¿Anular la venta de ${money(v.total)} del ${fechaHora(v.fecha)}? La mercadería vuelve al stock.`)) return;
  const bt = fdb.batch();
  bt.delete(col('ventas').doc(v.id));
  v.items.forEach(i => { if(prodById(i.pid)) bt.set(col('productos').doc(i.pid), {stock:inc(i.cant)}, {merge:true}); });
  bt.set(col('movs').doc(newId('movs')), {fecha:new Date().toISOString(), pid:'', desc:`Venta anulada (${money(v.total)})`, tipo:'Anulación', cant:v.items.reduce((s,i)=>s+i.cant,0), nota:fechaHora(v.fecha), usuario:mail()});
  bt.commit().catch(errEscritura);
  toast('Venta anulada');
});

/* ================= Ajustes: usuarios, respaldo, migración ================= */
const LS_LOCAL = 'minisuper_v1', LS_MIGRADO = 'minisuper_migrado_nube';
function datosLocales(){ try{ const d = JSON.parse(lsGet(LS_LOCAL) || 'null'); return d && Array.isArray(d.productos) ? d : null; }catch(e){ return null; } }
function renderRespaldo(){
  // usuarios
  const us = (CONFIG?.usuarios || []).slice().sort();
  const dueno = esDueno();
  $('#uTabla').innerHTML = us.map(u => `<tr><td>${esc(u)}${u===DUENO || (CONFIG?.duenos||[]).includes(u) ? ' <span class="pill ok">dueño</span>' : ''}${u===mail()?' <span class="muted">(vos)</span>':''}</td>
    <td class="n">${dueno && u !== DUENO && u !== mail() ? `<button class="b sm d" data-quitar="${esc(u)}">Quitar</button>` : ''}</td></tr>`).join('');
  $('#uAlta').style.display = dueno ? '' : 'none';
  // migración
  const loc = datosLocales();
  const mostrar = dueno && loc && (loc.productos.length || loc.ventas?.length) && !lsGet(LS_MIGRADO);
  $('#migrarCard').style.display = mostrar ? '' : 'none';
  if(mostrar) $('#migrarInfo').textContent = `Este navegador tiene ${loc.productos.length} productos, ${loc.ventas?.length||0} ventas y ${loc.movs?.length||0} movimientos de la versión anterior (sin nube). Subilos una sola vez para verlos en todos los dispositivos.`;
  const ub = lsGet('minisuper_ultimo_backup');
  $('#bkInfo').textContent = `En la nube: ${DB.productos.length} productos.` + (ub ? ` Última copia descargada en este dispositivo: ${fechaHora(ub)}.` : '');
}
$('#uAgregar').addEventListener('click', () => {
  const m = $('#uMail').value.trim().toLowerCase();
  if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m)){ toast('Escribí un mail válido'); return; }
  cfgRef().update({usuarios: firebase.firestore.FieldValue.arrayUnion(m)}).then(() => toast('Agregado: '+m)).catch(errEscritura);
  $('#uMail').value = '';
});
$('#uMail').addEventListener('keydown', e => { if(e.key === 'Enter') $('#uAgregar').click(); });
$('#uTabla').addEventListener('click', e => {
  const b = e.target.closest('[data-quitar]'); if(!b) return;
  if(confirm(`¿Quitarle el acceso a ${b.dataset.quitar}?`)) cfgRef().update({usuarios: firebase.firestore.FieldValue.arrayRemove(b.dataset.quitar)}).catch(errEscritura);
});

async function subirTodo(d, etiqueta){
  const ops = [];
  (d.productos||[]).forEach(p => { const {id, ...r} = p; ops.push([col('productos').doc(id || newId('productos')), r]); });
  (d.ventas||[]).forEach(v => { const {id, ...r} = v; ops.push([col('ventas').doc(id || newId('ventas')), r]); });
  (d.movs||[]).forEach(m => { const {id, ...r} = m; ops.push([col('movs').doc(id || newId('movs')), r]); });
  ['recepciones', 'cajas', 'gastos'].forEach(n => (d[n]||[]).forEach(m => { const {id, ...r} = m; ops.push([col(n).doc(id || newId(n)), r]); }));
  for(let i = 0; i < ops.length; i += 400){
    const b = fdb.batch(); ops.slice(i, i+400).forEach(([ref, data]) => b.set(ref, data, {merge:true}));
    toast(`${etiqueta}: ${Math.min(i+400, ops.length)} de ${ops.length}…`);
    await b.commit();
  }
  return ops.length;
}
$('#migrar').addEventListener('click', async () => {
  const loc = datosLocales(); if(!loc) return;
  const choques = loc.productos.filter(p => { const o = prodByCode(p.codigo); return o && o.id !== p.id; });
  if(choques.length && !confirm(`${choques.length} producto(s) ya existen en la nube con el mismo código y quedarían repetidos. ¿Subir igual?`)) return;
  $('#migrar').disabled = true;
  try{ const n = await subirTodo(loc, 'Subiendo'); lsSet(LS_MIGRADO, new Date().toISOString()); toast(`Listo: ${n} registros subidos a la nube`); }
  catch(e){ errEscritura(e); }
  $('#migrar').disabled = false; renderRespaldo();
});
$('#bkExport').addEventListener('click', async () => {
  toast('Preparando la copia…');
  try{
    const [p, v, m, rcs, cj, gs] = await Promise.all(['productos','ventas','movs','recepciones','cajas','gastos'].map(n => col(n).get()));
    const map = s => s.docs.map(d => ({id:d.id, ...d.data()}));
    download(`floyd_backup_${ymd(new Date())}.json`, JSON.stringify({productos:map(p), ventas:map(v), movs:map(m), recepciones:map(rcs), cajas:map(cj), gastos:map(gs), exportado:new Date().toISOString()}), 'application/json');
    lsSet('minisuper_ultimo_backup', new Date().toISOString()); renderRespaldo();
  }catch(e){ errEscritura(e); }
});
$('#bkImport').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if(!f) return;
  try{
    const d = JSON.parse(await f.text());
    if(!Array.isArray(d.productos) || !Array.isArray(d.ventas)) throw new Error('formato');
    if(!confirm(`La copia tiene ${d.productos.length} productos y ${d.ventas.length} ventas. Se suben a la nube (lo que tenga el mismo id se reemplaza; no se borra nada). ¿Continuar?`)) return;
    const n = await subirTodo(d, 'Subiendo copia'); toast(`Copia subida: ${n} registros`);
  }catch(err){ alert(err.message === 'formato' ? 'El archivo no es una copia válida.' : 'Error al subir: ' + err.message); }
});
$('#csvImport').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value=''; if(!f) return;
  const txt = (await f.text()).replace(/^﻿/, '');
  const sep = txt.split('\n')[0].includes(';') ? ';' : ',';
  let nuevos = 0, act = 0; const ops = [];
  txt.split(/\r?\n/).forEach((line, i) => {
    if(!line.trim()) return;
    const c = line.split(sep).map(s => s.trim().replace(/^"|"$/g,''));
    if(i === 0 && /codigo|código/i.test(c[0])) return;
    const [codigo, desc, rubro, costo, precio, stock, min, barras] = c; if(!codigo || !desc) return;
    const ex = prodByInterno(codigo);
    const datos = {codigo, desc, rubro:rubro||'General', costo:num(costo), precio:num(precio), min:num(min)};
    if(barras) datos.barras = barras;
    if(stock !== undefined && stock !== '') datos.stock = num(stock);
    if(ex){ ops.push([col('productos').doc(ex.id), datos]); act++; }
    else { ops.push([col('productos').doc(newId('productos')), {stock:0, ...datos, alta:new Date().toISOString()}]); nuevos++; }
  });
  try{
    for(let i = 0; i < ops.length; i += 400){ const b = fdb.batch(); ops.slice(i,i+400).forEach(([r,d]) => b.set(r, d, {merge:true})); await b.commit(); }
    toast(`${nuevos} nuevos, ${act} actualizados`);
  }catch(err){ errEscritura(err); }
});

/* ================= Lector de código de barras con la cámara ================= */
// Usa la librería html5-qrcode (se carga recién la primera vez que se abre la cámara)
let lector = null, camDestino = null, camPrefijo = '';
function cargarLector(){
  if(window.Html5Qrcode) return Promise.resolve();
  return new Promise((ok, mal) => {
    const s = document.createElement('script');
    s.src = 'https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js';
    s.onload = ok; s.onerror = () => mal(new Error('no se pudo descargar el lector (¿hay internet?)'));
    document.head.appendChild(s);
  });
}
async function abrirCamara(dest){
  camDestino = dest;
  const m = $('#' + dest).value.trim().match(/^(\d+(?:[.,]\d+)?\*)/); camPrefijo = m ? m[1] : '';   // respeta "3*" escrito antes
  $('#camMsg').textContent = 'Abriendo la cámara…';
  if(!$('#dlgCam').open) $('#dlgCam').showModal();
  try{
    if(!window.isSecureContext || !navigator.mediaDevices) throw new Error('este navegador no permite usar la cámara acá');
    await cargarLector();
    const F = window.Html5QrcodeSupportedFormats;
    lector = new Html5Qrcode('lector', {
      formatsToSupport: [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128, F.CODE_39, F.ITF, F.CODABAR, F.QR_CODE],
      experimentalFeatures: {useBarCodeDetectorIfSupported: true}, verbose: false
    });
    await lector.start({facingMode: 'environment'},
      {fps: 12, qrbox: (w, h) => ({width: Math.max(120, Math.floor(w * 0.85)), height: Math.max(80, Math.floor(Math.min(h * 0.45, 170)))})},
      txt => codigoLeido(txt), () => {});
    $('#camMsg').textContent = 'Apuntá al código de barras, que entre en el recuadro. Se lee solo.';
  }catch(e){
    lector = null;
    const msg = String(e?.message || e);
    $('#camMsg').textContent = /Permission|NotAllowed/i.test(msg) ? 'No hay permiso para usar la cámara. Tocá el candado al lado de la dirección y permití la cámara.'
      : /NotFound|Requested device not found/i.test(msg) ? 'No se encontró ninguna cámara en este dispositivo.'
      : 'No se pudo abrir la cámara: ' + msg;
  }
}
async function cerrarCamara(){
  const l = lector; lector = null;
  if(l){ try{ await l.stop(); }catch(e){} try{ l.clear(); }catch(e){} }
  if($('#dlgCam').open) $('#dlgCam').close();
}
function codigoLeido(txt){
  if(!lector) return;                       // ya se leyó uno
  const dest = camDestino, codigo = String(txt).trim();
  try{ navigator.vibrate && navigator.vibrate(80); }catch(e){}
  cerrarCamara();
  const inp = $('#' + dest);
  inp.value = (dest === 'fBarras' ? '' : camPrefijo) + codigo;
  inp.focus();
  if(dest !== 'fBarras') inp.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
  else toast('Código leído: ' + codigo);
}
document.addEventListener('click', e => { const b = e.target.closest('[data-cam]'); if(b){ e.preventDefault(); abrirCamara(b.dataset.cam); } });
$('#camCerrar').addEventListener('click', cerrarCamara);
$('#dlgCam').addEventListener('cancel', e => { e.preventDefault(); cerrarCamara(); });

/* ================= Arranque ================= */
$('#rDesde').value = ymd(new Date(Date.now()-29*864e5)); $('#rHasta').value = ymd(new Date());
$$('#rPresets button').forEach(b => b.classList.toggle('on', b.dataset.p === '30'));
estadoSync();
iniciar();
