import { useState, useEffect } from 'react';
import {
  X, RefreshCw, Package, Receipt, CreditCard, ChevronDown,
  Phone, MessageSquare, DollarSign, Clock, FileText
} from 'lucide-react';
import { getApiBaseUrl } from '../utils';

interface ClientBasic {
  id: number;
  nombre: string;
  cedula_rif: string;
  telefono?: string;
  saldoPendiente: number;
  limiteCredito?: number;
}

interface ClientHistoryData {
  tasaDia: number;
  client: ClientBasic | null;
  summary: {
    totalCompradoUSD: number;
    totalCreditoUSD: number;
    totalAbonadoUSD: number;
    totalDevolucionesUSD: number;
    facturasCount: number;
    abonosCount: number;
    totalItemsQty: number;
  };
  facturas: Array<{
    id?: number;
    factura_nro: string;
    fecha: string;
    totalUSD: number;
    totalVES: number;
    descuento: number;
    usuario: string;
    terminal: string;
    tipo_documento: string;
    isDev: boolean;
    esCredito: boolean;
    montoCreditoUSD: number;
    pagos: Array<{
      metodo: string;
      montoUSD: number;
      montoVES: number;
      referencia?: string;
    }>;
    items: Array<{
      description: string;
      barcode: string;
      qty: number;
      priceUSD: number;
      totalUSD: number;
      priceType?: string;
    }>;
  }>;
  abonos: Array<{
    id?: number;
    ref: string;
    fecha: string;
    monto_usd: number;
    monto_ves: number;
    metodo_pago: string;
    banco_emisor?: string;
    referencia?: string;
    observacion?: string;
  }>;
  itemsResumen: Array<{
    description: string;
    barcode: string;
    totalQty: number;
    totalUSD: number;
    creditQty: number;
    creditUSD: number;
    purchasesCount: number;
    lastDate: string;
  }>;
  itemsDetail: Array<{
    description: string;
    barcode: string;
    qty: number;
    priceUSD: number;
    totalUSD: number;
    factura_nro: string;
    fecha: string;
    esCredito: boolean;
  }>;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  client: ClientBasic | null;
  tasaDia: number;
  onOpenAbono?: (client: ClientBasic) => void;
  onSendWhatsApp?: (client: ClientBasic) => void;
}

const formatMetodoLabel = (metodo: string) => {
  const m = String(metodo || '').toLowerCase();
  if (m === 'efectivo$' || m === 'efectivo_usd') return 'Efectivo $';
  if (m === 'efectivobs' || m === 'efectivo_ves') return 'Efectivo Bs';
  if (m === 'tarjetabs') return 'Punto / Tarjeta Bs';
  if (m === 'tarjeta$') return 'Tarjeta $';
  if (m === 'pagomovil' || m === 'pago_movil') return 'Pago Móvil';
  if (m === 'biopago') return 'Biopago';
  if (m === 'creditocliente' || m === 'credito') return 'Crédito Cliente';
  return metodo || 'Efectivo $';
};

