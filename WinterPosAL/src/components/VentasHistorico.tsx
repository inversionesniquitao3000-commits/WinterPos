import { useState, useEffect, useMemo, useCallback } from 'react';
import { Sale, CierreCaja, User } from '../types';
import { History, Printer, ShieldAlert, ShoppingCart, Eye, Edit, Trash2, Search, ChevronUp, ChevronDown, ChevronsUpDown, CheckCircle2, FileDown, MessageCircle, FileText, BarChart3 } from 'lucide-react';
import { formatNumberToWordsUSD, getLocalDateStr, formatBs, printCierreTicketReport, generateMetodosPagoDesglose } from '../utils';
import { useDialog } from '../hooks/useDialog';
import CentroReportesModal from './CentroReportesModal';
import ConsolidadoCuadresCierre from './ConsolidadoCuadresCierre';

interface VentasHistoricoProps {
  sales: Sale[];
  cierres: CierreCaja[];
  onReprintTicket: (sale: Sale) => void;
  currentUser: User;
  onUpdateCierre: (cierreId: number, updatedData: any) => Promise<boolean>;
  onDeleteCierre: (cierreId: number) => Promise<boolean>;
  getApiUrl: (path: string) => string;
  tasaDia?: number;
}

export default function VentasHistorico({ sales, cierres, onReprintTicket, currentUser, onUpdateCierre, onDeleteCierre, getApiUrl, tasaDia = 0 }: VentasHistoricoProps) {
  const { showAlert } = useDialog();

  const companyConfig = useMemo(() => {
    try {
      const saved = localStorage.getItem('pos_company_config');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  }, []);

  const [activeSubTab, setActiveSubTab] = useState<'ventas' | 'cierres' | 'cuadres'>('ventas');
  const [filterDocType, setFilterDocType] = useState<'ALL' | 'FISCAL' | 'NOTA_ENTREGA'>('ALL');
  const [selectedCierre, setSelectedCierre] = useState<CierreCaja | null>(null);
  const [selectedCierreRow, setSelectedCierreRow] = useState<CierreCaja | null>(null);
  const [selectedSale, setSelectedSale] = useState<Sale | null>(null);
  const [selectedSaleIds, setSelectedSaleIds] = useState<string[]>([]);
  const [selectedSaleRow, setSelectedSaleRow] = useState<Sale | null>(null);
  const [selectedCierreIds, setSelectedCierreIds] = useState<number[]>([]);
  const [capturingCierre, setCapturingCierre] = useState<CierreCaja | null>(null);
  const [sendingProgressMsg, setSendingProgressMsg] = useState<string>('');
  const [cierreInvoicesModal, setCierreInvoicesModal] = useState<CierreCaja | null>(null);
  const [cierreInvoiceSearch, setCierreInvoiceSearch] = useState('');
  const [hideZeroLines, setHideZeroLines] = useState(true);
  const [showCentroReportesModal, setShowCentroReportesModal] = useState(false);

  // Cache de recetas de combos para visualización garantizada en el detalle de venta
  const [comboRecipesMap, setComboRecipesMap] = useState<Record<number, any[]>>({});

  useEffect(() => {
    let isMounted = true;
    const loadCombos = async () => {
      try {
        const comboUrl = getApiUrl ? getApiUrl('/combos') : '/api/combos';
        const res = await fetch(comboUrl);
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data) && isMounted) {
            const map: Record<number, any[]> = {};
            for (const item of data) {
              const pId = item.producto_padre_id;
              if (!map[pId]) map[pId] = [];
              map[pId].push(item);
            }
            setComboRecipesMap(map);
          }
        }
      } catch (e) {
        console.error('Error cargando recetas en VentasHistorico:', e);
      }
    };
    loadCombos();
    window.addEventListener('pos_refresh_products', loadCombos);
    return () => {
      isMounted = false;
      window.removeEventListener('pos_refresh_products', loadCombos);
    };
  }, [getApiUrl]);

  const getComboItemsForSaleItem = useCallback((item: any): any[] => {
    if (!item?.product) return [];
    if (Array.isArray(item.product.receta_items) && item.product.receta_items.length > 0) {
      return item.product.receta_items;
    }
    if (item.product.id && comboRecipesMap[item.product.id]) {
      return comboRecipesMap[item.product.id];
    }
    return [];
  }, [comboRecipesMap]);

  const isAdmin = currentUser?.rol?.toLowerCase() === 'administrador';

  // Edit Cierre Modal State
  const [editingCierre, setEditingCierre] = useState<CierreCaja | null>(null);
  const [editAperturaUsd, setEditAperturaUsd] = useState('');
  const [editAperturaVes, setEditAperturaVes] = useState('');
  const [editRealUsd, setEditRealUsd] = useState('');
  const [editRealVes, setEditRealVes] = useState('');
  const [editEntradaUsd, setEditEntradaUsd] = useState('');
  const [editEntradaVes, setEditEntradaVes] = useState('');
  const [editSalidaUsd, setEditSalidaUsd] = useState('');
  const [editSalidaVes, setEditSalidaVes] = useState('');

  // Context Menu state for right-click on transactions or cierres
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    type: 'sale' | 'cierre';
    data: any;
  } | null>(null);

  useEffect(() => {
    const handleCloseContextMenu = () => setContextMenu(null);
    window.addEventListener('click', handleCloseContextMenu);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (contextMenu) {
          e.preventDefault(); e.stopPropagation();
          setContextMenu(null);
          return;
        }
        if (editingCierre) {
          e.preventDefault(); e.stopPropagation();
          setEditingCierre(null);
          return;
        }
        if (cierreInvoicesModal) {
          e.preventDefault(); e.stopPropagation();
          setCierreInvoicesModal(null);
          return;
        }
        if (selectedCierre) {
          e.preventDefault(); e.stopPropagation();
          setSelectedCierre(null);
          return;
        }
        if (showCentroReportesModal) {
          e.preventDefault(); e.stopPropagation();
          setShowCentroReportesModal(false);
          return;
        }
        if (selectedSale) {
          e.preventDefault(); e.stopPropagation();
          setSelectedSale(null);
          return;
        }
        if (capturingCierre) {
          e.preventDefault(); e.stopPropagation();
          setCapturingCierre(null);
          return;
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('click', handleCloseContextMenu);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [contextMenu, editingCierre, cierreInvoicesModal, selectedCierre, selectedSale, capturingCierre, showCentroReportesModal]);

  const [dragPos, setDragPos] = useState({ x: 0, y: 0 });

  const handleHeaderMouseDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('button, input, select')) return;
    const startX = e.clientX - dragPos.x;
    const startY = e.clientY - dragPos.y;
    
    const handleMouseMove = (moveEvent: MouseEvent) => {
      setDragPos({
        x: moveEvent.clientX - startX,
        y: moveEvent.clientY - startY
      });
    };
    
    const handleMouseUp = () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };
    
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  };

  useEffect(() => {
    setDragPos({ x: 0, y: 0 });
  }, [selectedSale]);

  // Listen for Escape key to close modals in stack order
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (selectedSale) {
          setSelectedSale(null);
        } else if (cierreInvoicesModal) {
          setCierreInvoicesModal(null);
          setCierreInvoiceSearch('');
        } else if (selectedCierre) {
          setSelectedCierre(null);
        } else if (editingCierre) {
          setEditingCierre(null);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedSale, cierreInvoicesModal, selectedCierre, editingCierre]);

  const handleStartEditCierre = (c: CierreCaja) => {
    setEditingCierre(c);
    setEditAperturaUsd(String(c.aperturaUsd ?? 0));
    setEditAperturaVes(String(c.aperturaVes ?? 0));
    setEditRealUsd(String(c.realUsd ?? 0));
    setEditRealVes(String(c.realVes ?? 0));
    setEditEntradaUsd(String(c.entradaEfectivoUsd ?? 0));
    setEditEntradaVes(String(c.entradaEfectivoVes ?? 0));
    setEditSalidaUsd(String(c.salidaEfectivoUsd ?? 0));
    setEditSalidaVes(String(c.salidaEfectivoVes ?? 0));
  };

  const captureCierrePNG = async (c: CierreCaja): Promise<string> => {
    let imageBase64 = '';
    try {
      let element = document.getElementById('cierre-comprobante-card');
      
      // If modal is not open in DOM, render hidden capture element
      if (!element) {
        setCapturingCierre(c);
        await new Promise(resolve => setTimeout(resolve, 400));
        element = document.getElementById('cierre-capture-card');
      }

      if (element) {
        // 1. Intento primario con html-to-image optimizado
        try {
          const { toPng } = await import('html-to-image');
          imageBase64 = await toPng(element, {
            backgroundColor: '#ffffff',
            quality: 0.92,
            skipFonts: true,
            cacheBust: true,
            pixelRatio: 1.2
          });
        } catch (hErr) {
          console.warn('[WhatsApp Reenvío] html-to-image falló, intentando fallback html2canvas:', hErr);
        }

        // 2. Fallback con html2canvas
        if (!imageBase64 || imageBase64.length < 500 || imageBase64.includes('AAAABJRU5ErkJggg==')) {
          try {
            const html2canvas = (await import('html2canvas')).default;
            const canvas = await html2canvas(element, {
              backgroundColor: '#ffffff',
              scale: 1.2,
              useCORS: true,
              logging: false,
              allowTaint: true
            });
            imageBase64 = canvas.toDataURL('image/png', 0.92);
          } catch (h2Err) {
            console.warn('[WhatsApp Reenvío] Fallback html2canvas falló:', h2Err);
          }
        }
      }
    } catch (err) {
      console.warn('Error capturando PNG del cierre:', err);
    } finally {
      setCapturingCierre(null);
    }
    return imageBase64;
  };

  const handleResendWhatsAppCierre = async (c: CierreCaja) => {
    setSendingProgressMsg(`Capturando comprobante y procesando reenvío por WhatsApp... (${c.usuario || 'Operador'})`);
    try {
      // 1. Capture PNG image
      const imageBase64 = await captureCierrePNG(c);
      
      // 2. Format detailed text summary
      const fechaApertura = c.fechaApertura || c.fecha || 'N/A';
      const fechaCierre = c.fechaCierre || c.fecha || new Date().toLocaleDateString('es-VE');
      const usuario = (c.usuario || 'N/A').toUpperCase();
      const terminal = c.terminal || 'CAJA_01';
      const dineroEnCajaExpected = (c.dineroEnCajaExpected ?? (c as any).expectedUsd ?? 0);
      const expectedVes = (c.expectedVes ?? 0);
      const realUsd = (c.realUsd ?? 0);
      const realVes = (c.realVes ?? 0);
      const diffUsd = realUsd - dineroEnCajaExpected;
      const diffVes = realVes - expectedVes;
      const ventaTotalUsd = (c.ventaTotalUsd ?? 0);
      const descuentosUsd = (c.descuentosUsd ?? 0);
      const utilidadUsd = c.utilidadUsd ?? (ventaTotalUsd - (c.costoTotalUsd ?? 0));

      let textSummary = `📊 *COMPROBANTE DE CIERRE DE CAJA (REENVÍO)*\n\n`;
      textSummary += `🗓️ *Apertura:* ${fechaApertura}\n`;
      textSummary += `🔒 *Cierre:* ${fechaCierre}\n`;
      textSummary += `👤 *Cajero:* ${usuario}\n`;
      textSummary += `🖥️ *Terminal:* ${terminal}\n`;
      if (c.totalTickets != null && c.totalTickets > 0) {
        textSummary += `🧾 *Tickets Emitidos:* ${c.totalTickets}\n`;
      }
      textSummary += `\n💵 *EFECTIVO ESPERADO EN GAVETA:*\n`;
      textSummary += `• Dólares (USD): $ ${dineroEnCajaExpected.toFixed(2)}\n`;
      textSummary += `• Bolívares (VES): Bs ${expectedVes.toFixed(2)}\n\n`;
      textSummary += `📥 *EFECTIVO FÍSICO DECLARADO:*\n`;
      textSummary += `• Dólares (USD): $ ${realUsd.toFixed(2)}\n`;
      textSummary += `• Bolívares (VES): Bs ${realVes.toFixed(2)}\n\n`;
      textSummary += `⚖️ *DIFERENCIAS AUDITADAS:*\n`;
      textSummary += `• USD: ${diffUsd >= 0 ? `+$${diffUsd.toFixed(2)} (Sobrante)` : `-$${Math.abs(diffUsd).toFixed(2)} (Faltante)`}\n`;
      textSummary += `• VES: ${diffVes >= 0 ? `+Bs ${diffVes.toFixed(2)} (Sobrante)` : `-Bs ${Math.abs(diffVes).toFixed(2)} (Faltante)`}\n\n`;

      const desglose = generateMetodosPagoDesglose(c, tasaDia);
      textSummary += `💳 *INGRESOS POR MEDIOS DE PAGO:*\n${desglose}\n\n`;

      textSummary += `🛍️ *VENTAS TOTALES:* $ ${ventaTotalUsd.toFixed(2)} USD\n`;
      if (descuentosUsd > 0) {
        textSummary += `📉 *DESCUENTOS:* $ ${descuentosUsd.toFixed(2)} USD\n`;
      }
      textSummary += `💰 *UTILIDAD NETA:* $ ${utilidadUsd.toFixed(2)} USD\n\n`;
      textSummary += `*WinterPosAL Cloud System*`;

      // 3. Check if WhatsApp server is configured and connected
      let waSentSuccess = false;
      try {
        const res = await fetch(getApiUrl('/whatsapp/send-cierre'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: imageBase64 || 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
            textSummary
          })
        });
        if (res.ok) {
          waSentSuccess = true;
        }
      } catch (err) {
        console.warn('Error enviando reporte automático por WhatsApp:', err);
      }

      // 4. Handle success or fallback
      if (waSentSuccess) {
        showAlert(
          `✅ El comprobante con imagen del cierre de "${usuario}" fue reenviado con éxito por WhatsApp al grupo configurado.`,
          'Reenvío Exitoso',
          'success'
        );
      } else {
        // Fallback: copy image and/or text to clipboard, open WhatsApp web
        try {
          if (imageBase64) {
            const resBlob = await fetch(imageBase64);
            const blob = await resBlob.blob();
            if (navigator.clipboard && navigator.clipboard.write) {
              await navigator.clipboard.write([
                new ClipboardItem({ [blob.type]: blob })
              ]);
            }
          } else if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(textSummary);
          }
          const encodedText = encodeURIComponent(textSummary);
          window.open(`https://web.whatsapp.com/send?text=${encodedText}`, '_blank');
          showAlert(
            `📋 El servicio de WhatsApp automático no está conectado o configurado en este terminal.\n\n` +
            `Hemos copiado el comprobante gráfico y el resumen del cierre al portapapeles. Puede pegarlo directamente en el chat de WhatsApp con Ctrl+V.`,
            'Copiado al Portapapeles',
            'info'
          );
        } catch (e: any) {
          showAlert('No se pudo completar el reenvío por WhatsApp.', 'Error', 'error');
        }
      }
    } finally {
      setSendingProgressMsg('');
    }
  };

  const handleResendBatchWhatsApp = async () => {
    const selectedCierres = cierres.filter(c => selectedCierreIds.includes(c.id));
    if (selectedCierres.length === 0) return;

    let successCount = 0;
    for (let i = 0; i < selectedCierres.length; i++) {
      const c = selectedCierres[i];
      setSendingProgressMsg(`Procesando envío ${i + 1} de ${selectedCierres.length} por WhatsApp... (${c.usuario})`);

      const imageBase64 = await captureCierrePNG(c);
      const fechaApertura = c.fechaApertura || c.fecha || 'N/A';
      const fechaCierre = c.fechaCierre || c.fecha || new Date().toLocaleDateString('es-VE');
      const usuario = c.usuario || 'N/A';
      const terminal = c.terminal || 'LOCAL';
      const dineroEnCajaExpected = (c.dineroEnCajaExpected ?? (c as any).expectedUsd ?? 0).toFixed(2);
      const expectedVes = (c.expectedVes ?? 0).toFixed(2);
      const realUsd = (c.realUsd ?? 0).toFixed(2);
      const realVes = (c.realVes ?? 0).toFixed(2);
      const diffUsd = ((c.realUsd ?? 0) - (c.dineroEnCajaExpected ?? (c as any).expectedUsd ?? 0)).toFixed(2);
      const diffVes = ((c.realVes ?? 0) - (c.expectedVes ?? 0)).toFixed(2);
      const ventaTotalUsd = (c.ventaTotalUsd ?? 0).toFixed(2);
      const descuentosUsd = (c.descuentosUsd ?? 0).toFixed(2);

      let textSummary = `📊 *REPORTE DE CIERRE DE CAJA (${i + 1}/${selectedCierres.length})*\n\n`;
      textSummary += `🗓️ *Apertura:* ${fechaApertura}\n`;
      textSummary += `🔒 *Cierre:* ${fechaCierre}\n`;
      textSummary += `👤 *Cajero:* ${usuario}\n`;
      textSummary += `🖥️ *Terminal:* ${terminal}\n`;
      if (c.totalTickets != null && c.totalTickets > 0) {
        textSummary += `🧾 *Tickets Emitidos:* ${c.totalTickets}\n`;
      }
      textSummary += `\n💵 *EFECTIVO ESPERADO EN GAVETA:*\n`;
      textSummary += `• Dólares (USD): $ ${dineroEnCajaExpected}\n`;
      textSummary += `• Bolívares (VES): Bs ${expectedVes}\n\n`;
      textSummary += `📥 *EFECTIVO FÍSICO RECIBIDO:*\n`;
      textSummary += `• Dólares (USD): $ ${realUsd}\n`;
      textSummary += `• Bolívares (VES): Bs ${realVes}\n\n`;
      textSummary += `⚖️ *DIFERENCIA (BALANCE):*\n`;
      textSummary += `• Dólares (USD): ${parseFloat(diffUsd) >= 0 ? '+' : ''}$ ${diffUsd}\n`;
      textSummary += `• Bolívares (VES): ${parseFloat(diffVes) >= 0 ? '+' : ''}Bs ${diffVes}\n\n`;

      const desglose = generateMetodosPagoDesglose(c, tasaDia);
      textSummary += `💳 *INGRESOS POR MEDIOS DE PAGO:*\n${desglose}\n\n`;

      textSummary += `🛍️ *VENTAS TOTALES:* $ ${ventaTotalUsd} USD\n`;
      textSummary += `📉 *DESCUENTOS:* $ ${descuentosUsd} USD\n`;
      textSummary += `💰 *UTILIDAD NETA:* $ ${(c.utilidadUsd || 0).toFixed(2)} USD\n\n`;
      textSummary += `*WinterPosAL Cloud System*`;

      try {
        const res = await fetch(getApiUrl('/whatsapp/send-cierre'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: imageBase64 || 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
            textSummary
          })
        });
        if (res.ok) successCount++;
      } catch (err) {
        console.error('Error enviando cierre masivo:', err);
      }
    }

    setSendingProgressMsg('');
    if (successCount > 0) {
      showAlert(`🟢 Se reenviaron con éxito ${successCount} de ${selectedCierres.length} cierres seleccionados por WhatsApp junto a sus comprobantes PNG.`, 'Reenvío Masivo Completado', 'success');
      setSelectedCierreIds([]);
    } else {
      showAlert('No se pudo enviar los cierres por WhatsApp. Verifique que la integración de WhatsApp esté conectada.', 'Error en Envío Masivo', 'error');
    }
  };

  const [startDate, setStartDate] = useState(() => getLocalDateStr());
  const [endDate, setEndDate] = useState(() => getLocalDateStr());
  const [filterEnabled, setFilterEnabled] = useState(true);

  // Search inputs
  const [salesSearchTerm, setSalesSearchTerm] = useState('');
  const [cierresSearchTerm, setCierresSearchTerm] = useState('');

  // Sales sorting states
  type SalesSortField = 'fecha' | 'factura_nro' | 'cliente' | 'usuario' | 'totalUSD' | 'totalVES';
  const [salesSortField, setSalesSortField] = useState<SalesSortField>('fecha');
  const [salesSortDir, setSalesSortDir] = useState<'asc' | 'desc'>('desc');

  const handleSalesSort = (field: SalesSortField) => {
    if (salesSortField === field) {
      setSalesSortDir(d => d === 'asc' ? 'desc' : 'asc');
    } else {
      setSalesSortField(field);
      setSalesSortDir(field === 'fecha' ? 'desc' : 'asc');
    }
  };

  // Cierres sorting states
  type CierresSortField = 'fechaApertura' | 'fechaCierre' | 'usuario' | 'aperturaUsd' | 'ventaTotalUsd' | 'realUsd' | 'diffUsd' | 'utilidadUsd' | 'status';
  const [cierresSortField, setCierresSortField] = useState<CierresSortField>('fechaCierre');
  const [cierresSortDir, setCierresSortDir] = useState<'asc' | 'desc'>('desc');

  const handleCierresSort = (field: CierresSortField) => {
    if (cierresSortField === field) {
      setCierresSortDir(d => d === 'asc' ? 'desc' : 'asc');
    } else {
      setCierresSortField(field);
      setCierresSortDir(field === 'fechaCierre' ? 'desc' : 'asc');
    }
  };

  const SalesSortIcon = ({ field }: { field: SalesSortField }) => {
    if (salesSortField !== field) return <ChevronsUpDown className="inline w-3 h-3 ml-0.5 opacity-30" />;
    return salesSortDir === 'asc'
      ? <ChevronUp className="inline w-3 h-3 ml-0.5 text-blue-500" />
      : <ChevronDown className="inline w-3 h-3 ml-0.5 text-blue-500" />;
  };

  const CierresSortIcon = ({ field }: { field: CierresSortField }) => {
    if (cierresSortField !== field) return <ChevronsUpDown className="inline w-3 h-3 ml-0.5 opacity-30" />;
    return cierresSortDir === 'asc'
      ? <ChevronUp className="inline w-3 h-3 ml-0.5 text-blue-500" />
      : <ChevronDown className="inline w-3 h-3 ml-0.5 text-blue-500" />;
  };

  interface PaginationBarProps {
    currentPage: number;
    totalPages: number;
    pageSize: number;
    totalItems: number;
    onPageChange: (page: number) => void;
    onPageSizeChange: (size: number) => void;
    itemLabel?: string;
    isBottom?: boolean;
  }

  const PaginationBar = ({
    currentPage,
    totalPages,
    pageSize,
    totalItems,
    onPageChange,
    onPageSizeChange,
    itemLabel = 'registros',
    isBottom = false
  }: PaginationBarProps) => {
    if (totalItems === 0) return null;
    const startIdx = Math.min((currentPage - 1) * pageSize + 1, totalItems);
    const endIdx = Math.min(currentPage * pageSize, totalItems);

    return (
      <div className={`flex flex-col sm:flex-row justify-between items-center gap-2 bg-slate-50/95 px-3 py-1.5 text-xs font-sans flex-shrink-0 select-none ${
        isBottom ? 'border-t border-slate-200' : 'border-b border-slate-200'
      }`}>
        <div className="flex items-center gap-2">
          <span className="text-slate-500 font-semibold text-[11px]">Mostrar:</span>
          <select
            value={pageSize}
            onChange={(e) => {
              onPageSizeChange(Number(e.target.value));
            }}
            className="bg-white border border-slate-300 rounded px-2 py-0.5 text-xs focus:outline-none focus:ring-1 focus:ring-sky-500 font-sans font-bold text-slate-700 cursor-pointer shadow-2xs"
          >
            <option value={25}>25 por página</option>
            <option value={50}>50 por página</option>
            <option value={100}>100 por página</option>
            <option value={250}>250 por página</option>
            <option value={totalItems}>Mostrar Todos ({totalItems})</option>
          </select>
          <span className="text-slate-500 text-[11px]">
            Mostrando <strong className="font-mono text-slate-800 font-bold">{startIdx} - {endIdx}</strong> de <strong className="font-mono text-slate-800 font-bold">{totalItems}</strong> {itemLabel}
          </span>
        </div>

        {totalPages > 1 && (
          <div className="flex items-center gap-1 font-bold text-xs">
            <button
              type="button"
              onClick={() => onPageChange(1)}
              disabled={currentPage === 1}
              className="px-2 py-0.5 bg-white border border-slate-300 rounded disabled:opacity-40 hover:bg-slate-100 transition-all cursor-pointer disabled:cursor-not-allowed shadow-2xs text-slate-700"
              title="Primera página"
            >
              «
            </button>
            <button
              type="button"
              onClick={() => onPageChange(Math.max(1, currentPage - 1))}
              disabled={currentPage === 1}
              className="px-2.5 py-0.5 bg-white border border-slate-300 rounded disabled:opacity-40 hover:bg-slate-100 transition-all cursor-pointer disabled:cursor-not-allowed shadow-2xs text-slate-700"
            >
              Anterior
            </button>
            <span className="px-2.5 py-0.5 bg-sky-100 text-sky-800 rounded font-mono font-bold border border-sky-200/80">
              Pág {currentPage} / {totalPages}
            </span>
            <button
              type="button"
              onClick={() => onPageChange(Math.min(totalPages, currentPage + 1))}
              disabled={currentPage === totalPages}
              className="px-2.5 py-0.5 bg-white border border-slate-300 rounded disabled:opacity-40 hover:bg-slate-100 transition-all cursor-pointer disabled:cursor-not-allowed shadow-2xs text-slate-700"
            >
              Siguiente
            </button>
            <button
              type="button"
              onClick={() => onPageChange(totalPages)}
              disabled={currentPage === totalPages}
              className="px-2 py-0.5 bg-white border border-slate-300 rounded disabled:opacity-40 hover:bg-slate-100 transition-all cursor-pointer disabled:cursor-not-allowed shadow-2xs text-slate-700"
              title="Última página"
            >
              »
            </button>
          </div>
        )}
      </div>
    );
  };

  // Filter sales list by date range and document type if enabled
  const filteredSales = useMemo(() => {
    let list = (sales || []).filter(s => s && s.factura_nro && s.factura_nro !== 'FAC-PENDIENTE');
    if (filterEnabled) {
      list = list.filter(s => {
        if (!s.fecha) return false;
        const dateStr = s.fecha.substring(0, 10); // "YYYY-MM-DD"
        return dateStr >= startDate && dateStr <= endDate;
      });
    }
    if (filterDocType === 'FISCAL') {
      list = list.filter(s => s.tipo_documento === 'FACTURA_FISCAL' || s.nro_fiscal || (!s.tipo_documento && !s.factura_nro.startsWith('DEV-')));
    } else if (filterDocType === 'NOTA_ENTREGA') {
      list = list.filter(s => s.tipo_documento === 'NOTA_ENTREGA');
    }
    return list;
  }, [sales, startDate, endDate, filterEnabled, filterDocType]);

  // Apply search term and sorting to sales
  const finalFilteredSales = useMemo(() => {
    let list = filteredSales;
    if (salesSearchTerm.trim() !== '') {
      const term = salesSearchTerm.toLowerCase();
      list = list.filter(s => 
        (s.factura_nro || '').toLowerCase().includes(term) ||
        (s.fecha || '').toLowerCase().includes(term) ||
        (s.client?.nombre || '').toLowerCase().includes(term) ||
        (s.client?.cedula_rif || '').toLowerCase().includes(term) ||
        (s.usuario || '').toLowerCase().includes(term) ||
        (s.terminal || '').toLowerCase().includes(term) ||
        (s.pagos || []).some(p => (p.metodo || '').toLowerCase().includes(term))
      );
    }
    return [...list].sort((a, b) => {
      let va: any = (a as any)[salesSortField];
      let vb: any = (b as any)[salesSortField];

      if (salesSortField === 'cliente') {
        va = a.client?.nombre || '';
        vb = b.client?.nombre || '';
      }
      if (salesSortField === 'totalUSD') {
        va = a.totalUSD ?? 0;
        vb = b.totalUSD ?? 0;
      }
      if (salesSortField === 'totalVES') {
        va = a.totalVES ?? 0;
        vb = b.totalVES ?? 0;
      }

      if (typeof va === 'number' && typeof vb === 'number') {
        return salesSortDir === 'asc' ? va - vb : vb - va;
      }
      return salesSortDir === 'asc'
        ? String(va).localeCompare(String(vb))
        : String(vb).localeCompare(String(va));
    });
  }, [filteredSales, salesSearchTerm, salesSortField, salesSortDir]);

  // Calculate totals and real net utility (without IVA) for the filtered sales
  const filteredSalesTotals = useMemo(() => {
    let totalBrutas = 0;
    let totalVentas = 0;
    let totalCosto = 0;
    let totalUtilidadRealSinIVA = 0;
    let totalIVA = 0;
    
    finalFilteredSales.forEach(s => {
      const isDev = s.factura_nro.startsWith('DEV-');
      const val = s.totalUSD ?? 0;

      if (!isDev && val > 0) {
        totalBrutas += val;
      }
      
      totalVentas += val;
      
      let saleCost = 0;
      let saleVentaSinIVA = 0;
      (s.items ?? []).forEach(item => {
        const itemCost = item.product?.precio_costo_usd ?? (item as any)?.precio_costo_usd ?? (item as any)?.costo_usd ?? 0;
        const qty = item.qty ?? (item as any)?.cantidad ?? 0;
        const unitPrice = item.priceUSD ?? (item as any)?.precio_unitario_usd ?? (qty > 0 ? (item.totalUSD ?? (item as any)?.total_fila_usd ?? 0) / qty : 0);
        const lineSale = unitPrice * qty;
        
        const isExempt = item.product?.exento_impuesto === true || (item.product?.porcentaje_impuesto !== undefined && item.product?.porcentaje_impuesto === 0) || (item as any)?.exento_impuesto === true || ((item.product?.description || '').toLowerCase().includes('harina pan'));
        const lineSaleSinIVA = isExempt ? lineSale : (lineSale / 1.16);
        
        saleCost += itemCost * qty;
        saleVentaSinIVA += lineSaleSinIVA;
      });
      
      const factor = isDev ? -1 : 1;
      totalCosto += saleCost * factor;
      totalUtilidadRealSinIVA += (saleVentaSinIVA - saleCost) * factor;
      totalIVA += (val - saleVentaSinIVA) * factor;
    });
    
    const totalUtilidadConIVA = totalVentas - totalCosto;
    return {
      totalBrutas,
      totalVentas,
      totalCosto,
      totalUtilidad: totalUtilidadRealSinIVA,
      totalUtilidadConIVA,
      totalIVA
    };
  }, [finalFilteredSales]);

  // Listen for arrow keys / Enter navigation for transactions list and detail modal
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeTag = document.activeElement?.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Enter') {
          return;
        }
      }

      if (activeSubTab === 'ventas') {
        if (selectedSale) {
          // If invoice detail modal is open, navigate through the modal sales
          const currentIndex = finalFilteredSales.findIndex(s => s.factura_nro === selectedSale.factura_nro);
          if (currentIndex !== -1) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
              if (currentIndex < finalFilteredSales.length - 1) {
                e.preventDefault();
                setSelectedSale(finalFilteredSales[currentIndex + 1]);
              }
            } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
              if (currentIndex > 0) {
                e.preventDefault();
                setSelectedSale(finalFilteredSales[currentIndex - 1]);
              }
            }
          }
        } else if (!cierreInvoicesModal && !selectedCierre && !editingCierre) {
          // Navigate the selected row in the list
          const currentIndex = selectedSaleRow 
            ? finalFilteredSales.findIndex(s => s.factura_nro === selectedSaleRow.factura_nro)
            : -1;
          
          if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
            e.preventDefault();
            const nextIndex = currentIndex < finalFilteredSales.length - 1 ? currentIndex + 1 : 0;
            if (finalFilteredSales[nextIndex]) {
              setSelectedSaleRow(finalFilteredSales[nextIndex]);
              const rowEl = document.getElementById(`sale-row-${finalFilteredSales[nextIndex].factura_nro}`);
              rowEl?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            }
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
            e.preventDefault();
            const prevIndex = currentIndex > 0 ? currentIndex - 1 : finalFilteredSales.length - 1;
            if (finalFilteredSales[prevIndex]) {
              setSelectedSaleRow(finalFilteredSales[prevIndex]);
              const rowEl = document.getElementById(`sale-row-${finalFilteredSales[prevIndex].factura_nro}`);
              rowEl?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            }
          } else if (e.key === 'Enter') {
            if (selectedSaleRow) {
              e.preventDefault();
              setSelectedSale(selectedSaleRow);
            }
          }
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedSale, selectedSaleRow, finalFilteredSales, activeSubTab, cierreInvoicesModal, selectedCierre, editingCierre]);

  const toggleSelectAllSales = () => {
    if (selectedSaleIds.length === finalFilteredSales.length && finalFilteredSales.length > 0) {
      setSelectedSaleIds([]);
    } else {
      setSelectedSaleIds(finalFilteredSales.map(s => s.factura_nro));
    }
  };

  const toggleSelectSale = (sale: Sale) => {
    if (selectedSaleIds.includes(sale.factura_nro)) {
      setSelectedSaleIds(prev => prev.filter(id => id !== sale.factura_nro));
    } else {
      setSelectedSaleIds(prev => [...prev, sale.factura_nro]);
      setSelectedSaleRow(sale);
    }
  };

  const selectedSalesSummary = useMemo(() => {
    const selectedSalesList = finalFilteredSales.filter(s => selectedSaleIds.includes(s.factura_nro));
    const totalUSD = selectedSalesList.reduce((acc, s) => s.factura_nro.startsWith('DEV-') ? acc - Math.abs(s.totalUSD) : acc + (s.totalUSD || 0), 0);
    const totalVES = selectedSalesList.reduce((acc, s) => s.factura_nro.startsWith('DEV-') ? acc - Math.abs(s.totalVES) : acc + (s.totalVES || 0), 0);
    return { totalUSD, totalVES, count: selectedSalesList.length };
  }, [finalFilteredSales, selectedSaleIds]);

  const activeSelectedSale = useMemo(() => {
    if (selectedSaleRow && finalFilteredSales.some(s => s.factura_nro === selectedSaleRow.factura_nro)) {
      return selectedSaleRow;
    }
    if (selectedSaleIds.length === 1) {
      return finalFilteredSales.find(s => s.factura_nro === selectedSaleIds[0]) || null;
    }
    return null;
  }, [selectedSaleRow, selectedSaleIds, finalFilteredSales]);

  const handleResendWhatsAppSale = async (sale: Sale) => {
    setSendingProgressMsg(`Enviando comprobante de factura ${sale.factura_nro}...`);
    try {
      const isDev = sale.factura_nro.startsWith('DEV-');
      let textSummary = isDev ? `🔄 *COMPROBANTE DE DEVOLUCIÓN (${sale.factura_nro})*\n\n` : `🧾 *COMPROBANTE DE VENTA (${sale.factura_nro})*\n\n`;
      textSummary += `📅 *Fecha:* ${sale.fecha}\n`;
      textSummary += `👤 *Cliente:* ${sale.client.nombre} (${sale.client.cedula_rif || 'V-00000000'})\n`;
      textSummary += `💼 *Atendido por:* ${sale.usuario || 'SISTEMA'}\n\n`;
      textSummary += `📦 *PRODUCTOS / ARTÍCULOS:*\n`;
      
      (sale.items || []).forEach(item => {
        const desc = item.product?.description || (item as any).descripcion || 'Producto';
        const qty = item.qty;
        const priceUSD = item.priceUSD || (item as any).precio_unitario_usd || 0;
        const total = (qty * priceUSD).toFixed(2);
        textSummary += `• ${desc} (x${qty}) - $${total}\n`;
      });

      textSummary += `\n💵 *TOTAL: $${Math.abs(sale.totalUSD || 0).toFixed(2)} USD* (Bs ${Math.abs(sale.totalVES || 0).toFixed(2)})\n`;
      textSummary += `💳 *Pago:* ${(sale.pagos || []).map(p => `${p.metodo} ($${p.monto.toFixed(2)})`).join(', ')}\n\n`;
      textSummary += `*WinterPosAL Cloud System*`;

      let waSentSuccess = false;
      try {
        const res = await fetch(getApiUrl('/whatsapp/send-cierre'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ textSummary })
        });
        if (res.ok) waSentSuccess = true;
      } catch (err) {
        console.warn('Error al enviar por API de WhatsApp:', err);
      }

      if (waSentSuccess) {
        showAlert(`El comprobante de la factura ${sale.factura_nro} fue enviado con éxito por WhatsApp.`, 'Envío Exitoso', 'success');
      } else {
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(textSummary);
          }
          const encodedText = encodeURIComponent(textSummary);
          window.open(`https://web.whatsapp.com/send?text=${encodedText}`, '_blank');
          showAlert(`El resumen de la factura ${sale.factura_nro} fue copiado al portapapeles. Presione Ctrl+V en WhatsApp Web para adjuntarla.`, 'Copiado al Portapapeles', 'info');
        } catch (e: any) {
          showAlert('Error al preparar el reenvío por WhatsApp.', 'Error', 'error');
        }
      }
    } finally {
      setSendingProgressMsg('');
    }
  };

  const handleResendBatchWhatsAppSales = async () => {
    const selectedSalesList = finalFilteredSales.filter(s => selectedSaleIds.includes(s.factura_nro));
    if (selectedSalesList.length === 0) return;
    for (let i = 0; i < selectedSalesList.length; i++) {
      await handleResendWhatsAppSale(selectedSalesList[i]);
    }
  };

  // Filter cierres list by date range if enabled
  const filteredCierres = useMemo(() => {
    if (!filterEnabled) return cierres;
    return cierres.filter(c => {
      const targetDate = (c.status === 'Abierta' || !c.fechaCierre) 
        ? (c.fechaApertura || c.fecha || "") 
        : (c.fechaCierre || c.fecha || "");
      if (!targetDate) return false;
      const dateStr = targetDate.substring(0, 10); // "YYYY-MM-DD"
      return dateStr >= startDate && dateStr <= endDate;
    });
  }, [cierres, startDate, endDate, filterEnabled]);

  // Apply search term and sorting to cierres
  const finalFilteredCierres = useMemo(() => {
    let list = filteredCierres;
    if (cierresSearchTerm.trim() !== '') {
      const term = cierresSearchTerm.toLowerCase();
      list = list.filter(c => 
        (c.fechaCierre || c.fecha || '').toLowerCase().includes(term) ||
        (c.usuario || '').toLowerCase().includes(term) ||
        (c.terminal || '').toLowerCase().includes(term) ||
        (c.status || '').toLowerCase().includes(term)
      );
    }
    return [...list].sort((a, b) => {
      let va: any = (a as any)[cierresSortField];
      let vb: any = (b as any)[cierresSortField];

      if (cierresSortField === 'diffUsd') {
        const d1_expected = a.dineroEnCajaExpected ?? (a as any).expectedUsd ?? 0;
        const d1_real = a.realUsd ?? 0;
        va = d1_real - d1_expected;

        const d2_expected = b.dineroEnCajaExpected ?? (b as any).expectedUsd ?? 0;
        const d2_real = b.realUsd ?? 0;
        vb = d2_real - d2_expected;
      }
      
      if (cierresSortField === 'utilidadUsd') {
        const v1 = a.ventaTotalUsd ?? 0;
        va = a.utilidadUsd ?? (v1 - (a.costoTotalUsd ?? 0));

        const v2 = b.ventaTotalUsd ?? 0;
        vb = b.utilidadUsd ?? (v2 - (b.costoTotalUsd ?? 0));
      }

      if (typeof va === 'number' && typeof vb === 'number') {
        return cierresSortDir === 'asc' ? va - vb : vb - va;
      }
      return cierresSortDir === 'asc'
        ? String(va).localeCompare(String(vb))
        : String(vb).localeCompare(String(va));
    });
  }, [filteredCierres, cierresSearchTerm, cierresSortField, cierresSortDir]);

  const getShiftSalesForCierre = useCallback((c: any) => {
    if (!c || !sales || sales.length === 0) return [];
    const isOpen = c.status === 'Abierta' || !c.fechaCierre;
    const cUser = c.usuario ? c.usuario.toLowerCase().trim() : '';
    const fAperturaMs = c.fechaApertura ? new Date(c.fechaApertura).getTime() : 0;
    const fCierreMs = (!isOpen && (c.fechaCierre || c.fecha)) ? new Date(c.fechaCierre || c.fecha).getTime() : Date.now();
    const startBoundary = fAperturaMs > 0 ? fAperturaMs - 120000 : 0;
    const endBoundary = isOpen ? (Date.now() + 86400000) : (fCierreMs > 0 ? fCierreMs + 120000 : Date.now());

    return sales.filter(s => {
      if (s.caja_id && c.id && Number(s.caja_id) === Number(c.id)) {
        return true;
      }
      if (cUser && s.usuario && s.usuario.toLowerCase().trim() !== cUser) {
        if (c.usuarioId && s.usuario_id && String(c.usuarioId) !== String(s.usuario_id)) {
          return false;
        }
      }
      const sTime = new Date(s.fecha).getTime();
      if (isNaN(sTime)) return true;
      return sTime >= startBoundary && sTime <= endBoundary;
    });
  }, [sales]);

  const filteredCierresTotals = useMemo(() => {
    let totalUtilidadSinIVA = 0;
    let totalUtilidadConIVA = 0;
    
    finalFilteredCierres.forEach(c => {
      const shiftSales = getShiftSalesForCierre(c);

      let cSinIVA = 0;
      let cConIVA = 0;
      
      if (shiftSales.length > 0) {
        shiftSales.forEach(s => {
          const isDev = s.factura_nro?.startsWith('DEV-');
          const mult = isDev ? -1 : 1;
          let saleCost = 0;
          let saleVentaSinIVA = 0;
          
          (s.items || []).forEach(item => {
            const itemCost = item.product?.precio_costo_usd ?? (item as any)?.precio_costo_usd ?? (item as any)?.costo_usd ?? 0;
            const qty = typeof item.qty === 'number' ? item.qty : (parseFloat(String(item.qty)) || 0);
            const unitPrice = item.priceUSD ?? (item as any)?.precio_unitario_usd ?? (qty > 0 ? (item.totalUSD ?? (item as any)?.total_fila_usd ?? 0) / qty : 0);
            const lineSale = unitPrice * qty;
            const isExempt = item.product?.exento_impuesto === true || (item.product?.porcentaje_impuesto !== undefined && item.product?.porcentaje_impuesto === 0) || (item as any)?.exento_impuesto === true || ((item.product?.description || '').toLowerCase().includes('harina pan'));
            const lineSaleSinIVA = isExempt ? lineSale : (lineSale / 1.16);

            saleCost += itemCost * qty;
            saleVentaSinIVA += lineSaleSinIVA;
          });

          const totalUSD = Math.abs(s.totalUSD || 0);
          cSinIVA += (saleVentaSinIVA - saleCost) * mult;
          cConIVA += (totalUSD - saleCost) * mult;
        });
      } else {
        const ventaTotalUsd = c.ventaTotalUsd ?? 0;
        const costoTotalUsd = c.costoTotalUsd ?? 0;
        cConIVA = ventaTotalUsd - costoTotalUsd;
        cSinIVA = typeof c.utilidadUsd === 'number' && c.utilidadUsd > 0 ? c.utilidadUsd : (cConIVA / 1.16);
      }

      totalUtilidadSinIVA += cSinIVA;
      totalUtilidadConIVA += cConIVA;
    });

    return {
      totalUtilidadSinIVA,
      totalUtilidadConIVA
    };
  }, [finalFilteredCierres, sales]);

  // Pagination states for Ventas
  const [salesPageSize, setSalesPageSize] = useState<number>(50);
  const [salesCurrentPage, setSalesCurrentPage] = useState<number>(1);

  // Reset sales page when search, filters, or sorting changes
  useEffect(() => {
    setSalesCurrentPage(1);
  }, [salesSearchTerm, startDate, endDate, filterEnabled, filterDocType, salesSortField, salesSortDir]);

  const totalSalesCount = finalFilteredSales.length;
  const salesTotalPages = Math.max(1, Math.ceil(totalSalesCount / salesPageSize));
  const safeSalesPage = Math.min(Math.max(1, salesCurrentPage), salesTotalPages);
  const paginatedSales = useMemo(() => {
    const start = (safeSalesPage - 1) * salesPageSize;
    return finalFilteredSales.slice(start, start + salesPageSize);
  }, [finalFilteredSales, safeSalesPage, salesPageSize]);

  // Pagination states for Cierres
  const [cierresPageSize, setCierresPageSize] = useState<number>(50);
  const [cierresCurrentPage, setCierresCurrentPage] = useState<number>(1);

  // Reset cierres page when search, filters, or sorting changes
  useEffect(() => {
    setCierresCurrentPage(1);
  }, [cierresSearchTerm, startDate, endDate, filterEnabled, cierresSortField, cierresSortDir]);

  const totalCierresCount = finalFilteredCierres.length;
  const cierresTotalPages = Math.max(1, Math.ceil(totalCierresCount / cierresPageSize));
  const safeCierresPage = Math.min(Math.max(1, cierresCurrentPage), cierresTotalPages);
  const paginatedCierres = useMemo(() => {
    const start = (safeCierresPage - 1) * cierresPageSize;
    return finalFilteredCierres.slice(start, start + cierresPageSize);
  }, [finalFilteredCierres, safeCierresPage, cierresPageSize]);

  // Escape key listener to close details modal
  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedCierre(null);
        setSelectedSale(null);
        setEditingCierre(null);
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, []);

  const handlePrintSingleCierrePDF = (
    c: CierreCaja, 
    invoices: Sale[], 
    netoUSD: number, 
    netoVES: number, 
    utilidad: number
  ) => {
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      showAlert('No se pudo abrir la ventana de impresión. Habilite las ventanas emergentes (popups) en su navegador.', 'Popups Bloqueados', 'warning');
      return;
    }

    const dineroExpected = c.dineroEnCajaExpected ?? (c as any).expectedUsd ?? 0;
    const realUsd = c.realUsd ?? 0;
    const diffUsd = realUsd - dineroExpected;
    const fechaAperturaStr = c.fechaApertura || 'N/A';
    const fechaCierreStr = c.fechaCierre || c.fecha || new Date().toLocaleString('es-VE');

    const htmlContent = `
      <!DOCTYPE html>
      <html lang="es">
        <head>
          <meta charset="utf-8">
          <title>Reporte de Cierre de Caja - ${c.usuario} (${c.terminal || 'LOCAL'})</title>
          <style>
            @page {
              size: portrait;
              margin: 0mm;
            }
            * {
              box-sizing: border-box;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
            html, body {
              font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
              color: #1e293b;
              margin: 0;
              padding: 0;
              background: #fff;
              font-size: 11px;
              line-height: 1.4;
            }
            .print-page-wrapper {
              padding: 14mm 16mm;
              width: 100%;
              box-sizing: border-box;
              margin: 0 auto;
            }
            .header-banner {
              border-bottom: 2.5px solid #0f172a;
              padding-bottom: 10px;
              margin-bottom: 15px;
              display: flex;
              justify-content: space-between;
              align-items: flex-end;
              width: 100%;
            }
            .title-main {
              font-size: 18px;
              font-weight: 800;
              color: #0f172a;
              margin: 0 0 4px 0;
              letter-spacing: 0.5px;
              text-transform: uppercase;
            }
            .subtitle {
              color: #64748b;
              font-size: 11px;
              margin: 0;
            }
            .meta-box {
              text-align: right;
              font-size: 10px;
              color: #475569;
            }
            
            .kpi-grid {
              display: grid;
              grid-template-columns: repeat(4, 1fr);
              gap: 10px;
              margin-bottom: 15px;
            }
            .kpi-card {
              background-color: #f8fafc;
              border: 1px solid #cbd5e1;
              border-radius: 6px;
              padding: 8px 12px;
            }
            .kpi-label {
              font-size: 9px;
              font-weight: bold;
              color: #64748b;
              text-transform: uppercase;
              margin-bottom: 3px;
              display: block;
            }
            .kpi-val {
              font-size: 14px;
              font-weight: 800;
              font-family: monospace;
              color: #0f172a;
            }

            .cierre-details {
              background-color: #f1f5f9;
              border: 1px solid #cbd5e1;
              border-radius: 6px;
              padding: 10px 14px;
              margin-bottom: 16px;
              display: grid;
              grid-template-columns: repeat(3, 1fr);
              gap: 8px 16px;
            }
            .detail-item {
              font-size: 10.5px;
            }
            .detail-item label {
              color: #64748b;
              font-weight: 600;
            }
            .detail-item span {
              color: #0f172a;
              font-weight: 700;
            }

            .section-title {
              font-size: 12px;
              font-weight: 800;
              text-transform: uppercase;
              color: #0f172a;
              border-bottom: 1.5px solid #0f172a;
              padding-bottom: 4px;
              margin-bottom: 10px;
              letter-spacing: 0.5px;
            }
            .report-table {
              width: 100%;
              border-collapse: collapse;
              margin-bottom: 15px;
            }
            .report-table th {
              background-color: #0f172a;
              color: #ffffff;
              border: 1px solid #0f172a;
              padding: 6px 8px;
              font-weight: bold;
              text-transform: uppercase;
              font-size: 9.5px;
            }
            .report-table td {
              border: 1px solid #cbd5e1;
              padding: 5px 8px;
              font-size: 10px;
            }
            .text-center { text-align: center !important; }
            .text-right { text-align: right !important; }
            .font-bold { font-weight: bold; }
            .text-green { color: #16a34a !important; }
            .text-red { color: #dc2626 !important; }
            .text-emerald { color: #059669 !important; }
            .text-dev { color: #e11d48 !important; font-weight: bold; }
            
            .signatures {
              margin-top: 35px;
              display: flex;
              justify-content: space-between;
              padding: 0 40px;
            }
            .sig-line {
              width: 200px;
              border-top: 1px solid #64748b;
              text-align: center;
              padding-top: 5px;
              font-size: 10px;
              color: #475569;
              font-weight: 600;
            }
          </style>
        </head>
        <body>
          <div class="print-page-wrapper">
            <div class="header-banner">
              <div>
                <h1 class="title-main">Reporte Detallado de Cierre de Caja</h1>
                <p class="subtitle">Desglose oficial de auditoría de turno y facturas emitidas</p>
              </div>
              <div class="meta-box">
                <div><strong>Terminal:</strong> ${c.terminal || 'CAJA_01'}</div>
                <div><strong>Impreso el:</strong> ${new Date().toLocaleString('es-VE')}</div>
              </div>
            </div>

            <div class="cierre-details">
              <div class="detail-item"><label>Cajero / Operador: </label><span>${c.usuario?.toUpperCase()}</span></div>
              <div class="detail-item"><label>Estado de Caja: </label><span>${c.status || 'Conciliada'}</span></div>
              <div class="detail-item"><label>Apertura USD / VES: </label><span>$${(c.aperturaUsd || 0).toFixed(2)} / Bs ${(c.aperturaVes || 0).toFixed(2)}</span></div>
              <div class="detail-item"><label>Fecha Apertura: </label><span>${fechaAperturaStr}</span></div>
              <div class="detail-item"><label>Fecha Cierre: </label><span>${fechaCierreStr}</span></div>
              <div class="detail-item"><label>Físico Reportado: </label><span>$${(c.realUsd || 0).toFixed(2)} USD / Bs ${(c.realVes || 0).toFixed(2)}</span></div>
              <div class="detail-item"><label>Efectivo Esperado: </label><span>$${dineroExpected.toFixed(2)} USD</span></div>
              <div class="detail-item"><label>Diferencia Cuadre: </label><span class="${diffUsd >= 0 ? 'text-green' : 'text-red'}">$${diffUsd.toFixed(2)} USD</span></div>
              <div class="detail-item"><label>Utilidad Neta del Cierre: </label><span class="text-emerald">$${utilidad.toFixed(2)} USD</span></div>
            </div>

            <div class="kpi-grid">
              <div class="kpi-card">
                <span class="kpi-label">Facturas Emitidas</span>
                <div class="kpi-val">${invoices.length}</div>
              </div>
              <div class="kpi-card">
                <span class="kpi-label">Ventas Netas ($)</span>
                <div class="kpi-val" style="color: #047857;">$${netoUSD.toFixed(2)}</div>
              </div>
              <div class="kpi-card">
                <span class="kpi-label">Ventas Netas (Bs)</span>
                <div class="kpi-val" style="color: #4338ca;">Bs ${netoVES.toFixed(2)}</div>
              </div>
              <div class="kpi-card">
                <span class="kpi-label">Utilidad Turno</span>
                <div class="kpi-val" style="color: #059669;">$${utilidad.toFixed(2)}</div>
              </div>
            </div>

            <div class="section-title">Facturas y Transacciones del Turno (${invoices.length})</div>

            <table class="report-table">
              <thead>
                <tr>
                  <th style="width: 14%;">Fecha / Hora</th>
                  <th style="width: 14%;">Factura Nº</th>
                  <th style="width: 22%;">Cliente</th>
                  <th style="width: 14%;">Operador</th>
                  <th class="text-center" style="width: 12%;">Total USD</th>
                  <th class="text-center" style="width: 12%;">Total VES</th>
                  <th style="width: 12%;">Forma Pago</th>
                </tr>
              </thead>
              <tbody>
                ${invoices.length === 0 ? `
                  <tr><td colspan="7" class="text-center" style="color: #94a3b8; padding: 15px;">No se registraron ventas en este turno de caja.</td></tr>
                ` : invoices.map(s => {
                  const isDev = s.factura_nro?.startsWith('DEV-');
                  const sign = isDev ? '-' : '';
                  const pagosStr = (s.pagos || []).map(p => {
                    const isBs = ['efectivobs', 'tarjetabs', 'pagomovil', 'biopago'].includes(String(p.metodo || '').toLowerCase());
                    if (isBs && p.montoVES) {
                      return `${p.metodo}: Bs ${p.montoVES.toFixed(2)} ($${p.monto.toFixed(2)})`;
                    }
                    return `${p.metodo}: $${p.monto.toFixed(2)}`;
                  }).join(', ') || 'N/A';

                  return `
                    <tr style="${isDev ? 'background-color: #fff1f2;' : ''}">
                      <td>${s.fecha}</td>
                      <td class="font-bold ${isDev ? 'text-dev' : ''}">${s.factura_nro}</td>
                      <td>${s.client?.nombre || 'Público General'}<br/><span style="font-size: 8.5px; color: #64748b;">${s.client?.cedula_rif || ''}</span></td>
                      <td style="text-transform: uppercase;">${s.usuario || c.usuario}</td>
                      <td class="text-center font-bold ${isDev ? 'text-dev' : ''}">${sign}$${Math.abs(s.totalUSD || 0).toFixed(2)}</td>
                      <td class="text-center font-bold ${isDev ? 'text-dev' : ''}">${sign}Bs ${Math.abs(s.totalVES || 0).toFixed(2)}</td>
                      <td style="font-size: 8.5px;">${pagosStr}</td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>

            <div class="signatures">
              <div class="sig-line">
                Firma Cajero / Operador<br/>
                ${c.usuario?.toUpperCase()}
              </div>
              <div class="sig-line">
                Firma Supervisión / Administración
              </div>
            </div>
          </div>

          <script>
            window.onload = function() {
              window.print();
            };
          </script>
        </body>
      </html>
    `;

    printWindow.document.write(htmlContent);
    printWindow.document.close();
  };

  const handleDownloadCierresReport = () => {
    const title = "Historial de Cierres de Caja Conciliados";
    const dateStr = new Date().toLocaleString();
    const periodText = filterEnabled ? `Período: Desde ${startDate} Hasta ${endDate}` : "Todos los cierres registrados";

    const tableHtml = `
      <table class="report-table">
        <thead>
          <tr>
            <th>Fecha Cierre</th>
            <th>Cajero</th>
            <th class="text-right">Apertura USD / VES</th>
            <th class="text-right">Ventas Netas</th>
            <th class="text-right">Físico USD / VES</th>
            <th class="text-right">Diferencia USD</th>
            <th class="text-right">Utilidad USD</th>
          </tr>
        </thead>
        <tbody>
          ${filteredCierres.length === 0 ? `
            <tr><td colspan="7" style="text-align: center; color: #777;">Sin cierres conciliados en este rango de fechas.</td></tr>
          ` : filteredCierres.map(c => {
            const dineroEnCajaExpected = c.dineroEnCajaExpected ?? (c as any).expectedUsd ?? 0;
            const realUsd = c.realUsd ?? 0;
            const diffUsd = realUsd - dineroEnCajaExpected;
            const aperturaUsd = c.aperturaUsd ?? 0;
            const aperturaVes = c.aperturaVes ?? 0;
            const ventaTotalUsd = c.ventaTotalUsd ?? 0;
            const realVes = c.realVes ?? 0;
            const utilidadUsd = c.utilidadUsd ?? (ventaTotalUsd - (c.costoTotalUsd ?? 0));

            return `
              <tr>
                <td>${c.fechaCierre || c.fecha || 'N/A'}</td>
                <td style="text-transform: uppercase;">${c.usuario}</td>
                <td class="text-right">$${aperturaUsd.toFixed(2)} / Bs ${aperturaVes.toFixed(2)}</td>
                <td class="text-right">$${ventaTotalUsd.toFixed(2)}</td>
                <td class="text-right">$${realUsd.toFixed(2)} / Bs ${realVes.toFixed(2)}</td>
                <td class="text-right font-bold ${diffUsd >= 0 ? 'text-green' : 'text-red'}">$${diffUsd.toFixed(2)}</td>
                <td class="text-right font-bold text-emerald">$${utilidadUsd.toFixed(2)}</td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
      <div class="report-summary">
        <p><strong>Cierres en Reporte:</strong> ${filteredCierres.length}</p>
        <p><strong>Total Ventas Netas:</strong> $${filteredCierres.reduce((acc, c) => acc + (c.ventaTotalUsd ?? 0), 0).toFixed(2)} USD</p>
        <p><strong>Total Utilidad Cierres:</strong> $${filteredCierres.reduce((acc, c) => acc + (c.utilidadUsd ?? 0), 0).toFixed(2)} USD</p>
      </div>
    `;

    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      showAlert('No se pudo abrir la ventana de impresión. Por favor habilite los popups en su navegador.', 'Popups Bloqueados', 'warning');
      return;
    }

    printWindow.document.write(`
      <html lang="es">
        <head>
          <meta charset="utf-8">
          <title>Reporte PDF - ${title}</title>
          <style>
            @page {
              size: letter portrait;
              margin: 10mm 12mm 12mm 12mm;
            }
            * {
              box-sizing: border-box;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
            body {
              font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
              color: #0f172a;
              margin: 0;
              padding: 0;
              font-size: 10px;
              line-height: 1.4;
              background: #fff;
            }
            .header {
              border-bottom: 2.5px solid #0f172a;
              padding-bottom: 8px;
              margin-bottom: 12px;
              display: flex;
              justify-content: space-between;
              align-items: flex-start;
              width: 100%;
            }
            .header-left h1 {
              margin: 0 0 3px 0;
              font-size: 16px;
              font-weight: 900;
              color: #0f172a;
              letter-spacing: 0.3px;
              text-transform: uppercase;
            }
            .header-left p {
              margin: 2px 0 0 0;
              color: #475569;
              font-size: 10px;
            }
            .header-right {
              text-align: right;
              font-size: 9.5px;
              color: #475569;
              line-height: 1.4;
            }
            h2 {
              font-size: 12px;
              font-weight: 800;
              text-transform: uppercase;
              color: #0f172a;
              margin-top: 0;
              margin-bottom: 12px;
              background: #f1f5f9;
              border: 1px solid #cbd5e1;
              border-radius: 6px;
              padding: 8px 12px;
              letter-spacing: 0.3px;
            }
            .report-table {
              width: 100%;
              border-collapse: collapse;
              margin-bottom: 12px;
              font-size: 9.5px;
            }
            .report-table th, .report-table td {
              border: 1px solid #cbd5e1;
              padding: 5px 8px;
              text-align: left;
            }
            .report-table th {
              background-color: #0f172a !important;
              color: #ffffff !important;
              font-weight: 800;
              text-transform: uppercase;
              font-size: 8.5px;
              letter-spacing: 0.3px;
            }
            .report-table tr:nth-child(even) td {
              background-color: #f8fafc;
            }
            .text-right {
              text-align: right !important;
            }
            .font-bold {
              font-weight: bold;
            }
            .text-green, .text-emerald {
              color: #059669 !important;
              font-weight: bold;
            }
            .text-red {
              color: #dc2626 !important;
              font-weight: bold;
            }
            .report-summary {
              margin-top: 14px;
              padding: 12px 16px;
              background-color: #f8fafc !important;
              border: 1.5px solid #cbd5e1;
              border-radius: 8px;
              width: 100%;
              page-break-inside: avoid;
            }
            .report-summary p {
              margin: 0 0 5px 0;
              font-size: 10px;
            }
            .print-page-wrapper {
              padding: 14mm 16mm;
              width: 100%;
              box-sizing: border-box;
              margin: 0 auto;
            }
            @media print {
              html, body {
                margin: 0 !important;
                padding: 0 !important;
              }
              .no-print {
                display: none !important;
              }
            }
          </style>
        </head>
        <body>
          <div class="print-page-wrapper">
            <div class="header">
              <div class="header-left">
                <h1>INVERSIONES NIQUITAO 3000 C.A.</h1>
                <p>RIF: J-41132631 | Telf: 0424-2042877</p>
                <p style="margin-top: 5px; font-weight: bold;">${periodText}</p>
              </div>
              <div class="header-right">
                <p><strong>Fecha Reporte:</strong> ${dateStr}</p>
                <p><strong>Módulo:</strong> Historial de Cierres</p>
              </div>
            </div>
            
            <h2>${title}</h2>
            ${tableHtml}
          </div>
          
          <script>
            window.onload = function() {
              window.print();
              setTimeout(function() {
                window.close();
              }, 400);
            };
          </script>
        </body>
      </html>
    `);
    printWindow.document.close();
  };

  const handleDownloadLibroVentasFiscalPDF = () => {
    const fiscalSales = finalFilteredSales.filter(s => 
      s.tipo_documento === 'FACTURA_FISCAL' || s.nro_fiscal || (!s.tipo_documento && !s.factura_nro.startsWith('DEV-'))
    );

    const title = "LIBRO DE VENTAS FISCAL (SENIAT - PROVIDENCIA 0071)";
    const dateStr = new Date().toLocaleString('es-VE');
    const periodText = filterEnabled ? `Período Fiscal: Desde ${startDate} Hasta ${endDate}` : "Período Fiscal: Histórico Completo";

    let totalVentasIncIva = 0;
    let totalExento = 0;
    let totalBaseImponible = 0;
    let totalIvaDebito = 0;
    let totalIgtf = 0;

    const rowsHtml = fiscalSales.map((sale, index) => {
      const isDev = sale.factura_nro.startsWith('DEV-');
      const mult = isDev ? -1 : 1;
      const totalVenta = (sale.totalUSD ?? 0) * mult;
      
      const exento = (sale.exento_usd ?? 0) * mult;
      const base = (sale.base_imponible_usd ?? (totalVenta > 0 ? (totalVenta - exento) / 1.16 : 0));
      const iva = (sale.iva_usd ?? (totalVenta > 0 ? totalVenta - base - exento : 0));
      const igtf = (sale.igtf_usd ?? 0) * mult;

      totalVentasIncIva += totalVenta;
      totalExento += exento;
      totalBaseImponible += base;
      totalIvaDebito += iva;
      totalIgtf += igtf;

      return `
        <tr style="${isDev ? 'background-color: #fff1f2;' : ''}">
          <td style="text-align: center;">${index + 1}</td>
          <td style="text-align: center; font-family: monospace;">${(sale.fecha || '').substring(0, 10)}</td>
          <td style="font-family: monospace;">${sale.client?.cedula_rif || 'V-00000000'}</td>
          <td style="text-transform: uppercase;">${sale.client?.nombre || 'CLIENTE CONTADO'}</td>
          <td style="text-align: center; font-family: monospace; font-weight: bold;">${sale.nro_fiscal || sale.factura_nro}</td>
          <td style="text-align: center; font-family: monospace;">${sale.serial_fiscal || 'Z3C0000000'}</td>
          <td style="text-align: center; font-family: monospace;">${sale.nro_z || 'Z-0001'}</td>
          <td class="text-right font-bold">$${totalVenta.toFixed(2)}</td>
          <td class="text-right">$${exento.toFixed(2)}</td>
          <td class="text-right font-bold">$${base.toFixed(2)}</td>
          <td class="text-right font-bold text-emerald">$${iva.toFixed(2)}</td>
          <td class="text-right">$${igtf.toFixed(2)}</td>
        </tr>
      `;
    }).join('');

    const tableHtml = `
      <table class="report-table">
        <thead>
          <tr>
            <th style="text-align: center; width: 3%;">N°</th>
            <th style="text-align: center; width: 8%;">FECHA</th>
            <th style="width: 10%;">RIF / CI</th>
            <th style="width: 20%;">RAZÓN SOCIAL / NOMBRE</th>
            <th style="text-align: center; width: 9%;">N° FACTURA</th>
            <th style="text-align: center; width: 10%;">SERIAL FISCAL</th>
            <th style="text-align: center; width: 6%;">N° Z</th>
            <th class="text-right" style="width: 9%;">TOTAL VENTAS</th>
            <th class="text-right" style="width: 8%;">EXENTO</th>
            <th class="text-right" style="width: 9%;">BASE IMP. 16%</th>
            <th class="text-right" style="width: 8%;">IVA (16%)</th>
            <th class="text-right" style="width: 6%;">IGTF (3%)</th>
          </tr>
        </thead>
        <tbody>
          ${fiscalSales.length === 0 ? `
            <tr><td colspan="12" style="text-align: center; color: #777; padding: 20px;">No se registraron comprobantes fiscales en el período seleccionado.</td></tr>
          ` : rowsHtml}
        </tbody>
        <tfoot>
          <tr style="background-color: #0f172a; color: #fff; font-weight: bold; font-family: monospace;">
            <td colspan="7" style="text-align: right; padding: 8px;">TOTALES GENERALES DEL LIBRO FISCAL:</td>
            <td class="text-right" style="padding: 8px;">$${totalVentasIncIva.toFixed(2)}</td>
            <td class="text-right" style="padding: 8px;">$${totalExento.toFixed(2)}</td>
            <td class="text-right" style="padding: 8px;">$${totalBaseImponible.toFixed(2)}</td>
            <td class="text-right" style="padding: 8px; color: #4ade80;">$${totalIvaDebito.toFixed(2)}</td>
            <td class="text-right" style="padding: 8px;">$${totalIgtf.toFixed(2)}</td>
          </tr>
        </tfoot>
      </table>

      <div style="display: flex; gap: 20px; margin-top: 25px;">
        <div class="report-summary" style="flex: 1;">
          <h4 style="margin: 0 0 10px 0; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; font-size: 11px;">RESUMEN DECLARACIÓN SENIAT</h4>
          <p><strong>Comprobantes Fiscales Emitidos:</strong> ${fiscalSales.length}</p>
          <p><strong>Total Ventas Facturadas (USD):</strong> $${totalVentasIncIva.toFixed(2)} USD</p>
          <p><strong>Total Base Imponible (16%):</strong> $${totalBaseImponible.toFixed(2)} USD</p>
          <p><strong>Total Débito Fiscal IVA a Declarar:</strong> $${totalIvaDebito.toFixed(2)} USD</p>
          <p><strong>Total Ventas Exentas:</strong> $${totalExento.toFixed(2)} USD</p>
        </div>

        <div style="flex: 1; border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px 16px; background-color: #f8fafc; font-size: 10px;">
          <h4 style="margin: 0 0 8px 0; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; font-size: 11px;">VALIDACIÓN LEGAL Y FISCAL</h4>
          <p>Documento emitido conforme a las especificaciones de la Providencia Administrativa SNAT/2011/0071 del Servicio Nacional Integrado de Administración Aduanera y Tributaria (SENIAT).</p>
          <p style="margin-top: 15px; border-top: 1px dashed #94a3b8; padding-top: 8px;">
            <strong>Firma Contador / Administrador:</strong> ___________________________
          </p>
        </div>
      </div>
    `;

    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      showAlert('No se pudo abrir la ventana de impresión. Por favor habilite los popups en su navegador.', 'Popups Bloqueados', 'warning');
      return;
    }

    printWindow.document.write(`
      <html lang="es">
        <head>
          <meta charset="utf-8">
          <title>${title}</title>
          <style>
            @page {
              size: landscape;
              margin: 0mm;
            }
            * {
              box-sizing: border-box;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
            html, body {
              font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
              margin: 0;
              padding: 0;
              color: #0f172a;
              font-size: 10px;
              line-height: 1.4;
              background: #fff;
            }
            .print-page-wrapper {
              padding: 10mm 14mm;
              width: 100%;
              box-sizing: border-box;
              margin: 0 auto;
            }
            .header {
              display: flex;
              justify-content: space-between;
              border-bottom: 2.5px solid #0f172a;
              padding-bottom: 8px;
              margin-bottom: 12px;
              width: 100%;
            }
            .header-left h1 {
              margin: 0;
              font-size: 16px;
              font-weight: 900;
              color: #0f172a;
              text-transform: uppercase;
              letter-spacing: 0.3px;
            }
            .header-left p {
              margin: 2px 0 0 0;
              font-size: 10px;
              color: #475569;
            }
            .header-right {
              text-align: right;
              font-size: 9.5px;
              color: #475569;
              line-height: 1.4;
            }
            .header-right p {
              margin: 2px 0 0 0;
            }
            h2 {
              font-size: 12px;
              font-weight: 800;
              color: #0f172a;
              text-transform: uppercase;
              margin: 0 0 12px 0;
              background: #f1f5f9;
              border: 1px solid #cbd5e1;
              border-radius: 6px;
              padding: 8px 12px;
              letter-spacing: 0.3px;
            }
            .report-table {
              width: 100%;
              border-collapse: collapse;
              margin-bottom: 12px;
              font-size: 9.5px;
            }
            .report-table th {
              background-color: #0f172a !important;
              color: #ffffff !important;
              border: 1px solid #0f172a;
              padding: 6px 8px;
              font-weight: 800;
              text-transform: uppercase;
              font-size: 8.5px;
              letter-spacing: 0.3px;
            }
            .report-table td {
              border: 1px solid #cbd5e1;
              padding: 5px 8px;
              font-size: 9.5px;
            }
            .report-table tr:nth-child(even) td {
              background-color: #f8fafc;
            }
            .text-center { text-align: center !important; }
            .text-right { text-align: right !important; }
            .font-bold { font-weight: bold; }
            .text-emerald { color: #059669 !important; font-weight: bold; }
            .report-summary {
              padding: 12px 16px;
              background-color: #f8fafc !important;
              border: 1.5px solid #cbd5e1;
              border-radius: 8px;
              margin-top: 14px;
              width: 100%;
              page-break-inside: avoid;
            }
            .report-summary p { margin: 0 0 4px 0; font-size: 10px; }
            @media print {
              html, body { margin: 0 !important; padding: 0 !important; }
              .no-print { display: none !important; }
            }
          </style>
        </head>
        <body>
          <div class="print-page-wrapper">
            <div class="header">
              <div class="header-left">
                <h1>${companyConfig?.nombre_comercio || 'INVERSIONES NIQUITAO 3000 C.A.'}</h1>
                <p>RIF: ${companyConfig?.rif || 'J-41132631'} | Dirección: ${companyConfig?.direccion || 'Centro, Caracas'}</p>
                <p style="margin-top: 4px; font-weight: bold; color: #0f172a;">${periodText}</p>
              </div>
              <div class="header-right">
                <p><strong>Fecha Emisión:</strong> ${dateStr}</p>
                <p><strong>Régimen:</strong> Contribuyente Ordinario IVA</p>
                <p><strong>Sistema:</strong> WinterPOS Cloud Fiscal</p>
              </div>
            </div>
            
            <h2>${title}</h2>
            ${tableHtml}
          </div>
          
          <script>
            window.onload = function() {
              window.print();
              setTimeout(function() { window.close(); }, 400);
            };
          </script>
        </body>
      </html>
    `);
    printWindow.document.close();
  };

  const handleDownloadTransactionsReport = () => {
    const targetSales = selectedSaleIds.length > 0
      ? finalFilteredSales.filter(s => selectedSaleIds.includes(s.factura_nro))
      : finalFilteredSales;

    const title = selectedSaleIds.length > 0 
      ? `Reporte de Ventas Seleccionadas (${selectedSaleIds.length} facturas)`
      : "Historial de Facturas y Ventas Registradas";
      
    const dateStr = new Date().toLocaleString();
    const periodText = filterEnabled ? `Período: Desde ${startDate} Hasta ${endDate}` : "Todas las facturas registradas";

    const totalUSD = targetSales.reduce((acc, s) => s.factura_nro.startsWith('DEV-') ? acc - Math.abs(s.totalUSD) : acc + (s.totalUSD || 0), 0);
    const totalVES = targetSales.reduce((acc, s) => s.factura_nro.startsWith('DEV-') ? acc - Math.abs(s.totalVES) : acc + (s.totalVES || 0), 0);

    const tableHtml = `
      <table class="report-table">
        <thead>
          <tr>
            <th style="text-align: center;">FECHA</th>
            <th style="text-align: center;">FACTURA</th>
            <th>CLIENTE</th>
            <th>CAJERO</th>
            <th class="text-center">TOTAL USD</th>
            <th class="text-center">TOTAL VES</th>
            <th>MÉTODO PAGO</th>
          </tr>
        </thead>
        <tbody>
          ${targetSales.length === 0 ? `
            <tr><td colspan="7" style="text-align: center; color: #777;">Sin ventas seleccionadas en este rango.</td></tr>
          ` : targetSales.map(sale => {
            const isDev = sale.factura_nro.startsWith('DEV-');
            return `
            <tr style="${isDev ? 'background-color: #fff1f2;' : ''}">
              <td style="text-align: center; font-family: monospace;">${sale.fecha}</td>
              <td style="text-align: center; font-family: monospace; font-weight: bold; ${isDev ? 'color: #be123c;' : 'color: #334155;'}">${sale.factura_nro}</td>
              <td style="text-transform: uppercase;">${sale.client.nombre}</td>
              <td>${sale.usuario}</td>
              <td class="text-center font-bold ${isDev ? 'text-red' : 'text-emerald'}">${isDev ? '-' : ''}$${Math.abs(sale.totalUSD ?? 0).toFixed(2)}</td>
              <td class="text-center font-bold ${isDev ? 'text-red' : ''}">${isDev ? '-' : ''}Bs ${Math.abs(sale.totalVES ?? 0).toFixed(2)}</td>
              <td style="font-size: 8.5px;">${(sale.pagos ?? []).map(p => {
                const amt = p.montoVES ? `Bs ${p.montoVES}` : `$${p.monto}`;
                return `<strong>${p.metodo}</strong>: ${amt}`;
              }).join(', ')}</td>
            </tr>
          `;
          }).join('')}
        </tbody>
      </table>
      <div class="report-summary">
        <p><strong>Total Facturas Registradas:</strong> ${targetSales.length}</p>
        <p><strong>Total Ventas Netas (USD):</strong> $${totalUSD.toFixed(2)} USD</p>
        <p><strong>Total Ventas Netas (VES):</strong> Bs ${totalVES.toFixed(2)} VES</p>
      </div>
    `;

    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      showAlert('No se pudo abrir la ventana de impresión. Por favor habilite los popups en su navegador.', 'Popups Bloqueados', 'warning');
      return;
    }

    printWindow.document.write(`
      <html lang="es">
        <head>
          <meta charset="utf-8">
          <title>Reporte PDF - ${title}</title>
          <style>
            @page {
              size: portrait;
              margin: 0mm;
            }
            * {
              box-sizing: border-box;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
            html, body {
              font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
              color: #0f172a;
              margin: 0;
              padding: 0;
              background: #fff;
              font-size: 10.5px;
              line-height: 1.4;
            }
            .print-page-wrapper {
              padding: 14mm 16mm;
              width: 100%;
              box-sizing: border-box;
              margin: 0 auto;
            }
            .header {
              border-bottom: 2.5px solid #0f172a;
              padding-bottom: 8px;
              margin-bottom: 12px;
              display: flex;
              justify-content: space-between;
              align-items: flex-start;
              width: 100%;
            }
            .header-left h1 {
              margin: 0 0 3px 0;
              font-size: 16px;
              font-weight: 900;
              color: #0f172a;
              letter-spacing: 0.3px;
              text-transform: uppercase;
            }
            .header-left p {
              margin: 2px 0 0 0;
              color: #475569;
              font-size: 10px;
            }
            .header-right {
              text-align: right;
              font-size: 9.5px;
              color: #475569;
              line-height: 1.4;
            }
            .header-right p {
              margin: 2px 0 0 0;
            }
            h2 {
              font-size: 12px;
              font-weight: 800;
              text-transform: uppercase;
              color: #0f172a;
              margin-top: 0;
              margin-bottom: 12px;
              background: #f1f5f9;
              border: 1px solid #cbd5e1;
              border-radius: 6px;
              padding: 8px 12px;
              letter-spacing: 0.3px;
            }
            .report-table {
              width: 100%;
              border-collapse: collapse;
              margin-bottom: 12px;
              font-size: 9.5px;
            }
            .report-table th {
              background-color: #0f172a !important;
              color: #ffffff !important;
              border: 1px solid #0f172a;
              padding: 6px 8px;
              font-weight: 800;
              text-transform: uppercase;
              font-size: 8.5px;
              letter-spacing: 0.3px;
            }
            .report-table td {
              border: 1px solid #cbd5e1;
              padding: 5.5px 8px;
              font-size: 9.5px;
            }
            .report-table tr:nth-child(even) td {
              background-color: #f8fafc;
            }
            .text-center {
              text-align: center !important;
            }
            .text-right {
              text-align: right !important;
            }
            .font-bold {
              font-weight: bold;
            }
            .text-green, .text-emerald {
              color: #059669 !important;
              font-weight: bold;
            }
            .text-red {
              color: #dc2626 !important;
              font-weight: bold;
            }
            .report-summary {
              margin-top: 14px;
              padding: 12px 16px;
              background-color: #f8fafc !important;
              border: 1.5px solid #cbd5e1;
              border-radius: 8px;
              width: 100%;
              page-break-inside: avoid;
            }
            .report-summary p {
              margin: 0 0 5px 0;
              font-size: 10px;
            }
            @media print {
              html, body {
                margin: 0 !important;
                padding: 0 !important;
              }
              .no-print {
                display: none !important;
              }
            }
          </style>
        </head>
        <body>
          <div class="print-page-wrapper">
            <div class="header">
              <div class="header-left">
                <h1>INVERSIONES NIQUITAO 3000 C.A.</h1>
                <p>RIF: J-41132631 | Telf: 0424-2042877</p>
                <p style="margin-top: 5px; font-weight: bold;">${periodText}</p>
              </div>
              <div class="header-right">
                <p><strong>Fecha Reporte:</strong> ${dateStr}</p>
                <p><strong>Módulo:</strong> Historial de Transacciones</p>
              </div>
            </div>
            
            <h2>${title}</h2>
            ${tableHtml}
          </div>
          
          <script>
            window.onload = function() {
              window.print();
              setTimeout(function() {
                window.close();
              }, 400);
            };
          </script>
        </body>
      </html>
    `);
    printWindow.document.close();
  };

  return (
    <div className="space-y-4 font-mono text-xs text-slate-800">
      {/* HEADER SECTION */}
      <div>
        <h1 className="text-xl font-extrabold text-winter-header tracking-wider flex items-center gap-2">
          <History className="w-5 h-5 text-winter-header" />
          HISTORIAL TRANSACCIONAL Y CIERRES
        </h1>
        <p className="text-xs text-slate-500 mt-1 font-sans">
          Consulte las facturas emitidas y el histórico de cierres de caja conciliados.
        </p>
      </div>

      {/* TOP TABS NAVIGATION - Aligned Left (Config Module Style) */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-1">
        <button
          onClick={() => setActiveSubTab('ventas')}
          className={`px-4 py-2 rounded-t-lg font-bold text-xs uppercase font-sans border-t border-x transition-all ${
            activeSubTab === 'ventas'
              ? 'bg-white border-slate-200 text-slate-900 shadow-2xs font-extrabold'
              : 'bg-slate-50 border-transparent text-slate-500 hover:text-slate-700 font-sans'
          }`}
        >
          Transacciones
        </button>
        <button
          onClick={() => setActiveSubTab('cierres')}
          className={`px-4 py-2 rounded-t-lg font-bold text-xs uppercase font-sans border-t border-x transition-all ${
            activeSubTab === 'cierres'
              ? 'bg-white border-slate-200 text-slate-900 shadow-2xs font-extrabold'
              : 'bg-slate-50 border-transparent text-slate-500 hover:text-slate-700 font-sans'
          }`}
        >
          Cierres de Caja
        </button>
        <button
          onClick={() => setActiveSubTab('cuadres')}
          className={`px-4 py-2 rounded-t-lg font-bold text-xs uppercase font-sans border-t border-x transition-all flex items-center gap-1.5 ${
            activeSubTab === 'cuadres'
              ? 'bg-white border-slate-200 text-indigo-700 shadow-2xs font-extrabold'
              : 'bg-slate-50 border-transparent text-slate-500 hover:text-slate-700 font-sans'
          }`}
        >
          <BarChart3 className="w-3.5 h-3.5 text-indigo-600" />
          Consolidado de Cuadres
        </button>
      </div>

      {/* SHARED DATE RANGE FILTER & PDF EXPORT BAR (Oculto en Consolidado de Cuadres porque usa su propia barra dinámica) */}
      {activeSubTab !== 'cuadres' && (
      <div className="bg-slate-50 border border-slate-200 rounded-lg py-1.5 px-4 flex flex-wrap items-center justify-between gap-2 shadow-sm font-sans">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="flex items-center gap-1.5">
            <input
              type="checkbox"
              id="enable-date-filter"
              checked={filterEnabled}
              onChange={(e) => setFilterEnabled(e.target.checked)}
              className="w-3.5 h-3.5 rounded text-winter-blueBtn focus:ring-winter-blueBtn"
            />
            <label htmlFor="enable-date-filter" className="font-bold text-slate-600 cursor-pointer">Filtrar por Rango:</label>
          </div>

          <div className="flex items-center gap-1.5 font-sans">
            <span className="text-slate-500">Desde:</span>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              disabled={!filterEnabled}
              className="bg-white border border-slate-300 rounded px-1.5 py-0.5 text-xs outline-none focus:border-winter-blueBtn text-slate-700 font-mono disabled:opacity-50"
            />
          </div>

          <div className="flex items-center gap-1.5 font-sans">
            <span className="text-slate-500">Hasta:</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              disabled={!filterEnabled}
              className="bg-white border border-slate-300 rounded px-1.5 py-0.5 text-xs outline-none focus:border-winter-blueBtn text-slate-700 font-mono disabled:opacity-50"
            />
          </div>

          {/* DOCUMENT TYPE FILTER TOGGLE */}
          {activeSubTab === 'ventas' && (
            <div className="flex items-center gap-1 bg-white border border-slate-300 p-0.5 rounded-md font-sans">
              <button
                type="button"
                onClick={() => setFilterDocType('ALL')}
                className={`px-2 py-0.5 text-[10.5px] rounded font-bold transition-all ${
                  filterDocType === 'ALL'
                    ? 'bg-slate-800 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                🌐 Todos ({filteredSales.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterDocType('FISCAL')}
                className={`px-2 py-0.5 text-[10.5px] rounded font-bold transition-all flex items-center gap-1 ${
                  filterDocType === 'FISCAL'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-emerald-700 hover:bg-emerald-50'
                }`}
                title="Mostrar únicamente facturas fiscales SENIAT"
              >
                🧾 Fiscal SENIAT
              </button>
              <button
                type="button"
                onClick={() => setFilterDocType('NOTA_ENTREGA')}
                className={`px-2 py-0.5 text-[10.5px] rounded font-bold transition-all flex items-center gap-1 ${
                  filterDocType === 'NOTA_ENTREGA'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-blue-700 hover:bg-blue-50'
                }`}
                title="Mostrar únicamente notas de entrega / comprobantes no fiscales"
              >
                📄 Notas de Entrega
              </button>
            </div>
          )}
        </div>

        {/* ACTIONS RIGHT */}
        {activeSubTab === 'ventas' && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowCentroReportesModal(true)}
              className="bg-gradient-to-r from-indigo-700 via-indigo-800 to-indigo-950 hover:from-indigo-800 hover:to-slate-950 text-white border border-indigo-500/40 text-xs px-3.5 py-1.5 rounded-lg font-bold font-sans flex items-center gap-2 transition-all shadow-md cursor-pointer active:scale-95 group"
              title="Centro Unificado de Reportes Fiscales SENIAT, IGTF, Cuadre de Caja y Rentabilidad"
            >
              <BarChart3 className="w-4 h-4 text-amber-300 group-hover:rotate-12 transition-transform" />
              <span className="tracking-wide">📊 Centro de Reportes</span>
              <ChevronDown className="w-3.5 h-3.5 text-indigo-300" />
            </button>
          </div>
        )}
      </div>
      )}

      {activeSubTab === 'cuadres' && (
        <ConsolidadoCuadresCierre
          cierres={cierres}
          sales={sales}
          tasaDia={tasaDia}
          companyName={companyConfig?.nombre_comercio || 'WinterPos AL'}
          companyRif={companyConfig?.rif || ''}
          onInspectCierre={(c) => setSelectedCierre(c)}
        />
      )}

      {activeSubTab === 'ventas' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* LEFT COLUMN: Clean Sales Table */}
          <div className="lg:col-span-9 bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm flex flex-col h-[calc(100vh-420px)] min-h-[420px]">
            <div className="bg-slate-50 border-b border-slate-200 px-4 py-2 flex flex-wrap justify-between items-center gap-3 flex-shrink-0">
              <div className="flex items-center gap-4 flex-grow">
                <span className="text-xs font-bold text-slate-500 uppercase tracking-widest flex items-center gap-1.5 font-sans whitespace-nowrap">
                  <ShoppingCart className="w-4 h-4 text-slate-450" />
                  Facturas y Ventas Registradas
                </span>
                <div className="relative w-full max-w-xs">
                  <span className="absolute inset-y-0 left-0 pl-2.5 flex items-center pointer-events-none text-slate-400">
                    <Search className="w-3.5 h-3.5" />
                  </span>
                  <input
                    type="text"
                    placeholder="Buscar factura, cliente, operador..."
                    value={salesSearchTerm}
                    onChange={(e) => setSalesSearchTerm(e.target.value)}
                    className="w-full bg-white border border-slate-300 rounded pl-8 pr-2.5 py-1 text-[11px] text-slate-800 focus:outline-none focus:border-slate-500 font-sans shadow-sm"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2.5 font-sans text-xs">
                <span className="bg-slate-100 text-slate-700 px-3 py-1 rounded-md border border-slate-250 font-medium">
                  Facturas: <strong className="font-mono text-sm text-slate-900 font-bold ml-0.5">{finalFilteredSales.length}</strong>
                </span>
                <span className="bg-blue-50 text-blue-900 px-3 py-1 rounded-md border border-blue-200 font-medium">
                  Ventas Brutas: <strong className="font-mono text-sm text-blue-700 font-extrabold ml-0.5">${filteredSalesTotals.totalBrutas.toFixed(2)}</strong>
                </span>
                <span className="bg-slate-100 text-slate-700 px-3 py-1 rounded-md border border-slate-250 font-medium">
                  Ventas Netas: <strong className="font-mono text-sm text-winter-blueBtn font-extrabold ml-0.5">${filteredSalesTotals.totalVentas.toFixed(2)}</strong>
                </span>
                <span className="bg-emerald-50 text-emerald-900 px-3 py-1 rounded-md border border-emerald-200 font-medium" title="Utilidad Neta Real descontando el IVA para fines fiscales o declaraciones">
                  Utilidad (Sin IVA): <strong className="font-mono text-sm font-extrabold text-emerald-600 ml-0.5">${filteredSalesTotals.totalUtilidad.toFixed(2)}</strong>
                </span>
                <span className="bg-teal-50 text-teal-900 px-3 py-1 rounded-md border border-teal-200 font-medium" title="Margen Bruto de Caja total (Ventas Netas menos Costos de Mercancía)">
                  Margen Caja (Con IVA): <strong className="font-mono text-sm font-extrabold text-teal-700 ml-0.5">${filteredSalesTotals.totalUtilidadConIVA.toFixed(2)}</strong>
                </span>
              </div>
            </div>

            {/* TOP PAGINATION BAR */}
            <PaginationBar
              currentPage={safeSalesPage}
              totalPages={salesTotalPages}
              pageSize={salesPageSize}
              totalItems={totalSalesCount}
              onPageChange={setSalesCurrentPage}
              onPageSizeChange={(newSize) => {
                setSalesPageSize(newSize);
                setSalesCurrentPage(1);
              }}
              itemLabel="facturas"
            />

            <div className="flex-1 min-h-0 overflow-y-auto">
              <table className="w-full border-collapse text-left">
                <thead className="sticky top-0 z-10 border-b border-slate-200">
                  <tr className="text-slate-500">
                    <th className="sticky top-0 z-10 bg-slate-100 w-8 px-2 py-1.5 text-center">
                      <input
                        type="checkbox"
                        checked={finalFilteredSales.length > 0 && selectedSaleIds.length === finalFilteredSales.length}
                        onChange={toggleSelectAllSales}
                        className="w-3.5 h-3.5 rounded border-slate-300 text-winter-blueBtn focus:ring-winter-blueBtn cursor-pointer"
                        title="Seleccionar todas las facturas filtradas"
                      />
                    </th>
                    <th className="sticky top-0 z-10 bg-slate-100 px-3 py-1.5 font-bold font-sans cursor-pointer select-none" onClick={() => handleSalesSort('fecha')}>
                      <div className="flex items-center gap-1">
                        <span>FECHA</span>
                        <SalesSortIcon field="fecha" />
                      </div>
                    </th>
                    <th className="sticky top-0 z-10 bg-slate-100 px-3 py-1.5 font-bold font-sans cursor-pointer select-none" onClick={() => handleSalesSort('factura_nro')}>
                      <div className="flex items-center gap-1">
                        <span>FACTURA</span>
                        <SalesSortIcon field="factura_nro" />
                      </div>
                    </th>
                    <th className="sticky top-0 z-10 bg-slate-100 px-3 py-1.5 font-bold font-sans cursor-pointer select-none" onClick={() => handleSalesSort('cliente')}>
                      <div className="flex items-center gap-1">
                        <span>CLIENTE</span>
                        <SalesSortIcon field="cliente" />
                      </div>
                    </th>
                    <th className="sticky top-0 z-10 bg-slate-100 px-3 py-1.5 font-bold font-sans cursor-pointer select-none" onClick={() => handleSalesSort('usuario')}>
                      <div className="flex items-center gap-1">
                        <span>OPERADOR</span>
                        <SalesSortIcon field="usuario" />
                      </div>
                    </th>
                    <th className="sticky top-0 z-10 bg-slate-100 px-3 py-1.5 text-center font-bold font-sans cursor-pointer select-none" onClick={() => handleSalesSort('totalUSD')}>
                      <div className="flex items-center justify-center gap-1">
                        <span>TOTAL USD</span>
                        <SalesSortIcon field="totalUSD" />
                      </div>
                    </th>
                    <th className="sticky top-0 z-10 bg-slate-100 px-3 py-1.5 text-center font-bold font-sans cursor-pointer select-none" onClick={() => handleSalesSort('totalVES')}>
                      <div className="flex items-center justify-center gap-1">
                        <span>TOTAL VES</span>
                        <SalesSortIcon field="totalVES" />
                      </div>
                    </th>
                    <th className="sticky top-0 z-10 bg-slate-100 px-3 py-1.5 font-bold font-sans">MÉTODO PAGO</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-[11px] text-slate-700 select-text">
                  {finalFilteredSales.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="text-center py-12 text-slate-400 font-sans">
                        {filterEnabled ? (
                          <div className="flex flex-col items-center justify-center gap-2">
                            <p className="text-slate-600 font-bold text-xs">
                              📅 No hay ventas registradas en el rango de fechas seleccionado ({startDate} al {endDate}).
                            </p>
                            <p className="text-[11px] text-slate-400">
                              (Las ventas de su respaldo corresponden a fechas anteriores como Agosto).
                            </p>
                            <button
                              type="button"
                              onClick={() => setFilterEnabled(false)}
                              className="mt-1 bg-blue-600 hover:bg-blue-700 text-white font-bold py-1.5 px-3 rounded-lg text-xs transition-all shadow-sm flex items-center gap-1.5 cursor-pointer"
                            >
                              🔓 Desmarcar "Filtrar por Rango" y Ver Todo el Histórico
                            </button>
                          </div>
                        ) : sales.length === 0 ? (
                          <div className="flex flex-col items-center justify-center gap-2">
                            <p className="text-slate-600 font-bold text-xs">
                              ⚠️ No hay ventas registradas en la base de datos de PostgreSQL.
                            </p>
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  const res = await fetch(getApiUrl('/db/sync-sales-from-json'), { method: 'POST' });
                                  const data = await res.json();
                                  if (data.success) {
                                    window.location.reload();
                                  } else {
                                    alert('Error: ' + (data.error || 'No se pudo sincronizar'));
                                  }
                                } catch (e: any) {
                                  alert('Error conectando: ' + e.message);
                                }
                              }}
                              className="mt-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-1.5 px-3 rounded-lg text-xs transition-all shadow-sm flex items-center gap-1.5 cursor-pointer"
                            >
                              ⚡ Sincronizar Ventas Ahora a PostgreSQL
                            </button>
                          </div>
                        ) : (
                          'No se han procesado ventas que coincidan con la búsqueda.'
                        )}
                      </td>
                    </tr>
                  ) : (
                    paginatedSales.map(sale => {
                      const isDev = sale.factura_nro.startsWith('DEV-');
                      const isPendingSync = Boolean(sale.offlineQueued) || sale.factura_nro.startsWith('CONT-');
                      const isChecked = selectedSaleIds.includes(sale.factura_nro);
                      const isRowActive = activeSelectedSale?.factura_nro === sale.factura_nro;

                      let rowBg = 'hover:bg-slate-50/50';
                      if (isRowActive) {
                        rowBg = 'bg-emerald-50/80 font-semibold';
                      } else if (isPendingSync) {
                        rowBg = 'bg-amber-50/80 hover:bg-amber-100/70 border-l-4 border-amber-500';
                      } else if (isChecked) {
                        rowBg = 'bg-blue-50/50';
                      } else if (isDev) {
                        rowBg = 'bg-rose-50/20';
                      }

                      return (
                        <tr 
                          key={sale.factura_nro} 
                          id={`sale-row-${sale.factura_nro}`}
                          onClick={() => setSelectedSaleRow(sale)}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setSelectedSaleRow(sale);
                            const menuWidth = 280;
                            const menuHeight = 260;
                            const clickX = e.clientX;
                            const clickY = e.clientY;
                            const x = clickX + menuWidth > window.innerWidth ? Math.max(10, window.innerWidth - menuWidth - 15) : clickX;
                            const y = clickY + menuHeight > window.innerHeight ? Math.max(10, window.innerHeight - menuHeight - 15) : clickY;
                            setContextMenu({ x, y, type: 'sale', data: sale });
                          }}
                          className={`transition-all cursor-pointer ${rowBg}`}
                        >
                          <td className="px-2 py-1 text-center" onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleSelectSale(sale)}
                              className="w-3.5 h-3.5 rounded border-slate-300 text-winter-blueBtn focus:ring-winter-blueBtn cursor-pointer"
                            />
                          </td>
                          <td className="px-3 py-1 font-mono">{sale.fecha}</td>
                          <td className={`px-3 py-1 font-bold font-mono ${isDev ? 'text-rose-700' : 'text-slate-600'}`}>
                            <div className="flex flex-col">
                              <span>{sale.factura_nro}</span>
                              {isPendingSync && (
                                <span className="text-[8.5px] bg-amber-100 text-amber-900 border border-amber-400 px-1.5 py-0.5 rounded font-sans font-black w-fit mt-0.5 animate-pulse">
                                  ⏳ PENDIENTE SYNC
                                </span>
                              )}
                              {sale.tipo_documento === 'NOTA_ENTREGA' ? (
                                <span className="text-[8.5px] bg-slate-100 text-slate-700 border border-slate-250 px-1 py-0.2 rounded font-sans font-extrabold w-fit mt-0.5">
                                  📄 NOTA ENTREGA
                                </span>
                              ) : (
                                <span className="text-[8.5px] bg-emerald-50 text-emerald-800 border border-emerald-250 px-1 py-0.2 rounded font-sans font-extrabold w-fit mt-0.5">
                                  🧾 FISCAL {sale.nro_fiscal ? `#${sale.nro_fiscal}` : ''}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-1 font-sans font-medium">{sale.client.nombre}</td>
                          <td className="px-3 py-1 font-sans">
                            {sale.usuario}
                            {sale.terminal && (
                              <span className="ml-1.5 text-[8px] bg-slate-100 text-slate-500 border border-slate-200 px-1 py-0.2 rounded font-mono uppercase">
                                {sale.terminal.replace('CAJA_', 'C')}
                              </span>
                            )}
                          </td>
                          <td className={`px-3 py-1 text-center font-mono font-bold ${isDev ? 'text-rose-600' : 'text-emerald-600'}`}>
                            {isDev ? '-' : ''}${Math.abs(sale.totalUSD ?? 0).toFixed(2)}
                          </td>
                          <td className={`px-3 py-1 text-center font-mono font-bold ${isDev ? 'text-rose-500' : 'text-slate-500'}`}>
                            {isDev ? '-' : ''}{formatBs(Math.abs(sale.totalVES ?? 0))}
                          </td>
                          <td className="px-3 py-1.5 font-sans">
                            <div className="flex flex-wrap gap-1 max-w-[220px]">
                              {(sale.pagos ?? []).map((p, idx) => {
                                let icon = '💵';
                                let style = 'bg-emerald-50 text-emerald-800 border-emerald-200';
                                let textStr: string = String(p.metodo);
                                let fullTextStr: string = `${p.metodo}: `;
                                
                                if (p.metodo === 'Efectivo$') {
                                  icon = '💵';
                                  style = 'bg-emerald-50 text-emerald-800 border-emerald-200';
                                  textStr = `$${p.monto.toFixed(2)}`;
                                  fullTextStr += `$${p.monto.toFixed(2)} USD`;
                                } else if (p.metodo === 'EfectivoBs') {
                                  icon = '💵';
                                  style = 'bg-sky-50 text-sky-800 border-sky-200';
                                  textStr = `Bs ${(p.montoVES || p.monto).toFixed(0)}`;
                                  fullTextStr += `Bs ${(p.montoVES || p.monto).toFixed(2)}`;
                                } else if (p.metodo === 'TarjetaBs') {
                                  icon = '💳';
                                  style = 'bg-blue-50 text-blue-800 border-blue-200';
                                  textStr = `Débito`;
                                  fullTextStr += `Bs ${(p.montoVES || p.monto).toFixed(2)}`;
                                } else if (p.metodo === 'PagoMovil') {
                                  icon = '📱';
                                  style = 'bg-purple-50 text-purple-800 border-purple-200';
                                  textStr = `P.Móvil`;
                                  fullTextStr += `Bs ${(p.montoVES || p.monto).toFixed(2)}`;
                                } else if (p.metodo === 'Biopago') {
                                  icon = '📲';
                                  style = 'bg-teal-50 text-teal-800 border-teal-200';
                                  textStr = `Biopago`;
                                  fullTextStr += `Bs ${(p.montoVES || p.monto).toFixed(2)}`;
                                } else if (p.metodo === 'Tarjeta$') {
                                  icon = '💳';
                                  style = 'bg-indigo-50 text-indigo-800 border-indigo-200';
                                  textStr = `Tarj. $`;
                                  fullTextStr += `$${p.monto.toFixed(2)}`;
                                } else if (p.metodo === 'Binance') {
                                  icon = '🟡';
                                  style = 'bg-amber-50 text-amber-900 border-amber-200';
                                  textStr = `Binance`;
                                  fullTextStr += `$${p.monto.toFixed(2)} USDT`;
                                } else if (p.metodo === 'PayPal') {
                                  icon = '🅿️';
                                  style = 'bg-blue-50 text-blue-900 border-blue-200';
                                  textStr = `PayPal`;
                                  fullTextStr += `$${p.monto.toFixed(2)}`;
                                } else if (p.metodo === 'CreditoCliente') {
                                  icon = '🤝';
                                  style = 'bg-orange-50 text-orange-800 border-orange-200';
                                  textStr = `Crédito`;
                                  fullTextStr += `$${p.monto.toFixed(2)}`;
                                }

                                if (isDev) {
                                  style = 'bg-rose-50 border-rose-200 text-rose-700';
                                }

                                return (
                                  <span
                                    key={idx}
                                    className={`border px-1.5 py-0.5 rounded text-[9px] font-bold font-mono inline-flex items-center gap-1 shadow-2xs ${style}`}
                                    title={fullTextStr}
                                  >
                                    <span className="text-[10px]">{icon}</span>
                                    <span>{isDev && p.metodo === 'Efectivo$' ? 'Reembolso $' : textStr}</span>
                                  </span>
                                );
                              })}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* BOTTOM PAGINATION BAR */}
            <PaginationBar
              currentPage={safeSalesPage}
              totalPages={salesTotalPages}
              pageSize={salesPageSize}
              totalItems={totalSalesCount}
              onPageChange={setSalesCurrentPage}
              onPageSizeChange={(newSize) => {
                setSalesPageSize(newSize);
                setSalesCurrentPage(1);
              }}
              itemLabel="facturas"
              isBottom
            />
          </div>

          {/* RIGHT COLUMN: OPERACIONES DE VENTA Panel */}
          <div className="lg:col-span-3 bg-white border border-slate-200 rounded-xl p-4 shadow-sm flex flex-col justify-between h-[calc(100vh-420px)] min-h-[420px] overflow-y-auto">
            <div className="space-y-4">
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-700 uppercase tracking-wider font-sans border-b border-slate-100 pb-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>OPERACIONES DE VENTA</span>
              </div>

              {activeSelectedSale ? (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs font-sans space-y-2">
                  <div className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Venta Seleccionada</div>
                  <div className="flex justify-between items-center font-mono">
                    <strong className="text-sm text-slate-800">{activeSelectedSale.factura_nro}</strong>
                    <span className="text-[10px] text-slate-500">{activeSelectedSale.fecha}</span>
                  </div>
                  <div className="text-[11px] text-slate-600">
                    <span className="block font-medium">Cliente: <strong className="text-slate-800 uppercase">{activeSelectedSale.client.nombre}</strong></span>
                    <span className="block text-[10px] text-slate-500 mt-0.5">Atendido por: <strong className="text-slate-700">{activeSelectedSale.usuario}</strong></span>
                  </div>
                  <div className="border-t border-slate-200 pt-2 flex justify-between font-mono font-bold text-xs">
                    <span>Total USD:</span>
                    <span className="text-emerald-600">${Math.abs(activeSelectedSale.totalUSD || 0).toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between font-mono text-[11px] text-slate-500">
                    <span>Total VES:</span>
                    <span>{formatBs(Math.abs(activeSelectedSale.totalVES || 0))}</span>
                  </div>
                </div>
              ) : selectedSaleIds.length > 1 ? (
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-xs font-sans space-y-2">
                  <div className="text-[10px] text-emerald-800 font-bold uppercase tracking-wider">Lote Seleccionado</div>
                  <div className="font-mono text-sm text-emerald-950 font-bold">
                    {selectedSaleIds.length} Facturas Seleccionadas
                  </div>
                  <div className="border-t border-emerald-200 pt-2 flex justify-between font-mono font-bold text-xs text-emerald-900">
                    <span>Total USD:</span>
                    <span>${selectedSalesSummary.totalUSD.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between font-mono text-[11px] text-emerald-800">
                    <span>Total VES:</span>
                    <span>{formatBs(selectedSalesSummary.totalVES)}</span>
                  </div>
                </div>
              ) : (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-6 text-center text-slate-400 text-xs font-sans">
                  <ShoppingCart className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                  Seleccione una o varias ventas en la tabla para ejecutar operaciones.
                </div>
              )}

              <div className="space-y-2 pt-1">
                <button
                  onClick={() => activeSelectedSale && setSelectedSale(activeSelectedSale)}
                  disabled={!activeSelectedSale}
                  className="w-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold py-2.5 px-3 rounded-lg text-xs transition-all shadow-sm flex items-center justify-center gap-2 font-sans"
                >
                  <Eye className="w-4 h-4" />
                  <span>VER DETALLES / COMPROBANTE</span>
                </button>

                <button
                  onClick={() => {
                    if (activeSelectedSale) {
                      handleResendWhatsAppSale(activeSelectedSale);
                    } else if (selectedSaleIds.length > 0) {
                      handleResendBatchWhatsAppSales();
                    }
                  }}
                  disabled={!activeSelectedSale && selectedSaleIds.length === 0}
                  className="w-full bg-emerald-500 hover:bg-emerald-600 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold py-2.5 px-3 rounded-lg text-xs transition-all shadow-sm flex items-center justify-center gap-2 font-sans"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>{selectedSaleIds.length > 1 ? `REENVIAR ${selectedSaleIds.length} POR WHATSAPP` : 'REENVIAR POR WHATSAPP'}</span>
                </button>

                <button
                  onClick={() => activeSelectedSale && onReprintTicket(activeSelectedSale)}
                  disabled={!activeSelectedSale || activeSelectedSale.factura_nro.startsWith('DEV-')}
                  className="w-full bg-blue-600 hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold py-2.5 px-3 rounded-lg text-xs transition-all shadow-sm flex items-center justify-center gap-2 font-sans"
                >
                  <Printer className="w-4 h-4" />
                  <span>REIMPRIMIR TICKET</span>
                </button>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-200">
              <button
                onClick={handleDownloadTransactionsReport}
                className="w-full bg-slate-900 hover:bg-slate-800 text-white font-bold py-2.5 px-3 rounded-lg text-xs transition-all shadow-md flex items-center justify-center gap-2 font-sans"
              >
                <FileDown className="w-4 h-4" />
                <span>{selectedSaleIds.length > 0 ? `REPORTE PDF SELECCIONADAS (${selectedSaleIds.length})` : 'REPORTE GENERAL EN PDF'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {activeSubTab === 'cierres' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* LEFT COLUMN: Clean Cierres Table */}
          <div className="lg:col-span-9 bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm flex flex-col h-[calc(100vh-420px)] min-h-[420px]">
            <div className="bg-slate-50 border-b border-slate-200 px-4 py-2 flex flex-wrap justify-between items-center gap-3 flex-shrink-0">
              <div className="flex items-center gap-4 flex-grow">
                <span className="text-xs font-bold text-slate-500 uppercase tracking-widest flex items-center gap-1.5 font-sans whitespace-nowrap">
                  <ShieldAlert className="w-4 h-4 text-winter-blueBtn" />
                  Historial de Cierres de Caja Ejecutados
                </span>
                <div className="relative w-full max-w-xs">
                  <span className="absolute inset-y-0 left-0 pl-2.5 flex items-center pointer-events-none text-slate-400">
                    <Search className="w-3.5 h-3.5" />
                  </span>
                  <input
                    type="text"
                    placeholder="Buscar cierre, cajero, terminal..."
                    value={cierresSearchTerm}
                    onChange={(e) => setCierresSearchTerm(e.target.value)}
                    className="w-full bg-white border border-slate-300 rounded pl-8 pr-2.5 py-1 text-[11px] text-slate-800 focus:outline-none focus:border-winter-blueBtn font-sans shadow-sm"
                  />
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] bg-emerald-50 text-emerald-800 font-extrabold px-2.5 py-1 rounded border border-emerald-200/80 font-sans" title="Utilidad Neta Real descontando el IVA para fines fiscales o declaraciones">
                  Utilidad (Sin IVA): <span className="font-mono text-emerald-700 text-xs font-black ml-0.5">${filteredCierresTotals.totalUtilidadSinIVA.toFixed(2)}</span>
                </span>
                <span className="text-[10px] bg-teal-50 text-teal-900 font-extrabold px-2.5 py-1 rounded border border-teal-200 font-sans" title="Margen Bruto de Caja total (Ventas Netas menos Costos)">
                  Margen Caja (Con IVA): <span className="font-mono text-teal-700 text-xs font-black ml-0.5">${filteredCierresTotals.totalUtilidadConIVA.toFixed(2)}</span>
                </span>
                <span className="text-[10px] bg-slate-200 text-slate-600 font-bold px-2 py-0.5 rounded border border-slate-300">
                  {finalFilteredCierres.length} cierres
                </span>
              </div>
            </div>

            {/* TOP PAGINATION BAR */}
            <PaginationBar
              currentPage={safeCierresPage}
              totalPages={cierresTotalPages}
              pageSize={cierresPageSize}
              totalItems={totalCierresCount}
              onPageChange={setCierresCurrentPage}
              onPageSizeChange={(newSize) => {
                setCierresPageSize(newSize);
                setCierresCurrentPage(1);
              }}
              itemLabel="cierres"
            />

            <div className="flex-1 min-h-0 overflow-y-auto">
              <table className="w-full border-collapse text-left">
                <thead className="sticky top-0 z-10 border-b border-slate-200">
                  <tr className="text-slate-500">
                    <th className="sticky top-0 z-10 bg-slate-100 px-3 py-2 text-center w-8 select-none">
                      <input
                        type="checkbox"
                        checked={finalFilteredCierres.length > 0 && selectedCierreIds.length === finalFilteredCierres.length}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedCierreIds(finalFilteredCierres.map(c => c.id));
                          } else {
                            setSelectedCierreIds([]);
                          }
                        }}
                        className="w-3.5 h-3.5 text-emerald-600 rounded border-slate-300 focus:ring-emerald-500 cursor-pointer"
                        title="Seleccionar todos los cierres"
                      />
                    </th>
                    <th className="sticky top-0 z-10 bg-slate-100 px-3 py-2 font-bold font-sans cursor-pointer select-none" onClick={() => handleCierresSort('fechaApertura')}>
                      <div className="flex items-center gap-1">
                        <span>F. APERTURA</span>
                        <CierresSortIcon field="fechaApertura" />
                      </div>
                    </th>
                    <th className="sticky top-0 z-10 bg-slate-100 px-3 py-2 font-bold font-sans cursor-pointer select-none" onClick={() => handleCierresSort('fechaCierre')}>
                      <div className="flex items-center gap-1">
                        <span>F. CIERRE</span>
                        <CierresSortIcon field="fechaCierre" />
                      </div>
                    </th>
                    <th className="sticky top-0 z-10 bg-slate-100 px-4 py-2 font-bold font-sans cursor-pointer select-none" onClick={() => handleCierresSort('usuario')}>
                      <div className="flex items-center gap-1">
                        <span>CAJERO / ESTACIÓN</span>
                        <CierresSortIcon field="usuario" />
                      </div>
                    </th>
                    <th className="sticky top-0 z-10 bg-slate-100 px-4 py-2 text-right font-bold font-sans cursor-pointer select-none" onClick={() => handleCierresSort('aperturaUsd')}>
                      <div className="flex items-center justify-end gap-1">
                        <span>APERTURA ($ / Bs)</span>
                        <CierresSortIcon field="aperturaUsd" />
                      </div>
                    </th>
                    <th className="sticky top-0 z-10 bg-slate-100 px-4 py-2 text-right font-bold font-sans cursor-pointer select-none" onClick={() => handleCierresSort('ventaTotalUsd')}>
                      <div className="flex items-center justify-end gap-1">
                        <span>VENTAS NETAS</span>
                        <CierresSortIcon field="ventaTotalUsd" />
                      </div>
                    </th>
                    <th className="sticky top-0 z-10 bg-slate-100 px-4 py-2 text-right font-bold font-sans cursor-pointer select-none" onClick={() => handleCierresSort('realUsd')}>
                      <div className="flex items-center justify-end gap-1">
                        <span>FÍSICO ($ / Bs)</span>
                        <CierresSortIcon field="realUsd" />
                      </div>
                    </th>
                    <th className="sticky top-0 z-10 bg-slate-100 px-4 py-2 text-right font-bold font-sans cursor-pointer select-none" onClick={() => handleCierresSort('diffUsd')}>
                      <div className="flex items-center justify-end gap-1">
                        <span>DIF. USD</span>
                        <CierresSortIcon field="diffUsd" />
                      </div>
                    </th>
                    <th className="sticky top-0 z-10 bg-slate-100 px-4 py-2 text-right font-bold font-sans text-emerald-700 cursor-pointer select-none" onClick={() => handleCierresSort('utilidadUsd')}>
                      <div className="flex items-center justify-end gap-1">
                        <span title="Utilidad Neta Real (Sin IVA) y Margen Bruto de Caja (Con IVA)">UTILIDAD (SIN / CON IVA)</span>
                        <CierresSortIcon field="utilidadUsd" />
                      </div>
                    </th>
                    <th className="sticky top-0 z-10 bg-slate-100 px-3 py-2 text-center font-bold font-sans cursor-pointer select-none" onClick={() => handleCierresSort('status')}>
                      <div className="flex items-center justify-center gap-1">
                        <span>ESTATUS</span>
                        <CierresSortIcon field="status" />
                      </div>
                    </th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-100 text-[11px] text-slate-700 select-text">
                  {finalFilteredCierres.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="text-center py-16 text-slate-400 font-sans">
                        No se han registrado cierres de caja que coincidan con la búsqueda.
                      </td>
                    </tr>
                  ) : (
                    paginatedCierres.map(c => {
                      const isOpen = c.status === 'Abierta' || !c.fechaCierre;
                      const aperturaUsd = c.aperturaUsd ?? 0;
                      const aperturaVes = c.aperturaVes ?? 0;
                      const shiftSales = getShiftSalesForCierre(c);

                      const liveVentasTotal = shiftSales.reduce((acc, s) => {
                        const isDev = s.factura_nro?.startsWith('DEV-');
                        return acc + (isDev ? -(s.totalUSD || 0) : (s.totalUSD || 0));
                      }, 0);

                      const effectiveVentaTotalUsd = (isOpen && liveVentasTotal > 0) ? liveVentasTotal : (c.ventaTotalUsd ?? 0);

                      let liveCashUsd = 0;
                      let liveCashVes = 0;
                      shiftSales.forEach(s => {
                        const isDev = s.factura_nro?.startsWith('DEV-');
                        const mult = isDev ? -1 : 1;
                        if (!s.pagos || s.pagos.length === 0) {
                          liveCashUsd += (s.totalUSD || 0) * mult;
                        } else {
                          s.pagos.forEach((p: any) => {
                            const m = (p.metodo || '').toLowerCase().trim();
                            const valUsd = parseFloat(p.montoUSD || p.monto || 0);
                            const valVes = parseFloat(p.montoVES || 0);
                            if (m === 'efectivo$' || m.includes('efectivo$') || m.includes('efectivousd') || m.includes('efectivo_usd') || m.includes('dolares') || (m.includes('efectivo') && !m.includes('bs'))) {
                              liveCashUsd += valUsd * mult;
                            } else if (m === 'efectivobs' || m.includes('efectivobs') || m.includes('efectivo_ves') || m.includes('bolivares') || (m.includes('efectivo') && m.includes('bs'))) {
                              liveCashVes += (valVes || valUsd * (s.tasa_cambio || 1)) * mult;
                            }
                          });
                        }
                      });

                      const effectiveDineroExpectedUsd = isOpen
                        ? ((c.dineroEnCajaExpected && c.dineroEnCajaExpected > 0) ? c.dineroEnCajaExpected : Math.max(0, aperturaUsd + liveCashUsd + (c.abonoClientesUsd || 0) + (c.entradaEfectivoUsd || 0) - (c.salidaEfectivoUsd || 0)))
                        : (c.dineroEnCajaExpected ?? (c as any).expectedUsd ?? 0);

                      const effectiveExpectedVes = isOpen
                        ? ((c.expectedVes && c.expectedVes > 0) ? c.expectedVes : Math.max(0, aperturaVes + liveCashVes + (c.abonoClientesVes || 0) + (c.entradaEfectivoVes || 0) - (c.salidaEfectivoVes || 0)))
                        : (c.expectedVes ?? 0);

                      const effectiveRealUsd = isOpen ? effectiveDineroExpectedUsd : (c.realUsd ?? 0);
                      const effectiveRealVes = isOpen ? effectiveExpectedVes : (c.realVes ?? 0);
                      const diffUsd = isOpen ? 0 : (effectiveRealUsd - effectiveDineroExpectedUsd);

                      let rowUtilidadSinIVA = 0;
                      let rowUtilidadConIVA = 0;

                      if (shiftSales.length > 0) {
                        shiftSales.forEach(s => {
                          const isDev = s.factura_nro?.startsWith('DEV-');
                          const mult = isDev ? -1 : 1;
                          let saleCost = 0;
                          let saleVentaSinIVA = 0;

                          (s.items || []).forEach(item => {
                            const itemCost = item.product?.precio_costo_usd ?? (item as any)?.precio_costo_usd ?? (item as any)?.costo_usd ?? 0;
                            const qty = typeof item.qty === 'number' ? item.qty : (parseFloat(String(item.qty)) || 0);
                            const unitPrice = item.priceUSD ?? (item as any)?.precio_unitario_usd ?? (qty > 0 ? (item.totalUSD ?? (item as any)?.total_fila_usd ?? 0) / qty : 0);
                            const lineSale = unitPrice * qty;
                            const isExempt = item.product?.exento_impuesto === true || (item.product?.porcentaje_impuesto !== undefined && item.product?.porcentaje_impuesto === 0) || (item as any)?.exento_impuesto === true || ((item.product?.description || '').toLowerCase().includes('harina pan'));
                            const lineSaleSinIVA = isExempt ? lineSale : (lineSale / 1.16);

                            saleCost += itemCost * qty;
                            saleVentaSinIVA += lineSaleSinIVA;
                          });

                          const totalUSD = Math.abs(s.totalUSD || 0);
                          rowUtilidadSinIVA += (saleVentaSinIVA - saleCost) * mult;
                          rowUtilidadConIVA += (totalUSD - saleCost) * mult;
                        });
                      } else {
                        rowUtilidadConIVA = effectiveVentaTotalUsd - (c.costoTotalUsd ?? 0);
                        rowUtilidadSinIVA = typeof c.utilidadUsd === 'number' && c.utilidadUsd > 0 ? c.utilidadUsd : (rowUtilidadConIVA / 1.16);
                      }

                      const isSelected = selectedCierreRow?.id === c.id;
                      const isChecked = selectedCierreIds.includes(c.id);

                      return (
                        <tr 
                          key={c.id} 
                          onClick={() => setSelectedCierreRow(c)}
                          onDoubleClick={() => setSelectedCierre(c)}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setSelectedCierreRow(c);
                            const menuWidth = 290;
                            const menuHeight = 310;
                            const clickX = e.clientX;
                            const clickY = e.clientY;
                            const x = clickX + menuWidth > window.innerWidth ? Math.max(10, window.innerWidth - menuWidth - 15) : clickX;
                            const y = clickY + menuHeight > window.innerHeight ? Math.max(10, window.innerHeight - menuHeight - 15) : clickY;
                            setContextMenu({ x, y, type: 'cierre', data: c });
                          }}
                          className={`cursor-pointer transition-all ${
                            isSelected 
                              ? 'bg-blue-50/80 border-l-4 border-emerald-500 font-medium text-slate-900 shadow-sm' 
                              : isChecked
                                ? 'bg-emerald-50/50'
                                : 'hover:bg-slate-50/70'
                          }`}
                        >
                          <td className="px-3 py-2.5 text-center" onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setSelectedCierreIds(prev => [...prev, c.id]);
                                } else {
                                  setSelectedCierreIds(prev => prev.filter(id => id !== c.id));
                                }
                              }}
                              className="w-3.5 h-3.5 text-emerald-600 rounded border-slate-300 focus:ring-emerald-500 cursor-pointer"
                            />
                          </td>
                          <td className="px-3 py-2.5 font-mono text-[10px] text-slate-700">{c.fechaApertura || c.fecha || 'N/A'}</td>
                          <td className="px-3 py-2.5 font-mono text-[10px]">
                            {isOpen ? (
                              <span className="text-amber-700 font-bold text-[9px] bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded font-sans uppercase">-- EN CURSO --</span>
                            ) : (
                              <span className="text-slate-700">{c.fechaCierre}</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 font-sans font-medium uppercase text-slate-800">
                            {c.usuario}
                            {c.terminal && (
                              <span className="ml-1.5 text-[8px] bg-slate-100 text-slate-500 border border-slate-200 px-1 py-0.2 rounded font-mono normal-case">
                                {c.terminal.replace('CAJA_', 'C')}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono text-slate-600">
                            <div>${aperturaUsd.toFixed(2)}</div>
                            <div className="text-[9px] text-slate-400">Bs {aperturaVes.toFixed(2)}</div>
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono font-bold">
                            {isOpen ? (
                              <div className="flex flex-col items-end">
                                <span className="text-emerald-700">${effectiveVentaTotalUsd.toFixed(2)}</span>
                                <span className="text-[8px] text-emerald-700 bg-emerald-100/70 border border-emerald-300/60 px-1 rounded font-sans font-black">EN VIVO</span>
                              </div>
                            ) : (
                              <span>${effectiveVentaTotalUsd.toFixed(2)}</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono text-slate-700 font-semibold">
                            {isOpen ? (
                              <div>
                                <div className="text-emerald-700 font-bold">${effectiveDineroExpectedUsd.toFixed(2)}</div>
                                <div className="text-[8px] text-slate-500 font-sans font-medium">(Gaveta esperada)</div>
                                <div className="text-[9px] text-purple-650">Bs {effectiveExpectedVes.toFixed(2)}</div>
                              </div>
                            ) : (
                              <div>
                                <div>${effectiveRealUsd.toFixed(2)}</div>
                                <div className="text-[9px] text-purple-650">Bs {effectiveRealVes.toFixed(2)}</div>
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono font-bold">
                            {isOpen ? (
                              <span className="text-amber-700 font-bold text-[9px] bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded font-sans uppercase">
                                EN CURSO
                              </span>
                            ) : (
                              <span className={diffUsd >= 0 ? 'text-green-600' : 'text-red-600'}>
                                ${diffUsd.toFixed(2)}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono">
                            <div className="text-emerald-700 font-black text-xs" title="Utilidad Neta Real (Sin IVA / Fiscal)">
                              ${rowUtilidadSinIVA.toFixed(2)}
                            </div>
                            <div className="text-[9.5px] text-teal-700 font-bold" title="Margen Bruto de Caja (Con IVA / Socios)">
                              +${rowUtilidadConIVA.toFixed(2)} caja
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-center font-sans">
                            {c.status === 'Abierta' ? (
                              <span className="inline-flex items-center gap-1 bg-emerald-50 text-emerald-700 border border-emerald-200/70 px-2 py-0.5 rounded-full text-[9px] font-bold">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                                ABIERTA
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 bg-slate-100 text-slate-600 border border-slate-200 px-2 py-0.5 rounded-full text-[9px] font-bold">
                                CERRADA
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* BOTTOM PAGINATION BAR */}
            <PaginationBar
              currentPage={safeCierresPage}
              totalPages={cierresTotalPages}
              pageSize={cierresPageSize}
              totalItems={totalCierresCount}
              onPageChange={setCierresCurrentPage}
              onPageSizeChange={(newSize) => {
                setCierresPageSize(newSize);
                setCierresCurrentPage(1);
              }}
              itemLabel="cierres"
              isBottom
            />
          </div>

          {/* RIGHT COLUMN: Operations & Actions Panel (Like Inventory) */}
          <div className="lg:col-span-3 bg-white border border-slate-200 rounded-xl p-4 shadow-sm flex flex-col justify-between h-[calc(100vh-420px)] min-h-[420px] overflow-y-auto font-sans">
            <div className="space-y-4">
              <h3 className="text-xs font-black text-slate-700 uppercase tracking-wider border-b border-slate-100 pb-2.5 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                Operaciones de Cierre
              </h3>

              {selectedCierreIds.length > 1 ? (
                <div className="space-y-3.5">
                  <div className="bg-emerald-50 border border-emerald-200 p-3 rounded-lg text-xs space-y-2 shadow-inner">
                    <div className="flex justify-between items-center">
                      <span className="text-[10px] text-emerald-700 uppercase font-mono font-bold">SELECCIÓN MÚLTIPLE</span>
                      <span className="bg-emerald-600 text-white font-extrabold text-[10px] px-2 py-0.5 rounded-full">
                        {selectedCierreIds.length} CIERRES
                      </span>
                    </div>
                    <p className="text-slate-600 text-[11px] leading-relaxed">
                      Ha seleccionado <strong>{selectedCierreIds.length}</strong> cierres para reenviar automáticamente a WhatsApp junto con sus comprobantes digitalizados.
                    </p>
                    <button
                      onClick={() => setSelectedCierreIds([])}
                      className="text-[10px] text-slate-500 hover:text-slate-700 underline font-sans block pt-1"
                    >
                      Deseleccionar todos
                    </button>
                  </div>

                  <button
                    onClick={handleResendBatchWhatsApp}
                    className="w-full bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] text-white font-extrabold py-3 px-3 rounded-lg text-xs transition-all shadow-md flex items-center justify-center gap-2"
                  >
                    <MessageCircle className="w-4 h-4" />
                    REENVIAR SELECCIONADOS ({selectedCierreIds.length})
                  </button>
                </div>
              ) : selectedCierreRow ? (
                <div className="space-y-3.5">
                  {/* Selected Row Card */}
                  {(() => {
                    const isOpen = selectedCierreRow.status === 'Abierta' || !selectedCierreRow.fechaCierre;
                    const shiftSales = getShiftSalesForCierre(selectedCierreRow);
                    const liveVentasTotal = shiftSales.reduce((acc, s) => {
                      const isDev = s.factura_nro?.startsWith('DEV-');
                      return acc + (isDev ? -(s.totalUSD || 0) : (s.totalUSD || 0));
                    }, 0);
                    const effectiveVentaTotal = (isOpen && liveVentasTotal > 0) ? liveVentasTotal : (selectedCierreRow.ventaTotalUsd || 0);

                    return (
                      <div className="bg-slate-50 border border-slate-200 p-3 rounded-lg text-xs space-y-1.5 shadow-inner">
                        <div className="flex justify-between items-center">
                          <span className="text-[9px] text-slate-400 uppercase font-mono font-bold">
                            {isOpen ? 'TURNO EN CURSO' : 'CIERRE SELECCIONADO'}
                          </span>
                          {isOpen && (
                            <span className="bg-emerald-100 text-emerald-800 text-[8.5px] font-black px-1.5 py-0.2 rounded font-sans uppercase">
                              🟢 EN VIVO
                            </span>
                          )}
                        </div>
                        <strong className="text-slate-800 font-bold block text-[13px]">
                          {isOpen ? (selectedCierreRow.fechaApertura || selectedCierreRow.fecha) : (selectedCierreRow.fechaCierre || selectedCierreRow.fecha)}
                        </strong>
                        <div className="text-slate-600 text-[11px] font-medium uppercase">
                          Cajero: <span className="text-slate-900 font-bold">{selectedCierreRow.usuario}</span>
                          {selectedCierreRow.terminal && (
                            <span className="ml-1 text-[9px] bg-slate-200 text-slate-700 px-1 py-0.2 rounded font-mono">
                              {selectedCierreRow.terminal}
                            </span>
                          )}
                        </div>
                        <div className="flex justify-between border-t border-slate-200/80 pt-1.5 mt-1 font-mono text-[11px]">
                          <span>Venta Total:</span>
                          <strong className="text-emerald-700 font-bold">${effectiveVentaTotal.toFixed(2)}</strong>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Action Buttons */}
                  <div className="space-y-2">
                    <button
                      onClick={() => {
                        if (!selectedCierreRow) return;
                        const shiftSales = getShiftSalesForCierre(selectedCierreRow);
                        printCierreTicketReport(selectedCierreRow, shiftSales, companyConfig, currentUser);
                      }}
                      className="w-full bg-slate-900 hover:bg-black text-white font-bold py-2.5 px-3 rounded-lg text-xs transition-all shadow-sm flex items-center justify-center gap-2 cursor-pointer"
                      title="Imprimir comprobante físico de cierre de caja (ticket térmico o impresora estándar)"
                    >
                      <Printer className="w-4 h-4 text-amber-400" />
                      IMPRIMIR TICKET CIERRE
                    </button>

                    <button
                      onClick={() => setSelectedCierre(selectedCierreRow)}
                      className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2.5 px-3 rounded-lg text-xs transition-all shadow-sm flex items-center justify-center gap-2"
                    >
                      <Eye className="w-4 h-4" />
                      VER DETALLES / COMPROBANTE
                    </button>

                    <button
                      onClick={() => handleResendWhatsAppCierre(selectedCierreRow)}
                      className="w-full bg-green-600 hover:bg-green-700 text-white font-bold py-2.5 px-3 rounded-lg text-xs transition-all shadow-sm flex items-center justify-center gap-2"
                    >
                      <MessageCircle className="w-4 h-4" />
                      REENVIAR POR WHATSAPP
                    </button>

                    <button
                      onClick={() => setCierreInvoicesModal(selectedCierreRow)}
                      className="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold py-2.5 px-3 rounded-lg text-xs transition-all shadow-sm flex items-center justify-center gap-2"
                    >
                      <ShoppingCart className="w-4 h-4" />
                      VER FACTURAS DEL CIERRE
                    </button>

                    {isAdmin && (
                      <>
                        <button
                          onClick={() => handleStartEditCierre(selectedCierreRow)}
                          className="w-full bg-amber-500 hover:bg-amber-600 text-white font-bold py-2.5 px-3 rounded-lg text-xs transition-all shadow-sm flex items-center justify-center gap-2"
                        >
                          <Edit className="w-4 h-4" />
                          EDITAR / CORREGIR CIERRE
                        </button>

                        <button
                          onClick={async () => {
                            const confirmDelete = window.confirm('¿Está seguro de eliminar este cierre de caja de forma permanente? Esta acción no se puede deshacer.');
                            if (confirmDelete) {
                              const ok = await onDeleteCierre(selectedCierreRow.id);
                              if (ok) {
                                setSelectedCierreRow(null);
                                showAlert('Cierre de caja eliminado exitosamente.', 'Operación Completada', 'success');
                              } else {
                                showAlert('No se pudo eliminar el cierre de caja.', 'Error', 'error');
                              }
                            }
                          }}
                          className="w-full bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold py-2.5 px-3 rounded-lg text-xs transition-all flex items-center justify-center gap-2"
                        >
                          <Trash2 className="w-4 h-4 text-rose-600" />
                          ELIMINAR CIERRE
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ) : (
                <div className="bg-slate-50 border border-dashed border-slate-200 p-6 rounded-xl text-center space-y-2.5 text-slate-400 my-auto">
                  <Eye className="w-8 h-8 mx-auto opacity-35" />
                  <p className="text-[11.5px] leading-relaxed font-sans font-medium text-slate-500">
                    Seleccione un cierre de la tabla para habilitar las opciones de auditoría y edición.
                  </p>
                </div>
              )}
            </div>

            {/* Bottom PDF Download Action */}
            <div className="border-t border-slate-100 pt-3 mt-2">
              <button
                onClick={handleDownloadCierresReport}
                className="w-full bg-slate-800 hover:bg-slate-900 text-white font-bold py-2.5 px-3 rounded-lg text-xs transition-all flex items-center justify-center gap-2 shadow-sm"
              >
                <FileDown className="w-4 h-4" />
                REPORTE GENERAL EN PDF
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DETAIL MODAL: COMPROBANTE DE CIERRE FISCAL */}
      {selectedCierre && (() => {
        const isOpen = selectedCierre.status === 'Abierta' || !selectedCierre.fechaCierre;
        const shiftSales = getShiftSalesForCierre(selectedCierre);

        // Precalculate live sales and breakdown if open
        const liveVentasTotalesUsd = shiftSales.reduce((acc, s) => {
          const isDev = s.factura_nro?.startsWith('DEV-');
          return acc + (isDev ? -(s.totalUSD || 0) : (s.totalUSD || 0));
        }, 0);
        const liveDescuentosUsd = shiftSales.reduce((acc, s) => acc + (s.descuento || 0), 0);

        let livePagosEfectivoUsd = 0;
        let livePagosEfectivoBsVes = 0;
        let livePagosPagoMovilVes = 0;
        let livePagosPuntoVes = 0;
        let livePagosBiopagoVes = 0;
        let livePagosTransferenciaVes = 0;
        let livePagosTarjetaUsd = 0;
        let livePagosZelleUsd = 0;
        let livePagosBinanceUsd = 0;
        let livePagosPayPalUsd = 0;
        let livePagosCreditoUsd = 0;
        let livePagosCasheaUsd = 0;

        shiftSales.forEach(s => {
          const isDev = s.factura_nro?.startsWith('DEV-');
          const mult = isDev ? -1 : 1;
          if (!s.pagos || s.pagos.length === 0) {
            livePagosEfectivoUsd += (s.totalUSD || 0) * mult;
          } else {
            s.pagos.forEach((p: any) => {
              const m = (p.metodo || '').toLowerCase().trim();
              const valUsd = parseFloat(p.montoUSD || p.monto || 0);
              const valVes = parseFloat(p.montoVES || 0);
              if (m === 'efectivo$' || m.includes('efectivo$') || m.includes('efectivousd') || m.includes('efectivo_usd') || m.includes('dolares') || (m.includes('efectivo') && !m.includes('bs'))) {
                livePagosEfectivoUsd += valUsd * mult;
              } else if (m === 'efectivobs' || m.includes('efectivobs') || m.includes('efectivo_ves') || m.includes('bolivares') || (m.includes('efectivo') && m.includes('bs'))) {
                livePagosEfectivoBsVes += (valVes || valUsd * (s.tasa_cambio || 1)) * mult;
              } else if (m.includes('pagomovil')) {
                livePagosPagoMovilVes += (valVes || valUsd * (s.tasa_cambio || 1)) * mult;
              } else if (m.includes('punto') || m.includes('tarjetabs') || m.includes('tarjeta')) {
                livePagosPuntoVes += (valVes || valUsd * (s.tasa_cambio || 1)) * mult;
              } else if (m.includes('biopago')) {
                livePagosBiopagoVes += (valVes || valUsd * (s.tasa_cambio || 1)) * mult;
              } else if (m.includes('transferencia')) {
                livePagosTransferenciaVes += (valVes || valUsd * (s.tasa_cambio || 1)) * mult;
              } else if (m.includes('zelle')) {
                livePagosZelleUsd += valUsd * mult;
              } else if (m.includes('binance')) {
                livePagosBinanceUsd += valUsd * mult;
              } else if (m.includes('paypal')) {
                livePagosPayPalUsd += valUsd * mult;
              } else if (m.includes('credito')) {
                livePagosCreditoUsd += valUsd * mult;
              } else if (m.includes('cashea')) {
                livePagosCasheaUsd += valUsd * mult;
              }
            });
          }
        });

        const aperturaUsd = selectedCierre.aperturaUsd ?? 0;
        const aperturaVes = selectedCierre.aperturaVes ?? 0;

        const ventasTotalesUsd = (isOpen && liveVentasTotalesUsd > 0) ? liveVentasTotalesUsd : (selectedCierre.ventasTotalesUsd ?? selectedCierre.ventaTotalUsd ?? 0);
        const ventaTotalUsd = ventasTotalesUsd;
        const descuentosUsd = (isOpen && liveDescuentosUsd > 0) ? liveDescuentosUsd : (selectedCierre.descuentosUsd ?? 0);
        const ventaBrutaUsd = ventasTotalesUsd + descuentosUsd;

        const liveNonCashUsd = livePagosTarjetaUsd + livePagosZelleUsd + livePagosBinanceUsd + livePagosPayPalUsd + livePagosCreditoUsd + livePagosCasheaUsd + (livePagosPagoMovilVes + livePagosPuntoVes + livePagosBiopagoVes + livePagosTransferenciaVes) / (tasaDia > 0 ? tasaDia : 1);
        if (livePagosEfectivoUsd === 0 && liveVentasTotalesUsd > 0 && liveNonCashUsd === 0 && livePagosEfectivoBsVes === 0) {
          livePagosEfectivoUsd = liveVentasTotalesUsd;
        }

        const ventasEfectivoUsd = (selectedCierre.ventasEfectivoUsd && selectedCierre.ventasEfectivoUsd > 0)
          ? selectedCierre.ventasEfectivoUsd
          : (livePagosEfectivoUsd > 0 ? livePagosEfectivoUsd : 0);
        const pagosEfectivoUsd = (selectedCierre.pagosEfectivoUsd && selectedCierre.pagosEfectivoUsd > 0)
          ? selectedCierre.pagosEfectivoUsd
          : ventasEfectivoUsd;
        const pagosEfectivoBsVes = ((selectedCierre as any).pagosEfectivoBsVes && (selectedCierre as any).pagosEfectivoBsVes > 0)
          ? (selectedCierre as any).pagosEfectivoBsVes
          : ((selectedCierre.ventasEfectivoVes && selectedCierre.ventasEfectivoVes > 0)
              ? selectedCierre.ventasEfectivoVes
              : (livePagosEfectivoBsVes > 0 ? livePagosEfectivoBsVes : 0));
        const pagosPagoMovilVes = ((selectedCierre as any).pagosPagoMovilVes && (selectedCierre as any).pagosPagoMovilVes > 0)
          ? (selectedCierre as any).pagosPagoMovilVes
          : (livePagosPagoMovilVes > 0 ? livePagosPagoMovilVes : 0);
        const pagosBiopagoVes = ((selectedCierre as any).pagosBiopagoVes && (selectedCierre as any).pagosBiopagoVes > 0)
          ? (selectedCierre as any).pagosBiopagoVes
          : (livePagosBiopagoVes > 0 ? livePagosBiopagoVes : 0);
        const pagosPuntoVes = ((selectedCierre as any).pagosPuntoVes && (selectedCierre as any).pagosPuntoVes > 0)
          ? (selectedCierre as any).pagosPuntoVes
          : (livePagosPuntoVes > 0 ? livePagosPuntoVes : 0);
        const pagosTransferenciaVes = ((selectedCierre as any).pagosTransferenciaVes && (selectedCierre as any).pagosTransferenciaVes > 0)
          ? (selectedCierre as any).pagosTransferenciaVes
          : (livePagosTransferenciaVes > 0 ? livePagosTransferenciaVes : 0);
        const pagosTarjetaUsd = (selectedCierre.pagosTarjetaUsd && selectedCierre.pagosTarjetaUsd > 0)
          ? selectedCierre.pagosTarjetaUsd
          : (livePagosTarjetaUsd > 0 ? livePagosTarjetaUsd : 0);
        const pagosBinanceUsd = (selectedCierre.pagosBinanceUsd && selectedCierre.pagosBinanceUsd > 0)
          ? selectedCierre.pagosBinanceUsd
          : (livePagosBinanceUsd > 0 ? livePagosBinanceUsd : 0);
        const pagosPayPalUsd = (selectedCierre.pagosPayPalUsd && selectedCierre.pagosPayPalUsd > 0)
          ? selectedCierre.pagosPayPalUsd
          : (livePagosPayPalUsd > 0 ? livePagosPayPalUsd : 0);
        const pagosCreditoUsd = (selectedCierre.pagosCreditoUsd && selectedCierre.pagosCreditoUsd > 0)
          ? selectedCierre.pagosCreditoUsd
          : (livePagosCreditoUsd > 0 ? livePagosCreditoUsd : 0);
        const pagosCasheaUsd = ((selectedCierre as any).pagosCasheaUsd && (selectedCierre as any).pagosCasheaUsd > 0)
          ? (selectedCierre as any).pagosCasheaUsd
          : (livePagosCasheaUsd > 0 ? livePagosCasheaUsd : 0);

        const abonoClientesUsd = selectedCierre.abonoClientesUsd ?? (selectedCierre as any).abonosUsd ?? 0;
        const abonoClientesVes = selectedCierre.abonoClientesVes ?? (selectedCierre as any).abonosVes ?? 0;
        const abonosEfectivoUsd = selectedCierre.abonosEfectivoUsd ?? 0;
        const abonosEfectivoBsVes = selectedCierre.abonosEfectivoBsVes ?? 0;
        const abonosBiopagoVes = selectedCierre.abonosBiopagoVes ?? 0;
        const abonosPagoMovilVes = selectedCierre.abonosPagoMovilVes ?? 0;
        const abonosPuntoVes = selectedCierre.abonosPuntoVes ?? 0;
        const abonosZelleUsd = selectedCierre.abonosZelleUsd ?? 0;
        const abonosBinanceUsd = selectedCierre.abonosBinanceUsd ?? 0;
        const abonosPayPalUsd = selectedCierre.abonosPayPalUsd ?? 0;
        const entradaEfectivoUsd = selectedCierre.entradaEfectivoUsd ?? 0;
        const entradaEfectivoVes = selectedCierre.entradaEfectivoVes ?? 0;
        const salidaEfectivoUsd = selectedCierre.salidaEfectivoUsd ?? 0;
        const salidaEfectivoVes = selectedCierre.salidaEfectivoVes ?? 0;
        const devolucionEfectivoUsd = selectedCierre.devolucionEfectivoUsd ?? 0;
        const devolucionEfectivoVes = selectedCierre.devolucionEfectivoVes ?? 0;
        const devolucionVentasUsd = selectedCierre.devolucionVentasUsd ?? 0;
        const devolucionVentasVes = selectedCierre.devolucionVentasVes ?? 0;

        const calcExpectedUsd = Math.max(0, aperturaUsd + ventasEfectivoUsd + abonosEfectivoUsd + entradaEfectivoUsd - salidaEfectivoUsd - devolucionEfectivoUsd);
        const calcExpectedVes = Math.max(0, aperturaVes + pagosEfectivoBsVes + abonoClientesVes + entradaEfectivoVes - salidaEfectivoVes - devolucionEfectivoVes);

        const dineroEnCajaExpected = isOpen
          ? calcExpectedUsd
          : ((selectedCierre.dineroEnCajaExpected && selectedCierre.dineroEnCajaExpected > 0)
              ? selectedCierre.dineroEnCajaExpected
              : (((selectedCierre as any).expectedUsd && (selectedCierre as any).expectedUsd > 0)
                  ? (selectedCierre as any).expectedUsd
                  : calcExpectedUsd));

        let expectedVes = isOpen
          ? calcExpectedVes
          : ((selectedCierre.expectedVes && selectedCierre.expectedVes > 0)
              ? selectedCierre.expectedVes
              : (((selectedCierre as any).monto_cierre_esperado_ves && (selectedCierre as any).monto_cierre_esperado_ves > 0)
                  ? (selectedCierre as any).monto_cierre_esperado_ves
                  : calcExpectedVes));

        const realUsd = isOpen 
          ? null 
          : ((selectedCierre.realUsd === 0 && (!selectedCierre.dineroEnCajaExpected || selectedCierre.dineroEnCajaExpected === 0))
              ? dineroEnCajaExpected
              : (selectedCierre.realUsd ?? 0));
        const realVes = isOpen 
          ? null 
          : ((selectedCierre.realVes === 0 && (!selectedCierre.expectedVes || selectedCierre.expectedVes === 0))
              ? expectedVes
              : (selectedCierre.realVes ?? 0));
        const diffUsd = isOpen ? 0 : ((realUsd ?? 0) - dineroEnCajaExpected);

        const rawCosto = selectedCierre.costoTotalUsd;
        let costoTotalUsd = typeof rawCosto === 'number' && rawCosto > 0 ? rawCosto : 0;

        if (!costoTotalUsd && shiftSales && shiftSales.length > 0) {
          costoTotalUsd = shiftSales.reduce((acc, sale) => {
            const isDev = sale.factura_nro?.startsWith('DEV-');
            const mult = isDev ? -1 : 1;
            return acc + (sale.items || []).reduce((itemAcc: number, item: any) => {
              const itemCost = item.product?.precio_costo_usd ?? (item as any).precio_costo_usd ?? (item as any).costo_usd ?? 0;
              const qty = typeof item.qty === 'number' ? item.qty : (parseFloat(String(item.qty)) || 0);
              return itemAcc + (itemCost * qty * mult);
            }, 0);
          }, 0);
        }

        const vueltosUsd = selectedCierre.vueltosEntregadosUsd ?? (selectedCierre as any).vueltosUsd ?? (selectedCierre as any).vueltosEntregadosUSD ?? (selectedCierre as any).vueltoUSD ?? 0;
        const vueltosVes = selectedCierre.vueltosEntregadosVes ?? (selectedCierre as any).vueltosVes ?? (selectedCierre as any).vueltosEntregadosVES ?? (selectedCierre as any).vueltoVES ?? 0;

        const safeNum = (val: any) => {
          const n = typeof val === 'number' ? val : parseFloat(String(val || 0));
          return isNaN(n) ? 0 : n;
        };

        const isItemExempt = (i: any) => {
          if (i.product?.exento_impuesto === true || (i.product?.porcentaje_impuesto !== undefined && i.product?.porcentaje_impuesto === 0)) return true;
          if (i.exento_impuesto === true || (i.porcentaje_impuesto !== undefined && i.porcentaje_impuesto === 0)) return true;
          const desc = (i.product?.description || i.product?.descripcion || (i as any)?.descripcion || (i as any)?.description || '').toLowerCase();
          if (desc.includes('harina pan') || desc.includes('harina p.a.n.')) return true;
          return false;
        };

        const calculateSaleNetWithoutIVA = (sale: any) => {
          const isDev = sale.factura_nro?.startsWith('DEV-');
          const items = sale.items || [];
          let netVal = 0;
          if (!items.length) {
            const total = Math.abs(safeNum(sale.totalUSD));
            const iva = Math.abs(safeNum(sale.iva));
            netVal = Math.max(0, total - iva);
          } else {
            const discount = safeNum(sale.descuento);
            const rawTotalSale = items.reduce((acc: number, i: any) => {
              const qty = safeNum(i.qty ?? (i as any).cantidad);
              const price = safeNum(i.priceUSD ?? (i as any).precio_unitario_usd) || (qty > 0 ? Math.abs(safeNum(i.totalUSD ?? (i as any).total_fila_usd)) / qty : 0);
              return acc + (price * qty);
            }, 0);

            const discountFactor = rawTotalSale > 0 ? (1 - (discount / rawTotalSale)) : 1;

            let grossTaxable = 0;
            let grossExempt = 0;

            items.forEach((i: any) => {
              const qty = safeNum(i.qty ?? (i as any).cantidad);
              const price = safeNum(i.priceUSD ?? (i as any).precio_unitario_usd) || (qty > 0 ? Math.abs(safeNum(i.totalUSD ?? (i as any).total_fila_usd)) / qty : 0);
              const itemSale = price * qty;
              if (isItemExempt(i)) {
                grossExempt += itemSale;
              } else {
                grossTaxable += itemSale;
              }
            });

            const netTaxable = grossTaxable * discountFactor;
            const netExempt = grossExempt * discountFactor;
            const baseImponible = netTaxable > 0 ? (netTaxable / 1.16) : 0;
            netVal = baseImponible + netExempt;
          }

          return isDev ? -Math.abs(netVal) : netVal;
        };

        let subtotalNetoUsd = selectedCierre.subtotalNetoUsd ?? (selectedCierre as any).subtotalUsd ?? 0;
        if (!subtotalNetoUsd && shiftSales && shiftSales.length > 0) {
          subtotalNetoUsd = shiftSales.reduce((acc, sale) => {
            return acc + calculateSaleNetWithoutIVA(sale);
          }, 0);
        }
        if (!subtotalNetoUsd) subtotalNetoUsd = Math.max(0, ventaTotalUsd / 1.16);

        return (
          <div className="fixed inset-0 bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 z-50 font-sans text-slate-800 animate-fade-in print:p-0">
            <div className="bg-white border border-slate-300 rounded-2xl overflow-hidden w-full max-w-4xl shadow-2xl flex flex-col max-h-[92vh]">
              
              {/* Sticky Top Header Bar */}
              <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between flex-shrink-0 shadow-md">
                <div className="flex items-center gap-2">
                  <span className={`w-2.5 h-2.5 rounded-full ${isOpen ? 'bg-emerald-400 animate-ping' : 'bg-emerald-400 animate-pulse'}`}></span>
                  <h3 className="text-sm font-black uppercase tracking-wider font-sans">
                    {isOpen ? 'Previsualización de Turno en Vivo (Caja Abierta)' : 'Comprobante de Cierre de Caja'}
                  </h3>
                  {isOpen && (
                    <span className="ml-2 bg-emerald-700 text-emerald-100 text-[10px] font-extrabold px-2 py-0.5 rounded font-mono">
                      EN CURSO
                    </span>
                  )}
                </div>
                <button 
                  onClick={() => setSelectedCierre(null)} 
                  className="text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer"
                >
                  ✕ Cerrar [ESC]
                </button>
              </div>

              {isOpen && (
                <div className="bg-emerald-50 border-b border-emerald-200 px-5 py-2.5 flex items-center justify-between text-xs text-emerald-900 font-semibold shadow-xs">
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-emerald-600 animate-pulse"></span>
                    <span>Mostrando previsualización en tiempo real de ventas y gaveta acumuladas para este turno abierto.</span>
                  </div>
                  <span className="bg-emerald-200 text-emerald-800 px-2 py-0.5 rounded text-[9.5px] font-bold uppercase font-mono">
                    {shiftSales.length} {shiftSales.length === 1 ? 'Transacción' : 'Transacciones'}
                  </span>
                </div>
              )}

              {/* Scrollable Receipt Body (Clean PNG Capture target) */}
              <div id="cierre-comprobante-card" className="p-5 sm:p-6 overflow-y-auto flex-1 bg-slate-50 space-y-5 scrollbar-thin">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5 text-[13px] text-slate-700 leading-relaxed">
                
                {/* Left Column: Cash Drawer */}
                <div className="bg-white border border-slate-200 p-5 rounded-lg space-y-3 shadow-sm select-text">
                  <div>
                    <span className="text-slate-550 font-sans block text-[11px] font-bold uppercase">Usuario Cajero</span>
                    <strong className="text-slate-850 text-sm block uppercase truncate">
                      {selectedCierre.usuario}
                    </strong>
                  </div>

                  <div className="space-y-2 border-t border-slate-100 pt-2 font-mono">
                    <div className="flex justify-between">
                      <span>Apertura de Caja :</span>
                      <span className="font-bold text-slate-800">$ {aperturaUsd.toFixed(2)} / Bs {aperturaVes.toFixed(2)}</span>
                    </div>
                    
                    <div className="flex justify-between">
                      <span>Ventas en Efectivo :</span>
                      <span className="font-bold text-slate-800">$ {ventasEfectivoUsd.toFixed(2)}</span>
                    </div>

                    {((abonosEfectivoUsd ?? 0) > 0 || !hideZeroLines) && (
                      <div className="flex justify-between font-bold text-emerald-700">
                        <span>Abono Clientes (Efectivo $) :</span>
                        <span>$ {abonosEfectivoUsd.toFixed(2)}</span>
                      </div>
                    )}

                    {((abonosEfectivoBsVes ?? 0) > 0 || !hideZeroLines) && (
                      <div className="flex justify-between font-bold text-emerald-700">
                        <span>Abono Clientes (Efectivo Bs) :</span>
                        <span>Bs {abonosEfectivoBsVes.toFixed(2)}</span>
                      </div>
                    )}

                    {((abonosBiopagoVes ?? 0) > 0 || !hideZeroLines) && (
                      <div className="flex justify-between font-bold text-sky-700">
                        <span>Abono Clientes (Biopago) :</span>
                        <span>Bs {abonosBiopagoVes.toFixed(2)}</span>
                      </div>
                    )}

                    {((abonosPuntoVes ?? 0) > 0 || !hideZeroLines) && (
                      <div className="flex justify-between font-bold text-indigo-700">
                        <span>Abono Clientes (Punto / Tarjeta) :</span>
                        <span>Bs {abonosPuntoVes.toFixed(2)}</span>
                      </div>
                    )}

                    {((abonosPagoMovilVes ?? 0) > 0 || !hideZeroLines) && (
                      <div className="flex justify-between font-bold text-blue-700">
                        <span>Abono Clientes (Pago Móvil) :</span>
                        <span>Bs {abonosPagoMovilVes.toFixed(2)}</span>
                      </div>
                    )}

                    {((abonosZelleUsd ?? 0) > 0 || !hideZeroLines) && (
                      <div className="flex justify-between font-bold text-purple-700">
                        <span>Abono Clientes (Zelle $) :</span>
                        <span>$ {abonosZelleUsd.toFixed(2)}</span>
                      </div>
                    )}

                    {((abonosBinanceUsd ?? 0) > 0 || !hideZeroLines) && (
                      <div className="flex justify-between font-bold text-amber-700">
                        <span>Abono Clientes (Binance $) :</span>
                        <span>$ {abonosBinanceUsd.toFixed(2)}</span>
                      </div>
                    )}

                    {((abonosPayPalUsd ?? 0) > 0 || !hideZeroLines) && (
                      <div className="flex justify-between font-bold text-sky-600">
                        <span>Abono Clientes (PayPal $) :</span>
                        <span>$ {abonosPayPalUsd.toFixed(2)}</span>
                      </div>
                    )}

                    {(abonoClientesUsd === 0 && !hideZeroLines) && (
                      <div className="flex justify-between">
                        <span>Abono de Clientes :</span>
                        <span className="font-bold text-slate-800">$ 0.00</span>
                      </div>
                    )}

                    {(entradaEfectivoUsd > 0 || !hideZeroLines) && (
                      <div className="flex justify-between">
                        <span>Entrada Efectivo ($) :</span>
                        <span className="font-bold text-slate-800">$ {entradaEfectivoUsd.toFixed(2)}</span>
                      </div>
                    )}

                    {(entradaEfectivoVes > 0 || !hideZeroLines) && (
                      <div className="flex justify-between">
                        <span>Entrada Efectivo (Bs) :</span>
                        <span className="font-bold text-slate-800">Bs {entradaEfectivoVes.toFixed(2)}</span>
                      </div>
                    )}

                    {((selectedCierre.cambioDivisasUsd ?? 0) > 0 || !hideZeroLines) && (
                      <div className="flex justify-between text-emerald-700 font-bold">
                        <span>Divisas Compradas ($) :</span>
                        <span>+ $ {(selectedCierre.cambioDivisasUsd ?? 0).toFixed(2)}</span>
                      </div>
                    )}

                    {((selectedCierre.cambioDivisasEur ?? 0) > 0 || !hideZeroLines) && (
                      <div className="flex justify-between text-indigo-700 font-bold">
                        <span>Divisas Compradas (€) :</span>
                        <span>+ € {(selectedCierre.cambioDivisasEur ?? 0).toFixed(2)}</span>
                      </div>
                    )}

                    {(salidaEfectivoUsd > 0 || !hideZeroLines) && (
                      <div className="flex justify-between text-red-555 font-bold">
                        <span>Salida Efectivo ($) :</span>
                        <span>- $ {salidaEfectivoUsd.toFixed(2)}</span>
                      </div>
                    )}

                    {(salidaEfectivoVes > 0 || !hideZeroLines) && (
                      <div className="flex justify-between text-red-555 font-bold">
                        <span>Salida Efectivo (Bs) :</span>
                        <span>- Bs {salidaEfectivoVes.toFixed(2)}</span>
                      </div>
                    )}

                    {(devolucionEfectivoUsd > 0 || !hideZeroLines) && (
                      <div className="flex justify-between text-red-555 font-bold">
                        <span>Devolución Efectivo ($) :</span>
                        <span>- $ {devolucionEfectivoUsd.toFixed(2)}</span>
                      </div>
                    )}

                    {(devolucionEfectivoVes > 0 || !hideZeroLines) && (
                      <div className="flex justify-between text-red-555 font-bold">
                        <span>Devolución Efectivo (Bs) :</span>
                        <span>- Bs {devolucionEfectivoVes.toFixed(2)}</span>
                      </div>
                    )}

                    {(vueltosUsd > 0 || !hideZeroLines) && (
                      <div className="flex justify-between text-amber-700 font-bold">
                        <span>Vuelto Entregado ($) :</span>
                        <span>- $ {vueltosUsd.toFixed(2)}</span>
                      </div>
                    )}

                    {(vueltosVes > 0 || !hideZeroLines) && (
                      <div className="flex justify-between text-amber-700 font-bold">
                        <span>Vuelto Entregado (Bs) :</span>
                        <span>- Bs {vueltosVes.toFixed(2)}</span>
                      </div>
                    )}
                  </div>

                  <div className="border-t border-slate-300 pt-2.5 space-y-0.5">
                    <div className="flex justify-between text-sm font-black text-slate-900 items-baseline">
                      <span className="font-sans uppercase text-[11px] font-extrabold text-slate-600">Dinero en Caja :</span>
                      <span className="text-xl text-winter-blueBtn font-mono font-black">
                        $ {dineroEnCajaExpected.toFixed(2)}
                      </span>
                    </div>
                    <div className="text-[8.5px] text-slate-450 italic mt-0.5 leading-tight font-medium uppercase tracking-tighter text-right font-mono">
                      {formatNumberToWordsUSD(dineroEnCajaExpected)}
                    </div>
                  </div>
                </div>

                {/* Right Column: Performance */}
                <div className="bg-white border border-slate-200 p-5 rounded-lg space-y-3 shadow-sm select-text flex flex-col justify-between">
                  <div className="space-y-3">
                    <div className="space-y-2 font-mono">
                      <div className="flex justify-between">
                        <span>Ventas Totales :</span>
                        <span className="font-bold text-slate-800">$ {ventasTotalesUsd.toFixed(2)}</span>
                      </div>
                      {(descuentosUsd > 0 || !hideZeroLines) && (
                        <div className="flex justify-between">
                          <span>Descuentos :</span>
                          <span className="font-bold text-slate-800">$ {descuentosUsd.toFixed(2)}</span>
                        </div>
                      )}
                      <div className="flex justify-between font-bold text-slate-900 border-b border-dashed border-slate-200 pb-1.5">
                        <span className="font-sans text-[11px] font-bold text-slate-500 uppercase">Venta Bruta :</span>
                        <span>$ {ventaBrutaUsd.toFixed(2)}</span>
                      </div>
                    </div>

                    <div className="space-y-1.5 pt-1 font-mono text-[12px]">
                      {(pagosEfectivoUsd > 0 || !hideZeroLines) && (
                        <div className="flex justify-between">
                          <span>Efectivo ($) :</span>
                          <span className="font-bold text-slate-800">$ {pagosEfectivoUsd.toFixed(2)}</span>
                        </div>
                      )}
                      
                      {(pagosEfectivoBsVes > 0 || !hideZeroLines) && (
                        <div className="flex justify-between">
                          <span>Efectivo (Bs) :</span>
                          <span className="font-bold text-slate-800">Bs {pagosEfectivoBsVes.toFixed(2)}</span>
                        </div>
                      )}

                      {(pagosPagoMovilVes > 0 || !hideZeroLines) && (
                        <div className="flex justify-between">
                          <span>Pago Móvil (Bs) :</span>
                          <span className="font-bold text-slate-800">Bs {pagosPagoMovilVes.toFixed(2)}</span>
                        </div>
                      )}

                      {(pagosPuntoVes > 0 || !hideZeroLines) && (
                        <div className="flex justify-between">
                          <span>Punto / Tarjetas (Bs) :</span>
                          <span className="font-bold text-slate-800">Bs {pagosPuntoVes.toFixed(2)}</span>
                        </div>
                      )}

                      {(pagosBiopagoVes > 0 || !hideZeroLines) && (
                        <div className="flex justify-between">
                          <span>Biopago (Bs) :</span>
                          <span className="font-bold text-slate-800">Bs {pagosBiopagoVes.toFixed(2)}</span>
                        </div>
                      )}

                      {(pagosTransferenciaVes > 0 || !hideZeroLines) && (
                        <div className="flex justify-between">
                          <span>Transferencia (Bs) :</span>
                          <span className="font-bold text-slate-800">Bs {pagosTransferenciaVes.toFixed(2)}</span>
                        </div>
                      )}

                      {(pagosTarjetaUsd > 0 || !hideZeroLines) && (
                        <div className="flex justify-between">
                          <span>Tarjeta ($ USD) :</span>
                          <span className="font-bold text-slate-800">$ {pagosTarjetaUsd.toFixed(2)}</span>
                        </div>
                      )}

                      {(pagosBinanceUsd > 0 || !hideZeroLines) && (
                        <div className="flex justify-between text-amber-700">
                          <span>Binance ($) :</span>
                          <span className="font-bold">$ {pagosBinanceUsd.toFixed(2)}</span>
                        </div>
                      )}

                      {(pagosPayPalUsd > 0 || !hideZeroLines) && (
                        <div className="flex justify-between text-indigo-700">
                          <span>PayPal ($) :</span>
                          <span className="font-bold">$ {pagosPayPalUsd.toFixed(2)}</span>
                        </div>
                      )}

                      {(pagosCreditoUsd > 0 || !hideZeroLines) && (
                        <div className="flex justify-between text-slate-700">
                          <span>A Crédito ($) :</span>
                          <span className="font-bold text-slate-800">$ {pagosCreditoUsd.toFixed(2)}</span>
                        </div>
                      )}

                      {(pagosCasheaUsd > 0 || !hideZeroLines) && (
                        <div className="flex justify-between text-amber-700">
                          <span>Cashea Financiado ($) :</span>
                          <span className="font-bold text-amber-700">$ {pagosCasheaUsd.toFixed(2)}</span>
                        </div>
                      )}

                      {(devolucionVentasUsd > 0 || !hideZeroLines) && (
                        <div className="flex justify-between text-red-550 font-bold">
                          <span>Devolución Ventas ($) :</span>
                          <span>- $ {devolucionVentasUsd.toFixed(2)}</span>
                        </div>
                      )}

                      {(devolucionVentasVes > 0 || !hideZeroLines) && (
                        <div className="flex justify-between text-red-550 font-bold">
                          <span>Devolución Ventas (Bs) :</span>
                          <span>- Bs {devolucionVentasVes.toFixed(2)}</span>
                        </div>
                      )}
                    </div>

                    <div className="border-t border-slate-300 pt-2 font-bold font-sans">
                      <div className="flex justify-between text-sm font-black text-slate-900 border-b border-dashed border-slate-200 pb-1.5 items-baseline">
                        <span className="uppercase text-[11px] font-extrabold text-slate-600">Venta Total :</span>
                        <span className="text-xl text-winter-blueBtn font-mono font-black">$ {ventaTotalUsd.toFixed(2)}</span>
                      </div>
                      <div className="text-[8.5px] text-slate-450 italic mt-0.5 leading-tight font-medium uppercase tracking-tighter text-right mb-2 font-mono">
                        {formatNumberToWordsUSD(ventaTotalUsd)}
                      </div>
                    </div>

                    {/* PROFITABILITY BREAKDOWN */}
                    {(() => {
                      const comisionVes = selectedCierre.ventaEfectivoComisionVes ?? (selectedCierre as any).venta_efectivo_comision_ves ?? 0;
                      const comisionUsd = selectedCierre.ventaEfectivoComisionUsd ?? (selectedCierre as any).venta_efectivo_comision_usd ?? (tasaDia > 0 ? comisionVes / tasaDia : 0);
                      const utilidadNetaSinIVA = (subtotalNetoUsd ?? 0) - (costoTotalUsd ?? 0) + comisionUsd;
                      const margenTotalConIVA = (ventaTotalUsd ?? 0) - (costoTotalUsd ?? 0) + comisionUsd;
                      
                      return (
                        <div className="pt-2.5 font-sans space-y-2 text-[11.5px] text-slate-700 bg-emerald-50/50 p-3 rounded border border-emerald-100 mt-2 select-text">
                          <div className="font-bold text-[10px] text-emerald-855 uppercase border-b border-emerald-200/60 pb-1 flex justify-between items-center">
                            <span>RENTABILIDAD Y UTILIDADES DEL CIERRE</span>
                            <span className="text-[9px] text-slate-500 font-normal font-sans">(Fiscal / Caja)</span>
                          </div>
                          <div className="flex justify-between font-mono">
                            <span>Venta Total Facturada (con IVA):</span>
                            <span className="font-bold text-slate-800">$ {(ventaTotalUsd ?? 0).toFixed(2)}</span>
                          </div>
                          <div className="flex justify-between font-mono">
                            <span>Ventas Netas (sin IVA):</span>
                            <span className="font-bold text-slate-700">$ {(subtotalNetoUsd ?? 0).toFixed(2)}</span>
                          </div>
                          <div className="flex justify-between font-mono">
                            <span>Costo Total de Mercancía:</span>
                            <span className="font-bold text-red-600">- $ {(costoTotalUsd ?? 0).toFixed(2)}</span>
                          </div>
                          {comisionVes > 0 && (
                            <div className="flex justify-between font-mono text-emerald-900 font-extrabold bg-emerald-100/70 p-1.5 rounded border border-emerald-300">
                              <span>+ Comisiones Venta Efectivo:</span>
                              <span>+ Bs {comisionVes.toFixed(2)} (+${comisionUsd.toFixed(2)})</span>
                            </div>
                          )}
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-emerald-200">
                            <div className="bg-emerald-100/80 p-2 rounded-lg border border-emerald-300">
                              <span className="block text-[9.5px] font-bold text-emerald-900 uppercase">Utilidad Neta (Sin IVA / Fiscal):</span>
                              <span className="text-base font-black text-emerald-800 font-mono">$ {utilidadNetaSinIVA.toFixed(2)}</span>
                              <span className="block text-[8px] text-emerald-700 font-sans mt-0.5">Reservando el IVA para SENIAT</span>
                            </div>
                            <div className="bg-teal-100/80 p-2 rounded-lg border border-teal-300">
                              <span className="block text-[9.5px] font-bold text-teal-900 uppercase">Margen Caja (Con IVA / Socios):</span>
                              <span className="text-base font-black text-teal-800 font-mono">$ {margenTotalConIVA.toFixed(2)}</span>
                              <span className="block text-[8px] text-teal-700 font-sans mt-0.5">Total recaudado menos costo</span>
                            </div>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                </div>

              </div>

              {/* Reconciliation Comparison Footer */}
              <div className="bg-white border-t border-slate-200 p-5 space-y-4 font-sans text-sm">
                <div className="font-extrabold text-center text-slate-800 border-b border-slate-100 pb-2 uppercase text-sm tracking-wider">
                  DISCREPANCIAS EN ARQUEO FÍSICO
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                  {(() => {
                    const boxBgClass = diffUsd < -0.01 
                      ? 'bg-rose-50 border-rose-200 ring-2 ring-rose-500/10' 
                      : diffUsd > 0.01 
                        ? 'bg-emerald-50/70 border-emerald-200' 
                        : 'bg-slate-50 border-slate-200';
                    return (
                      <div className={`p-4 ${boxBgClass} border rounded-lg text-sm font-mono select-text space-y-1 transition-all`}>
                        <div className="text-slate-600 font-sans text-[12px] mb-1.5 font-bold uppercase tracking-wide">Dólares USD:</div>
                        <div className="flex justify-between"><span>Gaveta Esperado:</span> <span>${dineroEnCajaExpected.toFixed(2)}</span></div>
                        <div className="flex justify-between">
                          <span>Recibido Real:</span> 
                          {isOpen ? (
                            <span className="text-amber-700 font-sans font-bold text-[11px] bg-amber-100/80 px-2 py-0.5 rounded">
                              En Curso (Arqueo al cierre)
                            </span>
                          ) : (
                            <span className="text-emerald-700 font-bold">${(realUsd ?? 0).toFixed(2)}</span>
                          )}
                        </div>
                        <div className="flex justify-between border-t border-dashed border-slate-300 pt-1.5 font-bold text-slate-800">
                          <span>Diferencia:</span>
                          {isOpen ? (
                            <span className="text-slate-400 font-sans text-xs font-normal">Pendiente de cierre</span>
                          ) : (
                            <span className={diffUsd >= 0 ? 'text-emerald-600' : 'text-rose-600 font-black'}>
                              ${diffUsd.toFixed(2)}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })()}

                  {(() => {
                    const expectedEur = selectedCierre.cambioDivisasEur || 0;
                    const realEurVal = selectedCierre.realEur !== undefined ? selectedCierre.realEur : expectedEur;
                    const diffEur = selectedCierre.diffEur !== undefined ? selectedCierre.diffEur : (realEurVal - expectedEur);
                    if (expectedEur <= 0 && realEurVal <= 0) return null;

                    const boxBgClass = diffEur < -0.01 
                      ? 'bg-rose-50 border-rose-200 ring-2 ring-rose-500/10' 
                      : diffEur > 0.01 
                        ? 'bg-emerald-50/70 border-emerald-200' 
                        : 'bg-slate-50 border-slate-200';
                    return (
                      <div className={`p-4 ${boxBgClass} border rounded-lg text-sm font-mono select-text space-y-1 transition-all`}>
                        <div className="text-indigo-700 font-sans text-[12px] mb-1.5 font-bold uppercase tracking-wide">Euros EUR:</div>
                        <div className="flex justify-between"><span>Gaveta Esperado:</span> <span>€{expectedEur.toFixed(2)}</span></div>
                        <div className="flex justify-between"><span>Recibido Real:</span> <span className="text-indigo-800 font-bold">€{realEurVal.toFixed(2)}</span></div>
                        <div className="flex justify-between border-t border-dashed border-slate-300 pt-1.5 font-bold text-slate-800">
                          <span>Diferencia:</span>
                          <span className={diffEur >= 0 ? 'text-emerald-600' : 'text-rose-600 font-black'}>
                            € {diffEur.toFixed(2)}
                          </span>
                        </div>
                      </div>
                    );
                  })()}

                  {(() => {
                    const diffVes = isOpen ? 0 : ((realVes ?? 0) - expectedVes);
                    const boxBgClass = diffVes < -0.01 
                      ? 'bg-rose-50 border-rose-200 ring-2 ring-rose-500/10' 
                      : diffVes > 0.01 
                        ? 'bg-emerald-50/70 border-emerald-200' 
                        : 'bg-slate-50 border-slate-200';
                    return (
                      <div className={`p-4 ${boxBgClass} border rounded-lg text-sm font-mono select-text space-y-1 transition-all`}>
                        <div className="text-slate-600 font-sans text-[12px] mb-1.5 font-bold uppercase tracking-wide">Bolívares BS:</div>
                        <div className="flex justify-between"><span>Gaveta Esperado:</span> <span>Bs {expectedVes.toFixed(2)}</span></div>
                        <div className="flex justify-between">
                          <span>Recibido Real:</span> 
                          {isOpen ? (
                            <span className="text-amber-700 font-sans font-bold text-[11px] bg-amber-100/80 px-2 py-0.5 rounded">
                              En Curso (Arqueo al cierre)
                            </span>
                          ) : (
                            <span className="text-purple-755 font-bold">Bs {(realVes ?? 0).toFixed(2)}</span>
                          )}
                        </div>
                        <div className="flex justify-between border-t border-dashed border-slate-300 pt-1.5 font-bold text-slate-800">
                          <span>Diferencia:</span>
                          {isOpen ? (
                            <span className="text-slate-400 font-sans text-xs font-normal">Pendiente de cierre</span>
                          ) : (
                            <span className={diffVes >= 0 ? 'text-emerald-600' : 'text-rose-600 font-black'}>
                              Bs {diffVes.toFixed(2)}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>
            </div>

              {/* Fixed Bottom Action Bar (Outside PNG Capture Card) */}
              <div className="bg-white border-t border-slate-200 px-5 py-3.5 flex flex-col sm:flex-row items-center justify-between gap-3 flex-shrink-0 shadow-lg">
                <label className="flex items-center gap-2 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 text-xs cursor-pointer select-none hover:bg-emerald-100/70 transition-all font-sans font-bold text-emerald-950 w-full sm:w-auto">
                  <input
                    type="checkbox"
                    checked={hideZeroLines}
                    onChange={(e) => setHideZeroLines(e.target.checked)}
                    className="w-4 h-4 text-emerald-600 rounded border-slate-300 focus:ring-emerald-500"
                  />
                  <span>Solo con data (Ocultar ceros)</span>
                </label>

                <div className="flex items-center gap-3 w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={() => {
                      if (!selectedCierre) return;
                      const shiftSales = getShiftSalesForCierre(selectedCierre);
                      const enriched = {
                        ...selectedCierre,
                        ventasEfectivoUsd,
                        pagosEfectivoUsd,
                        pagosEfectivoBsVes,
                        pagosPuntoVes,
                        pagosPagoMovilVes,
                        pagosBiopagoVes,
                        pagosTransferenciaVes,
                        pagosTarjetaUsd,
                        pagosBinanceUsd,
                        pagosPayPalUsd,
                        pagosCreditoUsd,
                        pagosCasheaUsd,
                        ventasTotalesUsd,
                        ventaTotalUsd,
                        ventaBrutaUsd,
                        descuentosUsd,
                        dineroEnCajaExpected,
                        expectedUsd: dineroEnCajaExpected,
                        expectedVes,
                        realUsd,
                        realVes,
                      };
                      printCierreTicketReport(enriched, shiftSales, companyConfig, currentUser, hideZeroLines);
                    }}
                    className="w-full sm:w-auto bg-slate-900 hover:bg-black active:scale-[0.98] text-white font-black py-2.5 px-4 rounded-xl font-sans text-xs uppercase tracking-wider transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer"
                    title="Imprimir comprobante físico de cierre en ticketera térmica (58mm/80mm) o impresora normal"
                  >
                    <Printer className="w-4 h-4 text-amber-400" />
                    <span>IMPRIMIR TICKET</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleResendWhatsAppCierre(selectedCierre)}
                    className="w-full sm:w-auto flex-1 bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white font-black py-2.5 px-5 rounded-xl font-sans text-xs uppercase tracking-wider transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>REENVIAR POR WHATSAPP</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSelectedCierre(null)}
                    className="w-full sm:w-auto bg-slate-800 hover:bg-slate-900 active:scale-[0.98] text-white font-black py-2.5 px-5 rounded-xl font-sans text-xs uppercase tracking-wider transition-all shadow-sm cursor-pointer"
                  >
                    <span>Cerrar</span>
                  </button>
                </div>
              </div>

            </div>
          </div>
        );
      })()}

      {/* SALE DETAIL MODAL */}
      {selectedSale && (() => {
        const isDev = selectedSale.factura_nro.startsWith('DEV-');
        
        // Extract numeric suffix (e.g., "FAC-000001" -> "000001")
        const saleNumSuffix = selectedSale.factura_nro.replace(/^[A-Z]+-?/, '');

        // Find return transactions affecting this invoice
        const relatedDevs = !isDev ? sales.filter(s => {
          if (!s.factura_nro.startsWith('DEV-')) return false;
          const devNumSuffix = s.factura_nro.replace(/^[A-Z]+-?/, '');
          
          return (
            (s as any).factura_afectada === selectedSale.factura_nro ||
            s.factura_nro === `DEV-${saleNumSuffix}` ||
            s.factura_nro === `DEV-${selectedSale.factura_nro}` ||
            s.factura_nro.includes(selectedSale.factura_nro) ||
            devNumSuffix === saleNumSuffix
          );
        }) : [];

        // Map returned quantities per product key (barcode and description)
        const returnedQtyMap: { [key: string]: number } = {};
        relatedDevs.forEach(devSale => {
          (devSale.items ?? []).forEach(devItem => {
            const barcodeKey = (devItem.product?.barcode || '').trim().toUpperCase();
            const descKey = (devItem.product?.description || '').trim().toUpperCase();
            if (barcodeKey) {
              returnedQtyMap[barcodeKey] = (returnedQtyMap[barcodeKey] || 0) + devItem.qty;
            }
            if (descKey) {
              returnedQtyMap[descKey] = (returnedQtyMap[descKey] || 0) + devItem.qty;
            }
          });
        });

        const safeNum = (v: any) => {
          if (v === null || v === undefined) return 0;
          if (typeof v === 'number') return isNaN(v) ? 0 : v;
          if (typeof v === 'string') {
            const p = parseFloat(v);
            return isNaN(p) ? 0 : p;
          }
          return 0;
        };

        let totalNetCost = 0;
        let totalNetSale = 0;
        let hasReturnsOnThisSale = relatedDevs.length > 0;

        const isItemExempt = (i: any) => {
          if (i.product?.exento_impuesto === true || (i.product?.porcentaje_impuesto !== undefined && i.product?.porcentaje_impuesto === 0)) return true;
          if (i.exento_impuesto === true || (i.porcentaje_impuesto !== undefined && i.porcentaje_impuesto === 0)) return true;
          const desc = (i.product?.description || i.product?.descripcion || (i as any)?.descripcion || (i as any)?.description || '').toLowerCase();
          if (desc.includes('harina pan') || desc.includes('harina p.a.n.')) return true;
          return false;
        };

        const itemsWithProfit = (selectedSale.items ?? []).map(item => {
          const itemCost = safeNum(item.product?.precio_costo_usd ?? (item as any)?.precio_costo_usd ?? (item as any)?.costo_usd ?? 0);
          const rawQty = safeNum(item.qty ?? (item as any)?.cantidad ?? 0);
          const rawTotalUsd = safeNum(item.totalUSD ?? (item as any)?.total_fila_usd ?? 0);
          const unitPrice = safeNum(item.priceUSD ?? (item as any)?.precio_unitario_usd ?? 0) || (rawQty > 0 ? (rawTotalUsd / rawQty) : 0);
          
          const itemBarcode = (item.product?.barcode || (item as any)?.barcode || '').trim().toUpperCase();
          const itemDesc = (item.product?.description || (item as any)?.description || '').trim().toUpperCase();

          const returnedByBarcode = itemBarcode ? (returnedQtyMap[itemBarcode] || 0) : 0;
          const returnedByDesc = itemDesc ? (returnedQtyMap[itemDesc] || 0) : 0;

          const returnedQty = !isDev ? Math.min(rawQty, Math.max(returnedByBarcode, returnedByDesc, (item as any)?.returnedQty || 0)) : 0;
          const remainingQty = Math.max(0, rawQty - returnedQty);

          if (returnedQty > 0) {
            hasReturnsOnThisSale = true;
          }

          const activeQty = isDev ? rawQty : remainingQty;
          const activeItemCost = itemCost * activeQty;
          const activeItemSale = unitPrice * activeQty;
          
          const isExempt = isItemExempt(item);
          const activeItemSaleSinIVA = isExempt ? activeItemSale : (activeItemSale / 1.16);
          const activeItemProfit = activeItemSaleSinIVA - activeItemCost;

          if (!isDev) {
            totalNetCost += activeItemCost;
            totalNetSale += activeItemSale;
          } else {
            totalNetCost += itemCost * rawQty;
            totalNetSale += rawTotalUsd || (unitPrice * rawQty);
          }

          return {
            ...item,
            product: {
              ...(item.product || {}),
              description: item.product?.description || (item as any)?.descripcion || (item as any)?.description || 'Producto',
              barcode: item.product?.barcode || (item as any)?.barcode || '',
              exento_impuesto: isExempt,
              porcentaje_impuesto: isExempt ? 0 : 16
            },
            cost: itemCost,
            unitPrice,
            qty: rawQty,
            returnedQty,
            remainingQty,
            activeItemCost,
            activeItemSale,
            activeItemSaleSinIVA,
            activeItemProfit,
            isFullyReturned: !isDev && returnedQty > 0 && remainingQty === 0,
            isPartiallyReturned: !isDev && returnedQty > 0 && remainingQty > 0
          };
        });

        const totalSaleItems = itemsWithProfit.filter(i => !i.isFullyReturned);
        const grossTaxable = totalSaleItems.reduce((acc, i) => {
          return acc + (isItemExempt(i) ? 0 : i.activeItemSale);
        }, 0);
        const grossExempt = totalSaleItems.reduce((acc, i) => {
          return acc + (isItemExempt(i) ? i.activeItemSale : 0);
        }, 0);

        const subtotal = safeNum(isDev ? (selectedSale.subtotal ?? 0) : (hasReturnsOnThisSale ? totalNetSale : (selectedSale.subtotal ?? selectedSale.totalUSD ?? 0)));
        const descuento = safeNum(selectedSale.descuento);
        const totalUSD = safeNum(isDev ? (selectedSale.totalUSD ?? 0) : (hasReturnsOnThisSale ? totalNetSale : (selectedSale.totalUSD ?? 0)));

        const discountFactor = totalNetSale > 0 ? (1 - (descuento / totalNetSale)) : 1;
        const netTaxable = grossTaxable * discountFactor;
        const netExempt = grossExempt * discountFactor;

        const baseImponible = netTaxable > 0 ? netTaxable / 1.16 : 0;
        const ivaCalculado = netTaxable > 0 ? (netTaxable - baseImponible) : 0;
        const iva = grossTaxable > 0 ? ivaCalculado : 0;

        const netProfitReal = (baseImponible + netExempt) - totalNetCost;

        const formatItemQty = (qty: number, isBulk?: boolean) => {
          const safe = safeNum(qty);
          if (isBulk || (safe % 1 !== 0)) {
            return safe.toFixed(3);
          }
          return Math.round(safe).toString();
        };

        const currentIndex = finalFilteredSales.findIndex(s => s.factura_nro === selectedSale.factura_nro);
        const totalSalesCount = finalFilteredSales.length;

        return (
          <div className="fixed inset-0 bg-slate-900/10 flex items-center justify-center p-4 z-[100] font-mono text-slate-800 animate-fade-in">
            <div 
              style={{ transform: `translate(${dragPos.x}px, ${dragPos.y}px)` }}
              className="bg-white border border-slate-300 rounded-xl overflow-hidden w-full max-w-4xl shadow-2xl flex flex-col transition-none"
            >
              
              {/* Header Title Bar */}
              <div 
                onMouseDown={handleHeaderMouseDown}
                className={`${isDev ? 'bg-rose-900' : 'bg-winter-header'} text-white px-5 py-3 flex items-center justify-between cursor-move select-none`}
              >
                <h3 className="text-sm font-extrabold flex items-center gap-1.5 font-sans pointer-events-none">
                  <span className="text-white/40 mr-1 select-none font-sans text-xs">⋮⋮</span>
                  <ShoppingCart className="w-4 h-4 text-winter-blueBtn pointer-events-none" />
                  {isDev ? 'DETALLE DE DEVOLUCIÓN' : 'DETALLE DE FACTURA / VENTA'}
                  {currentIndex !== -1 && (
                    <span className="ml-2.5 px-2 py-0.5 bg-slate-800/40 border border-white/5 rounded text-[10.5px] text-white/95 font-sans font-extrabold">
                      {currentIndex + 1} de {totalSalesCount}
                    </span>
                  )}
                </h3>
                
                <div className="flex items-center gap-4">
                  {currentIndex !== -1 && (
                    <div className="flex items-center gap-2 bg-slate-800/40 px-3 py-1 rounded border border-white/10 text-xs font-bold font-sans">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          if (currentIndex > 0) {
                            setSelectedSale(finalFilteredSales[currentIndex - 1]);
                          }
                        }}
                        disabled={currentIndex === 0}
                        className="hover:text-winter-blueBtn transition-colors disabled:opacity-30 disabled:hover:text-white cursor-pointer disabled:cursor-not-allowed flex items-center gap-1"
                      >
                        ⬅️ Anterior
                      </button>
                      <span className="text-white/30 font-normal">|</span>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          if (currentIndex < totalSalesCount - 1) {
                            setSelectedSale(finalFilteredSales[currentIndex + 1]);
                          }
                        }}
                        disabled={currentIndex === totalSalesCount - 1}
                        className="hover:text-winter-blueBtn transition-colors disabled:opacity-30 disabled:hover:text-white cursor-pointer disabled:cursor-not-allowed flex items-center gap-1"
                      >
                        Siguiente ➡️
                      </button>
                    </div>
                  )}
                  
                  <button 
                    onClick={() => setSelectedSale(null)} 
                    className="text-white opacity-70 hover:opacity-100 text-xs font-sans"
                  >
                    ✕ Cerrar [ESC]
                  </button>
                </div>
              </div>

              <div className="p-6 text-[10px] text-slate-700 leading-relaxed max-h-[75vh] overflow-y-auto bg-slate-50 space-y-4">
                
                {/* Meta details row */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 bg-white border border-slate-200 p-4 rounded-lg shadow-sm font-sans">
                  <div>
                    <span className="text-slate-450 block text-[9px] uppercase">{isDev ? 'Devolución Nro' : 'Factura Nro'}</span>
                    <strong className="text-slate-800 text-xs block font-mono font-extrabold">{selectedSale.factura_nro}</strong>
                  </div>
                  <div>
                    <span className="text-slate-450 block text-[9px] uppercase">Fecha y Hora</span>
                    <span className="font-bold text-slate-700 text-xs block font-mono">{selectedSale.fecha}</span>
                  </div>
                  <div>
                    <span className="text-slate-450 block text-[9px] uppercase">Cliente</span>
                    <strong className="text-slate-800 text-xs block font-mono truncate">{selectedSale.client?.nombre || 'PÚBLICO GENERAL'}</strong>
                  </div>
                  <div>
                    <span className="text-slate-450 block text-[9px] uppercase">Operador / Cajero</span>
                    <strong className="text-slate-800 text-xs block font-mono uppercase truncate">{selectedSale.usuario}</strong>
                  </div>
                </div>

                {hasReturnsOnThisSale && !isDev && (
                  <div className="bg-rose-50 border border-rose-200 text-rose-800 p-3 rounded-lg text-xs font-sans font-bold flex items-center gap-2 shadow-2xs">
                    <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>⚠️ Esta factura ha sido afectada por devoluciones. Los ítems devueltos están señalados y los montos netos y utilidad se han recalculado sobre los productos conservados.</span>
                  </div>
                )}

                {/* Items table */}
                <div className="bg-white border border-slate-200 rounded-lg overflow-hidden shadow-sm">
                  <table className="w-full text-[11px] text-left">
                    <thead className="bg-slate-100 text-slate-600 font-extrabold border-b border-slate-200 font-sans text-[10px] uppercase">
                      <tr>
                        <th className="px-4 py-2.5">Producto</th>
                        <th className="px-4 py-2.5 text-center">Cant</th>
                        <th className="px-4 py-2.5 text-right">Unit Venta</th>
                        <th className="px-4 py-2.5 text-right">Unit Costo</th>
                        <th className="px-4 py-2.5 text-right">Total Venta (CON IVA)</th>
                        {!isDev && <th className="px-4 py-2.5 text-right text-emerald-700">Utilidad Neta (SIN IVA)</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-150 font-mono">
                      {itemsWithProfit.map((item, idx) => (
                        <tr key={idx} className={item.isFullyReturned ? 'bg-rose-50/40 text-slate-400' : 'hover:bg-slate-50'}>
                          <td className="px-4 py-2.5 font-sans">
                            <span className={`font-bold block text-[12px] ${item.isFullyReturned ? 'line-through text-slate-400' : 'text-slate-800'}`}>
                              {item.product?.description}
                              {isItemExempt(item) ? (
                                <span className="ml-1.5 bg-emerald-50 text-emerald-700 border border-emerald-300 px-1.5 py-0.2 rounded text-[10px] font-black font-mono inline-block shadow-2xs" title="Producto Exento de IVA (0%)">
                                  (E)
                                </span>
                              ) : (
                                <span className="ml-1.5 bg-blue-50 text-blue-700 border border-blue-300 px-1.5 py-0.2 rounded text-[10px] font-black font-mono inline-block shadow-2xs" title="Producto Gravable con IVA (16%)">
                                  (G)
                                </span>
                              )}
                            </span>
                            <span className="text-[9px] text-slate-400 block font-mono">{item.product?.barcode}</span>
                            {item.product?.es_combo && (
                              <div className="mt-1 flex flex-wrap items-center gap-1 text-[9.5px] font-sans">
                                <span className="bg-purple-100 text-purple-900 border border-purple-250 font-bold px-1.5 py-0.5 rounded flex items-center gap-1 shadow-2xs">
                                  <span>🎁</span> Incluye:
                                </span>
                                {getComboItemsForSaleItem(item).length > 0 ? (
                                  getComboItemsForSaleItem(item).map((comp: any, cIdx: number) => {
                                    const totalCompQty = (comp.cantidad || 1) * Math.abs(item.qty);
                                    return (
                                      <span
                                        key={cIdx}
                                        className="bg-purple-50/90 text-purple-950 border border-purple-200 px-1.5 py-0.5 rounded font-medium shadow-2xs"
                                        title={`${comp.descripcion} (${comp.cantidad}x por combo)`}
                                      >
                                        <strong className="text-purple-800 font-extrabold">{totalCompQty}x</strong> {comp.descripcion}
                                      </span>
                                    );
                                  })
                                ) : (
                                  <span className="text-purple-700 italic text-[9px]">
                                    {item.product?.receta_resumen || 'Receta de componentes'}
                                  </span>
                                )}
                              </div>
                            )}
                            {item.isFullyReturned && (
                              <span className="inline-block bg-rose-100 text-rose-700 text-[8.5px] font-bold px-1.5 py-0.5 rounded mt-0.5">
                                Devuelto Totalmente
                              </span>
                            )}
                            {item.isPartiallyReturned && (
                              <span className="inline-block bg-amber-100 text-amber-800 text-[8.5px] font-bold px-1.5 py-0.5 rounded mt-0.5">
                                {formatItemQty(item.returnedQty, item.product?.a_granel)} de {formatItemQty(item.qty, item.product?.a_granel)} Devuelto(s)
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-center font-bold">
                            {item.isPartiallyReturned ? (
                              <span>
                                <span className="line-through text-slate-400 font-normal mr-1">{formatItemQty(item.qty, item.product?.a_granel)}</span>
                                <span className="text-slate-900 font-extrabold">{formatItemQty(item.remainingQty, item.product?.a_granel)}</span>
                              </span>
                            ) : (
                              formatItemQty(item.qty, item.product?.a_granel)
                            )}
                          </td>

                          {/* UNIT PRICE */}
                          <td className={`px-4 py-2.5 text-right ${item.isFullyReturned ? 'line-through text-slate-400' : 'text-slate-600'}`}>
                            ${item.unitPrice.toFixed(2)}
                          </td>

                          {/* UNIT COST */}
                          <td className={`px-4 py-2.5 text-right ${item.isFullyReturned ? 'line-through text-slate-400' : 'text-slate-500'}`}>
                            ${item.cost.toFixed(2)}
                          </td>

                          {/* TOTAL VENTA NETA */}
                          <td className={`px-4 py-2.5 text-right font-bold ${
                            item.isFullyReturned ? 'line-through text-slate-400 font-normal' : isDev ? 'text-rose-600' : 'text-slate-900'
                          }`}>
                            {item.isFullyReturned ? '$0.00' : `${isDev ? '-' : ''}$${Math.abs(item.activeItemSale).toFixed(2)}`}
                          </td>

                          {/* PROFIT */}
                          {!isDev && (
                            <td className={`px-4 py-2.5 text-right font-bold ${
                              item.isFullyReturned ? 'line-through text-slate-400 font-normal' : item.activeItemProfit >= 0 ? 'text-emerald-600' : 'text-red-500'
                            }`}>
                              {item.isFullyReturned ? '$0.00' : `$${item.activeItemProfit.toFixed(2)}`}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Totals & Net Profit Breakdown Card */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  
                  {/* Totals & Payments */}
                  <div className={`bg-white border border-slate-200 p-4 rounded-lg space-y-3 shadow-sm ${isDev ? 'md:col-span-2' : ''}`}>
                    <div className="font-bold text-[9.5px] text-slate-600 uppercase border-b border-slate-100 pb-1.5 font-sans flex justify-between items-center">
                      <span>{isDev ? 'Montos y Reembolso' : 'Resumen Financiero y Métodos de Cobro'}</span>
                      {hasReturnsOnThisSale && <span className="text-rose-600 font-extrabold">(Recalculado por Devolución)</span>}
                    </div>

                    <div className="space-y-1.5 text-[11px] text-slate-700 font-mono">
                      {grossTaxable > 0 && (
                        <div className="flex justify-between text-slate-700">
                          <span className="font-sans font-medium">Base Imponible (Gravable 16%):</span>
                          <span className="font-bold">$ {baseImponible.toFixed(2)}</span>
                        </div>
                      )}
                      {netExempt > 0 && (
                        <div className="flex justify-between text-emerald-800">
                          <span className="font-sans font-medium">Monto Exento (0% IVA):</span>
                          <span className="font-bold">$ {netExempt.toFixed(2)}</span>
                        </div>
                      )}
                      {iva > 0 && (
                        <div className="flex justify-between text-amber-800">
                          <span className="font-sans font-medium">Impuesto IVA (16% SENIAT):</span>
                          <span className="font-bold text-amber-700">+ $ {iva.toFixed(2)}</span>
                        </div>
                      )}
                      {descuento > 0 && (
                        <div className="flex justify-between text-red-600">
                          <span className="font-sans font-medium">Descuentos Aplicados:</span>
                          <span className="font-bold text-red-600">- $ {descuento.toFixed(2)}</span>
                        </div>
                      )}
                      <div className="flex justify-between font-black text-slate-900 border-t border-dashed border-slate-200 pt-2 font-sans text-[13px] items-baseline">
                        <span>{isDev ? 'TOTAL REEMBOLSADO (USD):' : 'TOTAL FACTURADO (CON IVA):'}</span>
                        <span className={`${isDev ? 'text-rose-600' : 'text-winter-blueBtn'} font-mono font-black text-[15px]`}>
                          {isDev ? '-' : ''}$ {Math.abs(totalUSD).toFixed(2)}
                        </span>
                      </div>
                    </div>

                    {/* DETALLE DE MÉTODOS DE PAGO UTILIZADOS */}
                    {selectedSale.pagos && selectedSale.pagos.length > 0 && (
                      <div className="border-t border-slate-200 pt-2.5 space-y-2">
                        <div className="text-[10px] font-extrabold text-slate-600 uppercase font-sans tracking-wide flex justify-between items-center">
                          <span>Forma de Pago Recibida:</span>
                          <span className="text-[9px] text-slate-400 font-normal font-mono">({selectedSale.pagos.length} método(s))</span>
                        </div>

                        <div className="space-y-1.5 font-mono text-[11px] bg-slate-50/80 p-2.5 rounded-lg border border-slate-200/80">
                          {selectedSale.pagos.map((p, pIdx) => {
                            let icon = '💵';
                            let badgeColor = 'bg-emerald-100 text-emerald-800 border-emerald-300';
                            let labelStr: string = String(p.metodo);
                            let amountText = `$${p.monto.toFixed(2)}`;

                            const bankName = (p as any).banco || (p as any).bancoEmisor || '';
                            const refNum = (p as any).referencia || (p as any).reference || '';

                            if (p.metodo === 'Efectivo$') {
                              icon = '💵';
                              badgeColor = 'bg-emerald-50 text-emerald-800 border-emerald-300';
                              labelStr = 'Efectivo ($ USD)';
                              amountText = `$ ${p.monto.toFixed(2)}`;
                            } else if (p.metodo === 'EfectivoBs') {
                              icon = '💵';
                              badgeColor = 'bg-sky-50 text-sky-800 border-sky-300';
                              labelStr = 'Efectivo (Bs VES)';
                              amountText = `Bs ${(p.montoVES || p.monto).toFixed(2)}`;
                            } else if (p.metodo === 'TarjetaBs') {
                              icon = '💳';
                              badgeColor = 'bg-blue-50 text-blue-800 border-blue-300';
                              labelStr = 'Tarjeta Débito (Bs)';
                              amountText = `Bs ${(p.montoVES || p.monto).toFixed(2)}`;
                            } else if (p.metodo === 'PagoMovil') {
                              icon = '📱';
                              badgeColor = 'bg-purple-50 text-purple-800 border-purple-300';
                              labelStr = 'Pago Móvil (Bs)';
                              amountText = `Bs ${(p.montoVES || p.monto).toFixed(2)}`;
                            } else if (p.metodo === 'Biopago') {
                              icon = '📲';
                              badgeColor = 'bg-teal-50 text-teal-800 border-teal-300';
                              labelStr = 'Biopago (Bs)';
                              amountText = `Bs ${(p.montoVES || p.monto).toFixed(2)}`;
                            } else if (p.metodo === 'Tarjeta$') {
                              icon = '💳';
                              badgeColor = 'bg-indigo-50 text-indigo-800 border-indigo-300';
                              labelStr = 'Tarjeta ($ USD)';
                              amountText = `$ ${p.monto.toFixed(2)}`;
                            } else if (p.metodo === 'Binance') {
                              icon = '🟡';
                              badgeColor = 'bg-amber-50 text-amber-900 border-amber-300';
                              labelStr = 'Binance ($ USDT)';
                              amountText = `$ ${p.monto.toFixed(2)}`;
                            } else if (p.metodo === 'PayPal') {
                              icon = '🅿️';
                              badgeColor = 'bg-blue-50 text-blue-900 border-blue-300';
                              labelStr = 'PayPal ($ USD)';
                              amountText = `$ ${p.monto.toFixed(2)}`;
                            } else if (p.metodo === 'CreditoCliente') {
                              icon = '🤝';
                              badgeColor = 'bg-orange-50 text-orange-800 border-orange-300';
                              labelStr = 'Crédito Cliente ($)';
                              amountText = `$ ${p.monto.toFixed(2)}`;
                            }

                            return (
                              <div key={pIdx} className="flex justify-between items-center py-0.5">
                                <div className="flex items-center gap-1.5 font-sans">
                                  <span className="text-xs">{icon}</span>
                                  <span className="font-bold text-slate-700 text-[11px]">{labelStr}</span>
                                  {bankName && <span className="text-[9px] text-slate-500 bg-slate-200/80 px-1 py-0.2 rounded font-mono uppercase">{bankName}</span>}
                                  {refNum && <span className="text-[9px] text-slate-500 font-mono">Ref: #{refNum}</span>}
                                </div>
                                <span className={`px-2 py-0.5 rounded border text-[11px] font-bold font-mono ${badgeColor}`}>
                                  {amountText}
                                </span>
                              </div>
                            );
                          })}

                          {/* DETALLE DE VUELTO ENTREGADO */}
                          {(() => {
                            const vUSD = selectedSale.vueltoUSD ?? (selectedSale as any).vuelto_usd ?? 0;
                            const vVES = selectedSale.vueltoVES ?? (selectedSale as any).vuelto_ves ?? 0;
                            const hasVuelto = vUSD > 0 || vVES > 0;

                            if (hasVuelto) {
                              return (
                                <div className="border-t border-dashed border-purple-200 pt-2 mt-2 bg-purple-50/50 p-2 rounded text-purple-900 space-y-0.5 font-sans">
                                  <div className="flex justify-between items-center text-[10px] font-extrabold text-purple-800">
                                    <span>💸 Vuelto Entregado al Cliente:</span>
                                    <span className="bg-purple-200 text-purple-900 px-1.5 py-0.2 rounded text-[9px] font-mono font-bold">
                                      {vUSD > 0 ? `$${vUSD.toFixed(2)} USD ` : ''}
                                      {vVES > 0 ? `Bs ${vVES.toFixed(2)} VES` : ''}
                                    </span>
                                  </div>
                                </div>
                              );
                            } else {
                              return (
                                <div className="border-t border-dashed border-slate-200 pt-1.5 mt-1.5 flex justify-between items-center text-[9.5px] text-slate-400 font-sans">
                                  <span>Vuelto Entregado:</span>
                                  <span className="font-mono font-medium text-slate-500">Sin vuelto (Pago Exacto)</span>
                                </div>
                              );
                            }
                          })()}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Profitability Panel */}
                  {!isDev && (
                    <div className="bg-emerald-50/50 border border-emerald-100 p-4 rounded-lg space-y-3 shadow-sm flex flex-col justify-between">
                      <div>
                        <div className="font-bold text-[9px] text-emerald-855 uppercase border-b border-emerald-250/60 pb-1 font-sans flex justify-between">
                          <span>Rentabilidad de la Venta</span>
                          {hasReturnsOnThisSale && <span className="text-emerald-700 font-extrabold">(Restantes)</span>}
                        </div>
                        <div className="space-y-1.5 pt-2 text-[11px] text-slate-700">
                          <div className="flex justify-between">
                            <span>Venta Total Facturada:</span>
                            <span className="font-bold text-slate-800">$ {subtotal.toFixed(2)}</span>
                          </div>
                          {grossTaxable > 0 && (
                            <>
                              <div className="flex justify-between text-slate-600 text-[10.5px]">
                                <span>Base Imponible (Venta Neta Gravable):</span>
                                <span className="font-mono font-bold">$ {baseImponible.toFixed(2)}</span>
                              </div>
                              <div className="flex justify-between text-slate-600 text-[10.5px]">
                                <span>Impuesto Retenido (IVA 16% SENIAT):</span>
                                <span className="font-mono font-bold text-amber-700">$ {iva.toFixed(2)}</span>
                              </div>
                            </>
                          )}
                          
                          <div className="flex justify-between items-center bg-emerald-50 border border-emerald-200/80 px-2.5 py-1.5 rounded text-emerald-900 font-extrabold font-sans text-[10.5px] my-1.5 shadow-2xs">
                            <span>Venta Neta Sin IVA (Exento + Base) :</span>
                            <span className="font-mono font-bold text-emerald-800">$ {(baseImponible + netExempt).toFixed(2)}</span>
                          </div>

                          <div className="flex justify-between border-t border-slate-200 pt-1">
                            <span>Costo Mercancía Vendida:</span>
                            <span className="font-bold text-red-600">- $ {totalNetCost.toFixed(2)}</span>
                          </div>
                        </div>
                      </div>

                      <div className="border-t border-emerald-300 pt-2 font-bold font-sans">
                        <div className="flex justify-between text-emerald-800 font-extrabold items-baseline">
                          <span className="uppercase text-[10px] font-black">UTILIDAD NETA REAL (SIN IVA):</span>
                          <span className="text-xl text-emerald-700 font-mono font-black">$ {netProfitReal.toFixed(2)}</span>
                        </div>
                        <p className="text-[8.5px] text-slate-500 font-sans mt-1 leading-tight">
                          * Calculada restando el Costo de Mercancía a la Venta Neta sin IVA (Base Imponible). El IVA ($ {iva.toFixed(2)}) es retención fiscal del SENIAT y no forma parte de la ganancia.
                        </p>
                      </div>
                    </div>
                  )}

                </div>

              </div>
            </div>
          </div>
        );
      })()}

      {/* EDIT CIERRE MODAL (ADMIN ONLY) */}
      {editingCierre && isAdmin && (() => {
        const handleSaveEditCierre = async (e: React.FormEvent) => {
          e.preventDefault();
          const newAperturaUsd = parseFloat(editAperturaUsd) || 0;
          const newAperturaVes = parseFloat(editAperturaVes) || 0;
          const newRealUsd = parseFloat(editRealUsd) || 0;
          const newRealVes = parseFloat(editRealVes) || 0;
          const newEntradaUsd = parseFloat(editEntradaUsd) || 0;
          const newEntradaVes = parseFloat(editEntradaVes) || 0;
          const newSalidaUsd = parseFloat(editSalidaUsd) || 0;
          const newSalidaVes = parseFloat(editSalidaVes) || 0;

          const oldAperturaUsd = editingCierre.aperturaUsd ?? 0;
          const oldEntradaUsd = editingCierre.entradaEfectivoUsd ?? 0;
          const oldSalidaUsd = editingCierre.salidaEfectivoUsd ?? 0;
          
          const oldExpectedUsd = editingCierre.dineroEnCajaExpected ?? (editingCierre as any).expectedUsd ?? 0;
          const newExpectedUsd = oldExpectedUsd - oldAperturaUsd - oldEntradaUsd + oldSalidaUsd + newAperturaUsd + newEntradaUsd - newSalidaUsd;
          
          const oldAperturaVes = editingCierre.aperturaVes ?? 0;
          const oldEntradaVes = editingCierre.entradaEfectivoVes ?? 0;
          const oldSalidaVes = editingCierre.salidaEfectivoVes ?? 0;
          const oldExpectedVes = editingCierre.expectedVes ?? 0;
          const newExpectedVes = oldExpectedVes - oldAperturaVes - oldEntradaVes + oldSalidaVes + newAperturaVes + newEntradaVes - newSalidaVes;

          const updatedCierre = {
            ...editingCierre,
            aperturaUsd: newAperturaUsd,
            aperturaVes: newAperturaVes,
            realUsd: newRealUsd,
            realVes: newRealVes,
            entradaEfectivoUsd: newEntradaUsd,
            entradaEfectivoVes: newEntradaVes,
            salidaEfectivoUsd: newSalidaUsd,
            salidaEfectivoVes: newSalidaVes,
            dineroEnCajaExpected: newExpectedUsd,
            expectedUsd: newExpectedUsd,
            expectedVes: newExpectedVes
          };

          const success = await onUpdateCierre(editingCierre.id, updatedCierre);
          if (success) {
            showAlert('Cierre de caja corregido y guardado exitosamente por el administrador.', 'Cierre Actualizado', 'success');
            setEditingCierre(null);
          } else {
            showAlert('Ocurrió un error al guardar la actualización del cierre en el servidor.', 'Error al Guardar', 'error');
          }
        };

        return (
          <div className="fixed inset-0 bg-slate-955/80 backdrop-blur-sm flex items-center justify-center p-4 z-50 font-mono text-slate-800">
            <div className="bg-white border border-amber-300 rounded-xl overflow-hidden w-full max-w-md shadow-2xl flex flex-col">
              
              {/* Header Title Bar */}
              <div className="bg-amber-600 text-white px-5 py-3.5 flex items-center justify-between">
                <h3 className="text-sm font-extrabold flex items-center gap-1.5 font-sans uppercase">
                  <ShieldAlert className="w-4 h-4 text-white" />
                  CORREGIR REGISTRO DE CIERRE (ADMIN)
                </h3>
                <button 
                  onClick={() => setEditingCierre(null)} 
                  className="text-white opacity-70 hover:opacity-100 text-xs font-sans"
                >
                  ✕ Cancelar
                </button>
              </div>

              <form onSubmit={handleSaveEditCierre} className="p-6 space-y-4 max-h-[75vh] overflow-y-auto bg-slate-50 text-xs">
                <div className="bg-amber-50 border border-amber-200 text-amber-800 p-3 rounded text-[10px] leading-relaxed font-sans font-medium">
                  ⚠️ ADVERTENCIA: Esta herramienta administrativa permite sobrescribir los valores inmutables reportados originalmente para auditar discrepancias. Úsela con responsabilidad.
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-1 font-sans font-bold">APERTURA USD ($)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      value={editAperturaUsd}
                      onChange={(e) => setEditAperturaUsd(e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded p-2 text-xs font-bold font-mono text-slate-800 focus:outline-none focus:ring-1 focus:ring-amber-500"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-1 font-sans font-bold">APERTURA VES (Bs)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      value={editAperturaVes}
                      onChange={(e) => setEditAperturaVes(e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded p-2 text-xs font-bold font-mono text-slate-800 focus:outline-none focus:ring-1 focus:ring-amber-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-1 font-sans font-bold">EFECTIVO USD FISICO ($)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      value={editRealUsd}
                      onChange={(e) => setEditRealUsd(e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded p-2 text-xs font-bold font-mono text-emerald-600 focus:outline-none focus:ring-1 focus:ring-amber-500"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-1 font-sans font-bold">EFECTIVO VES FISICO (Bs)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      value={editRealVes}
                      onChange={(e) => setEditRealVes(e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded p-2 text-xs font-bold font-mono text-purple-700 focus:outline-none focus:ring-1 focus:ring-amber-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-1 font-sans font-bold">ENTRADAS EFECTIVO ($)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      value={editEntradaUsd}
                      onChange={(e) => setEditEntradaUsd(e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded p-2 text-xs font-bold font-mono text-slate-800 focus:outline-none focus:ring-1 focus:ring-amber-500"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-1 font-sans font-bold">SALIDAS EFECTIVO ($)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      value={editSalidaUsd}
                      onChange={(e) => setEditSalidaUsd(e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded p-2 text-xs font-bold font-mono text-red-600 focus:outline-none focus:ring-1 focus:ring-amber-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-1 font-sans font-bold">ENTRADAS EFECTIVO (Bs)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      value={editEntradaVes}
                      onChange={(e) => setEditEntradaVes(e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded p-2 text-xs font-bold font-mono text-slate-800 focus:outline-none focus:ring-1 focus:ring-amber-500"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-1 font-sans font-bold">SALIDAS EFECTIVO (Bs)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      value={editSalidaVes}
                      onChange={(e) => setEditSalidaVes(e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded p-2 text-xs font-bold font-mono text-red-600 focus:outline-none focus:ring-1 focus:ring-amber-500"
                    />
                  </div>
                </div>

                <div className="pt-2 flex gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingCierre(null)}
                    className="w-1/2 bg-slate-200 hover:bg-slate-300 text-slate-700 py-3 rounded-lg font-bold font-sans text-xs transition-all"
                  >
                    CANCELAR
                  </button>
                  <button
                    type="submit"
                    className="w-1/2 bg-amber-600 hover:bg-amber-700 text-white py-3 rounded-lg font-bold font-sans text-xs tracking-wider transition-all shadow"
                  >
                    GUARDAR CAMBIOS
                  </button>
                </div>
              </form>

            </div>
          </div>
        );
      })()}

      {/* ON-SCREEN CAPTURE MODAL FOR GUARANTEED 100% VISIBLE WHATSAPP PNG ATTACHMENTS */}
      {capturingCierre && (() => {
        const c = capturingCierre;
        const expectedUsd = c.dineroEnCajaExpected ?? (c as any).expectedUsd ?? 0;
        const expectedVes = c.expectedVes ?? 0;
        const realUsd = c.realUsd ?? 0;
        const realVes = c.realVes ?? 0;
        const diffUsd = realUsd - expectedUsd;
        const diffVes = realVes - expectedVes;
        return (
          <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center z-[99999] p-4">
            <div id="cierre-capture-card" className="bg-white border-2 border-slate-300 rounded-xl overflow-hidden w-full max-w-xl shadow-2xl space-y-4 text-slate-800 font-sans p-6 opacity-100 select-text">
              <div className="bg-winter-header text-white px-5 py-3 flex justify-between items-center rounded-t-lg -mx-6 -mt-6 mb-4">
                <div>
                  <h3 className="font-extrabold text-sm uppercase tracking-wide">Cierre y Conciliación de Caja</h3>
                  <p className="text-[10px] opacity-85 font-sans">Comprobante Digital POS</p>
                </div>
                <span className="text-xs font-mono font-bold">{c.fechaCierre || c.fecha || new Date().toLocaleDateString('es-VE')}</span>
              </div>

              <div className="grid grid-cols-2 gap-4 border-b border-slate-200 pb-3 text-xs">
                <div>
                  <span className="text-slate-500 block text-[10px] font-bold uppercase font-sans">Cajero</span>
                  <strong className="text-slate-900 text-sm uppercase font-mono">{c.usuario || 'N/A'}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px] font-bold uppercase font-sans">Terminal / Estación</span>
                  <strong className="text-slate-900 text-sm uppercase font-mono">{c.terminal || 'LOCAL'}</strong>
                </div>
              </div>

              <div className="space-y-2 font-mono text-xs border-b border-slate-200 pb-3">
                <div className="flex justify-between">
                  <span className="text-slate-600">Efectivo Esperado ($):</span>
                  <span className="font-bold text-slate-800">$ {expectedUsd.toFixed(2)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Efectivo Esperado (Bs):</span>
                  <span className="font-bold text-slate-800">Bs {expectedVes.toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-emerald-700 font-extrabold">
                  <span>Efectivo Físico Recibido ($):</span>
                  <span>$ {realUsd.toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-emerald-700 font-extrabold">
                  <span>Efectivo Físico Recibido (Bs):</span>
                  <span>Bs {realVes.toFixed(2)}</span>
                </div>
                <div className="flex justify-between border-t border-slate-200 pt-2 font-black text-sm">
                  <span>Diferencia Balance:</span>
                  <span className={diffUsd >= 0 ? 'text-emerald-700' : 'text-rose-600'}>
                    {diffUsd >= 0 ? '+' : ''}$ {diffUsd.toFixed(2)} / {diffVes >= 0 ? '+' : ''}Bs {diffVes.toFixed(2)}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs pt-1 font-sans">
                <div className="bg-slate-50 p-3 rounded-lg border border-slate-200">
                  <span className="text-slate-500 block text-[10px] uppercase font-bold">Ventas Totales</span>
                  <strong className="text-emerald-700 text-base font-extrabold font-mono">$ {(c.ventaTotalUsd ?? 0).toFixed(2)} USD</strong>
                </div>
                <div className="bg-slate-50 p-3 rounded-lg border border-slate-200">
                  <span className="text-slate-500 block text-[10px] uppercase font-bold">Descuentos</span>
                  <strong className="text-rose-600 text-base font-extrabold font-mono">$ {(c.descuentosUsd ?? 0).toFixed(2)} USD</strong>
                </div>
              </div>

              <div className="text-center text-[10px] text-slate-400 italic pt-2 border-t border-slate-200 font-mono">
                WinterPosAL Cloud System • Comprobante Digital de Auditoría
              </div>
            </div>
          </div>
        );
      })()}

      {/* DETALLES DE FACTURAS DE ESTE CIERRE DE CAJA */}
      {cierreInvoicesModal && (() => {
        const c = cierreInvoicesModal;
        const shiftInvoices = getShiftSalesForCierre(c);

        const q = cierreInvoiceSearch.toLowerCase().trim();
        const filteredInvoices = !q ? shiftInvoices : shiftInvoices.filter(s =>
          s.factura_nro?.toLowerCase().includes(q) ||
          s.client?.nombre?.toLowerCase().includes(q) ||
          s.client?.cedula_rif?.toLowerCase().includes(q) ||
          s.usuario?.toLowerCase().includes(q) ||
          (s.pagos || []).some(p => p.metodo?.toLowerCase().includes(q))
        );

        const totalNetoUSD = shiftInvoices.reduce((acc, s) => s.factura_nro.startsWith('DEV-') ? acc - Math.abs(s.totalUSD) : acc + s.totalUSD, 0);
        const totalNetoVES = shiftInvoices.reduce((acc, s) => s.factura_nro.startsWith('DEV-') ? acc - Math.abs(s.totalVES) : acc + s.totalVES, 0);

        const calculatedUtilidad = shiftInvoices.reduce((acc, s) => {
          const isDev = s.factura_nro?.startsWith('DEV-');
          const mult = isDev ? -1 : 1;
          const saleCost = (s.items || []).reduce((itemAcc, item) => {
            let unitCost = 0;
            if (typeof item.product?.precio_costo_usd === 'number' && item.product.precio_costo_usd > 0) unitCost = item.product.precio_costo_usd;
            else if (typeof (item as any).precio_costo_usd === 'number' && (item as any).precio_costo_usd > 0) unitCost = (item as any).precio_costo_usd;
            else if (typeof (item as any).costo_usd === 'number' && (item as any).costo_usd > 0) unitCost = (item as any).costo_usd;
            
            const qty = typeof item.qty === 'number' && !isNaN(item.qty) ? item.qty : (parseFloat(String(item.qty)) || 0);
            return itemAcc + (unitCost * qty);
          }, 0);
          const saleNet = (s.totalUSD || 0) * mult;
          return acc + (saleNet - (saleCost * mult));
        }, 0);

        const finalUtilidad = typeof c.utilidadUsd === 'number' && c.utilidadUsd !== 0 ? c.utilidadUsd : calculatedUtilidad;

        return (
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-3">
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-[96vw] max-w-[96vw] overflow-hidden flex flex-col max-h-[92vh]">
              
              {/* Modal Header */}
              <div className="bg-winter-header text-white px-6 py-4 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-white/10 rounded-xl">
                    <ShoppingCart className="w-5 h-5 text-white" />
                  </div>
                  <div>
                    <h3 className="text-base font-extrabold font-sans flex items-center gap-2">
                      Facturas y Transacciones del Cierre - {c.usuario}
                      {c.terminal && (
                        <span className="text-[10px] bg-white/20 text-white font-mono px-2 py-0.5 rounded-full font-normal">
                          {c.terminal}
                        </span>
                      )}
                    </h3>
                    <p className="text-xs opacity-80 font-mono">
                      Apertura: {c.fechaApertura || 'N/A'} | Cierre: {c.fechaCierre || c.fecha}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handlePrintSingleCierrePDF(c, shiftInvoices, totalNetoUSD, totalNetoVES, finalUtilidad)}
                    className="bg-red-600 hover:bg-red-700 text-white text-xs font-bold px-3 py-1.5 rounded-lg transition-all shadow-sm flex items-center gap-1.5 font-sans cursor-pointer"
                    title="Generar y abrir reporte PDF oficial de este Cierre con todas sus facturas"
                  >
                    <Printer className="w-3.5 h-3.5 text-white" />
                    <span>Reporte PDF Cierre</span>
                  </button>
                  <button
                    onClick={() => { setCierreInvoicesModal(null); setCierreInvoiceSearch(''); }}
                    className="text-white opacity-75 hover:opacity-100 text-xs font-sans bg-white/10 hover:bg-white/20 px-3 py-1.5 rounded-lg transition-all"
                  >
                    ✕ Cerrar [ESC]
                  </button>
                </div>
              </div>

              {/* Metrics & Search Bar */}
              <div className="bg-slate-50 border-b border-slate-200 p-4 space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                  <div className="bg-white border border-slate-200 p-3 rounded-xl shadow-2xs">
                    <span className="text-slate-400 block text-[10px] uppercase font-bold">Total Facturas</span>
                    <strong className="text-slate-800 text-lg font-mono font-black">{shiftInvoices.length}</strong>
                  </div>
                  <div className="bg-white border border-slate-200 p-3 rounded-xl shadow-2xs">
                    <span className="text-slate-400 block text-[10px] uppercase font-bold">Facturación Neta ($)</span>
                    <strong className="text-emerald-700 text-lg font-mono font-black">
                      ${totalNetoUSD.toFixed(2)}
                    </strong>
                  </div>
                  <div className="bg-white border border-slate-200 p-3 rounded-xl shadow-2xs">
                    <span className="text-slate-400 block text-[10px] uppercase font-bold">Facturación Neta (Bs)</span>
                    <strong className="text-indigo-700 text-lg font-mono font-black">
                      Bs {totalNetoVES.toFixed(2)}
                    </strong>
                  </div>
                  <div className="bg-white border border-slate-200 p-3 rounded-xl shadow-2xs">
                    <span className="text-slate-400 block text-[10px] uppercase font-bold">Utilidad del Cierre</span>
                    <strong className="text-emerald-600 text-lg font-mono font-black">
                      ${finalUtilidad.toFixed(2)}
                    </strong>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
                    <input
                      type="text"
                      placeholder="Buscar por N° factura, cliente, cédula, operador o método de pago..."
                      value={cierreInvoiceSearch}
                      onChange={(e) => setCierreInvoiceSearch(e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded-lg pl-9 pr-3 py-2 text-xs font-sans text-slate-800 placeholder-slate-400 focus:outline-none focus:border-winter-blueBtn shadow-2xs"
                    />
                  </div>
                  <button
                    onClick={() => handlePrintSingleCierrePDF(c, shiftInvoices, totalNetoUSD, totalNetoVES, finalUtilidad)}
                    className="bg-slate-800 hover:bg-slate-900 text-white font-bold px-4 py-2 rounded-lg text-xs transition-all shadow-sm flex items-center gap-1.5 font-sans whitespace-nowrap cursor-pointer"
                    title="Imprimir reporte PDF oficial de este Cierre con todas sus facturas"
                  >
                    <Printer className="w-3.5 h-3.5 text-white" />
                    <span>Reporte PDF</span>
                  </button>
                </div>
              </div>

              {/* Invoices List Table */}
              <div className="overflow-y-auto flex-1 p-4 bg-slate-100/50">
                {filteredInvoices.length === 0 ? (
                  <div className="p-8 text-center bg-white rounded-xl border border-dashed border-slate-200 text-slate-400 space-y-2">
                    <ShoppingCart className="w-8 h-8 mx-auto opacity-30" />
                    <p className="text-xs font-sans font-medium">No se encontraron facturas o transacciones registradas para este cierre.</p>
                  </div>
                ) : (
                  <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-100 text-slate-600 font-extrabold uppercase text-[10px] border-b border-slate-200">
                        <tr>
                          <th className="px-4 py-3">Fecha / Hora</th>
                          <th className="px-4 py-3">Factura N°</th>
                          <th className="px-4 py-3">Cliente</th>
                          <th className="px-4 py-3">Operador</th>
                          <th className="px-4 py-3 text-right">Total USD</th>
                          <th className="px-4 py-3 text-right">Total VES</th>
                          <th className="px-4 py-3">Métodos de Pago</th>
                          <th className="px-4 py-3 text-center">Gestiones</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-150 font-mono">
                        {filteredInvoices.map((sale) => {
                          const isDev = sale.factura_nro?.startsWith('DEV-');
                          return (
                            <tr key={sale.id} className={isDev ? 'bg-rose-50/50 hover:bg-rose-50' : 'hover:bg-slate-50'}>
                              <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap text-[11px]">
                                {sale.fecha}
                              </td>
                              <td className="px-4 py-2.5 font-bold">
                                <span className={`px-2 py-0.5 rounded text-[10.5px] font-mono font-bold ${
                                  isDev ? 'bg-rose-100 text-rose-800 border border-rose-200' : 'bg-blue-50 text-blue-800 border border-blue-200'
                                }`}>
                                  {sale.factura_nro}
                                </span>
                              </td>
                              <td className="px-4 py-2.5 font-sans font-medium text-slate-800 max-w-[160px] truncate">
                                {sale.client?.nombre || 'PÚBLICO GENERAL'}
                                {sale.client?.cedula_rif && (
                                  <span className="text-[10px] text-slate-400 block font-mono font-normal">
                                    {sale.client.cedula_rif}
                                  </span>
                                )}
                              </td>
                              <td className="px-4 py-2.5 font-sans uppercase text-slate-600 text-[11px]">
                                {sale.usuario}
                              </td>
                              <td className={`px-4 py-2.5 text-right font-bold ${isDev ? 'text-rose-600' : 'text-slate-900'}`}>
                                {isDev ? '-' : ''}$ {Math.abs(sale.totalUSD).toFixed(2)}
                              </td>
                              <td className={`px-4 py-2.5 text-right font-bold ${isDev ? 'text-rose-600' : 'text-slate-700'}`}>
                                {isDev ? '-' : ''}Bs {Math.abs(sale.totalVES).toFixed(2)}
                              </td>
                              <td className="px-4 py-2.5 font-sans">
                                <div className="flex flex-wrap gap-1">
                                  {(sale.pagos || []).map((p, pIdx) => (
                                    <span key={pIdx} className="text-[9.5px] bg-slate-100 border border-slate-200 text-slate-700 px-1.5 py-0.5 rounded font-mono">
                                      {p.metodo}: ${p.monto.toFixed(2)}
                                    </span>
                                  ))}
                                </div>
                              </td>
                              <td className="px-4 py-2.5 text-center">
                                <div className="flex items-center justify-center gap-1.5">
                                  <button
                                    onClick={() => setSelectedSale(sale)}
                                    title="Ver detalles e ítems de esta factura"
                                    className="bg-slate-100 hover:bg-slate-200 text-slate-700 p-1.5 rounded transition-all"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    onClick={() => onReprintTicket(sale)}
                                    title="Reimprimir ticket de factura"
                                    className="bg-indigo-50 hover:bg-indigo-100 text-indigo-700 p-1.5 rounded transition-all"
                                  >
                                    <Printer className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

            </div>
          </div>
        );
      })()}

      {/* HIDDEN CAPTURE CARD FOR OFFLINE / TABLE ROW CIERRE WHATSAPP RE-SENDS */}
      {capturingCierre && (() => {
        const c = capturingCierre;
        const aperturaUsd = c.aperturaUsd ?? 0;
        const aperturaVes = c.aperturaVes ?? 0;
        const ventasEfectivoUsd = c.ventasEfectivoUsd ?? 0;
        const ventasEfectivoVes = c.ventasEfectivoVes ?? 0;
        const dineroEnCajaExpected = c.dineroEnCajaExpected ?? (c as any).expectedUsd ?? 0;
        const expectedVes = c.expectedVes ?? 0;
        const realUsd = c.realUsd ?? 0;
        const realVes = c.realVes ?? 0;
        const diffUsd = realUsd - dineroEnCajaExpected;
        const diffVes = realVes - expectedVes;
        const ventasTotalesUsd = c.ventaTotalUsd ?? 0;
        const descuentosUsd = c.descuentosUsd ?? 0;
        const ventaBrutaUsd = c.ventaBrutaUsd ?? (ventasTotalesUsd + descuentosUsd);
        const utilidadTotalCierre = c.utilidadUsd ?? (ventasTotalesUsd - (c.costoTotalUsd ?? 0));

        return (
          <div id="cierre-capture-card" className="fixed -left-[9999px] top-0 w-[800px] bg-white p-5 border border-slate-200 pointer-events-none select-none font-sans text-slate-800">
            {/* Header */}
            <div className="bg-slate-900 text-white px-5 py-3 rounded-xl flex justify-between items-center mb-4">
              <div>
                <h3 className="text-base font-black uppercase tracking-wider">Comprobante de Cierre de Caja</h3>
                <span className="text-xs text-slate-300 font-mono">
                  Cajero: <strong>{c.usuario?.toUpperCase()}</strong> • Terminal: <strong>{c.terminal || 'CAJA_01'}</strong>
                </span>
              </div>
              <span className="text-xs font-mono font-black bg-slate-800 border border-slate-700 px-3 py-1 rounded-lg">
                {c.fechaCierre || c.fecha || new Date().toLocaleDateString('es-VE')}
              </span>
            </div>

            {/* 2-Column Grid */}
            <div className="grid grid-cols-2 gap-4 text-xs font-mono mb-4">
              <div className="bg-slate-50 border border-slate-200 p-4 rounded-xl space-y-2">
                <div className="flex justify-between font-bold pb-1 border-b border-slate-200">
                  <span>Apertura de Caja:</span>
                  <span>${aperturaUsd.toFixed(2)} / Bs {aperturaVes.toFixed(2)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Ventas en Efectivo ($):</span>
                  <span className="font-bold text-emerald-700">${ventasEfectivoUsd.toFixed(2)}</span>
                </div>
                {ventasEfectivoVes > 0 && (
                  <div className="flex justify-between">
                    <span>Ventas en Efectivo (Bs):</span>
                    <span className="font-bold text-indigo-700">Bs {ventasEfectivoVes.toFixed(2)}</span>
                  </div>
                )}
                <div className="bg-blue-50 border border-blue-200 p-2.5 rounded-lg flex justify-between items-center font-black mt-2">
                  <span className="text-blue-950 font-sans text-[11px] uppercase">Dinero en Caja (Esperado):</span>
                  <span className="text-lg text-blue-700">${dineroEnCajaExpected.toFixed(2)}</span>
                </div>
              </div>

              <div className="bg-slate-50 border border-slate-200 p-4 rounded-xl space-y-2">
                <div className="flex justify-between font-bold pb-1 border-b border-slate-200">
                  <span>Venta Bruta:</span>
                  <span>${ventaBrutaUsd.toFixed(2)}</span>
                </div>
                <div className="bg-slate-100 border border-slate-300 p-2.5 rounded-lg flex justify-between items-center font-black">
                  <span className="text-slate-700 font-sans text-[11px] uppercase">Venta Total:</span>
                  <span className="text-lg text-slate-900">${ventasTotalesUsd.toFixed(2)}</span>
                </div>
                <div className="bg-emerald-100/70 border border-emerald-300 p-2.5 rounded-lg flex justify-between items-center font-black mt-2">
                  <span className="text-emerald-950 font-sans text-[11px] uppercase">Utilidad Neta Total:</span>
                  <span className="text-lg text-emerald-800">${utilidadTotalCierre.toFixed(2)}</span>
                </div>
              </div>
            </div>

            {/* Reconciliation */}
            <div className="bg-slate-50 border border-slate-200 p-4 rounded-xl">
              <div className="text-center font-black uppercase text-xs border-b border-slate-200 pb-1.5 mb-2.5">
                Reconciliación de Efectivo Entregado (Arqueo Físico)
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs font-mono font-black">
                <div className={`p-2.5 rounded-lg border flex justify-between ${diffUsd >= 0 ? 'bg-emerald-100 border-emerald-300 text-emerald-900' : 'bg-rose-100 border-rose-300 text-rose-950'}`}>
                  <span>Diferencia USD:</span>
                  <span className="text-sm">{diffUsd >= 0 ? '+' : ''}${diffUsd.toFixed(2)}</span>
                </div>
                <div className={`p-2.5 rounded-lg border flex justify-between ${diffVes >= 0 ? 'bg-emerald-100 border-emerald-300 text-emerald-900' : 'bg-rose-100 border-rose-300 text-rose-950'}`}>
                  <span>Diferencia Bs:</span>
                  <span className="text-sm">{diffVes >= 0 ? '+' : ''}Bs {diffVes.toFixed(2)}</span>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* SENDING PROGRESS OVERLAY */}
      {sendingProgressMsg && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center z-[100000] p-4">
          <div className="bg-white border border-slate-200 p-6 rounded-xl shadow-2xl text-center space-y-3 max-w-sm w-full font-sans">
            <div className="w-10 h-10 border-4 border-emerald-600 border-t-transparent rounded-full animate-spin mx-auto"></div>
            <h4 className="font-extrabold text-slate-800 text-sm uppercase">Reenviando por WhatsApp</h4>
            <p className="text-xs text-slate-600 font-mono leading-relaxed">{sendingProgressMsg}</p>
          </div>
        </div>
      )}

      {/* MENÚ CONTEXTUAL FLOTANTE (CLIC DERECHO EN FACTURAS O CIERRES) */}
      {contextMenu && (
        <div 
          onClick={(e) => e.stopPropagation()}
          style={{ top: `${contextMenu.y}px`, left: `${contextMenu.x}px` }}
          className="fixed z-[120] w-72 bg-white/95 backdrop-blur-md border border-slate-200 rounded-xl shadow-2xl overflow-hidden py-1 text-slate-700 font-sans text-xs animate-scale-in select-none"
        >
          {contextMenu.type === 'sale' && (() => {
            const sale = contextMenu.data as Sale;
            const isDev = sale.factura_nro?.startsWith('DEV-');

            return (
              <>
                {/* Header Factura */}
                <div className="px-3 py-2 bg-gradient-to-r from-slate-900 via-slate-850 to-slate-900 text-white flex items-center gap-2.5 border-b border-slate-700">
                  <div className="w-9 h-9 rounded-lg bg-slate-800 flex items-center justify-center overflow-hidden border border-slate-700 flex-shrink-0">
                    <ShoppingCart className="w-4 h-4 text-emerald-400" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-mono font-black text-white truncate">{sale.factura_nro}</span>
                      {sale.tipo_documento === 'NOTA_ENTREGA' ? (
                        <span className="text-[8px] bg-slate-700 text-slate-200 px-1 py-0.2 rounded font-sans font-bold">NOTA</span>
                      ) : (
                        <span className="text-[8px] bg-emerald-700 text-emerald-100 px-1 py-0.2 rounded font-sans font-bold">FISCAL</span>
                      )}
                    </div>
                    <span className="text-[10px] text-slate-300 font-medium block truncate uppercase">{sale.client?.nombre || 'PUBLICO GENERAL'}</span>
                    <span className="text-[9.5px] text-emerald-300 font-mono font-bold block mt-0.5">
                      ${Math.abs(sale.totalUSD || 0).toFixed(2)} USD • {formatBs(Math.abs(sale.totalVES || 0))}
                    </span>
                  </div>
                </div>

                <div className="p-1 space-y-0.5">
                  {/* 1. Ver Detalles / Comprobante */}
                  <button
                    type="button"
                    onClick={() => {
                      setContextMenu(null);
                      setSelectedSale(sale);
                    }}
                    className="w-full text-left px-2.5 py-1.5 hover:bg-emerald-50 hover:text-emerald-900 rounded-lg flex items-center gap-2 font-bold transition-colors cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0" />
                    <span>Ver Detalles / Comprobante</span>
                  </button>

                  {/* 2. Reenviar por WhatsApp */}
                  <button
                    type="button"
                    onClick={() => {
                      setContextMenu(null);
                      handleResendWhatsAppSale(sale);
                    }}
                    className="w-full text-left px-2.5 py-1.5 hover:bg-green-50 hover:text-green-900 rounded-lg flex items-center gap-2 font-bold transition-colors cursor-pointer"
                  >
                    <MessageCircle className="w-3.5 h-3.5 text-green-600 flex-shrink-0" />
                    <span>Reenviar por WhatsApp</span>
                  </button>

                  {/* 3. Reimprimir Ticket */}
                  <button
                    type="button"
                    disabled={isDev}
                    onClick={() => {
                      setContextMenu(null);
                      onReprintTicket(sale);
                    }}
                    className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center gap-2 font-bold transition-colors ${
                      isDev ? 'opacity-40 cursor-not-allowed text-slate-400' : 'hover:bg-blue-50 hover:text-blue-900 text-slate-700 cursor-pointer'
                    }`}
                  >
                    <Printer className="w-3.5 h-3.5 text-blue-600 flex-shrink-0" />
                    <span>Reimprimir Ticket ($ / Bs)</span>
                  </button>

                  <div className="border-t border-slate-100 my-1"></div>

                  {/* 4. Libro de Ventas SENIAT */}
                  <button
                    type="button"
                    onClick={() => {
                      setContextMenu(null);
                      handleDownloadLibroVentasFiscalPDF();
                    }}
                    className="w-full text-left px-2.5 py-1.5 hover:bg-slate-100 hover:text-slate-900 rounded-lg flex items-center gap-2 font-bold transition-colors text-slate-600 cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5 text-slate-500 flex-shrink-0" />
                    <span>Libro de Ventas SENIAT</span>
                  </button>
                </div>
              </>
            );
          })()}

          {contextMenu.type === 'cierre' && (() => {
            const c = contextMenu.data as CierreCaja;
            const fecha = c.fechaCierre || c.fechaApertura || c.fecha || 'N/A';
            const ventaTotal = (c.ventaTotalUsd || 0).toFixed(2);
            const isAbierta = c.status === 'Abierta' || !c.fechaCierre;

            return (
              <>
                {/* Header Cierre */}
                <div className="px-3 py-2 bg-gradient-to-r from-slate-900 via-slate-850 to-slate-900 text-white flex items-center gap-2.5 border-b border-slate-700">
                  <div className="w-9 h-9 rounded-lg bg-slate-800 flex items-center justify-center overflow-hidden border border-slate-700 flex-shrink-0">
                    <History className="w-4 h-4 text-sky-400" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-mono font-black text-white truncate">{fecha}</span>
                      {isAbierta ? (
                        <span className="text-[8px] bg-emerald-600 text-white px-1 py-0.2 rounded font-sans font-bold">ABIERTO</span>
                      ) : (
                        <span className="text-[8px] bg-slate-700 text-slate-300 px-1 py-0.2 rounded font-sans font-bold">CERRADO</span>
                      )}
                    </div>
                    <span className="text-[10px] text-slate-300 font-medium block truncate uppercase">
                      Cajero: {c.usuario} {c.terminal ? `(${c.terminal})` : ''}
                    </span>
                    <span className="text-[9.5px] text-emerald-300 font-mono font-bold block mt-0.5">
                      Ventas: ${ventaTotal} USD
                    </span>
                  </div>
                </div>

                <div className="p-1 space-y-0.5">
                  {/* 1. Ver Detalles / Comprobante */}
                  <button
                    type="button"
                    onClick={() => {
                      setContextMenu(null);
                      setSelectedCierre(c);
                    }}
                    className="w-full text-left px-2.5 py-1.5 hover:bg-emerald-50 hover:text-emerald-900 rounded-lg flex items-center gap-2 font-bold transition-colors cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0" />
                    <span>Ver Comprobante / Arqueo</span>
                  </button>

                  {/* 2. Reenviar por WhatsApp */}
                  <button
                    type="button"
                    onClick={() => {
                      setContextMenu(null);
                      handleResendWhatsAppCierre(c);
                    }}
                    className="w-full text-left px-2.5 py-1.5 hover:bg-green-50 hover:text-green-900 rounded-lg flex items-center gap-2 font-bold transition-colors cursor-pointer"
                  >
                    <MessageCircle className="w-3.5 h-3.5 text-green-600 flex-shrink-0" />
                    <span>Reenviar por WhatsApp</span>
                  </button>

                  {/* 3. Ver Facturas del Cierre */}
                  <button
                    type="button"
                    onClick={() => {
                      setContextMenu(null);
                      setCierreInvoicesModal(c);
                    }}
                    className="w-full text-left px-2.5 py-1.5 hover:bg-blue-50 hover:text-blue-900 rounded-lg flex items-center gap-2 font-bold transition-colors cursor-pointer"
                  >
                    <ShoppingCart className="w-3.5 h-3.5 text-blue-600 flex-shrink-0" />
                    <span>Ver Facturas del Cierre</span>
                  </button>

                  {/* 4. Reporte General en PDF */}
                  <button
                    type="button"
                    onClick={() => {
                      setContextMenu(null);
                      handleDownloadCierresReport();
                    }}
                    className="w-full text-left px-2.5 py-1.5 hover:bg-slate-100 hover:text-slate-900 rounded-lg flex items-center gap-2 font-bold transition-colors text-slate-700 cursor-pointer"
                  >
                    <FileDown className="w-3.5 h-3.5 text-slate-600 flex-shrink-0" />
                    <span>Reporte General en PDF</span>
                  </button>

                  {isAdmin && (
                    <>
                      <div className="border-t border-slate-100 my-1"></div>

                      {/* 5. Editar Cierre */}
                      <button
                        type="button"
                        onClick={() => {
                          setContextMenu(null);
                          handleStartEditCierre(c);
                        }}
                        className="w-full text-left px-2.5 py-1.5 hover:bg-amber-50 hover:text-amber-900 rounded-lg flex items-center gap-2 font-bold transition-colors cursor-pointer"
                      >
                        <Edit className="w-3.5 h-3.5 text-amber-600 flex-shrink-0" />
                        <span>Editar / Corregir Cierre</span>
                      </button>

                      {/* 6. Eliminar Cierre */}
                      <button
                        type="button"
                        onClick={async () => {
                          setContextMenu(null);
                          const confirmDelete = window.confirm('¿Está seguro de eliminar este cierre de caja de forma permanente? Esta acción no se puede deshacer.');
                          if (confirmDelete) {
                            const ok = await onDeleteCierre(c.id);
                            if (ok) {
                              setSelectedCierreRow(null);
                              showAlert('Cierre de caja eliminado exitosamente.', 'Operación Completada', 'success');
                            } else {
                              showAlert('No se pudo eliminar el cierre de caja.', 'Error', 'error');
                            }
                          }
                        }}
                        className="w-full text-left px-2.5 py-1.5 hover:bg-rose-50 text-rose-600 hover:text-rose-700 rounded-lg flex items-center gap-2 font-bold transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5 text-rose-600 flex-shrink-0" />
                        <span>Eliminar Cierre</span>
                      </button>
                    </>
                  )}
                </div>
              </>
            );
          })()}
        </div>
      )}

      {/* CENTRO UNIFICADO DE REPORTES FISCALES Y DE GESTIÓN */}
      <CentroReportesModal
        isOpen={showCentroReportesModal}
        onClose={() => setShowCentroReportesModal(false)}
        sales={sales}
        cierres={cierres}
        companyConfig={companyConfig}
        initialStartDate={startDate}
        initialEndDate={endDate}
        tasaDia={tasaDia}
      />

    </div>
  );
}
