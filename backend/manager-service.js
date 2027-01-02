import {
  getSales, getCierres, getOpenCajas, getProducts, getClients,
  getProveedores, getCompras, getPagosProveedores, getAbonos,
  getTasaHistory, getCompanyConfig, getGastosOperativos, getAccionistas, getInversiones,
  getMovimientosCajaByCajaId
} from './db-store.js';

function getTodayString() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function extractYMD(dateStr) {
  if (!dateStr) return '';
  const m = String(dateStr).trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : String(dateStr).substring(0, 10);
}

function isYMDInRange(ymd, desde, hasta) {
  if (!ymd) return false;
  if (desde && ymd < desde) return false;
  if (hasta && ymd > hasta) return false;
  return true;
}

function shiftDateYMD(ymd, deltaDays) {
  const parts = String(ymd).split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return getTodayString();
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  d.setDate(d.getDate() + deltaDays);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Returns Executive KPIs for the Manager Mobile Dashboard in real time or for a date range
 */
export async function getManagerKPIs(desdeParam = null, hastaParam = null) {
  const todayStr = getTodayString();
  const desde = (desdeParam && /^\d{4}-\d{2}-\d{2}$/.test(String(desdeParam))) ? String(desdeParam) : todayStr;
  const hasta = (hastaParam && /^\d{4}-\d{2}-\d{2}$/.test(String(hastaParam))) ? String(hastaParam) : desde;
  const rangeStart = desde <= hasta ? desde : hasta;
  const rangeEnd = desde <= hasta ? hasta : desde;
  const isToday = rangeStart === todayStr && rangeEnd === todayStr;

  const [sales, products, clients, proveedores, openCajas, cierres, tasas, config] = await Promise.all([
    getSales(null),
    getProducts(),
    getClients(),
    getProveedores(),
    getOpenCajas(),
    getCierres(),
    getTasaHistory(),
    getCompanyConfig()
  ]);

  const latestTasa = tasas && tasas.length > 0 ? tasas[tasas.length - 1] : { tasa_cobro: 36.5, tasa_vuelto: 36.5 };
  const fallbackRate = parseFloat(latestTasa.tasa_cobro) || 36.5;

  // Map products by ID and barcode for instant cost lookup
  const productCostMap = new Map();
  for (const p of products) {
    if (p.id) productCostMap.set(String(p.id), parseFloat(p.precio_costo_usd) || 0);
    if (p.codigo_barras_clave) productCostMap.set(String(p.codigo_barras_clave), parseFloat(p.precio_costo_usd) || 0);
    if (p.barcode) productCostMap.set(String(p.barcode), parseFloat(p.precio_costo_usd) || 0);
  }

  // Filter sales for selected date range (non-annulled)
  const periodSales = sales.filter(s => {
    const sDate = extractYMD(s.fecha);
    const inRange = isYMDInRange(sDate, rangeStart, rangeEnd);
    const isNotAnnulled = s.estatus !== 'Anulada' && s.status !== 'Anulada';
    return inRange && isNotAnnulled;
  });

  // Previous day/period comparison
  const dStart = new Date(rangeStart + 'T00:00:00');
  const dEnd = new Date(rangeEnd + 'T00:00:00');
  const spanDays = Math.max(1, Math.round((dEnd.getTime() - dStart.getTime()) / 86400000) + 1);
  const prevEnd = shiftDateYMD(rangeStart, -1);
  const prevStart = shiftDateYMD(prevEnd, -(spanDays - 1));

  const prevPeriodSales = sales.filter(s => {
    const sDate = extractYMD(s.fecha);
    return isYMDInRange(sDate, prevStart, prevEnd) && s.estatus !== 'Anulada' && s.status !== 'Anulada';
  });

  // Count closed shifts in the selected date range
  const cajasCerradasPeriodoCount = (cierres || []).filter(c => {
    if (c.status === 'Abierta') return false;
    const cYMD = extractYMD(c.fechaCierre || c.fechaApertura || c.fecha);
    return isYMDInRange(cYMD, rangeStart, rangeEnd);
  }).length;

  let totalVentasUSD = 0;
  let totalVentasVES = 0;
  let totalCostoUSD = 0;
  let totalTickets = 0;
  const productSalesCount = new Map();

  const paymentMethodsTotal = {
    efectivo_usd: 0,
    efectivo_ves: 0,
    debito: 0,
    pago_movil: 0,
    biopago: 0,
    transferencia: 0,
    zelle: 0,
    binance: 0,
    paypal: 0,
    cashea: 0,
    credito: 0,
    otros: 0
  };

  const paymentMethodsVES = {
    efectivo_ves: 0,
    debito: 0,
    pago_movil: 0,
    biopago: 0,
    transferencia: 0
  };

  const hourlyDistribution = Array.from({ length: 24 }, (_, i) => ({
    hour: `${String(i).padStart(2, '0')}:00`,
    totalUSD: 0,
    tickets: 0
  }));

  for (const s of periodSales) {
    const isDev = String(s.factura_nro || '').toUpperCase().startsWith('DEV-');
    const mult = isDev ? -1 : 1;
    const saleUsd = Math.abs(parseFloat(s.total_usd ?? s.totalUSD ?? 0) || 0) * mult;
    const saleVes = Math.abs(parseFloat(s.total_ves ?? s.totalVES ?? 0) || 0) * mult;
    const saleRate = parseFloat(s.tasa_cambio || 0) > 0
      ? parseFloat(s.tasa_cambio)
      : (Math.abs(saleUsd) > 0 && Math.abs(saleVes) > 0 ? Math.abs(saleVes / saleUsd) : fallbackRate);

    totalVentasUSD += saleUsd;
    totalVentasVES += saleVes;
    if (!isDev) totalTickets += 1;

    // Calculate estimated cost
    let saleCost = 0;
    const items = s.items || [];
    for (const it of items) {
      const pId = it.product?.id || it.productId || it.product_id;
      const barcode = it.product?.barcode || it.product?.codigo_barras_clave;
      const cost = productCostMap.get(String(pId)) || productCostMap.get(String(barcode)) || (parseFloat(it.product?.precio_costo_usd) || 0);
      const qty = Math.abs(parseFloat(it.qty ?? it.cantidad ?? 1) || 1);
      const lineCost = cost * qty * mult;
      saleCost += lineCost;

      if (!isDev) {
        const pName = it.product?.description || it.description || `Producto #${pId || 'Desc'}`;
        const existing = productSalesCount.get(pName) || { name: pName, qty: 0, totalUSD: 0, image: it.product?.imagen_url || '' };
        existing.qty += qty;
        existing.totalUSD += (parseFloat(it.priceUSD ?? it.precio_unitario_usd ?? 0) || 0) * qty;
        productSalesCount.set(pName, existing);
      }
    }

    // If cost couldn't be calculated from items, estimate default 30% margin
    if (saleCost === 0 && saleUsd !== 0) {
      saleCost = saleUsd * 0.70;
    }
    totalCostoUSD += saleCost;

    // Payment methods aggregation — read s.pagos (db-store format) OR s.payments (legacy)
    const payments = (Array.isArray(s.pagos) && s.pagos.length > 0)
      ? s.pagos
      : (Array.isArray(s.payments) ? s.payments : []);

    if (payments.length > 0) {
      for (const p of payments) {
        const method = String(p.metodo || p.metodo_pago || p.method || '').toLowerCase().trim();
        let amtUSD = Math.abs(parseFloat(p.montoUSD ?? p.monto_usd ?? p.monto ?? p.amountUSD ?? p.amount ?? 0) || 0);
        let amtVES = Math.abs(parseFloat(p.montoVES ?? p.monto_ves ?? p.amountVES ?? 0) || 0);

        const isBsMethod = method === 'efectivobs' || method.includes('efectivobs') || method.includes('efectivo_ves') || method.includes('bolivar') ||
          method.includes('pagomovil') || method.includes('pago_movil') || method.includes('movil') ||
          method.includes('tarjetabs') || method.includes('punto') || method.includes('debito') ||
          method.includes('biopago') || method.includes('transferencia');

        if (isBsMethod) {
          if (amtUSD <= 0 && amtVES > 0 && saleRate > 0) {
            amtUSD = amtVES / saleRate;
          } else if (amtVES <= 0 && amtUSD > 0 && saleRate > 0) {
            amtVES = amtUSD * saleRate;
          }
        } else {
          if (amtUSD <= 0 && amtVES > 0 && saleRate > 0) {
            amtUSD = amtVES / saleRate;
          }
        }

        const signedUSD = amtUSD * mult;
        const signedVES = amtVES * mult;

        if (method === 'efectivo$' || method.includes('efectivo$') || method.includes('efectivousd') || method.includes('efectivo_usd') || method.includes('dolar') || (method.includes('efectivo') && !method.includes('bs') && !method.includes('ves'))) {
          paymentMethodsTotal.efectivo_usd += signedUSD;
        } else if (method === 'efectivobs' || method.includes('efectivobs') || method.includes('efectivo_ves') || method.includes('bolivar') || (method.includes('efectivo') && (method.includes('bs') || method.includes('ves')))) {
          paymentMethodsTotal.efectivo_ves += signedUSD;
          paymentMethodsVES.efectivo_ves += signedVES;
        } else if (method.includes('pagomovil') || method.includes('pago_movil') || method.includes('movil')) {
          paymentMethodsTotal.pago_movil += signedUSD;
          paymentMethodsVES.pago_movil += signedVES;
        } else if (method.includes('biopago')) {
          paymentMethodsTotal.biopago += signedUSD;
          paymentMethodsVES.biopago += signedVES;
        } else if (method.includes('transferencia')) {
          paymentMethodsTotal.transferencia += signedUSD;
          paymentMethodsVES.transferencia += signedVES;
        } else if (method.includes('debito') || method.includes('punto') || method.includes('tarjeta')) {
          paymentMethodsTotal.debito += signedUSD;
          if (!method.includes('$') && !method.includes('usd')) {
            paymentMethodsVES.debito += signedVES;
          }
        } else if (method.includes('zelle')) {
          paymentMethodsTotal.zelle += signedUSD;
        } else if (method.includes('binance')) {
          paymentMethodsTotal.binance += signedUSD;
        } else if (method.includes('paypal')) {
          paymentMethodsTotal.paypal += signedUSD;
        } else if (method.includes('cashea')) {
          paymentMethodsTotal.cashea += signedUSD;
        } else if (method.includes('credito')) {
          paymentMethodsTotal.credito += signedUSD;
        } else {
          paymentMethodsTotal.otros += signedUSD;
        }
      }

      // Subtract change given from drawer cash so collected cash reflects net cash kept
      if (!isDev) {
        const vUsd = parseFloat(s.vueltoUSD ?? s.vuelto_usd ?? 0) || 0;
        const vVes = parseFloat(s.vueltoVES ?? s.vuelto_ves ?? 0) || 0;
        if (vUsd > 0) {
          paymentMethodsTotal.efectivo_usd = Math.max(0, paymentMethodsTotal.efectivo_usd - vUsd);
        }
        if (vVes > 0) {
          const vVesInUsd = saleRate > 0 ? vVes / saleRate : 0;
          paymentMethodsVES.efectivo_ves = Math.max(0, paymentMethodsVES.efectivo_ves - vVes);
          paymentMethodsTotal.efectivo_ves = Math.max(0, paymentMethodsTotal.efectivo_ves - vVesInUsd);
        }
      }
    } else {
      // Fallback only if sale has no payment records at all
      paymentMethodsTotal.efectivo_usd += saleUsd;
    }

    // Hourly distribution
    try {
      if (s.fecha && !isDev) {
        const hour = parseInt(s.fecha.substring(11, 13), 10);
        if (!isNaN(hour) && hour >= 0 && hour < 24) {
          hourlyDistribution[hour].totalUSD += saleUsd;
          hourlyDistribution[hour].tickets += 1;
        }
      }
    } catch (_) {}
  }

  // Round payment totals cleanly
  for (const k of Object.keys(paymentMethodsTotal)) {
    paymentMethodsTotal[k] = Math.round(paymentMethodsTotal[k] * 100) / 100;
  }
  for (const k of Object.keys(paymentMethodsVES)) {
    paymentMethodsVES[k] = Math.round(paymentMethodsVES[k] * 100) / 100;
  }

  const ticketPromedioUSD = totalTickets > 0 ? (totalVentasUSD / totalTickets) : 0;
  const utilidadBrutaUSD = totalVentasUSD - totalCostoUSD;
  const margenPorcentaje = totalVentasUSD > 0 ? ((utilidadBrutaUSD / totalVentasUSD) * 100) : 0;

  // Top 5 Products
  const topProducts = Array.from(productSalesCount.values())
    .sort((a, b) => b.qty - a.qty)
    .slice(0, 5)
    .map(p => ({ ...p, totalUSD: Math.round(p.totalUSD * 100) / 100 }));

  // Accounts Receivable (CxC)
  const totalCxC_USD = clients.reduce((acc, c) => acc + (parseFloat(c.saldo_pendiente) || 0), 0);
  const clientsMorososCount = clients.filter(c => (parseFloat(c.saldo_pendiente) || 0) > 0).length;

  // Accounts Payable (CxP)
  const totalCxP_USD = proveedores.reduce((acc, p) => acc + (parseFloat(p.saldo_pendiente_usd) || 0), 0);

  // Previous period total
  const yesterdayTotalUSD = prevPeriodSales.reduce((acc, s) => {
    const isDev = String(s.factura_nro || '').toUpperCase().startsWith('DEV-');
    const val = Math.abs(parseFloat(s.total_usd ?? s.totalUSD ?? 0) || 0);
    return acc + (isDev ? -val : val);
  }, 0);
  const growthPercentage = yesterdayTotalUSD > 0
    ? (((totalVentasUSD - yesterdayTotalUSD) / yesterdayTotalUSD) * 100)
    : 0;

  return {
    today: todayStr,
    dateRange: {
      desde: rangeStart,
      hasta: rangeEnd,
      isToday
    },
    company: {
      name: config.nombre_comercio || 'WinterPOS Comercio',
      rif: config.rif || 'J-00000000',
      phone: config.telefono || ''
    },
    tasa: {
      cobro: fallbackRate,
      vuelto: parseFloat(latestTasa.tasa_vuelto) || fallbackRate
    },
    kpis: {
      totalVentasUSD: Math.round(totalVentasUSD * 100) / 100,
      totalVentasVES: Math.round(totalVentasVES * 100) / 100,
      utilidadBrutaUSD: Math.round(utilidadBrutaUSD * 100) / 100,
      margenPorcentaje: Math.round(margenPorcentaje * 10) / 10,
      totalTickets,
      ticketPromedioUSD: Math.round(ticketPromedioUSD * 100) / 100,
      yesterdayTotalUSD: Math.round(yesterdayTotalUSD * 100) / 100,
      growthPercentage: Math.round(growthPercentage * 10) / 10,
      cajasAbiertasCount: openCajas.length,
      cajasCerradasPeriodoCount,
      totalCxC_USD: Math.round(totalCxC_USD * 100) / 100,
      clientsMorososCount,
      totalCxP_USD: Math.round(totalCxP_USD * 100) / 100
    },
    paymentMethods: paymentMethodsTotal,
    paymentMethodsVES,
    topProducts,
    hourlyDistribution: hourlyDistribution.filter(h => h.totalUSD > 0 || (parseInt(h.hour) >= 8 && parseInt(h.hour) <= 20))
  };
}

/**
 * Returns Live Cash Registers data for all active terminals
 */
export async function getManagerCajasLive() {
  const openCajas = await getOpenCajas();
  const allSales = await getSales(1000);
  const todayStr = getTodayString();

  const result = [];
  for (const c of openCajas) {
    const termName = c.terminal || c.estacion_nombre || 'CAJA_01';
    const cId = c.id;
    const fechaApertura = c.fechaApertura || c.fecha_apertura || '';
    const aperturaYMD = fechaApertura ? fechaApertura.substring(0, 10) : todayStr;

    // Filter sales assigned to this cash drawer session
    const cajaSales = allSales.filter(s => {
      if (s.estatus === 'Anulada') return false;
      // 1. Direct match by exact caja_id session
      if (s.caja_id && String(s.caja_id) === String(cId)) return true;
      // 2. Terminal name match and sale date on or after shift opening date
      const sTerm = String(s.terminal || '').trim().toUpperCase();
      const cTerm = String(termName).trim().toUpperCase();
      if (sTerm && cTerm && sTerm === cTerm) {
        const sYMD = s.fecha ? s.fecha.substring(0, 10) : '';
        return !sYMD || sYMD >= aperturaYMD;
      }
      return false;
    });

    let salesUsd = 0;
    let salesVes = 0;
    let cashSalesUsd = 0;
    let cashSalesVes = 0;
    let electronicUsd = 0;

    for (const s of cajaSales) {
      const isDev = String(s.factura_nro || '').toUpperCase().startsWith('DEV-');
      const mult = isDev ? -1 : 1;
      const sTotUsd = Math.abs(parseFloat(s.totalUSD ?? s.total_usd ?? 0) || 0) * mult;
      const sTotVes = Math.abs(parseFloat(s.totalVES ?? s.total_ves ?? 0) || 0) * mult;
      salesUsd += sTotUsd;
      salesVes += sTotVes;

      // Handle payments array (s.pagos or s.payments)
      const pagos = s.pagos || s.payments || [];
      for (const p of pagos) {
        const meth = String(p.metodo || p.metodo_pago || p.method || '').toLowerCase().trim();
        const pUsd = Math.abs(parseFloat(p.montoUSD ?? p.monto ?? p.monto_usd ?? p.amountUSD ?? 0) || 0) * mult;
        const pVes = Math.abs(parseFloat(p.montoVES ?? p.monto_ves ?? p.amountVES ?? 0) || 0) * mult;

        // Detection of cash payments ($ and Bs)
        const isCashUsd = meth === 'efectivo$' || meth === 'efectivo_usd' || meth === 'efectivousd' || (meth.includes('efectivo') && (meth.includes('$') || meth.includes('usd')));
        const isCashVes = meth === 'efectivobs' || meth === 'efectivo_ves' || meth === 'efectivoves' || (meth.includes('efectivo') && (meth.includes('bs') || meth.includes('ves')));
        const isGenericCash = meth === 'efectivo';

        if (isCashUsd || (isGenericCash && pUsd !== 0 && pVes === 0)) {
          cashSalesUsd += pUsd;
        } else if (isCashVes || (isGenericCash && pVes !== 0)) {
          cashSalesVes += pVes;
        } else {
          electronicUsd += pUsd;
        }
      }

      // If customer was given change from cash drawer, subtract change
      if (!isDev) {
        const vUsd = parseFloat(s.vueltoUSD ?? s.vuelto_usd ?? 0) || 0;
        const vVes = parseFloat(s.vueltoVES ?? s.vuelto_ves ?? 0) || 0;
        if (vUsd > 0) cashSalesUsd -= vUsd;
        if (vVes > 0) cashSalesVes -= vVes;
      }
    }

    // Cash Drawer Base amounts on Opening
    const aperturaUsd = parseFloat(c.montoAperturaUsd ?? c.monto_apertura_usd ?? 0) || 0;
    const aperturaVes = parseFloat(c.montoAperturaVes ?? c.monto_apertura_ves ?? 0) || 0;

    // Shift Cash In / Cash Out Movements
    let shiftEntradasUsd = 0;
    let shiftEntradasVes = 0;
    let shiftSalidasUsd = 0;
    let shiftSalidasVes = 0;

    try {
      const movs = await getMovimientosCajaByCajaId(cId);
      for (const m of movs) {
        const mUsd = parseFloat(m.monto_usd || 0);
        const mVes = parseFloat(m.monto_ves || 0);
        const tipo = String(m.tipo || '').toUpperCase();
        const mPago = String(m.metodo_pago || 'EFECTIVO').toUpperCase();
        const isCashUsd = mPago.includes('USD') || mPago.includes('$') || mPago === 'EFECTIVO';
        const isCashVes = mPago.includes('VES') || mPago.includes('BS');

        if (tipo === 'ENTRADA') {
          if (isCashUsd && mUsd > 0) shiftEntradasUsd += mUsd;
          if (isCashVes && mVes > 0) shiftEntradasVes += mVes;
        } else if (tipo === 'SALIDA' || tipo === 'DEVOLUCION') {
          if (isCashUsd && mUsd > 0) shiftSalidasUsd += mUsd;
          if (isCashVes && mVes > 0) shiftSalidasVes += mVes;
        }
      }
    } catch (movErr) {
      console.warn('Error reading live cash drawer movements:', movErr.message);
    }

    // Live Cash Expected in Drawer: Base + Cash Sales + Entradas - Salidas
    const cashExpectedUsd = Math.max(0, aperturaUsd + cashSalesUsd + shiftEntradasUsd - shiftSalidasUsd);
    const cashExpectedVes = Math.max(0, aperturaVes + cashSalesVes + shiftEntradasVes - shiftSalidasVes);

    result.push({
      id: c.id,
      terminal: termName,
      cajero: c.usuarioNombre || c.usuario_nombre || c.usuario || 'Operador',
      fechaApertura,
      aperturaUsd: Math.round(aperturaUsd * 100) / 100,
      aperturaVes: Math.round(aperturaVes * 100) / 100,
      salesUsd: Math.round(salesUsd * 100) / 100,
      salesVes: Math.round(salesVes * 100) / 100,
      cashSalesUsd: Math.round(cashSalesUsd * 100) / 100,
      cashSalesVes: Math.round(cashSalesVes * 100) / 100,
      cashExpectedUsd: Math.round(cashExpectedUsd * 100) / 100,
      cashExpectedVes: Math.round(cashExpectedVes * 100) / 100,
      electronicUsd: Math.round(electronicUsd * 100) / 100,
      entradasUsd: Math.round(shiftEntradasUsd * 100) / 100,
      salidasUsd: Math.round(shiftSalidasUsd * 100) / 100,
      totalTickets: cajaSales.filter(s => !String(s.factura_nro || '').toUpperCase().startsWith('DEV-')).length,
      status: 'Abierta'
    });
  }

  return result;
}

/**
 * Returns both Open (live) and Closed shifts for the selected date range
 */
export async function getManagerCajasResumen(desdeParam = null, hastaParam = null) {
  const todayStr = getTodayString();
  const desde = (desdeParam && /^\d{4}-\d{2}-\d{2}$/.test(String(desdeParam))) ? String(desdeParam) : todayStr;
  const hasta = (hastaParam && /^\d{4}-\d{2}-\d{2}$/.test(String(hastaParam))) ? String(hastaParam) : desde;
  const rangeStart = desde <= hasta ? desde : hasta;
  const rangeEnd = desde <= hasta ? hasta : desde;

  const [openCajas, allCierres, tasas] = await Promise.all([
    getManagerCajasLive(),
    getCierres(),
    getTasaHistory()
  ]);

  const latestTasa = tasas && tasas.length > 0 ? tasas[tasas.length - 1] : { tasa_cobro: 36.5 };
  const tasaDia = parseFloat(latestTasa.tasa_cobro) || 36.5;

  const closedCajas = (allCierres || [])
    .filter(c => {
      if (c.status === 'Abierta' || !c.fechaCierre) return false;
      const cierreYMD = extractYMD(c.fechaCierre || c.fechaApertura || c.fecha);
      return isYMDInRange(cierreYMD, rangeStart, rangeEnd);
    })
    .map(c => {
      const aperturaUsd = parseFloat(c.aperturaUsd ?? 0) || 0;
      const aperturaVes = parseFloat(c.aperturaVes ?? 0) || 0;
      const expectedUsd = parseFloat(c.expectedUsd ?? c.dineroEnCajaExpected ?? 0) || 0;
      const expectedVes = parseFloat(c.expectedVes ?? 0) || 0;
      const realUsd = parseFloat(c.realUsd ?? expectedUsd) || 0;
      const realVes = parseFloat(c.realVes ?? expectedVes) || 0;
      const diffUsd = c.diffUsd !== undefined ? parseFloat(c.diffUsd) : (realUsd - expectedUsd);
      const diffVes = c.diffVes !== undefined ? parseFloat(c.diffVes) : (realVes - expectedVes);
      const salesUsd = parseFloat(c.ventasTotalesUsd ?? c.ventaTotalUsd ?? 0) || 0;
      const salesVes = parseFloat(c.ventaTotalVes ?? (salesUsd * tasaDia)) || 0;

      const pagosEfectivoUsd = parseFloat(c.pagosEfectivoUsd ?? c.ventasEfectivoUsd ?? 0) || 0;
      const pagosEfectivoBsVes = parseFloat(c.pagosEfectivoBsVes ?? c.ventasEfectivoVes ?? 0) || 0;
      const pagosPuntoVes = parseFloat(c.pagosPuntoVes ?? 0) || 0;
      const pagosPagoMovilVes = parseFloat(c.pagosPagoMovilVes ?? 0) || 0;
      const pagosBiopagoVes = parseFloat(c.pagosBiopagoVes ?? 0) || 0;
      const pagosTransferenciaVes = parseFloat(c.pagosTransferenciaVes ?? 0) || 0;
      const pagosTarjetaUsd = parseFloat(c.pagosTarjetaUsd ?? 0) || 0;
      const pagosZelleUsd = parseFloat(c.pagosZelleUsd ?? 0) || 0;
      const pagosBinanceUsd = parseFloat(c.pagosBinanceUsd ?? 0) || 0;
      const pagosPayPalUsd = parseFloat(c.pagosPayPalUsd ?? 0) || 0;
      const pagosCreditoUsd = parseFloat(c.pagosCreditoUsd ?? 0) || 0;
      const pagosCasheaUsd = parseFloat(c.pagosCasheaUsd ?? 0) || 0;

      const electronicUsd =
        pagosTarjetaUsd + pagosZelleUsd + pagosBinanceUsd + pagosPayPalUsd + pagosCasheaUsd +
        ((pagosPuntoVes + pagosPagoMovilVes + pagosBiopagoVes + pagosTransferenciaVes) / (tasaDia > 0 ? tasaDia : 1));

      return {
        id: c.id,
        terminal: c.terminal || 'CAJA_PRINCIPAL',
        cajero: c.usuario || 'Operador',
        fechaApertura: c.fechaApertura || '',
        fechaCierre: c.fechaCierre || '',
        aperturaUsd: Math.round(aperturaUsd * 100) / 100,
        aperturaVes: Math.round(aperturaVes * 100) / 100,
        salesUsd: Math.round(salesUsd * 100) / 100,
        salesVes: Math.round(salesVes * 100) / 100,
        cashExpectedUsd: Math.round(expectedUsd * 100) / 100,
        cashExpectedVes: Math.round(expectedVes * 100) / 100,
        realUsd: Math.round(realUsd * 100) / 100,
        realVes: Math.round(realVes * 100) / 100,
        diffUsd: Math.round(diffUsd * 100) / 100,
        diffVes: Math.round(diffVes * 100) / 100,
        electronicUsd: Math.round(electronicUsd * 100) / 100,
        utilidadUsd: Math.round((parseFloat(c.utilidadUsd ?? 0) || 0) * 100) / 100,
        totalTickets: parseInt(c.totalTickets ?? c.salesCount ?? 0, 10) || 0,
        vueltosEntregadosUsd: Math.round((parseFloat(c.vueltosEntregadosUsd ?? 0) || 0) * 100) / 100,
        vueltosEntregadosVes: Math.round((parseFloat(c.vueltosEntregadosVes ?? 0) || 0) * 100) / 100,
        abonoClientesUsd: Math.round((parseFloat(c.abonoClientesUsd ?? 0) || 0) * 100) / 100,
        abonoClientesVes: Math.round((parseFloat(c.abonoClientesVes ?? 0) || 0) * 100) / 100,
        entradasUsd: Math.round((parseFloat(c.entradaEfectivoUsd ?? 0) || 0) * 100) / 100,
        salidasUsd: Math.round((parseFloat(c.salidaEfectivoUsd ?? 0) || 0) * 100) / 100,
        pagosEfectivoUsd: Math.round(pagosEfectivoUsd * 100) / 100,
        pagosEfectivoBsVes: Math.round(pagosEfectivoBsVes * 100) / 100,
        pagosPuntoVes: Math.round(pagosPuntoVes * 100) / 100,
        pagosPagoMovilVes: Math.round(pagosPagoMovilVes * 100) / 100,
        pagosBiopagoVes: Math.round(pagosBiopagoVes * 100) / 100,
        pagosTransferenciaVes: Math.round(pagosTransferenciaVes * 100) / 100,
        pagosTarjetaUsd: Math.round(pagosTarjetaUsd * 100) / 100,
        pagosZelleUsd: Math.round(pagosZelleUsd * 100) / 100,
        pagosBinanceUsd: Math.round(pagosBinanceUsd * 100) / 100,
        pagosPayPalUsd: Math.round(pagosPayPalUsd * 100) / 100,
        pagosCreditoUsd: Math.round(pagosCreditoUsd * 100) / 100,
        pagosCasheaUsd: Math.round(pagosCasheaUsd * 100) / 100,
        status: 'Cerrada'
      };
    })
    .sort((a, b) => String(b.fechaCierre || '').localeCompare(String(a.fechaCierre || '')));

  return {
    today: todayStr,
    dateRange: { desde: rangeStart, hasta: rangeEnd, isToday: rangeStart === todayStr && rangeEnd === todayStr },
    tasaDia,
    openCajas,
    closedCajas
  };
}

/**
 * Returns Critical Inventory Alerts (Out of Stock, Low Stock, Valuation)
 */
export async function getManagerInventoryAlerts() {
  const products = await getProducts();

  const outOfStock = [];
  const lowStock = [];
  let totalItemsCount = products.length;
  let totalValuationCostUSD = 0;
  let totalValuationDetailUSD = 0;

  for (const p of products) {
    const stock = parseFloat(p.stock_actual) || 0;
    const minStock = parseFloat(p.stock_minimo) || 0;
    const cost = parseFloat(p.precio_costo_usd) || 0;
    const detail = parseFloat(p.precio_detalle_usd) || 0;

    totalValuationCostUSD += stock * cost;
    totalValuationDetailUSD += stock * detail;

    if (stock <= 0) {
      outOfStock.push({
        id: p.id,
        barcode: p.codigo_barras_clave || p.barcode,
        description: p.descripcion || p.description,
        category: p.categoria || p.category || 'General',
        stock: 0,
        priceUSD: detail,
        image: p.imagen_url || ''
      });
    } else if (stock <= minStock && minStock > 0) {
      lowStock.push({
        id: p.id,
        barcode: p.codigo_barras_clave || p.barcode,
        description: p.descripcion || p.description,
        category: p.categoria || p.category || 'General',
        stock,
        minStock,
        priceUSD: detail,
        image: p.imagen_url || ''
      });
    }
  }

  return {
    totalItemsCount,
    valuationCostUSD: Math.round(totalValuationCostUSD * 100) / 100,
    valuationDetailUSD: Math.round(totalValuationDetailUSD * 100) / 100,
    outOfStockCount: outOfStock.length,
    lowStockCount: lowStock.length,
    outOfStockItems: outOfStock.slice(0, 50),
    lowStockItems: lowStock.slice(0, 50)
  };
}

/**
 * Returns Financial Overview (CxC, CxP, Inversiones, Gastos)
 */
export async function getManagerFinancialSummary() {
  const [clients, proveedores, gastos, accionistas, inversiones] = await Promise.all([
    getClients(),
    getProveedores(),
    getGastosOperativos(),
    getAccionistas(),
    getInversiones()
  ]);

  // All Debtor Clients (not truncated so totalCxC matches KPIs and all clients are inspectable)
  const allDebtors = clients
    .filter(c => (parseFloat(c.saldo_pendiente) || 0) > 0.001)
    .map(c => ({
      id: c.id,
      nombre: c.nombre,
      cedula_rif: c.cedula_rif,
      telefono: c.telefono,
      direccion: c.direccion || '',
      saldoPendiente: Math.round((parseFloat(c.saldo_pendiente) || 0) * 100) / 100,
      limiteCredito: Math.round((parseFloat(c.limite_credito) || 0) * 100) / 100
    }))
    .sort((a, b) => b.saldoPendiente - a.saldoPendiente);

  // All Creditor Suppliers (CxP)
  const allCreditors = proveedores
    .filter(p => (parseFloat(p.saldo_pendiente_usd) || 0) > 0.001)
    .map(p => ({
      id: p.id,
      razonSocial: p.razon_social,
      rif: p.rif,
      telefono: p.telefono,
      saldoPendienteUSD: Math.round((parseFloat(p.saldo_pendiente_usd) || 0) * 100) / 100,
      diasCredito: p.dias_credito || 0
    }))
    .sort((a, b) => b.saldoPendienteUSD - a.saldoPendienteUSD);

  const totalCxC_USD = Math.round(allDebtors.reduce((acc, d) => acc + d.saldoPendiente, 0) * 100) / 100;
  const totalCxP_USD = Math.round(allCreditors.reduce((acc, c) => acc + c.saldoPendienteUSD, 0) * 100) / 100;
  const totalGastosUSD = gastos.reduce((acc, g) => acc + (parseFloat(g.monto_usd) || 0), 0);
  const totalInversionesUSD = inversiones.reduce((acc, i) => acc + (parseFloat(i.monto_usd) || 0), 0);

  return {
    totalCxC_USD,
    totalCxP_USD,
    topDebtors: allDebtors,
    topCreditors: allCreditors,
    totalGastosUSD: Math.round(totalGastosUSD * 100) / 100,
    totalInversionesUSD: Math.round(totalInversionesUSD * 100) / 100,
    accionistasCount: accionistas.length,
    gastosRecientes: gastos.slice(0, 12)
  };
}

/**
 * Returns full Client History: items purchased, invoices (facturas), and payments (abonos)
 */
export async function getManagerClientHistory(clientIdParam, cedulaParam = '') {
  const [clients, allSales, allAbonos, tasas] = await Promise.all([
    getClients(),
    getSales(null),
    getAbonos(),
    getTasaHistory()
  ]);

  const latestTasa = tasas && tasas.length > 0 ? tasas[tasas.length - 1] : { tasa_cobro: 36.5 };
  const tasaDia = parseFloat(latestTasa.tasa_cobro) || 36.5;

  const numId = parseInt(clientIdParam, 10);
  const normCedula = String(cedulaParam || '').trim().toLowerCase();

  const clientObj = clients.find(c =>
    (!isNaN(numId) && Number(c.id) === numId) ||
    (normCedula && String(c.cedula_rif || '').trim().toLowerCase() === normCedula)
  ) || null;

  const matchId = clientObj ? Number(clientObj.id) : (!isNaN(numId) ? numId : null);
  const matchCedula = (clientObj?.cedula_rif || cedulaParam || '').trim().toLowerCase();

  // Filter sales belonging to this client
  const clientSales = (allSales || []).filter(s => {
    if (!s || s.estatus === 'Anulada' || s.status === 'Anulada') return false;
    const sCid = s.client?.id !== undefined ? Number(s.client.id) : (s.cliente_id ? Number(s.cliente_id) : null);
    const sDoc = String(s.client?.cedula_rif || s.cliente_cedula || '').trim().toLowerCase();
    if (matchId && sCid && sCid === matchId) return true;
    if (matchCedula && sDoc && sDoc === matchCedula) return true;
    return false;
  });

  // Filter abonos belonging to this client
  const clientAbonos = (allAbonos || []).filter(a => {
    if (!a) return false;
    const aCid = a.cliente_id !== undefined ? Number(a.cliente_id) : null;
    const aDoc = String(a.cedula_rif || '').trim().toLowerCase();
    if (matchId && aCid && aCid === matchId) return true;
    if (matchCedula && aDoc && aDoc === matchCedula) return true;
    return false;
  });

  let totalCompradoUSD = 0;
  let totalCreditoUSD = 0;
  let totalDevolucionesUSD = 0;
  let totalItemsQty = 0;

  const itemsAggMap = new Map();
  const itemsDetail = [];

  const facturas = clientSales.map(s => {
    const isDev = String(s.factura_nro || '').toUpperCase().startsWith('DEV-');
    const totalUSD = Math.abs(parseFloat(s.totalUSD ?? s.total_usd ?? 0) || 0);
    const totalVES = Math.abs(parseFloat(s.totalVES ?? s.total_ves ?? (totalUSD * tasaDia)) || 0);
    const pagos = Array.isArray(s.pagos) ? s.pagos : (Array.isArray(s.payments) ? s.payments : []);
    const creditPago = pagos.find(p => String(p.metodo || p.metodo_pago || '').toLowerCase().includes('credito'));
    const montoCreditoUSD = creditPago ? Math.abs(parseFloat(creditPago.montoUSD ?? creditPago.monto ?? 0) || 0) : 0;
    const esCredito = montoCreditoUSD > 0.001;

    if (isDev) {
      totalDevolucionesUSD += totalUSD;
    } else {
      totalCompradoUSD += totalUSD;
      if (esCredito) totalCreditoUSD += montoCreditoUSD;
    }

    const mappedItems = (s.items || []).map(it => {
      const desc = it.product?.description || it.description || 'Producto';
      const barcode = it.product?.barcode || it.product?.codigo_barras_clave || '';
      const qty = Math.abs(parseFloat(it.qty ?? it.cantidad ?? 1) || 1);
      const priceUSD = Math.abs(parseFloat(it.priceUSD ?? it.precio_unitario_usd ?? 0) || 0);
      const lineTotalUSD = Math.abs(parseFloat(it.totalUSD ?? it.total_fila_usd ?? (qty * priceUSD)) || 0);

      if (!isDev) {
        totalItemsQty += qty;
        const aggKey = `${barcode || desc}`.toLowerCase();
        const prev = itemsAggMap.get(aggKey) || {
          description: desc,
          barcode,
          totalQty: 0,
          totalUSD: 0,
          creditQty: 0,
          creditUSD: 0,
          purchasesCount: 0,
          lastDate: s.fecha || ''
        };
        prev.totalQty += qty;
        prev.totalUSD += lineTotalUSD;
        if (esCredito) {
          prev.creditQty += qty;
          prev.creditUSD += lineTotalUSD;
        }
        prev.purchasesCount += 1;
        if ((s.fecha || '') > prev.lastDate) prev.lastDate = s.fecha || '';
        itemsAggMap.set(aggKey, prev);

        itemsDetail.push({
          description: desc,
          barcode,
          qty,
          priceUSD: Math.round(priceUSD * 100) / 100,
          totalUSD: Math.round(lineTotalUSD * 100) / 100,
          factura_nro: s.factura_nro || 'S/N',
          fecha: s.fecha || '',
          esCredito
        });
      }

      return {
        description: desc,
        barcode,
        qty,
        priceUSD: Math.round(priceUSD * 100) / 100,
        totalUSD: Math.round(lineTotalUSD * 100) / 100,
        priceType: it.tipo_precio || it.priceType || 'Detalle'
      };
    });

    return {
      id: s.id,
      factura_nro: s.factura_nro || 'S/N',
      fecha: s.fecha || '',
      totalUSD: Math.round(totalUSD * 100) / 100,
      totalVES: Math.round(totalVES * 100) / 100,
      descuento: Math.round((parseFloat(s.descuento || 0) || 0) * 100) / 100,
      usuario: s.usuario || 'Operador',
      terminal: s.terminal || '',
      tipo_documento: s.tipo_documento || 'NOTA_ENTREGA',
      isDev,
      esCredito,
      montoCreditoUSD: Math.round(montoCreditoUSD * 100) / 100,
      pagos: pagos.map(p => ({
        metodo: p.metodo || p.metodo_pago || 'Efectivo$',
        montoUSD: Math.round((parseFloat(p.montoUSD ?? p.monto ?? 0) || 0) * 100) / 100,
        montoVES: Math.round((parseFloat(p.montoVES ?? p.monto_ves ?? 0) || 0) * 100) / 100,
        referencia: p.referencia || p.reference || ''
      })),
      items: mappedItems
    };
  }).sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));

  let totalAbonadoUSD = 0;
  const abonos = clientAbonos.map(a => {
    let mUsd = parseFloat(a.monto ?? a.monto_usd ?? 0) || 0;
    const mVes = parseFloat(a.monto_ves ?? 0) || 0;
    if (mUsd <= 0.0001 && mVes > 0 && tasaDia > 0) {
      mUsd = mVes / tasaDia;
    }
    totalAbonadoUSD += mUsd;
    const idStr = String(a.id || '').replace(/^0+/, '');
    const ref = idStr ? `ABO-${idStr.padStart(6, '0')}` : 'ABO-000001';
    return {
      id: a.id,
      ref,
      fecha: a.fecha || '',
      monto_usd: Math.round(mUsd * 100) / 100,
      monto_ves: Math.round(mVes * 100) / 100,
      metodo_pago: a.metodo_pago || 'Efectivo$',
      banco_emisor: a.banco_emisor || '',
      referencia: a.referencia || '',
      observacion: a.observacion || ''
    };
  }).sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));

  const itemsResumen = Array.from(itemsAggMap.values())
    .map(it => ({
      ...it,
      totalQty: Math.round(it.totalQty * 1000) / 1000,
      totalUSD: Math.round(it.totalUSD * 100) / 100,
      creditQty: Math.round(it.creditQty * 1000) / 1000,
      creditUSD: Math.round(it.creditUSD * 100) / 100
    }))
    .sort((a, b) => b.totalUSD - a.totalUSD);

  itemsDetail.sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));

  return {
    tasaDia,
    client: clientObj ? {
      id: clientObj.id,
      nombre: clientObj.nombre,
      cedula_rif: clientObj.cedula_rif,
      telefono: clientObj.telefono || '',
      direccion: clientObj.direccion || '',
      saldoPendiente: Math.round((parseFloat(clientObj.saldo_pendiente) || 0) * 100) / 100,
      limiteCredito: Math.round((parseFloat(clientObj.limite_credito) || 0) * 100) / 100
    } : null,
    summary: {
      totalCompradoUSD: Math.round(totalCompradoUSD * 100) / 100,
      totalCreditoUSD: Math.round(totalCreditoUSD * 100) / 100,
      totalAbonadoUSD: Math.round(totalAbonadoUSD * 100) / 100,
      totalDevolucionesUSD: Math.round(totalDevolucionesUSD * 100) / 100,
      facturasCount: facturas.length,
      abonosCount: abonos.length,
      totalItemsQty: Math.round(totalItemsQty * 1000) / 1000
    },
    facturas,
    abonos,
    itemsResumen,
    itemsDetail
  };
}

