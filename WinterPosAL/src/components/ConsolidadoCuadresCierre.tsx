import { useState, useMemo } from 'react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import {
  BarChart3,
  Calendar,
  Users,
  Banknote,
  CreditCard,
  Fingerprint,
  Smartphone,
  Building2,
  Wallet,
  Sparkles,
  FileDown,
  FileSpreadsheet,
  CheckCircle2,
  AlertTriangle,
  Eye,
  Filter,
  TrendingUp,
  Coins
} from 'lucide-react';
import { CierreCaja, Sale } from '../types';
import { formatBs, getLocalDateStr } from '../utils';

interface ConsolidadoCuadresCierreProps {
  cierres: CierreCaja[];
  sales: Sale[];
  tasaDia: number;
  companyName?: string;
  companyRif?: string;
  onInspectCierre: (cierre: CierreCaja) => void;
}

interface ComputedCierreRow {
  cierre: CierreCaja;
  isOpen: boolean;
  dateStr: string;
  usuario: string;
  terminal: string;
  ticketsCount: number;
  ventasTotalesUsd: number;
  utilidadUsd: number;
  aperturaUsd: number;
  aperturaVes: number;
  // Efectivo físico
  netoEfectivoUsd: number;       // Ventas efec $ + abonos efec $ + entradas - salidas - vueltos - devoluciones (sin apertura)
  esperadoCajaUsd: number;       // Con apertura
  realCajaUsd: number;           // Declarado en cierre
  diffUsd: number;               // real - esperado
  netoEfectivoVes: number;       // Flujo neto Bs físico (sin apertura)
  esperadoCajaVes: number;       // Con apertura
  realCajaVes: number;           // Declarado en cierre
  diffVes: number;               // real - esperado
  // Medios digitales / bancarios
  puntoVes: number;
  biopagoVes: number;
  pagoMovilVes: number;
  transferenciaVes: number;
  zelleUsd: number;
  binanceUsd: number;
  paypalUsd: number;
  casheaUsd: number;
  tarjetaUsd: number;
  creditoUsd: number;
  tasaRef: number;
}