export default function MobileClientHistoryModal({
  isOpen,
  onClose,
  client,
  tasaDia,
  onOpenAbono,
  onSendWhatsApp
}: Props) {
  const [data, setData] = useState<ClientHistoryData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState<'items' | 'facturas' | 'abonos'>('items');
  const [itemsViewMode, setItemsViewMode] = useState<'detalle' | 'resumen'>('detalle');
  const [onlyCredit, setOnlyCredit] = useState<boolean>(false);
  const [expandedInvoice, setExpandedInvoice] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !client) return;
    let cancelled = false;

    const loadHistory = async () => {
      setLoading(true);
      setError('');
      setExpandedInvoice(null);
      try {
        const params = new URLSearchParams();
        if (client.cedula_rif) params.set('cedula_rif', client.cedula_rif);
        const res = await fetch(`${getApiBaseUrl()}/manager/client-history/${client.id}?${params.toString()}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (!cancelled) setData(json);
      } catch (err) {
        if (!cancelled) setError('No se pudo cargar el historial del cliente.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    loadHistory();
    return () => {
      cancelled = true;
    };
  }, [isOpen, client]);

  if (!isOpen || !client) return null;

  const activeTasa = tasaDia > 0 ? tasaDia : (data?.tasaDia || 1);
  const saldoUSD = data?.client?.saldoPendiente ?? client.saldoPendiente ?? 0;
  const limiteUSD = data?.client?.limiteCredito ?? client.limiteCredito ?? 0;
  const summary = data?.summary || {
    totalCompradoUSD: 0,
    totalCreditoUSD: 0,
    totalAbonadoUSD: 0,
    totalDevolucionesUSD: 0,
    facturasCount: 0,
    abonosCount: 0,
    totalItemsQty: 0
  };

  const filteredItemsDetail = (data?.itemsDetail || []).filter(it => !onlyCredit || it.esCredito);
  const filteredItemsResumen = (data?.itemsResumen || []).filter(it => !onlyCredit || it.creditQty > 0);
  const filteredFacturas = (data?.facturas || []).filter(f => !onlyCredit || f.esCredito);
  const abonosList = data?.abonos || [];

  return (
    <div className="fixed inset-0 z-[110] bg-black/85 backdrop-blur-sm flex flex-col justify-end max-w-md mx-auto">
      <div className="bg-slate-900 border-t border-slate-800 rounded-t-3xl max-h-[93dvh] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-4 pt-4 pb-3 border-b border-slate-800 bg-slate-950/80 flex items-start justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 mb-1">
              <span className="text-[10px] font-mono font-bold text-slate-300 bg-slate-800 px-1.5 py-0.5 rounded">
                {client.cedula_rif || 'S/D'}
              </span>
              {client.telefono && (
                <span className="text-[10px] text-slate-400 flex items-center gap-0.5">
                  <Phone className="w-2.5 h-2.5" />
                  {client.telefono}
                </span>
              )}
            </div>
            <h3 className="text-sm font-black text-white leading-tight truncate">{client.nombre}</h3>
            <p className="text-[10px] text-slate-400 mt-0.5">
              Estado de cuenta, productos llevados y abonos
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Balance & Summary Strip */}
        <div className="px-4 py-3 bg-slate-950/50 border-b border-slate-800 space-y-2.5 shrink-0">
          <div className="flex items-center justify-between bg-slate-900 border border-amber-800/40 rounded-2xl p-3">
            <div>
              <span className="text-[10px] font-bold uppercase text-amber-400/90 block">Saldo Pendiente</span>
              <span className="text-xl font-black font-mono text-amber-300">${saldoUSD.toFixed(2)}</span>
              <span className="text-[10px] text-slate-400 font-mono block">
                {(saldoUSD * activeTasa).toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs
              </span>
            </div>
            <div className="text-right text-[10px] text-slate-400 space-y-0.5">
              <div>Límite: <strong className="text-slate-200 font-mono">${limiteUSD.toFixed(2)}</strong></div>
              <div>Disponible: <strong className="text-emerald-400 font-mono">${Math.max(0, limiteUSD - saldoUSD).toFixed(2)}</strong></div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5 text-center">
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-2">
              <span className="text-[9px] text-slate-400 uppercase font-bold block">Total Compras</span>
              <span className="text-xs font-black font-mono text-white">${summary.totalCompradoUSD.toFixed(2)}</span>
            </div>
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-2">
              <span className="text-[9px] text-amber-400/80 uppercase font-bold block">A Crédito</span>
              <span className="text-xs font-black font-mono text-amber-300">${summary.totalCreditoUSD.toFixed(2)}</span>
            </div>
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-2">
              <span className="text-[9px] text-emerald-400/80 uppercase font-bold block">Abonado</span>
              <span className="text-xs font-black font-mono text-emerald-400">${summary.totalAbonadoUSD.toFixed(2)}</span>
            </div>
          </div>

          {/* Sub-Tabs */}
          <div className="grid grid-cols-3 gap-1 p-1 bg-slate-950 rounded-xl border border-slate-800 text-[11px] font-bold">
            <button
              type="button"
              onClick={() => setActiveTab('items')}
              className={`py-1.5 rounded-lg flex items-center justify-center gap-1 transition ${
                activeTab === 'items'
                  ? 'bg-blue-600 text-white shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Package className="w-3.5 h-3.5" />
              <span>Ítems ({data?.itemsDetail?.length || 0})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('facturas')}
              className={`py-1.5 rounded-lg flex items-center justify-center gap-1 transition ${
                activeTab === 'facturas'
                  ? 'bg-emerald-600 text-white shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Receipt className="w-3.5 h-3.5" />
              <span>Facturas ({summary.facturasCount})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('abonos')}
              className={`py-1.5 rounded-lg flex items-center justify-center gap-1 transition ${
                activeTab === 'abonos'
                  ? 'bg-amber-600 text-white shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <CreditCard className="w-3.5 h-3.5" />
              <span>Abonos ({summary.abonosCount})</span>
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="p-4 overflow-y-auto flex-1 space-y-2.5 overscroll-contain">
          {loading ? (
            <div className="text-center py-12 text-slate-400">
              <RefreshCw className="w-7 h-7 animate-spin text-blue-500 mx-auto mb-2.5" />
              <p className="text-xs font-semibold">Cargando historial del cliente...</p>
            </div>
          ) : error ? (
            <div className="bg-rose-950/40 border border-rose-800/50 rounded-2xl p-4 text-center text-rose-300 text-xs">
              {error}
            </div>
          ) : activeTab === 'items' ? (
            <>
              {/* Filter Bar for Items */}
              <div className="flex items-center justify-between gap-2 pb-1">
                <div className="flex items-center gap-1 bg-slate-950 p-0.5 rounded-lg border border-slate-800 text-[10px] font-bold">
                  <button
                    type="button"
                    onClick={() => setItemsViewMode('detalle')}
                    className={`px-2.5 py-1 rounded-md transition ${
                      itemsViewMode === 'detalle' ? 'bg-slate-800 text-white' : 'text-slate-400'
                    }`}
                  >
                    Por Compra
                  </button>
                  <button
                    type="button"
                    onClick={() => setItemsViewMode('resumen')}
                    className={`px-2.5 py-1 rounded-md transition ${
                      itemsViewMode === 'resumen' ? 'bg-slate-800 text-white' : 'text-slate-400'
                    }`}
                  >
                    Agrupados
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setOnlyCredit(prev => !prev)}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition ${
                    onlyCredit
                      ? 'bg-amber-500/20 border-amber-500/60 text-amber-300'
                      : 'bg-slate-800/70 border-slate-700 text-slate-400 hover:text-white'
                  }`}
                >
                  {onlyCredit ? '✓ Solo Crédito' : 'Solo Crédito'}
                </button>
              </div>

              {itemsViewMode === 'detalle' ? (
                filteredItemsDetail.length === 0 ? (
                  <div className="bg-slate-950/60 border border-slate-800 rounded-2xl p-6 text-center text-slate-400 text-xs">
                    No hay ítems registrados {onlyCredit ? 'a crédito ' : ''}para este cliente.
                  </div>
                ) : (
                  filteredItemsDetail.map((it, idx) => (
                    <div
                      key={`${it.factura_nro}-${idx}`}
                      className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-white leading-snug">{it.description}</p>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px] text-slate-400">
                          <span className="font-mono text-slate-300 bg-slate-800 px-1.5 py-0.5 rounded">
                            {it.qty} × ${it.priceUSD.toFixed(2)}
                          </span>
                          <span className="font-mono text-blue-300">{it.factura_nro}</span>
                          <span>· {it.fecha ? it.fecha.substring(0, 10) : ''}</span>
                          {it.esCredito && (
                            <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-950/80 text-amber-300 border border-amber-800/60 font-bold">
                              CRÉDITO
                            </span>
                          )}
                        </div>
                      </div>
                      <span className="text-xs font-black font-mono text-emerald-400 shrink-0">
                        ${it.totalUSD.toFixed(2)}
                      </span>
                    </div>
                  ))
                )
              ) : filteredItemsResumen.length === 0 ? (
                <div className="bg-slate-950/60 border border-slate-800 rounded-2xl p-6 text-center text-slate-400 text-xs">
                  No hay productos registrados {onlyCredit ? 'a crédito ' : ''}para este cliente.
                </div>
              ) : (
                filteredItemsResumen.map((it, idx) => {
                  const qty = onlyCredit ? it.creditQty : it.totalQty;
                  const amt = onlyCredit ? it.creditUSD : it.totalUSD;
                  return (
                    <div
                      key={idx}
                      className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-white truncate">{it.description}</p>
                        <p className="text-[10px] text-slate-400 mt-0.5">
                          Total llevado: <strong className="text-slate-200">{qty}</strong> unid. · {it.purchasesCount} compra(s)
                          {it.lastDate ? ` · Última: ${it.lastDate.substring(0, 10)}` : ''}
                        </p>
                      </div>
                      <span className="text-xs font-black font-mono text-emerald-400 shrink-0">
                        ${amt.toFixed(2)}
                      </span>
                    </div>
                  );
                })
              )}
            </>
          ) : activeTab === 'facturas' ? (
            <>
              <div className="flex items-center justify-between pb-1">
                <span className="text-[10px] font-bold text-slate-400 uppercase">
                  Toca una factura para ver sus ítems
                </span>
                <button
                  type="button"
                  onClick={() => setOnlyCredit(prev => !prev)}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition ${
                    onlyCredit
                      ? 'bg-amber-500/20 border-amber-500/60 text-amber-300'
                      : 'bg-slate-800/70 border-slate-700 text-slate-400 hover:text-white'
                  }`}
                >
                  {onlyCredit ? '✓ Solo Crédito' : 'Solo Crédito'}
                </button>
              </div>

              {filteredFacturas.length === 0 ? (
                <div className="bg-slate-950/60 border border-slate-800 rounded-2xl p-6 text-center text-slate-400 text-xs">
                  <FileText className="w-8 h-8 text-slate-600 mx-auto mb-2" />
                  No hay facturas registradas {onlyCredit ? 'a crédito ' : ''}para este cliente.
                </div>
              ) : (
                filteredFacturas.map((fac, idx) => {
                  const key = `${fac.factura_nro}-${fac.id || idx}`;
                  const isOpenAcc = expandedInvoice === key;
                  return (
                    <div
                      key={key}
                      className="bg-slate-950/80 border border-slate-800 rounded-2xl overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedInvoice(isOpenAcc ? null : key)}
                        className="w-full p-3 text-left flex items-center justify-between gap-2 hover:bg-slate-800/40 transition"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-black font-mono text-white">{fac.factura_nro}</span>
                            {fac.isDev ? (
                              <span className="text-[9px] px-1.5 py-0.5 rounded bg-purple-950 text-purple-300 border border-purple-800 font-bold">
                                DEVOLUCIÓN
                              </span>
                            ) : fac.esCredito ? (
                              <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-950 text-amber-300 border border-amber-800 font-bold">
                                CRÉDITO ${fac.montoCreditoUSD.toFixed(2)}
                              </span>
                            ) : (
                              <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-800 font-bold">
                                CONTADO
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5 flex items-center gap-1.5">
                            <Clock className="w-2.5 h-2.5" />
                            <span>{fac.fecha ? fac.fecha.substring(0, 16) : ''}</span>
                            <span>· {fac.items.length} ítem(s)</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <div className="text-right font-mono">
                            <span className={`text-sm font-black block ${fac.isDev ? 'text-purple-300' : 'text-emerald-400'}`}>
                              {fac.isDev ? '-' : ''}${fac.totalUSD.toFixed(2)}
                            </span>
                            <span className="text-[9px] text-slate-500">
                              {fac.totalVES.toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs
                            </span>
                          </div>
                          <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${isOpenAcc ? 'rotate-180' : ''}`} />
                        </div>
                      </button>

                      {isOpenAcc && (
                        <div className="px-3 pb-3 pt-2 border-t border-slate-800 bg-slate-900/60 space-y-2.5">
                          {/* Items of this invoice */}
                          <div className="space-y-1">
                            <span className="text-[10px] font-bold text-slate-400 uppercase block">Productos</span>
                            {fac.items.map((it, i) => (
                              <div key={i} className="flex items-center justify-between text-[11px] bg-slate-950/70 px-2.5 py-1.5 rounded-lg border border-slate-800/80">
                                <div className="min-w-0 pr-2">
                                  <span className="font-semibold text-slate-200 block truncate">{it.description}</span>
                                  <span className="text-[10px] text-slate-400 font-mono">
                                    {it.qty} × ${it.priceUSD.toFixed(2)}
                                  </span>
                                </div>
                                <span className="font-mono font-bold text-white shrink-0">
                                  ${it.totalUSD.toFixed(2)}
                                </span>
                              </div>
                            ))}
                          </div>

                          {/* Payments of this invoice */}
                          {fac.pagos.length > 0 && (
                            <div className="space-y-1">
                              <span className="text-[10px] font-bold text-slate-400 uppercase block">Formas de Pago</span>
                              {fac.pagos.map((p, pi) => (
                                <div key={pi} className="flex items-center justify-between text-[11px] text-slate-300">
                                  <span>{formatMetodoLabel(p.metodo)}{p.referencia ? ` (Ref: ${p.referencia})` : ''}</span>
                                  <span className="font-mono font-bold text-emerald-400">
                                    ${p.montoUSD.toFixed(2)}
                                    {p.montoVES > 0 ? ` (${p.montoVES.toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs)` : ''}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}

                          <div className="text-[10px] text-slate-500 flex justify-between pt-1 border-t border-slate-800">
                            <span>Cajero: {fac.usuario}</span>
                            {fac.terminal && <span>{fac.terminal}</span>}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </>
          ) : (
            /* ABONOS TAB */
            abonosList.length === 0 ? (
              <div className="bg-slate-950/60 border border-slate-800 rounded-2xl p-6 text-center text-slate-400 text-xs">
                <CreditCard className="w-8 h-8 text-slate-600 mx-auto mb-2" />
                Este cliente aún no tiene abonos registrados.
              </div>
            ) : (
              abonosList.map((ab, idx) => (
                <div
                  key={ab.id || idx}
                  className="bg-slate-950/80 border border-slate-800 rounded-2xl p-3 space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] font-black font-mono px-1.5 py-0.5 rounded bg-emerald-950/80 text-emerald-300 border border-emerald-800/60">
                          {ab.ref}
                        </span>
                        <span className="text-[11px] font-bold text-white">
                          {formatMetodoLabel(ab.metodo_pago)}
                        </span>
                      </div>
                      <p className="text-[10px] text-slate-400 mt-1 flex items-center gap-1">
                        <Clock className="w-2.5 h-2.5" />
                        <span>{ab.fecha ? ab.fecha.substring(0, 16) : 'Sin fecha'}</span>
                      </p>
                    </div>

                    <div className="text-right font-mono">
                      <span className="text-sm font-black text-emerald-400 block">
                        +${ab.monto_usd.toFixed(2)}
                      </span>
                      {ab.monto_ves > 0 && (
                        <span className="text-[10px] text-slate-400">
                          {ab.monto_ves.toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs
                        </span>
                      )}
                    </div>
                  </div>

                  {(ab.referencia || ab.observacion || ab.banco_emisor) && (
                    <div className="pt-1.5 border-t border-slate-800/80 text-[10px] text-slate-400 space-y-0.5">
                      {ab.referencia && (
                        <div>Ref: <strong className="text-slate-200 font-mono">{ab.referencia}</strong></div>
                      )}
                      {ab.banco_emisor && (
                        <div>Banco: <strong className="text-slate-200">{ab.banco_emisor}</strong></div>
                      )}
                      {ab.observacion && (
                        <div className="italic text-slate-300">"{ab.observacion}"</div>
                      )}
                    </div>
                  )}
                </div>
              ))
            )
          )}
        </div>

        {/* Footer Quick Actions */}
        <div className="p-3.5 border-t border-slate-800 bg-slate-950/90 grid grid-cols-2 gap-2 shrink-0">
          {onSendWhatsApp && (
            <button
              type="button"
              onClick={() => onSendWhatsApp(client)}
              className="py-2.5 px-3 rounded-xl bg-emerald-950/70 border border-emerald-500/40 hover:bg-emerald-900/60 text-emerald-300 text-xs font-bold flex items-center justify-center gap-1.5 transition active:scale-95"
            >
              <MessageSquare className="w-3.5 h-3.5 text-emerald-400" />
              <span>WhatsApp</span>
            </button>
          )}
          {onOpenAbono && saldoUSD > 0 ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenAbono(client);
              }}
              className="py-2.5 px-3 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-black flex items-center justify-center gap-1.5 transition active:scale-95"
            >
              <DollarSign className="w-3.5 h-3.5" />
              <span>Registrar Abono</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold transition active:scale-95"
            >
              Cerrar
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