function getDateOffsetStr(daysOffset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getStartOfWeekStr(): string {
  const d = new Date();
  const dayOfWeek = d.getDay(); // 0=Dom, 1=Lun...
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  d.setDate(d.getDate() + diffToMonday);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getStartOfMonthStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

function getPrevMonthRange(): { start: string; end: string } {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const last = new Date(now.getFullYear(), now.getMonth(), 0);
  const fmt = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { start: fmt(first), end: fmt(last) };
}

function extractYmd(raw?: string | null): string {
  if (!raw) return '';
  const s = String(raw).trim();
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : s.substring(0, 10);
}

export default function ConsolidadoCuadresCierre({
  cierres,
  sales,
  tasaDia,
  companyName = 'WinterPos AL',
  companyRif = '',
  onInspectCierre
}: ConsolidadoCuadresCierreProps) {
  const todayStr = getLocalDateStr();
  const [startDate, setStartDate] = useState<string>(() => getDateOffsetStr(-6));
  const [endDate, setEndDate] = useState<string>(() => todayStr);
  const [activePreset, setActivePreset] = useState<string>('7d');
  const [selectedOperators, setSelectedOperators] = useState<string[]>([]); // empty = TODOS
  const [statusFilter, setStatusFilter] = useState<'cerradas' | 'todas'>('cerradas');
  const [excludeOpeningFloat, setExcludeOpeningFloat] = useState<boolean>(true);
  const [searchText, setSearchText] = useState<string>('');

  // List of unique operators across all cierres
  const allOperators = useMemo(() => {
    const set = new Set<string>();
    cierres.forEach(c => {
      const name = (c.usuario || '').trim();
      if (name) set.add(name);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [cierres]);

  // Pre-index sales by caja_id and pre-parse timestamps once for O(N) fast computation
  const indexedSales = useMemo(() => {
    const byCajaId = new Map<number, Sale[]>();
    const withTime: Array<{ sale: Sale; ms: number; userLower: string; userIdStr: string }> = [];
    for (const s of sales) {
      if (s.caja_id) {
        const cid = Number(s.caja_id);
        const list = byCajaId.get(cid);
        if (list) list.push(s);
        else byCajaId.set(cid, [s]);
      }
      const ms = new Date(s.fecha).getTime();
      withTime.push({
        sale: s,
        ms: isNaN(ms) ? 0 : ms,
        userLower: (s.usuario || '').toLowerCase().trim(),
        userIdStr: s.usuario_id ? String(s.usuario_id) : ''
      });
    }
    return { byCajaId, withTime };
  }, [sales]);

  const applyPreset = (preset: string) => {
    setActivePreset(preset);
    if (preset === 'hoy') {
      setStartDate(todayStr);
      setEndDate(todayStr);
      setExcludeOpeningFloat(false);
    } else if (preset === 'ayer') {
      const y = getDateOffsetStr(-1);
      setStartDate(y);
      setEndDate(y);
      setExcludeOpeningFloat(false);
    } else if (preset === 'semana') {
      setStartDate(getStartOfWeekStr());
      setEndDate(todayStr);
      setExcludeOpeningFloat(true);
    } else if (preset === '7d') {
      setStartDate(getDateOffsetStr(-6));
      setEndDate(todayStr);
      setExcludeOpeningFloat(true);
    } else if (preset === '15d') {
      setStartDate(getDateOffsetStr(-14));
      setEndDate(todayStr);
      setExcludeOpeningFloat(true);
    } else if (preset === 'mes') {
      setStartDate(getStartOfMonthStr());
      setEndDate(todayStr);
      setExcludeOpeningFloat(true);
    } else if (preset === 'mes_pasado') {
      const r = getPrevMonthRange();
      setStartDate(r.start);
      setEndDate(r.end);
      setExcludeOpeningFloat(true);
    } else if (preset === 'todo') {
      setStartDate('');
      setEndDate('');
      setExcludeOpeningFloat(true);
    }
  };

  const toggleOperator = (opName: string) => {
    setSelectedOperators(prev =>
      prev.includes(opName) ? prev.filter(o => o !== opName) : [...prev, opName]
    );
  };

  // Compute exact financial breakdown per cierre (same rules as Cierre Detail Modal!)
  const computedRows = useMemo<ComputedCierreRow[]>(() => {
    const safeRate = tasaDia > 0 ? tasaDia : 1;
    const rows: ComputedCierreRow[] = [];

    for (const c of cierres) {
      const isOpen = c.status === 'Abierta' || !c.fechaCierre;
      if (statusFilter === 'cerradas' && isOpen) continue;

      const cDateStr = extractYmd(c.fechaCierre || c.fecha || c.fechaApertura);
      if (startDate && cDateStr && cDateStr < startDate) continue;
      if (endDate && cDateStr && cDateStr > endDate) continue;

      const opName = (c.usuario || 'Sin Operador').trim();
      if (selectedOperators.length > 0 && !selectedOperators.includes(opName)) continue;

      if (searchText.trim()) {
        const q = searchText.trim().toLowerCase();
        const hay = `${opName} ${c.terminal || ''} ${cDateStr} #${c.id}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }

      // Resolve shift sales for this cierre (exact match by caja_id or time window + user)
      const byId = c.id ? (indexedSales.byCajaId.get(Number(c.id)) || []) : [];
      let shiftSales: Sale[] = byId;
      if (shiftSales.length === 0) {
        const cUser = opName.toLowerCase();
        const cUid = c.usuarioId ? String(c.usuarioId) : '';
        const fApMs = c.fechaApertura ? new Date(c.fechaApertura).getTime() : 0;
        const fCiMs = (!isOpen && (c.fechaCierre || c.fecha)) ? new Date(c.fechaCierre || c.fecha).getTime() : Date.now();
        const startBound = fApMs > 0 ? fApMs - 120000 : 0;
        const endBound = isOpen ? Date.now() + 86400000 : (fCiMs > 0 ? fCiMs + 120000 : Date.now());
        shiftSales = indexedSales.withTime
          .filter(item => {
            if (item.ms > 0 && (item.ms < startBound || item.ms > endBound)) return false;
            if (cUser && item.userLower && item.userLower !== cUser) {
              if (cUid && item.userIdStr && item.userIdStr !== cUid) return false;
              if (!cUid) return false;
            }
            return true;
          })
          .map(i => i.sale);
      }

      let liveVentasTotalesUsd = 0;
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
      let tasaSum = 0;
      let tasaCnt = 0;

      for (const s of shiftSales) {
        const isDev = Boolean(s.factura_nro?.startsWith('DEV-'));
        const mult = isDev ? -1 : 1;
        liveVentasTotalesUsd += (s.totalUSD || 0) * mult;
        const sRate = s.tasa_cambio && s.tasa_cambio > 0 ? s.tasa_cambio : safeRate;
        if (sRate > 1) {
          tasaSum += sRate;
          tasaCnt++;
        }

        if (!s.pagos || s.pagos.length === 0) {
          livePagosEfectivoUsd += (s.totalUSD || 0) * mult;
        } else {
          for (const p of s.pagos as any[]) {
            const m = (p.metodo || '').toLowerCase().trim();
            const valUsd = parseFloat(p.montoUSD || p.monto || 0) || 0;
            const valVes = parseFloat(p.montoVES || 0) || 0;
            if (m === 'efectivo$' || m.includes('efectivo$') || m.includes('efectivousd') || m.includes('efectivo_usd') || m.includes('dolares') || (m.includes('efectivo') && !m.includes('bs'))) {
              livePagosEfectivoUsd += valUsd * mult;
            } else if (m === 'efectivobs' || m.includes('efectivobs') || m.includes('efectivo_ves') || m.includes('bolivares') || (m.includes('efectivo') && m.includes('bs'))) {
              livePagosEfectivoBsVes += (valVes || valUsd * sRate) * mult;
            } else if (m.includes('pagomovil') || m.includes('pago movil') || m.includes('pago móvil')) {
              livePagosPagoMovilVes += (valVes || valUsd * sRate) * mult;
            } else if (m.includes('biopago')) {
              livePagosBiopagoVes += (valVes || valUsd * sRate) * mult;
            } else if (m.includes('punto') || m.includes('tarjetabs') || m.includes('débito') || m.includes('debito')) {
              livePagosPuntoVes += (valVes || valUsd * sRate) * mult;
            } else if (m.includes('transferencia')) {
              livePagosTransferenciaVes += (valVes || valUsd * sRate) * mult;
            } else if (m.includes('tarjeta')) {
              if (valVes > 0 && valUsd === 0) livePagosPuntoVes += valVes * mult;
              else livePagosTarjetaUsd += valUsd * mult;
            } else if (m.includes('zelle')) {
              livePagosZelleUsd += valUsd * mult;
            } else if (m.includes('binance')) {
              livePagosBinanceUsd += valUsd * mult;
            } else if (m.includes('paypal')) {
              livePagosPayPalUsd += valUsd * mult;
            } else if (m.includes('credito') || m.includes('crédito')) {
              livePagosCreditoUsd += valUsd * mult;
            } else if (m.includes('cashea')) {
              livePagosCasheaUsd += valUsd * mult;
            }
          }
        }
      }

      const cierreRate = tasaCnt > 0 ? tasaSum / tasaCnt : safeRate;
      const anyC = c as any;

      const aperturaUsd = Number(c.aperturaUsd || 0);
      const aperturaVes = Number(c.aperturaVes || 0);
      const ventasTotalesUsd = (isOpen && liveVentasTotalesUsd > 0)
        ? liveVentasTotalesUsd
        : Number(c.ventasTotalesUsd ?? c.ventaTotalUsd ?? liveVentasTotalesUsd ?? 0);

      const ventasEfecUsd = (c.ventasEfectivoUsd && c.ventasEfectivoUsd > 0) ? Number(c.ventasEfectivoUsd) : livePagosEfectivoUsd;
      const ventasEfecVes = (anyC.pagosEfectivoBsVes && anyC.pagosEfectivoBsVes > 0)
        ? Number(anyC.pagosEfectivoBsVes)
        : (c.ventasEfectivoVes && c.ventasEfectivoVes > 0 ? Number(c.ventasEfectivoVes) : livePagosEfectivoBsVes);

      const abonosEfecUsd = Number(c.abonosEfectivoUsd || 0);
      const abonosEfecVes = Number(c.abonosEfectivoBsVes || c.abonoClientesVes || 0);
      const entradaUsd = Number(c.entradaEfectivoUsd || 0);
      const entradaVes = Number(c.entradaEfectivoVes || 0);
      const salidaUsd = Number(c.salidaEfectivoUsd || 0);
      const salidaVes = Number(c.salidaEfectivoVes || 0);
      const devUsd = Number(c.devolucionEfectivoUsd || 0);
      const devVes = Number(c.devolucionEfectivoVes || 0);
      const vueltosUsd = Number(c.vueltosEntregadosUsd ?? anyC.vueltosUsd ?? 0);
      const vueltosVes = Number(c.vueltosEntregadosVes ?? anyC.vueltosVes ?? 0);

      const calcExpUsd = Math.max(0, aperturaUsd + ventasEfecUsd + abonosEfecUsd + entradaUsd - salidaUsd - devUsd - vueltosUsd);
      const calcExpVes = Math.max(0, aperturaVes + ventasEfecVes + abonosEfecVes + entradaVes - salidaVes - devVes - vueltosVes);

      const esperadoCajaUsd = isOpen
        ? calcExpUsd
        : Number((c.dineroEnCajaExpected && c.dineroEnCajaExpected > 0)
          ? c.dineroEnCajaExpected
          : ((anyC.expectedUsd && anyC.expectedUsd > 0) ? anyC.expectedUsd : calcExpUsd));

      const esperadoCajaVes = isOpen
        ? calcExpVes
        : Number((c.expectedVes && c.expectedVes > 0)
          ? c.expectedVes
          : ((anyC.monto_cierre_esperado_ves && anyC.monto_cierre_esperado_ves > 0) ? anyC.monto_cierre_esperado_ves : calcExpVes));

      const realCajaUsd = isOpen ? esperadoCajaUsd : Number(c.realUsd ?? esperadoCajaUsd);
      const realCajaVes = isOpen ? esperadoCajaVes : Number(c.realVes ?? esperadoCajaVes);

      // Flujo neto físico (sin contar el fondo de apertura reutilizable)
      const netoEfectivoUsd = esperadoCajaUsd - aperturaUsd;
      const netoEfectivoVes = esperadoCajaVes - aperturaVes;

      const puntoVes = (anyC.pagosPuntoVes > 0 ? Number(anyC.pagosPuntoVes) : livePagosPuntoVes) + Number(c.abonosPuntoVes || 0);
      const biopagoVes = (anyC.pagosBiopagoVes > 0 ? Number(anyC.pagosBiopagoVes) : livePagosBiopagoVes) + Number(c.abonosBiopagoVes || 0);
      const pagoMovilVes = (anyC.pagosPagoMovilVes > 0 ? Number(anyC.pagosPagoMovilVes) : livePagosPagoMovilVes) + Number(c.abonosPagoMovilVes || 0);
      const transferenciaVes = anyC.pagosTransferenciaVes > 0 ? Number(anyC.pagosTransferenciaVes) : livePagosTransferenciaVes;
      const zelleUsd = (Number(anyC.pagosZelleUsd || 0) > 0 ? Number(anyC.pagosZelleUsd) : livePagosZelleUsd) + Number(c.abonosZelleUsd || 0);
      const binanceUsd = (Number(c.pagosBinanceUsd || 0) > 0 ? Number(c.pagosBinanceUsd) : livePagosBinanceUsd) + Number(c.abonosBinanceUsd || 0);
      const paypalUsd = (Number(c.pagosPayPalUsd || 0) > 0 ? Number(c.pagosPayPalUsd) : livePagosPayPalUsd) + Number(c.abonosPayPalUsd || 0);
      const casheaUsd = Number(anyC.pagosCasheaUsd || 0) > 0 ? Number(anyC.pagosCasheaUsd) : livePagosCasheaUsd;
      const tarjetaUsd = Number(c.pagosTarjetaUsd || 0) > 0 ? Number(c.pagosTarjetaUsd) : livePagosTarjetaUsd;
      const creditoUsd = Number(c.pagosCreditoUsd || 0) > 0 ? Number(c.pagosCreditoUsd) : livePagosCreditoUsd;

      rows.push({
        cierre: c,
        isOpen,
        dateStr: cDateStr,
        usuario: opName,
        terminal: c.terminal || 'CAJA_01',
        ticketsCount: shiftSales.length || Number(c.totalTickets || 0),
        ventasTotalesUsd,
        utilidadUsd: Number(c.utilidadUsd || 0),
        aperturaUsd,
        aperturaVes,
        netoEfectivoUsd,
        esperadoCajaUsd,
        realCajaUsd,
        diffUsd: isOpen ? 0 : (realCajaUsd - esperadoCajaUsd),
        netoEfectivoVes,
        esperadoCajaVes,
        realCajaVes,
        diffVes: isOpen ? 0 : (realCajaVes - esperadoCajaVes),
        puntoVes,
        biopagoVes,
        pagoMovilVes,
        transferenciaVes,
        zelleUsd,
        binanceUsd,
        paypalUsd,
        casheaUsd,
        tarjetaUsd,
        creditoUsd,
        tasaRef: cierreRate
      });
    }

    return rows.sort((a, b) => (b.cierre.fechaCierre || b.cierre.fecha || '').localeCompare(a.cierre.fechaCierre || a.cierre.fecha || ''));
  }, [cierres, indexedSales, statusFilter, startDate, endDate, selectedOperators, searchText, tasaDia]);

  // Grand Totals
  const totals = useMemo(() => {
    const t = {
      cierresCount: computedRows.length,
      ticketsCount: 0,
      ventasTotalesUsd: 0,
      utilidadUsd: 0,
      aperturaUsd: 0,
      aperturaVes: 0,
      netoEfectivoUsd: 0,
      esperadoCajaUsd: 0,
      realCajaUsd: 0,
      diffUsd: 0,
      netoEfectivoVes: 0,
      esperadoCajaVes: 0,
      realCajaVes: 0,
      diffVes: 0,
      puntoVes: 0,
      biopagoVes: 0,
      pagoMovilVes: 0,
      transferenciaVes: 0,
      zelleUsd: 0,
      binanceUsd: 0,
      paypalUsd: 0,
      casheaUsd: 0,
      tarjetaUsd: 0,
      creditoUsd: 0
    };

    for (const r of computedRows) {
      t.ticketsCount += r.ticketsCount;
      t.ventasTotalesUsd += r.ventasTotalesUsd;
      t.utilidadUsd += r.utilidadUsd;
      t.aperturaUsd += r.aperturaUsd;
      t.aperturaVes += r.aperturaVes;
      t.netoEfectivoUsd += r.netoEfectivoUsd;
      t.esperadoCajaUsd += r.esperadoCajaUsd;
      t.realCajaUsd += r.realCajaUsd;
      t.diffUsd += r.diffUsd;
      t.netoEfectivoVes += r.netoEfectivoVes;
      t.esperadoCajaVes += r.esperadoCajaVes;
      t.realCajaVes += r.realCajaVes;
      t.diffVes += r.diffVes;
      t.puntoVes += r.puntoVes;
      t.biopagoVes += r.biopagoVes;
      t.pagoMovilVes += r.pagoMovilVes;
      t.transferenciaVes += r.transferenciaVes;
      t.zelleUsd += r.zelleUsd;
      t.binanceUsd += r.binanceUsd;
      t.paypalUsd += r.paypalUsd;
      t.casheaUsd += r.casheaUsd;
      t.tarjetaUsd += r.tarjetaUsd;
      t.creditoUsd += r.creditoUsd;
    }

    const effectiveRate = tasaDia > 0 ? tasaDia : 1;
    const fisicoUsdObjetivo = excludeOpeningFloat ? t.netoEfectivoUsd : t.esperadoCajaUsd;
    const fisicoVesObjetivo = excludeOpeningFloat ? t.netoEfectivoVes : t.esperadoCajaVes;
    const fisicoDeclaradoUsd = excludeOpeningFloat ? (t.realCajaUsd - t.aperturaUsd) : t.realCajaUsd;
    const fisicoDeclaradoVes = excludeOpeningFloat ? (t.realCajaVes - t.aperturaVes) : t.realCajaVes;

    const totalDigitalVes = t.puntoVes + t.biopagoVes + t.pagoMovilVes + t.transferenciaVes;
    const totalDigitalUsd = t.zelleUsd + t.binanceUsd + t.paypalUsd + t.casheaUsd + t.tarjetaUsd;

    const fisicoEquivUsd = Math.max(0, fisicoUsdObjetivo) + Math.max(0, fisicoVesObjetivo) / effectiveRate;
    const digitalEquivUsd = totalDigitalUsd + totalDigitalVes / effectiveRate;
    const grandEquivUsd = fisicoEquivUsd + digitalEquivUsd + t.creditoUsd;

    return {
      ...t,
      fisicoUsdObjetivo,
      fisicoVesObjetivo,
      fisicoDeclaradoUsd,
      fisicoDeclaradoVes,
      totalDigitalVes,
      totalDigitalUsd,
      fisicoEquivUsd,
      digitalEquivUsd,
      grandEquivUsd,
      fisicoPct: grandEquivUsd > 0 ? (fisicoEquivUsd / grandEquivUsd) * 100 : 0,
      digitalPct: grandEquivUsd > 0 ? (digitalEquivUsd / grandEquivUsd) * 100 : 0,
      creditoPct: grandEquivUsd > 0 ? (t.creditoUsd / grandEquivUsd) * 100 : 0
    };
  }, [computedRows, excludeOpeningFloat, tasaDia]);

  // Grouped by Operator
  const operatorSummary = useMemo(() => {
    const map = new Map<string, {
      usuario: string;
      cierres: number;
      ventasUsd: number;
      fisicoUsd: number;
      fisicoVes: number;
      puntoVes: number;
      biopagoVes: number;
      pagoMovilVes: number;
      otrosDigitalUsd: number;
      diffUsd: number;
    }>();

    for (const r of computedRows) {
      const existing = map.get(r.usuario) || {
        usuario: r.usuario,
        cierres: 0,
        ventasUsd: 0,
        fisicoUsd: 0,
        fisicoVes: 0,
        puntoVes: 0,
        biopagoVes: 0,
        pagoMovilVes: 0,
        otrosDigitalUsd: 0,
        diffUsd: 0
      };
      existing.cierres += 1;
      existing.ventasUsd += r.ventasTotalesUsd;
      existing.fisicoUsd += excludeOpeningFloat ? r.netoEfectivoUsd : r.esperadoCajaUsd;
      existing.fisicoVes += excludeOpeningFloat ? r.netoEfectivoVes : r.esperadoCajaVes;
      existing.puntoVes += r.puntoVes;
      existing.biopagoVes += r.biopagoVes;
      existing.pagoMovilVes += r.pagoMovilVes;
      existing.otrosDigitalUsd += r.zelleUsd + r.binanceUsd + r.paypalUsd + r.casheaUsd + r.tarjetaUsd;
      existing.diffUsd += r.diffUsd;
      map.set(r.usuario, existing);
    }

    return Array.from(map.values()).sort((a, b) => b.ventasUsd - a.ventasUsd);
  }, [computedRows, excludeOpeningFloat]);

  const effectiveRate = tasaDia > 0 ? tasaDia : 1;

  // Payment method visual cards data
  const digitalMethods = useMemo(() => [
    {
      key: 'punto',
      label: 'Punto de Venta (Débito Bs)',
      currency: 'VES' as const,
      amount: totals.puntoVes,
      equivUsd: totals.puntoVes / effectiveRate,
      icon: CreditCard,
      color: 'blue',
      barClass: 'bg-blue-600'
    },
    {
      key: 'biopago',
      label: 'Biopago BDV (Bs)',
      currency: 'VES' as const,
      amount: totals.biopagoVes,
      equivUsd: totals.biopagoVes / effectiveRate,
      icon: Fingerprint,
      color: 'teal',
      barClass: 'bg-teal-600'
    },
    {
      key: 'pagomovil',
      label: 'Pago Móvil (Bs)',
      currency: 'VES' as const,
      amount: totals.pagoMovilVes,
      equivUsd: totals.pagoMovilVes / effectiveRate,
      icon: Smartphone,
      color: 'indigo',
      barClass: 'bg-indigo-600'
    },
    {
      key: 'transferencia',
      label: 'Transferencia Bancaria (Bs)',
      currency: 'VES' as const,
      amount: totals.transferenciaVes,
      equivUsd: totals.transferenciaVes / effectiveRate,
      icon: Building2,
      color: 'sky',
      barClass: 'bg-sky-600'
    },
    {
      key: 'cashea',
      label: 'Cashea (Financiado $)',
      currency: 'USD' as const,
      amount: totals.casheaUsd,
      equivUsd: totals.casheaUsd,
      icon: Sparkles,
      color: 'purple',
      barClass: 'bg-purple-600'
    },
    {
      key: 'zelle',
      label: 'Zelle ($ USD)',
      currency: 'USD' as const,
      amount: totals.zelleUsd,
      equivUsd: totals.zelleUsd,
      icon: Wallet,
      color: 'violet',
      barClass: 'bg-violet-600'
    },
    {
      key: 'binance',
      label: 'Binance / USDT ($)',
      currency: 'USD' as const,
      amount: totals.binanceUsd,
      equivUsd: totals.binanceUsd,
      icon: Coins,
      color: 'amber',
      barClass: 'bg-amber-500'
    },
    {
      key: 'paypal',
      label: 'PayPal ($ USD)',
      currency: 'USD' as const,
      amount: totals.paypalUsd,
      equivUsd: totals.paypalUsd,
      icon: Wallet,
      color: 'cyan',
      barClass: 'bg-cyan-600'
    },
    {
      key: 'tarjeta_usd',
      label: 'Tarjeta Internacional ($)',
      currency: 'USD' as const,
      amount: totals.tarjetaUsd,
      equivUsd: totals.tarjetaUsd,
      icon: CreditCard,
      color: 'slate',
      barClass: 'bg-slate-600'
    },
    {
      key: 'credito',
      label: 'Crédito a Clientes (CxC $)',
      currency: 'USD' as const,
      amount: totals.creditoUsd,
      equivUsd: totals.creditoUsd,
      icon: TrendingUp,
      color: 'rose',
      barClass: 'bg-rose-500'
    }
  ], [totals, effectiveRate]);

  // Export PDF
  const handleExportPdf = () => {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'letter' });
    const rangeLabel = startDate || endDate ? `${startDate || 'Inicio'} al ${endDate || 'Hoy'}` : 'Todo el Historial';
    const opLabel = selectedOperators.length === 0 ? 'Todos los Operadores' : selectedOperators.join(', ');

    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.text(`REPORTE CONSOLIDADO DE CUADRES DE CAJA - ${companyName}`, 14, 14);
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.text(
      `RIF: ${companyRif || 'N/A'} | Período: ${rangeLabel} | Operadores: ${opLabel} | Cierres: ${totals.cierresCount} | Modo Efectivo: ${excludeOpeningFloat ? 'Neto sin apertura' : 'Total con apertura'}`,
      14,
      20
    );

    autoTable(doc, {
      startY: 25,
      head: [['Medio de Pago / Categoría', 'Tipo', 'Monto Esperado', 'Equiv. USD (Ref)']],
      body: [
        ['Efectivo Físico ($ USD)', 'Físico', `$${totals.fisicoUsdObjetivo.toFixed(2)}`, `$${totals.fisicoUsdObjetivo.toFixed(2)}`],
        ['Efectivo Físico (Bs VES)', 'Físico', formatBs(totals.fisicoVesObjetivo), `$${(totals.fisicoVesObjetivo / effectiveRate).toFixed(2)}`],
        ...digitalMethods
          .filter(m => m.amount > 0)
          .map(m => [
            m.label,
            m.key === 'credito' ? 'Crédito' : 'Digital / Banco',
            m.currency === 'VES' ? formatBs(m.amount) : `$${m.amount.toFixed(2)}`,
            `$${m.equivUsd.toFixed(2)}`
          ]),
        ['TOTAL VENTAS NETAS DEL PERÍODO', 'Resumen', `$${totals.ventasTotalesUsd.toFixed(2)}`, `Dif. Caja $: ${totals.diffUsd >= 0 ? '+' : ''}$${totals.diffUsd.toFixed(2)}`]
      ],
      styles: { fontSize: 8.5 },
      headStyles: { fillColor: [15, 23, 42] }
    });

    const finalY = (doc as any).lastAutoTable?.finalY || 90;
    autoTable(doc, {
      startY: finalY + 6,
      head: [['Fecha', 'Operador', 'Est.', 'Ventas $', 'Efec. $ Esp.', 'Efec. $ Real', 'Dif. $', 'Efec. Bs', 'Punto Bs', 'Biopago Bs', 'Pago Móvil Bs', 'Digital $']],
      body: computedRows.map(r => [
        r.dateStr,
        r.usuario,
        r.terminal,
        `$${r.ventasTotalesUsd.toFixed(2)}`,
        `$${(excludeOpeningFloat ? r.netoEfectivoUsd : r.esperadoCajaUsd).toFixed(2)}`,
        `$${(excludeOpeningFloat ? r.realCajaUsd - r.aperturaUsd : r.realCajaUsd).toFixed(2)}`,
        `${r.diffUsd >= 0 ? '+' : ''}$${r.diffUsd.toFixed(2)}`,
        formatBs(excludeOpeningFloat ? r.netoEfectivoVes : r.esperadoCajaVes),
        formatBs(r.puntoVes),
        formatBs(r.biopagoVes),
        formatBs(r.pagoMovilVes),
        `$${(r.zelleUsd + r.binanceUsd + r.paypalUsd + r.casheaUsd + r.tarjetaUsd).toFixed(2)}`
      ]),
      styles: { fontSize: 7.5 },
      headStyles: { fillColor: [30, 58, 138] }
    });

    doc.save(`Cuadre_Consolidado_${startDate || 'todo'}_${endDate || 'hoy'}.pdf`);
  };

  // Export Excel
  const handleExportExcel = () => {
    const wb = XLSX.utils.book_new();
    const resumenSheet = XLSX.utils.json_to_sheet([
      { Concepto: 'Efectivo Físico $ (Esperado)', Moneda: 'USD', Monto: Number(totals.fisicoUsdObjetivo.toFixed(2)) },
      { Concepto: 'Efectivo Físico $ (Declarado)', Moneda: 'USD', Monto: Number(totals.fisicoDeclaradoUsd.toFixed(2)) },
      { Concepto: 'Diferencia Efectivo $', Moneda: 'USD', Monto: Number(totals.diffUsd.toFixed(2)) },
      { Concepto: 'Efectivo Físico Bs (Esperado)', Moneda: 'VES', Monto: Number(totals.fisicoVesObjetivo.toFixed(2)) },
      { Concepto: 'Efectivo Físico Bs (Declarado)', Moneda: 'VES', Monto: Number(totals.fisicoDeclaradoVes.toFixed(2)) },
      { Concepto: 'Punto de Venta (Bs)', Moneda: 'VES', Monto: Number(totals.puntoVes.toFixed(2)) },
      { Concepto: 'Biopago BDV (Bs)', Moneda: 'VES', Monto: Number(totals.biopagoVes.toFixed(2)) },
      { Concepto: 'Pago Móvil (Bs)', Moneda: 'VES', Monto: Number(totals.pagoMovilVes.toFixed(2)) },
      { Concepto: 'Transferencia Bancaria (Bs)', Moneda: 'VES', Monto: Number(totals.transferenciaVes.toFixed(2)) },
      { Concepto: 'Cashea ($)', Moneda: 'USD', Monto: Number(totals.casheaUsd.toFixed(2)) },
      { Concepto: 'Zelle ($)', Moneda: 'USD', Monto: Number(totals.zelleUsd.toFixed(2)) },
      { Concepto: 'Binance / USDT ($)', Moneda: 'USD', Monto: Number(totals.binanceUsd.toFixed(2)) },
      { Concepto: 'PayPal ($)', Moneda: 'USD', Monto: Number(totals.paypalUsd.toFixed(2)) },
      { Concepto: 'Tarjeta Internacional ($)', Moneda: 'USD', Monto: Number(totals.tarjetaUsd.toFixed(2)) },
      { Concepto: 'Crédito Clientes ($)', Moneda: 'USD', Monto: Number(totals.creditoUsd.toFixed(2)) },
      { Concepto: 'TOTAL VENTAS NETAS ($)', Moneda: 'USD', Monto: Number(totals.ventasTotalesUsd.toFixed(2)) }
    ]);
    XLSX.utils.book_append_sheet(wb, resumenSheet, 'Resumen_Cuadre');

    const detalleSheet = XLSX.utils.json_to_sheet(
      computedRows.map(r => ({
        ID_Cierre: r.cierre.id,
        Fecha: r.dateStr,
        Operador: r.usuario,
        Terminal: r.terminal,
        Estatus: r.isOpen ? 'ABIERTA' : 'CERRADA',
        Ventas_Netas_USD: Number(r.ventasTotalesUsd.toFixed(2)),
        Efectivo_USD_Esperado: Number((excludeOpeningFloat ? r.netoEfectivoUsd : r.esperadoCajaUsd).toFixed(2)),
        Efectivo_USD_Declarado: Number((excludeOpeningFloat ? r.realCajaUsd - r.aperturaUsd : r.realCajaUsd).toFixed(2)),
        Diferencia_USD: Number(r.diffUsd.toFixed(2)),
        Efectivo_Bs_Esperado: Number((excludeOpeningFloat ? r.netoEfectivoVes : r.esperadoCajaVes).toFixed(2)),
        Punto_Venta_Bs: Number(r.puntoVes.toFixed(2)),
        Biopago_Bs: Number(r.biopagoVes.toFixed(2)),
        Pago_Movil_Bs: Number(r.pagoMovilVes.toFixed(2)),
        Transferencia_Bs: Number(r.transferenciaVes.toFixed(2)),
        Cashea_USD: Number(r.casheaUsd.toFixed(2)),
        Zelle_USD: Number(r.zelleUsd.toFixed(2)),
        Binance_USD: Number(r.binanceUsd.toFixed(2)),
        PayPal_USD: Number(r.paypalUsd.toFixed(2)),
        Credito_USD: Number(r.creditoUsd.toFixed(2))
      }))
    );
    XLSX.utils.book_append_sheet(wb, detalleSheet, 'Detalle_Cierres');

    XLSX.writeFile(wb, `Cuadre_Consolidado_${startDate || 'todo'}_${endDate || 'hoy'}.xlsx`);
  };

  return (
    <div className="space-y-4 font-sans text-slate-800 pb-6">
      {/* BARRA DE FILTROS DINÁMICOS (FECHAS + PRESETS + OPERADORES + EXPORTAR) */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-black uppercase text-slate-700 flex items-center gap-1.5 mr-1">
              <Calendar className="w-4 h-4 text-indigo-600" />
              Período:
            </span>
            {[
              { id: 'hoy', label: 'Hoy' },
              { id: 'ayer', label: 'Ayer' },
              { id: 'semana', label: 'Esta Semana' },
              { id: '7d', label: 'Últimos 7 días' },
              { id: '15d', label: '15 días' },
              { id: 'mes', label: 'Este Mes' },
              { id: 'mes_pasado', label: 'Mes Pasado' },
              { id: 'todo', label: 'Todo' }
            ].map(p => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                  activePreset === p.id
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportPdf}
              disabled={computedRows.length === 0}
              className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 cursor-pointer transition-all shadow-xs"
            >
              <FileDown className="w-3.5 h-3.5 text-rose-400" />
              <span>Exportar PDF</span>
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={computedRows.length === 0}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 cursor-pointer transition-all shadow-xs"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Exportar Excel</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          {/* Rango manual Desde / Hasta */}
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <div className="flex items-center gap-1.5">
              <span className="font-bold text-slate-500">Desde:</span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => { setStartDate(e.target.value); setActivePreset('custom'); }}
                className="bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1 text-xs font-mono font-bold text-slate-800 focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <span className="font-bold text-slate-500">Hasta:</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => { setEndDate(e.target.value); setActivePreset('custom'); }}
                className="bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1 text-xs font-mono font-bold text-slate-800 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="flex items-center bg-slate-100 p-0.5 rounded-lg text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setStatusFilter('cerradas')}
                className={`px-2.5 py-1 rounded-md cursor-pointer transition-all ${
                  statusFilter === 'cerradas' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                Solo Cerradas
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('todas')}
                className={`px-2.5 py-1 rounded-md cursor-pointer transition-all ${
                  statusFilter === 'todas' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                Incluye En Curso
              </button>
            </div>
          </div>

          {/* Toggle Fondo de Apertura (vital para cuadre semanal!) */}
          <label
            className="flex items-center gap-2 bg-amber-50 border border-amber-200 text-amber-950 px-3 py-1.5 rounded-xl text-[11px] font-bold cursor-pointer select-none"
            title="En cuadres de varios días el fondo de apertura (ej. $200) suele reutilizarse cada día. Actívalo para ver el efectivo neto real que debes recoger."
          >
            <input
              type="checkbox"
              checked={excludeOpeningFloat}
              onChange={(e) => setExcludeOpeningFloat(e.target.checked)}
              className="rounded border-amber-400 text-amber-600 focus:ring-0"
            />
            <span>Excluir fondos de apertura (ideal para cuadre semanal)</span>
          </label>
        </div>

        {/* FILTRO POR OPERADORES (CHIPS MULTI-SELECCIÓN) */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
          <span className="text-[11px] font-black uppercase text-slate-500 flex items-center gap-1 mr-1">
            <Users className="w-3.5 h-3.5 text-indigo-600" />
            Operadores:
          </span>
          <button
            type="button"
            onClick={() => setSelectedOperators([])}
            className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition-all cursor-pointer border ${
              selectedOperators.length === 0
                ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
            }`}
          >
            Todos ({allOperators.length})
          </button>
          {allOperators.map(op => {
            const active = selectedOperators.includes(op);
            return (
              <button
                key={op}
                type="button"
                onClick={() => toggleOperator(op)}
                className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition-all cursor-pointer border ${
                  active
                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/50'
                }`}
              >
                {active ? '✓ ' : ''}{op}
              </button>
            );
          })}
        </div>
      </div>

      {/* RESUMEN GLOBAL SUPERIOR (BANNER EJECUTIVO) */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white rounded-2xl p-5 shadow-md">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-center">
          <div>
            <span className="text-[10px] font-mono uppercase tracking-wider text-indigo-300 font-bold">
              Cierres Evaluados ({totals.cierresCount})
            </span>
            <div className="text-3xl font-black font-mono text-white mt-0.5">
              ${totals.ventasTotalesUsd.toFixed(2)}
            </div>
            <span className="text-[11px] text-slate-300">
              Ventas netas · {totals.ticketsCount} facturas · Utilidad est.: <strong className="text-emerald-300">${totals.utilidadUsd.toFixed(2)}</strong>
            </span>
          </div>

          <div className="bg-white/10 border border-white/15 rounded-xl p-3">
            <span className="text-[10px] font-mono uppercase text-emerald-300 font-bold block">
              💵 Total Físico a Tener ({totals.fisicoPct.toFixed(1)}%)
            </span>
            <div className="text-lg font-black font-mono text-white mt-0.5">
              ${totals.fisicoUsdObjetivo.toFixed(2)} <span className="text-xs font-normal text-slate-300">+</span> {formatBs(totals.fisicoVesObjetivo)}
            </div>
            <span className="text-[10px] text-slate-300">
              {excludeOpeningFloat ? 'Flujo neto del período (sin apertura)' : 'Incluye fondos de apertura'}
            </span>
          </div>

          <div className="bg-white/10 border border-white/15 rounded-xl p-3">
            <span className="text-[10px] font-mono uppercase text-sky-300 font-bold block">
              💳 Total Digital / Bancos ({totals.digitalPct.toFixed(1)}%)
            </span>
            <div className="text-lg font-black font-mono text-white mt-0.5">
              {formatBs(totals.totalDigitalVes)}
            </div>
            <span className="text-[10px] text-sky-200 font-mono">
              + ${totals.totalDigitalUsd.toFixed(2)} en medios USD · Eq. ~${totals.digitalEquivUsd.toFixed(2)}
            </span>
          </div>

          <div className="bg-white/10 border border-white/15 rounded-xl p-3">
            <span className="text-[10px] font-mono uppercase text-amber-300 font-bold block">
              ⚖️ Balance de Cuadre (Real vs Esperado)
            </span>
            <div className={`text-lg font-black font-mono mt-0.5 ${totals.diffUsd < -0.5 ? 'text-rose-400' : totals.diffUsd > 0.5 ? 'text-emerald-300' : 'text-emerald-200'}`}>
              {totals.diffUsd >= 0 ? '+' : ''}${totals.diffUsd.toFixed(2)}
            </div>
            <span className="text-[10px] text-slate-300 font-mono">
              Bs dif.: {totals.diffVes >= 0 ? '+' : ''}{formatBs(totals.diffVes)}
            </span>
          </div>
        </div>

        {/* Barra visual proporcional Físico vs Digital vs Crédito */}
        <div className="mt-4 space-y-1">
          <div className="w-full h-3 bg-slate-800 rounded-full overflow-hidden flex">
            <div
              className="bg-emerald-400 h-full transition-all duration-300"
              style={{ width: `${Math.min(100, totals.fisicoPct)}%` }}
              title={`Efectivo Físico: ${totals.fisicoPct.toFixed(1)}%`}
            />
            <div
              className="bg-sky-400 h-full transition-all duration-300"
              style={{ width: `${Math.min(100, totals.digitalPct)}%` }}
              title={`Medios Digitales/Banco: ${totals.digitalPct.toFixed(1)}%`}
            />
            {totals.creditoPct > 0 && (
              <div
                className="bg-rose-400 h-full transition-all duration-300"
                style={{ width: `${Math.min(100, totals.creditoPct)}%` }}
                title={`Crédito Clientes: ${totals.creditoPct.toFixed(1)}%`}
              />
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between text-[10px] font-mono text-slate-300">
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-emerald-400 inline-block" /> Físico: {totals.fisicoPct.toFixed(1)}%</span>
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-sky-400 inline-block" /> Digital / Bancos: {totals.digitalPct.toFixed(1)}%</span>
            {totals.creditoUsd > 0 && (
              <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-rose-400 inline-block" /> Crédito CxC: {totals.creditoPct.toFixed(1)}%</span>
            )}
          </div>
        </div>
      </div>

      {/* BLOQUE 1: EFECTIVO FÍSICO ($ Y Bs) + BLOQUE 2: TODOS LOS MEDIOS DIGITALES / BANCARIOS */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* EFECTIVO FÍSICO EN CAJA */}
        <div className="xl:col-span-4 space-y-3">
          <div className="bg-white border-2 border-emerald-200 rounded-2xl p-4 shadow-xs space-y-3">
            <div className="flex items-center justify-between border-b border-emerald-100 pb-2">
              <h3 className="text-xs font-black uppercase text-emerald-800 flex items-center gap-1.5">
                <Banknote className="w-4 h-4 text-emerald-600" />
                Efectivo Físico $ (USD)
              </h3>
              <span className="text-[10px] font-bold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full">
                En Billetes $
              </span>
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase text-slate-400 block">
                {excludeOpeningFloat ? 'Deberías tener (Neto del período)' : 'Deberías tener (Incl. Aperturas)'}
              </span>
              <div className="text-3xl font-black font-mono text-emerald-700">
                ${totals.fisicoUsdObjetivo.toFixed(2)}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs font-mono bg-slate-50 p-2.5 rounded-xl border border-slate-100">
              <div>
                <span className="text-[10px] text-slate-400 block font-sans">Declarado Físico</span>
                <strong className="text-slate-800">${totals.fisicoDeclaradoUsd.toFixed(2)}</strong>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block font-sans">Diferencia Acum.</span>
                <strong className={totals.diffUsd < -0.5 ? 'text-rose-600' : totals.diffUsd > 0.5 ? 'text-emerald-600' : 'text-slate-700'}>
                  {totals.diffUsd >= 0 ? '+' : ''}${totals.diffUsd.toFixed(2)}
                </strong>
              </div>
            </div>
            {excludeOpeningFloat && totals.aperturaUsd > 0 && (
              <p className="text-[10px] text-slate-400">
                * Fondos de apertura excluidos: <strong className="font-mono">${totals.aperturaUsd.toFixed(2)}</strong> ({totals.cierresCount} cierres).
              </p>
            )}
          </div>

          <div className="bg-white border-2 border-teal-200 rounded-2xl p-4 shadow-xs space-y-3">
            <div className="flex items-center justify-between border-b border-teal-100 pb-2">
              <h3 className="text-xs font-black uppercase text-teal-800 flex items-center gap-1.5">
                <Banknote className="w-4 h-4 text-teal-600" />
                Efectivo Físico Bs (VES)
              </h3>
              <span className="text-[10px] font-bold bg-teal-100 text-teal-800 px-2 py-0.5 rounded-full">
                En Billetes Bs
              </span>
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase text-slate-400 block">
                {excludeOpeningFloat ? 'Deberías tener (Neto del período)' : 'Deberías tener (Incl. Aperturas)'}
              </span>
              <div className="text-2xl font-black font-mono text-teal-700">
                {formatBs(totals.fisicoVesObjetivo)}
              </div>
              <span className="text-[11px] font-mono text-slate-400">
                Ref. aprox: ${(totals.fisicoVesObjetivo / effectiveRate).toFixed(2)}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs font-mono bg-slate-50 p-2.5 rounded-xl border border-slate-100">
              <div>
                <span className="text-[10px] text-slate-400 block font-sans">Declarado Físico</span>
                <strong className="text-slate-800">{formatBs(totals.fisicoDeclaradoVes)}</strong>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block font-sans">Diferencia Acum.</span>
                <strong className={totals.diffVes < -1 ? 'text-rose-600' : totals.diffVes > 1 ? 'text-emerald-600' : 'text-slate-700'}>
                  {totals.diffVes >= 0 ? '+' : ''}{formatBs(totals.diffVes)}
                </strong>
              </div>
            </div>
          </div>
        </div>

        {/* DESGLOSE POR MEDIO DE PAGO DIGITAL / PUNTO / BIOPAGO / BANCOS */}
        <div className="xl:col-span-8 bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex flex-col justify-between">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2.5 mb-3">
            <h3 className="text-xs font-black uppercase text-slate-800 flex items-center gap-1.5">
              <BarChart3 className="w-4 h-4 text-indigo-600" />
              Desglose Digital y Bancario (Cuánto debes tener en cada Punto / Cuenta)
            </h3>
            <span className="text-[11px] font-mono font-bold text-slate-500">
              Tasa ref.: Bs {effectiveRate.toFixed(2)}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {digitalMethods.map(m => {
              const Icon = m.icon;
              const pct = totals.grandEquivUsd > 0 ? (m.equivUsd / totals.grandEquivUsd) * 100 : 0;
              const hasValue = m.amount > 0.005;
              return (
                <div
                  key={m.key}
                  className={`rounded-xl border p-3 transition-all ${
                    hasValue
                      ? 'bg-white border-slate-200 shadow-2xs hover:border-indigo-300'
                      : 'bg-slate-50/70 border-slate-100 opacity-55'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 mb-1.5">
                    <span className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5 truncate">
                      <Icon className="w-3.5 h-3.5 text-indigo-600 flex-shrink-0" />
                      <span className="truncate">{m.label}</span>
                    </span>
                    <span className="text-[10px] font-mono font-bold text-slate-400">
                      {pct.toFixed(1)}%
                    </span>
                  </div>
                  <div className={`text-lg font-black font-mono ${hasValue ? 'text-slate-900' : 'text-slate-400'}`}>
                    {m.currency === 'VES' ? formatBs(m.amount) : `$${m.amount.toFixed(2)}`}
                  </div>
                  {m.currency === 'VES' && (
                    <div className="text-[10px] font-mono text-slate-400">
                      Ref.: ${m.equivUsd.toFixed(2)}
                    </div>
                  )}
                  <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden mt-2">
                    <div
                      className={`h-full rounded-full ${m.barClass}`}
                      style={{ width: `${Math.min(100, Math.max(hasValue ? 4 : 0, pct * 1.5))}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* TABLA 1: RESUMEN POR OPERADOR (CLICKEABLE PARA FILTRAR) */}
      {operatorSummary.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-xs font-black uppercase text-slate-700 flex items-center gap-1.5">
              <Users className="w-4 h-4 text-indigo-600" />
              Consolidado por Operador ({operatorSummary.length})
            </h3>
            <span className="text-[11px] text-slate-400">💡 Haz clic en un operador para filtrar solo sus cierres</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-100 text-[10px] font-black uppercase text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5">Operador</th>
                  <th className="px-3 py-2.5 text-center">Cierres</th>
                  <th className="px-3 py-2.5 text-right">Ventas Netas</th>
                  <th className="px-3 py-2.5 text-right text-emerald-700">Efectivo $</th>
                  <th className="px-3 py-2.5 text-right text-teal-700">Efectivo Bs</th>
                  <th className="px-3 py-2.5 text-right text-blue-700">Punto Bs</th>
                  <th className="px-3 py-2.5 text-right text-teal-800">Biopago Bs</th>
                  <th className="px-3 py-2.5 text-right text-indigo-700">Pago Móvil Bs</th>
                  <th className="px-3 py-2.5 text-right text-purple-700">Digital $</th>
                  <th className="px-3 py-2.5 text-right">Dif. Acum. $</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono">
                {operatorSummary.map(op => {
                  const isFocused = selectedOperators.length === 1 && selectedOperators[0] === op.usuario;
                  return (
                    <tr
                      key={op.usuario}
                      onClick={() => setSelectedOperators(isFocused ? [] : [op.usuario])}
                      className={`cursor-pointer transition-colors ${
                        isFocused ? 'bg-indigo-50/80' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="px-4 py-2.5 font-sans font-bold text-slate-900">
                        {op.usuario}
                        {isFocused && <span className="ml-2 text-[10px] bg-indigo-600 text-white px-1.5 py-0.5 rounded">Filtrado</span>}
                      </td>
                      <td className="px-3 py-2.5 text-center font-bold">{op.cierres}</td>
                      <td className="px-3 py-2.5 text-right font-black text-slate-900">${op.ventasUsd.toFixed(2)}</td>
                      <td className="px-3 py-2.5 text-right font-bold text-emerald-700">${op.fisicoUsd.toFixed(2)}</td>
                      <td className="px-3 py-2.5 text-right text-teal-700">{formatBs(op.fisicoVes)}</td>
                      <td className="px-3 py-2.5 text-right text-blue-700">{formatBs(op.puntoVes)}</td>
                      <td className="px-3 py-2.5 text-right text-teal-800">{formatBs(op.biopagoVes)}</td>
                      <td className="px-3 py-2.5 text-right text-indigo-700">{formatBs(op.pagoMovilVes)}</td>
                      <td className="px-3 py-2.5 text-right text-purple-700">${op.otrosDigitalUsd.toFixed(2)}</td>
                      <td className={`px-3 py-2.5 text-right font-black ${op.diffUsd < -0.5 ? 'text-rose-600' : op.diffUsd > 0.5 ? 'text-emerald-600' : 'text-slate-500'}`}>
                        {op.diffUsd >= 0 ? '+' : ''}${op.diffUsd.toFixed(2)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TABLA 2: DETALLE CIERRE POR CIERRE */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-black uppercase text-slate-700 flex items-center gap-1.5">
            <Filter className="w-4 h-4 text-slate-500" />
            Desglose Individual por Cierre ({computedRows.length})
          </h3>
          <input
            type="text"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Buscar operador, fecha, caja..."
            className="bg-white border border-slate-300 rounded-lg px-3 py-1 text-xs font-sans focus:border-indigo-500 focus:outline-none w-56"
          />
        </div>

        <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-100 text-[10px] font-black uppercase text-slate-600 sticky top-0 z-10 border-b border-slate-200">
              <tr>
                <th className="px-3 py-2.5">Fecha Cierre</th>
                <th className="px-3 py-2.5">Operador</th>
                <th className="px-3 py-2.5 text-right">Ventas $</th>
                <th className="px-3 py-2.5 text-right text-emerald-700">Efec. $ Esp.</th>
                <th className="px-3 py-2.5 text-right">Dif. $</th>
                <th className="px-3 py-2.5 text-right text-teal-700">Efec. Bs</th>
                <th className="px-3 py-2.5 text-right text-blue-700">Punto Bs</th>
                <th className="px-3 py-2.5 text-right text-teal-800">Biopago Bs</th>
                <th className="px-3 py-2.5 text-right text-indigo-700">Pago Móvil Bs</th>
                <th className="px-3 py-2.5 text-right text-purple-700">Digital $</th>
                <th className="px-3 py-2.5 text-center">Ver</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono">
              {computedRows.length === 0 ? (
                <tr>
                  <td colSpan={11} className="text-center py-12 font-sans text-slate-400">
                    No hay cierres que coincidan con el rango de fechas y operadores seleccionados.
                  </td>
                </tr>
              ) : (
                computedRows.map(r => (
                  <tr key={r.cierre.id} className="hover:bg-slate-50 transition-colors">
                    <td className="px-3 py-2 text-slate-700 whitespace-nowrap">
                      <span className="font-bold">{r.dateStr}</span>
                      {r.isOpen && (
                        <span className="ml-1.5 text-[9px] bg-emerald-100 text-emerald-800 font-sans font-black px-1.5 py-0.5 rounded">
                          EN CURSO
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 font-sans font-bold text-slate-800 whitespace-nowrap">
                      {r.usuario} <span className="text-[10px] font-mono text-slate-400">{r.terminal}</span>
                    </td>
                    <td className="px-3 py-2 text-right font-black text-slate-900">${r.ventasTotalesUsd.toFixed(2)}</td>
                    <td className="px-3 py-2 text-right font-bold text-emerald-700">
                      ${(excludeOpeningFloat ? r.netoEfectivoUsd : r.esperadoCajaUsd).toFixed(2)}
                    </td>
                    <td className={`px-3 py-2 text-right font-bold ${r.diffUsd < -0.5 ? 'text-rose-600' : r.diffUsd > 0.5 ? 'text-emerald-600' : 'text-slate-500'}`}>
                      {r.isOpen ? '—' : `${r.diffUsd >= 0 ? '+' : ''}$${r.diffUsd.toFixed(2)}`}
                    </td>
                    <td className="px-3 py-2 text-right text-teal-700">
                      {formatBs(excludeOpeningFloat ? r.netoEfectivoVes : r.esperadoCajaVes)}
                    </td>
                    <td className="px-3 py-2 text-right text-blue-700">{formatBs(r.puntoVes)}</td>
                    <td className="px-3 py-2 text-right text-teal-800">{formatBs(r.biopagoVes)}</td>
                    <td className="px-3 py-2 text-right text-indigo-700">{formatBs(r.pagoMovilVes)}</td>
                    <td className="px-3 py-2 text-right text-purple-700">
                      ${(r.zelleUsd + r.binanceUsd + r.paypalUsd + r.casheaUsd + r.tarjetaUsd).toFixed(2)}
                    </td>
                    <td className="px-3 py-2 text-center">
                      <button
                        type="button"
                        onClick={() => onInspectCierre(r.cierre)}
                        className="p-1.5 rounded-lg bg-slate-100 hover:bg-indigo-600 hover:text-white text-slate-600 transition-colors cursor-pointer"
                        title="Abrir comprobante detallado de este cierre"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {computedRows.length > 0 && (
              <tfoot className="bg-slate-900 text-white font-mono text-xs font-black sticky bottom-0 z-10">
                <tr>
                  <td colSpan={2} className="px-3 py-2.5 font-sans uppercase">
                    TOTALES CONSOLIDADOS ({totals.cierresCount} cierres)
                  </td>
                  <td className="px-3 py-2.5 text-right">${totals.ventasTotalesUsd.toFixed(2)}</td>
                  <td className="px-3 py-2.5 text-right text-emerald-300">${totals.fisicoUsdObjetivo.toFixed(2)}</td>
                  <td className={`px-3 py-2.5 text-right ${totals.diffUsd < -0.5 ? 'text-rose-400' : 'text-emerald-300'}`}>
                    {totals.diffUsd >= 0 ? '+' : ''}${totals.diffUsd.toFixed(2)}
                  </td>
                  <td className="px-3 py-2.5 text-right text-teal-300">{formatBs(totals.fisicoVesObjetivo)}</td>
                  <td className="px-3 py-2.5 text-right text-sky-300">{formatBs(totals.puntoVes)}</td>
                  <td className="px-3 py-2.5 text-right text-teal-200">{formatBs(totals.biopagoVes)}</td>
                  <td className="px-3 py-2.5 text-right text-indigo-300">{formatBs(totals.pagoMovilVes)}</td>
                  <td className="px-3 py-2.5 text-right text-purple-300">${totals.totalDigitalUsd.toFixed(2)}</td>
                  <td className="px-3 py-2.5 text-center">
                    {Math.abs(totals.diffUsd) <= 0.5 ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 mx-auto" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-amber-400 mx-auto" />
                    )}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}
