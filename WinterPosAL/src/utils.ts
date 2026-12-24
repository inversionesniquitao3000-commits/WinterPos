function numberToWordsEs(n: number): string {
  const units = ['', 'UN', 'DOS', 'TRES', 'CUATRO', 'CINCO', 'SEIS', 'SIETE', 'OCHO', 'NUEVE'];
  const tens = ['', 'DIEZ', 'VEINTE', 'TREINTA', 'CUARENTA', 'CINCUENTA', 'SESENTA', 'SETENTA', 'OCHENTA', 'NOVENTA'];
  const teens = ['DIEZ', 'ONCE', 'DOCE', 'TRECE', 'CATORCE', 'QUINCE', 'DIECISEIS', 'DIECISIETE', 'DIECIOCHO', 'DIECINUEVE'];
  
  if (n === 0) return 'CERO';
  if (n < 10) return units[n];
  if (n >= 10 && n < 20) return teens[n - 10];
  
  const unitDigit = n % 10;
  const tenDigit = Math.floor(n / 10) % 10;
  const hundredDigit = Math.floor(n / 100) % 10;
  const thousandDigit = Math.floor(n / 1000);
  
  let words = '';
  
  if (thousandDigit > 0) {
    if (thousandDigit === 1) {
      words += 'MIL ';
    } else {
      words += numberToWordsEs(thousandDigit) + ' MIL ';
    }
  }
  
  if (hundredDigit > 0) {
    if (hundredDigit === 1) {
      words += (tenDigit === 0 && unitDigit === 0) ? 'CIEN ' : 'CIENTO ';
    } else if (hundredDigit === 5) {
      words += 'QUINIENTOS ';
    } else if (hundredDigit === 7) {
      words += 'SETECIENTOS ';
    } else if (hundredDigit === 9) {
      words += 'NOVECIENTOS ';
    } else {
      words += units[hundredDigit] + 'CIENTOS ';
    }
  }
  
  if (tenDigit > 0) {
    if (tenDigit === 2) {
      words += unitDigit === 0 ? 'VEINTE ' : 'VEINTI' + units[unitDigit] + ' ';
    } else {
      words += tens[tenDigit] + (unitDigit > 0 ? ' Y ' + units[unitDigit] : '') + ' ';
    }
  } else if (unitDigit > 0) {
    words += units[unitDigit] + ' ';
  }
  
  return words.trim();
}

export function formatNumberToWordsUSD(amount: number): string {
  const integerPart = Math.floor(amount);
  const centsPart = Math.round((amount - integerPart) * 100);
  
  const integerWords = numberToWordsEs(integerPart) || 'CERO';
  const centsFormatted = centsPart.toString().padStart(2, '0') + '/100';
  
  return `${integerWords} CON ${centsFormatted} DOLARES`;
}

/**
 * Formatea un monto numérico a formato estándar de Bolívares (VES / Bs):
 * - Separador de miles: punto (.)
 * - Separador de decimales: coma (,)
 * Ejemplo: 2236.22 -> "Bs 2.236,22" o "2.236,22"
 */
export function parseSmartNumber(val: number | string | null | undefined): number {
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  if (!val) return 0;
  let str = String(val).trim();
  if (str.includes('.') && str.includes(',')) {
    if (str.lastIndexOf('.') < str.lastIndexOf(',')) {
      str = str.replace(/\./g, '').replace(',', '.');
    } else {
      str = str.replace(/,/g, '');
    }
  } else if (str.includes(',')) {
    str = str.replace(/,/g, '.');
  }
  const num = parseFloat(str);
  return isNaN(num) ? 0 : num;
}

export function formatBs(amount: number | string | null | undefined, includeSymbol: boolean = true): string {
  const num = typeof amount === 'number' ? amount : parseSmartNumber(amount);
  if (isNaN(num)) return includeSymbol ? 'Bs 0,00' : '0,00';
  
  const isNegative = num < 0;
  const absNum = Math.abs(num);
  const fixed = absNum.toFixed(2);
  const parts = fixed.split('.');
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const formatted = parts.join(',');
  const sign = isNegative ? '-' : '';
  
  return includeSymbol ? `${sign}Bs ${formatted}` : `${sign}${formatted}`;
}

/**
 * Formatea un monto numérico a formato estándar de Dólares (USD):
 * - Separador de miles: coma (,)
 * - Separador de decimales: punto (.)
 * Ejemplo: 2236.22 -> "$2,236.22" o "2,236.22"
 */
export function formatUSD(amount: number | string | null | undefined, includeSymbol: boolean = true): string {
  const num = typeof amount === 'number' ? amount : parseSmartNumber(amount);
  if (isNaN(num)) return includeSymbol ? '$0.00' : '0.00';
  
  const isNegative = num < 0;
  const absNum = Math.abs(num);
  const fixed = absNum.toFixed(2);
  const parts = fixed.split('.');
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const formatted = parts.join('.');
  const sign = isNegative ? '-' : '';
  
  return includeSymbol ? `${sign}$${formatted}` : `${sign}${formatted}`;
}

export function getLocalDateStr(d: Date = new Date()): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function printTicketReceipt(
  ticketData: any,
  companyConfig: any,
  currentUser: any,
  selectedSeller?: string,
  currency?: 'USD' | 'VES'
) {
  if (!ticketData) return;
  const printWindow = window.open('', '_blank', 'width=400,height=600');
  if (!printWindow) {
    alert('⚠️ El navegador bloqueó la ventana emergente de impresión. Por favor permita las ventanas emergentes (popups) para la aplicación.');
    return;
  }

  const activeCurrency: 'USD' | 'VES' = currency || companyConfig?.moneda_ticket_default || 'USD';
  const isVES = activeCurrency === 'VES';

  const totalUSD = ticketData.totalUSD || 0;
  const totalVES = ticketData.totalVES || 0;
  const tasaVenta = (totalUSD > 0 && totalVES > 0)
    ? (totalVES / totalUSD)
    : (companyConfig?.tasa_oficial_bcv || 1);

  let grossTaxable = 0;
  let grossExempt = 0;

  const itemsHtml = (ticketData.items || []).map((item: any) => {
    const isBulk = item.product?.a_granel || item.a_granel;
    const rawQty = parseFloat(item.qty || '0');
    const qtyDisplay = (isBulk || (rawQty % 1 !== 0))
      ? (rawQty % 1 === 0 ? rawQty.toString() : rawQty.toFixed(3))
      : Math.round(rawQty).toString();
    const desc = item.product?.description || item.description || 'Producto';
    const priceNumUSD = item.priceUSD ? item.priceUSD : (item.precioUSD ? item.precioUSD : 0);
    const totalNumUSD = item.totalUSD ? item.totalUSD : (priceNumUSD * rawQty);

    const isExempt = item.product?.exento_impuesto === true || item.exento_impuesto === true || (item.product?.porcentaje_impuesto !== undefined && item.product?.porcentaje_impuesto === 0);
    if (isExempt) {
      grossExempt += totalNumUSD;
    } else {
      grossTaxable += totalNumUSD;
    }

    const taxLabel = isExempt ? '(E)' : '(G)';

    let priceDisplay = '';
    let totalDisplay = '';

    if (isVES) {
      const priceNumVES = priceNumUSD * tasaVenta;
      const totalNumVES = totalNumUSD * tasaVenta;
      priceDisplay = formatBs(priceNumVES);
      totalDisplay = formatBs(totalNumVES);
    } else {
      priceDisplay = `$${priceNumUSD.toFixed(2)}`;
      totalDisplay = `$${totalNumUSD.toFixed(2)}`;
    }

    const isCombo = item.product?.es_combo || item.es_combo;
    const comboBadge = isCombo ? ' [COMBO]' : '';
    let comboRecipeHtml = '';
    const recetaItems = item.product?.receta_items || item.receta_items;
    if (isCombo && Array.isArray(recetaItems) && recetaItems.length > 0) {
      const itemsList = recetaItems.map((ing: any) => {
        const totalIngQty = (ing.cantidad || 1) * Math.abs(rawQty);
        return `<div style="font-size: 8.5px; color: #000; padding-left: 6px; line-height: 1.2;">&gt; Incluye: <b>${totalIngQty}x</b> ${ing.descripcion}</div>`;
      }).join('');
      comboRecipeHtml = `<div style="margin-top: 1px; margin-bottom: 2px;">${itemsList}</div>`;
    } else if (isCombo && (item.product?.receta_resumen || item.receta_resumen)) {
      comboRecipeHtml = `<div style="font-size: 8.5px; color: #000; padding-left: 6px; line-height: 1.2;">&gt; Incluye: ${item.product?.receta_resumen || item.receta_resumen}</div>`;
    }

    return `
      <div style="margin-bottom: 4px; padding-bottom: 2px; border-bottom: 1px dashed #eee;">
        <div style="font-weight: bold; font-size: 10px; text-transform: uppercase; word-break: break-word; line-height: 1.2;">${desc} ${taxLabel}${comboBadge}</div>
        <div style="display: flex; justify-content: space-between; font-size: 9.5px; margin-top: 1px; padding-left: 4px;">
          <span>${qtyDisplay} x ${priceDisplay}</span>
          <span style="font-weight: bold;">${totalDisplay}</span>
        </div>
        ${comboRecipeHtml}
      </div>
    `;
  }).join('');

  const rawSubtotalUSD = ticketData.subtotal ?? ticketData.totalUSD ?? (grossTaxable + grossExempt);
  const discountValUSD = parseFloat(ticketData.descuento || '0');
  const discountFactor = rawSubtotalUSD > 0 ? (1 - (discountValUSD / rawSubtotalUSD)) : 1;

  const netTaxableUSD = grossTaxable * discountFactor;
  const netExemptUSD = grossExempt * discountFactor;

  const baseImponibleUSD = netTaxableUSD > 0 ? netTaxableUSD / 1.16 : 0;
  const ivaCalculadoUSD = netTaxableUSD > 0 ? netTaxableUSD - baseImponibleUSD : 0;

  const pagosHtml = (ticketData.pagos || []).map((p: any) => {
    const bankStr = p.bancoEmisor || p.banco ? ` (${p.bancoEmisor || p.banco})` : '';
    const refStr = p.reference || p.referencia ? ` Ref:${p.reference || p.referencia}` : '';
    const amountStr = (p.metodo.endsWith('$') || p.metodo.includes('Credito'))
      ? `$${p.monto.toFixed(2)}`
      : formatBs(p.montoVES || p.monto);
    return `
      <div style="display: flex; justify-content: space-between; margin-bottom: 2px;">
        <span>${p.metodo}${bankStr}${refStr}:</span>
        <span>${amountStr}</span>
      </div>
    `;
  }).join('');

  const clientName = ticketData.client?.nombre || ticketData.cliente_nombre || 'PUBLICO GENERAL';
  const clientRif = ticketData.client?.cedula_rif || ticketData.cliente_cedula || 'V-00000000';
  const cashierName = typeof currentUser === 'string' ? currentUser : (currentUser?.nombre || 'CAJERO');
  const sellerName = selectedSeller || ticketData.vendedor || cashierName;
  const fechaStr = ticketData.fecha || `${new Date().toLocaleDateString()} ${new Date().toLocaleTimeString()}`;

  const totalsHtml = isVES ? `
    <div class="text-right">
      <div class="row-flex">
        <span>SUBTOTAL VES:</span>
        <span>${formatBs(rawSubtotalUSD * tasaVenta)}</span>
      </div>
      ${discountValUSD > 0 ? `
        <div class="row-flex">
          <span>DESCUENTO:</span>
          <span>-${formatBs(discountValUSD * tasaVenta)}</span>
        </div>
      ` : ''}
      ${grossTaxable > 0 ? `
        <div class="row-flex">
          <span>BASE IMPONIBLE (G 16%):</span>
          <span>${formatBs(baseImponibleUSD * tasaVenta)}</span>
        </div>
        <div class="row-flex">
          <span>IVA (16%):</span>
          <span>${formatBs(ivaCalculadoUSD * tasaVenta)}</span>
        </div>
      ` : ''}
      ${netExemptUSD > 0 ? `
        <div class="row-flex">
          <span>MONTO EXENTO (E):</span>
          <span>${formatBs(netExemptUSD * tasaVenta)}</span>
        </div>
      ` : ''}
      <div class="bold row-flex" style="font-size: 12px; margin-top: 3px; border-top: 1.5px solid #000; padding-top: 3px;">
        <span>TOTAL VES:</span>
        <span>${formatBs(totalVES || (rawSubtotalUSD * tasaVenta))}</span>
      </div>
      <div class="row-flex" style="margin-top: 2px; font-size: 9px; color: #444; border-top: 1px dashed #ccc; padding-top: 2px;">
        <span>REF TOTAL USD:</span>
        <span>$${totalUSD.toFixed(2)} (Tasa: ${formatBs(tasaVenta)})</span>
      </div>
    </div>
  ` : `
    <div class="text-right">
      <div class="row-flex">
        <span>SUBTOTAL USD:</span>
        <span>$${rawSubtotalUSD.toFixed(2)}</span>
      </div>
      ${discountValUSD > 0 ? `
        <div class="row-flex">
          <span>DESCUENTO:</span>
          <span>-$${discountValUSD.toFixed(2)}</span>
        </div>
      ` : ''}
      ${grossTaxable > 0 ? `
        <div class="row-flex">
          <span>BASE IMPONIBLE (G 16%):</span>
          <span>$${baseImponibleUSD.toFixed(2)}</span>
        </div>
        <div class="row-flex">
          <span>IVA (16%):</span>
          <span>$${ivaCalculadoUSD.toFixed(2)}</span>
        </div>
      ` : ''}
      ${netExemptUSD > 0 ? `
        <div class="row-flex">
          <span>MONTO EXENTO (E):</span>
          <span>$${netExemptUSD.toFixed(2)}</span>
        </div>
      ` : ''}
      <div class="bold row-flex" style="font-size: 12px; margin-top: 3px; border-top: 1.5px solid #000; padding-top: 3px;">
        <span>TOTAL USD:</span>
        <span>$${totalUSD.toFixed(2)}</span>
      </div>
      <div class="bold row-flex" style="margin-top: 2px;">
        <span>TOTAL VES:</span>
        <span>${formatBs(totalVES || 0)}</span>
      </div>
    </div>
  `;

  const htmlContent = `
    <!DOCTYPE html>
    <html>
      <head>
        <title>Ticket ${ticketData.factura_nro || ''}</title>
        <meta charset="utf-8" />
        <style>
          @page {
            margin: 0;
            size: auto;
          }
          body {
            font-family: 'Courier New', Courier, monospace;
            font-size: 10px;
            color: #000;
            background: #fff;
            margin: 0;
            padding: 8px 10px;
            width: 78mm;
            box-sizing: border-box;
          }
          .text-center { text-align: center; }
          .text-right { text-align: right; }
          .bold { font-weight: bold; }
          .divider {
            border-top: 1px dashed #000;
            margin: 5px 0;
          }
          .row-flex {
            display: flex;
            justify-content: space-between;
            margin-bottom: 2px;
          }
        </style>
      </head>
      <body>
        <div class="text-center">
          <div class="bold" style="font-size: 12px; text-transform: uppercase;">${companyConfig?.nombre_comercio || 'COMERCIO'}</div>
          <div>RIF: ${companyConfig?.rif || ''}</div>
          <div>${companyConfig?.direccion || ''}</div>
          <div>Telf: ${companyConfig?.telefono || ''}</div>
        </div>

        <div class="divider"></div>

        ${ticketData.tipo_documento === 'NOTA_ENTREGA' ? `
          <div class="text-center bold" style="font-size: 11px; background: #eee; padding: 2px 0; margin-bottom: 3px;">
            NOTA DE ENTREGA / CONTROL INTERNO
          </div>
          <div class="text-center" style="font-size: 8px; margin-bottom: 4px;">(DOCUMENTO NO FISCAL - USO ADMINISTRATIVO)</div>
        ` : `
          <div class="text-center bold" style="font-size: 11px; background: #e2fbe8; padding: 2px 0; margin-bottom: 3px;">
            ${ticketData.factura_afectada ? 'NOTA DE CRÉDITO FISCAL' : 'FACTURA FISCAL'}
          </div>
          <div class="bold">FACTURA N°: ${ticketData.nro_fiscal || ticketData.factura_nro || 'FE-00000001'}</div>
          <div class="bold">N° DE CONTROL: ${ticketData.nro_control || ('00-' + (ticketData.nro_fiscal || ticketData.factura_nro || '00000001').replace(/\D/g, '').padStart(8, '0'))}</div>
          ${ticketData.serial_fiscal ? `<div>SERIAL FISCAL: ${ticketData.serial_fiscal}</div>` : ''}
          ${ticketData.factura_afectada ? `<div style="background: #fef3c7; padding: 2px; border: 1px dashed #d97706; margin: 3px 0; font-size: 8.5px;"><b>DOC. AFECTADO:</b> ${ticketData.factura_afectada}</div>` : ''}
          <div style="font-size: 7.5px; text-align: center; color: #475569; margin: 2px 0;">PROVIDENCIA SENIAT SNAT/2026/00093</div>
        `}

        <div>CORRELATIVO POS: ${ticketData.factura_nro || 'FAC-000000'}</div>
        <div>FECHA: ${fechaStr}</div>
        <div>CAJERO: ${cashierName.toUpperCase()}</div>
        <div>VENDEDOR: ${sellerName.toUpperCase()}</div>
        <div>CLIENTE: ${clientName.toUpperCase()}</div>
        <div>ID/RIF: ${clientRif}</div>

        <div class="divider"></div>

        <div style="font-size: 9px; font-weight: bold; margin-bottom: 3px; color: #555;">
          <span>DESCRIPCIÓN / CANT x PRECIO</span>
          <span style="float: right;">TOTAL</span>
        </div>
        <div class="divider" style="margin: 2px 0 4px 0;"></div>

        <div class="items-list">
          ${itemsHtml}
        </div>

        <div class="divider"></div>

        ${totalsHtml}

        <div class="divider"></div>

        <div class="bold" style="margin-bottom: 3px;">MEDIOS DE PAGO LIQUIDADOS:</div>
        ${pagosHtml}

        ${ticketData.vueltoVES > 0 ? `
          <div class="bold row-flex" style="margin-top: 3px; border-top: 1px dashed #000; padding-top: 2px;">
            <span>CAMBIO ENTREGADO VES:</span>
            <span>${formatBs(ticketData.vueltoVES)}</span>
          </div>
        ` : ''}

        <div class="divider"></div>

        <div class="text-center" style="font-size: 8.5px; font-style: italic; margin-top: 4px;">
          ${companyConfig?.mensaje_pie_ticket || '¡Gracias por su compra!'}
        </div>

        <div class="text-center" style="margin: 6px 0;">
          <img src="https://api.qrserver.com/v1/create-qr-code/?size=110x110&data=${encodeURIComponent('SENIAT|' + (companyConfig?.rif || 'J-41133263-1') + '|' + (ticketData.nro_fiscal || ticketData.factura_nro || '') + '|' + (ticketData.nro_control || ('00-' + (ticketData.nro_fiscal || ticketData.factura_nro || '00000001').replace(/\D/g, '').padStart(8, '0'))) + '|' + (totalVES || 0).toFixed(2))}" alt="QR Fiscal" style="width: 80px; height: 80px; margin: 0 auto; display: block;" onerror="this.style.display='none'" />
          <div style="font-size: 7px; color: #555; margin-top: 2px; font-weight: bold;">VERIFICACIÓN FISCAL DIGITAL</div>
        </div>

        <div class="text-center" style="font-size: 7px; margin-top: 3px; color: #555;">
          WINTERPOS - SISTEMA FACTURACIÓN HOMOLOGADO (PROVIDENCIA SNAT/2026/00093)
        </div>

        <script>
          window.onload = function() {
            window.print();
            setTimeout(function() {
              window.close();
            }, 600);
          };
        </script>
      </body>
    </html>
  `;

  printWindow.document.write(htmlContent);
  printWindow.document.close();
}

export function printCierreTicketReport(
  cierreData: any,
  shiftSales: any[] = [],
  companyConfig: any,
  currentUser: any,
  hideZeroLines: boolean = false
) {
  if (!cierreData) return;
  const printWindow = window.open('', '_blank', 'width=450,height=700');
  if (!printWindow) {
    alert('⚠️ El navegador bloqueó la ventana de impresión. Por favor permita popups para la aplicación.');
    return;
  }

  let paperWidth = '80mm';
  try {
    const savedPrinter = localStorage.getItem('pos_printer_config');
    if (savedPrinter) {
      const cfg = JSON.parse(savedPrinter);
      if (cfg.anchoPapel) paperWidth = cfg.anchoPapel;
    }
  } catch (_) {}
  if (companyConfig?.printer_ancho_papel) {
    paperWidth = companyConfig.printer_ancho_papel;
  }

  const is58mm = paperWidth === '58mm';
  const bodyWidth = is58mm ? '54mm' : '76mm';
  const fontSize = is58mm ? '8.5px' : '10px';
  const titleSize = is58mm ? '11px' : '13px';
  const companyName = companyConfig?.nombre_empresa || 'INVERSIONES NIQUITAO 3000 C.A.';
  const companyRif = companyConfig?.rif || 'J-41132631';
  const companyPhone = companyConfig?.telefono || '0424-2042877';
  const companyAddress = companyConfig?.direccion || 'CARACAS, VENEZUELA';

  const terminal = cierreData.terminal || localStorage.getItem('pos_terminal_name') || 'CAJA_01';
  const cajero = (cierreData.usuario || currentUser?.nombre || currentUser?.usuario || 'OPERADOR').toUpperCase();
  const isOpenShift = cierreData.status === 'Abierta' || cierreData.estatus === 'Abierta' || !cierreData.fechaCierre;
  const fechaOperacion = isOpenShift ? new Date().toLocaleString('es-VE') : (cierreData.fechaCierre || cierreData.fecha || new Date().toLocaleString('es-VE'));
  const fechaApertura = cierreData.fechaApertura ||
    (currentUser?.id ? localStorage.getItem(`pos_apertura_fecha_u_${currentUser.id}`) : null) ||
    (currentUser?.id ? localStorage.getItem(`pos_apertura_fecha_${currentUser.id}`) : null) ||
    localStorage.getItem('pos_apertura_fecha') || '';

  const hideZeros = hideZeroLines || !!cierreData?.hideZeroLines;
  // Filtrar facturas del turno
  const validSales = (shiftSales || []).filter((s: any) => s && s.factura_nro);

  // Calcular desglose de pagos y ventas agregadas directamente desde las facturas del turno
  let shiftPagosEfectivoUsd = 0;
  let shiftPagosEfectivoBsVes = 0;
  let shiftPagosPuntoVes = 0;
  let shiftPagosPagoMovilVes = 0;
  let shiftPagosBiopagoVes = 0;
  let shiftPagosTransferenciaVes = 0;
  let shiftPagosTarjetaUsd = 0;
  let shiftPagosZelleUsd = 0;
  let shiftPagosBinanceUsd = 0;
  let shiftPagosPayPalUsd = 0;
  let shiftPagosCreditoUsd = 0;
  let shiftPagosCasheaUsd = 0;
  let shiftDescuentosUsd = 0;
  let shiftVentasTotalesUsd = 0;

  validSales.forEach((s: any) => {
    const isDev = (s.factura_nro || '').startsWith('DEV-');
    const mult = isDev ? -1 : 1;
    shiftVentasTotalesUsd += (s.totalUSD || 0) * mult;
    if (!isDev) {
      shiftDescuentosUsd += (s.descuento || 0);
    }
    if (!s.pagos || s.pagos.length === 0) {
      shiftPagosEfectivoUsd += (s.totalUSD || 0) * mult;
    } else {
      s.pagos.forEach((p: any) => {
        const m = (p.metodo || '').toLowerCase().trim();
        const valUsd = parseFloat(p.montoUSD || p.monto || 0);
        const valVes = parseFloat(p.montoVES || 0);
        if (m === 'efectivo$' || m.includes('efectivo$') || m.includes('efectivousd') || m.includes('efectivo_usd') || m.includes('dolares') || (m.includes('efectivo') && !m.includes('bs'))) {
          shiftPagosEfectivoUsd += valUsd * mult;
        } else if (m === 'efectivobs' || m.includes('efectivobs') || m.includes('efectivo_ves') || m.includes('bolivares') || (m.includes('efectivo') && m.includes('bs'))) {
          shiftPagosEfectivoBsVes += (valVes || (valUsd * (s.tasa_cambio || 1))) * mult;
        } else if (m.includes('pagomovil')) {
          shiftPagosPagoMovilVes += (valVes || (valUsd * (s.tasa_cambio || 1))) * mult;
        } else if (m.includes('punto') || m.includes('tarjetabs') || m.includes('tarjeta')) {
          shiftPagosPuntoVes += (valVes || (valUsd * (s.tasa_cambio || 1))) * mult;
        } else if (m.includes('biopago')) {
          shiftPagosBiopagoVes += (valVes || (valUsd * (s.tasa_cambio || 1))) * mult;
        } else if (m.includes('transferencia')) {
          shiftPagosTransferenciaVes += (valVes || (valUsd * (s.tasa_cambio || 1))) * mult;
        } else if (m.includes('zelle')) {
          shiftPagosZelleUsd += valUsd * mult;
        } else if (m.includes('binance')) {
          shiftPagosBinanceUsd += valUsd * mult;
        } else if (m.includes('paypal')) {
          shiftPagosPayPalUsd += valUsd * mult;
        } else if (m.includes('credito')) {
          shiftPagosCreditoUsd += valUsd * mult;
        } else if (m.includes('cashea')) {
          shiftPagosCasheaUsd += valUsd * mult;
        }
      });
    }
  });

  const shiftNonCash = shiftPagosTarjetaUsd + shiftPagosZelleUsd + shiftPagosBinanceUsd + shiftPagosPayPalUsd + shiftPagosCreditoUsd + shiftPagosCasheaUsd + shiftPagosPagoMovilVes + shiftPagosPuntoVes + shiftPagosBiopagoVes + shiftPagosTransferenciaVes + shiftPagosEfectivoBsVes;
  if (shiftPagosEfectivoUsd === 0 && shiftVentasTotalesUsd > 0 && shiftNonCash === 0) {
    shiftPagosEfectivoUsd = shiftVentasTotalesUsd;
  }

  // Consolidar valores dando prioridad a datos de cierre ya calculados, o con respaldo en las facturas
  const pagosEfectivoUsd = (cierreData.pagosEfectivoUsd && cierreData.pagosEfectivoUsd > 0)
    ? cierreData.pagosEfectivoUsd
    : ((cierreData.ventasEfectivoUsd && cierreData.ventasEfectivoUsd > 0)
        ? cierreData.ventasEfectivoUsd
        : (shiftPagosEfectivoUsd > 0 ? shiftPagosEfectivoUsd : 0));

  const pagosEfectivoBsVes = (cierreData.pagosEfectivoBsVes && cierreData.pagosEfectivoBsVes > 0)
    ? cierreData.pagosEfectivoBsVes
    : ((cierreData.ventasEfectivoVes && cierreData.ventasEfectivoVes > 0)
        ? cierreData.ventasEfectivoVes
        : (shiftPagosEfectivoBsVes > 0 ? shiftPagosEfectivoBsVes : 0));

  const pagosPuntoVes = (cierreData.pagosPuntoVes && cierreData.pagosPuntoVes > 0)
    ? cierreData.pagosPuntoVes
    : (shiftPagosPuntoVes > 0 ? shiftPagosPuntoVes : 0);

  const pagosPagoMovilVes = (cierreData.pagosPagoMovilVes && cierreData.pagosPagoMovilVes > 0)
    ? cierreData.pagosPagoMovilVes
    : (shiftPagosPagoMovilVes > 0 ? shiftPagosPagoMovilVes : 0);

  const pagosBiopagoVes = (cierreData.pagosBiopagoVes && cierreData.pagosBiopagoVes > 0)
    ? cierreData.pagosBiopagoVes
    : (shiftPagosBiopagoVes > 0 ? shiftPagosBiopagoVes : 0);

  const pagosTransferenciaVes = (cierreData.pagosTransferenciaVes && cierreData.pagosTransferenciaVes > 0)
    ? cierreData.pagosTransferenciaVes
    : (shiftPagosTransferenciaVes > 0 ? shiftPagosTransferenciaVes : 0);

  const pagosTarjetaUsd = (cierreData.pagosTarjetaUsd && cierreData.pagosTarjetaUsd > 0)
    ? cierreData.pagosTarjetaUsd
    : (shiftPagosTarjetaUsd > 0 ? shiftPagosTarjetaUsd : 0);

  const pagosZelleUsd = (cierreData.pagosZelleUsd && cierreData.pagosZelleUsd > 0)
    ? cierreData.pagosZelleUsd
    : (shiftPagosZelleUsd > 0 ? shiftPagosZelleUsd : 0);

  const pagosBinanceUsd = (cierreData.pagosBinanceUsd && cierreData.pagosBinanceUsd > 0)
    ? cierreData.pagosBinanceUsd
    : (shiftPagosBinanceUsd > 0 ? shiftPagosBinanceUsd : 0);

  const pagosPayPalUsd = (cierreData.pagosPayPalUsd && cierreData.pagosPayPalUsd > 0)
    ? cierreData.pagosPayPalUsd
    : (shiftPagosPayPalUsd > 0 ? shiftPagosPayPalUsd : 0);

  const pagosCreditoUsd = (cierreData.pagosCreditoUsd && cierreData.pagosCreditoUsd > 0)
    ? cierreData.pagosCreditoUsd
    : (shiftPagosCreditoUsd > 0 ? shiftPagosCreditoUsd : 0);

  const pagosCasheaUsd = (cierreData.pagosCasheaUsd && cierreData.pagosCasheaUsd > 0)
    ? cierreData.pagosCasheaUsd
    : (shiftPagosCasheaUsd > 0 ? shiftPagosCasheaUsd : 0);

  const ventaTotalUsd = cierreData.ventaTotalUsd || cierreData.ventasTotalesUsd || shiftVentasTotalesUsd || 0;
  const descuentosUsd = (cierreData.descuentosUsd && cierreData.descuentosUsd > 0) ? cierreData.descuentosUsd : shiftDescuentosUsd;
  const ventaBrutaUsd = cierreData.ventaBrutaUsd || (ventaTotalUsd + descuentosUsd);

  // Cálculos matemáticos de Movimientos de Efectivo y Gaveta Esperada
  const aperturaUsd = cierreData.aperturaUsd || 0;
  const aperturaVes = cierreData.aperturaVes || 0;
  const entradaUsd = cierreData.entradaEfectivoUsd || 0;
  const entradaVes = cierreData.entradaEfectivoVes || 0;
  const salidaUsd = cierreData.salidaEfectivoUsd || 0;
  const salidaVes = cierreData.salidaEfectivoVes || 0;
  const vueltosUsd = cierreData.vueltosEntregadosUsd || cierreData.vueltosUsd || 0;
  const vueltosVes = cierreData.vueltosEntregadosVes || cierreData.vueltosVes || 0;
  const devUsd = cierreData.devolucionEfectivoUsd || 0;
  const devVes = cierreData.devolucionEfectivoVes || 0;
  const abonosUsd = cierreData.abonosEfectivoUsd || 0;
  const abonosVes = cierreData.abonosEfectivoBsVes || 0;

  const calcExpectedUsd = Math.max(0, aperturaUsd + pagosEfectivoUsd + abonosUsd + entradaUsd - salidaUsd - devUsd - vueltosUsd);
  const calcExpectedVes = Math.max(0, aperturaVes + pagosEfectivoBsVes + abonosVes + entradaVes - salidaVes - devVes - vueltosVes);

  const expectedUsd = (cierreData.dineroEnCajaExpected && cierreData.dineroEnCajaExpected > 0)
    ? cierreData.dineroEnCajaExpected
    : ((cierreData.expectedUsd && cierreData.expectedUsd > 0) ? cierreData.expectedUsd : calcExpectedUsd);

  const expectedVes = (cierreData.expectedVes && cierreData.expectedVes > 0)
    ? cierreData.expectedVes
    : ((cierreData.monto_cierre_esperado_ves && cierreData.monto_cierre_esperado_ves > 0) ? cierreData.monto_cierre_esperado_ves : calcExpectedVes);

  const rawRealUsd = typeof cierreData.realUsd === 'number' ? cierreData.realUsd : (parseFloat(cierreData.realUsd) || 0);
  const rawRealVes = typeof cierreData.realVes === 'number' ? cierreData.realVes : (parseFloat(cierreData.realVes) || 0);

  const realUsd = rawRealUsd;
  const realVes = rawRealVes;
  const diffUsd = realUsd - expectedUsd;
  const diffVes = realVes - expectedVes;

  const salesTableHtml = validSales.length === 0 
    ? '<tr><td colspan="4" style="text-align:center; padding: 4px; color: #666;">Sin transacciones en este turno</td></tr>'
    : validSales.map((s: any) => {
        const isDev = (s.factura_nro || '').startsWith('DEV-');
        const sign = isDev ? '-' : '';
        const timeStr = (s.fecha || '').substring(11, 16) || '';
        const clientShort = (s.client?.nombre || 'P. General').substring(0, 14);
        const pagosDesc = (s.pagos || []).map((p: any) => {
          if (p.metodo === 'Efectivo$') return 'Efec$';
          if (p.metodo === 'EfectivoBs') return 'EfecBs';
          if (p.metodo === 'TarjetaBs') return 'Tarj';
          if (p.metodo === 'PagoMovil') return 'PMov';
          if (p.metodo === 'Biopago') return 'Bio';
          if (p.metodo === 'CreditoCliente') return 'Cred';
          return p.metodo || '';
        }).filter(Boolean).join('+') || 'Cont';

        return `
          <tr style="${isDev ? 'color: #c00; font-weight: bold;' : ''}">
            <td style="padding: 2px 0;">${s.factura_nro} ${timeStr ? `(${timeStr})` : ''}</td>
            <td style="padding: 2px 0; text-align: left;">${clientShort}</td>
            <td style="padding: 2px 0; text-align: right;">${sign}$${Math.abs(s.totalUSD || 0).toFixed(2)}</td>
            <td style="padding: 2px 0; text-align: right; font-size: 8px;">${pagosDesc}</td>
          </tr>
        `;
      }).join('');

  const htmlContent = `
    <!DOCTYPE html>
    <html>
      <head>
        <title>Cierre de Caja - ${terminal}</title>
        <meta charset="utf-8" />
        <style>
          @page {
            margin: 0;
            size: auto;
          }
          body {
            font-family: 'Courier New', Courier, monospace;
            font-size: ${fontSize};
            color: #000;
            background: #fff;
            margin: 0;
            padding: 8px 6px;
            width: ${bodyWidth};
            max-width: 100%;
            box-sizing: border-box;
          }
          .text-center { text-align: center; }
          .text-right { text-align: right; }
          .bold { font-weight: bold; }
          .divider {
            border-top: 1px dashed #000;
            margin: 4px 0;
          }
          .divider-double {
            border-top: 2px solid #000;
            margin: 5px 0;
          }
          .row-flex {
            display: flex;
            justify-content: space-between;
            margin-bottom: 2px;
          }
          .table-sales {
            width: 100%;
            border-collapse: collapse;
            font-size: ${is58mm ? '7.5px' : '8.5px'};
            margin-top: 2px;
          }
          .table-sales th {
            border-bottom: 1px solid #000;
            padding: 2px 0;
            font-weight: bold;
          }
        </style>
      </head>
      <body>
        <div class="text-center">
          <div class="bold" style="font-size: ${titleSize}; text-transform: uppercase;">${companyName}</div>
          <div>RIF: ${companyRif}</div>
          <div style="font-size: 8px;">${companyAddress}</div>
          <div style="font-size: 8px;">Telf: ${companyPhone}</div>
        </div>

        <div class="divider-double"></div>
        <div class="text-center bold" style="font-size: 11px; text-transform: uppercase;">
          ${isOpenShift ? 'COMPROBANTE DE ARQUEO EN CURSO' : 'COMPROBANTE DE CIERRE DE CAJA'}
        </div>
        <div class="text-center" style="font-size: 8.5px;">
          ${isOpenShift ? '(TURNO EN VIVO / CAJA ABIERTA)' : '(CORTE OFICIAL DE TURNO / POS)'}
        </div>
        <div class="divider"></div>

        <div class="row-flex"><span>TERMINAL / CAJA:</span><span class="bold">${terminal}</span></div>
        <div class="row-flex"><span>CAJERO / OPERADOR:</span><span class="bold">${cajero}</span></div>
        ${fechaApertura ? `<div class="row-flex"><span>FECHA APERTURA:</span><span>${fechaApertura}</span></div>` : ''}
        <div class="row-flex"><span>${isOpenShift ? 'FECHA CONSULTA:' : 'FECHA CIERRE:'}</span><span class="bold">${fechaOperacion}</span></div>

        <div class="divider"></div>
        <div class="bold">FONDO DE APERTURA:</div>
        <div class="row-flex"><span>Apertura USD:</span><span class="bold">$${(cierreData.aperturaUsd || 0).toFixed(2)}</span></div>
        <div class="row-flex"><span>Apertura VES:</span><span class="bold">${formatBs(cierreData.aperturaVes || 0)}</span></div>

        <div class="divider"></div>
        <div class="bold">RESUMEN DE VENTAS:</div>
        <div class="row-flex"><span>Total Facturas:</span><span class="bold">${validSales.length}</span></div>
        <div class="row-flex"><span>Venta Bruta ($):</span><span>$${ventaBrutaUsd.toFixed(2)}</span></div>
        ${descuentosUsd > 0 ? `<div class="row-flex"><span>Descuentos ($):</span><span>-$${descuentosUsd.toFixed(2)}</span></div>` : ''}
        ${(cierreData.devolucionVentasUsd || 0) > 0 ? `<div class="row-flex"><span>Devoluciones ($):</span><span>-$${(cierreData.devolucionVentasUsd || 0).toFixed(2)}</span></div>` : ''}
        ${(cierreData.devolucionVentasVes || 0) > 0 ? `<div class="row-flex"><span>Devoluciones (Bs):</span><span>-${formatBs(cierreData.devolucionVentasVes || 0)}</span></div>` : ''}
        <div class="row-flex bold" style="font-size: 11px; margin-top: 2px;">
          <span>VENTA NETA USD:</span>
          <span>$${ventaTotalUsd.toFixed(2)}</span>
        </div>

        <div class="divider"></div>
        <div class="bold">DESGLOSE POR FORMA DE PAGO:</div>
        ${(!hideZeros || pagosEfectivoUsd > 0) ? `<div class="row-flex"><span>Efectivo USD:</span><span>$${pagosEfectivoUsd.toFixed(2)}</span></div>` : ''}
        ${(!hideZeros || pagosEfectivoBsVes > 0) ? `<div class="row-flex"><span>Efectivo Bs:</span><span>${formatBs(pagosEfectivoBsVes)}</span></div>` : ''}
        ${(!hideZeros || pagosPuntoVes > 0) ? `<div class="row-flex"><span>Punto / Débito Bs:</span><span>${formatBs(pagosPuntoVes)}</span></div>` : ''}
        ${(!hideZeros || pagosPagoMovilVes > 0) ? `<div class="row-flex"><span>Pago Móvil Bs:</span><span>${formatBs(pagosPagoMovilVes)}</span></div>` : ''}
        ${(!hideZeros || pagosBiopagoVes > 0) ? `<div class="row-flex"><span>Biopago Bs:</span><span>${formatBs(pagosBiopagoVes)}</span></div>` : ''}
        ${pagosTransferenciaVes > 0 ? `<div class="row-flex"><span>Transferencia Bs:</span><span>${formatBs(pagosTransferenciaVes)}</span></div>` : ''}
        ${pagosTarjetaUsd > 0 ? `<div class="row-flex"><span>Tarjeta USD:</span><span>$${pagosTarjetaUsd.toFixed(2)}</span></div>` : ''}
        ${pagosZelleUsd > 0 ? `<div class="row-flex"><span>Zelle USD:</span><span>$${pagosZelleUsd.toFixed(2)}</span></div>` : ''}
        ${pagosBinanceUsd > 0 ? `<div class="row-flex"><span>Binance USD:</span><span>$${pagosBinanceUsd.toFixed(2)}</span></div>` : ''}
        ${pagosPayPalUsd > 0 ? `<div class="row-flex"><span>PayPal USD:</span><span>$${pagosPayPalUsd.toFixed(2)}</span></div>` : ''}
        ${pagosCreditoUsd > 0 ? `<div class="row-flex"><span>A Crédito:</span><span>$${pagosCreditoUsd.toFixed(2)}</span></div>` : ''}
        ${pagosCasheaUsd > 0 ? `<div class="row-flex"><span>Cashea Financiado:</span><span>$${pagosCasheaUsd.toFixed(2)}</span></div>` : ''}

        <div class="divider"></div>
        <div class="bold">MOVIMIENTOS DE EFECTIVO:</div>
        <div class="row-flex"><span>Fondo Apertura ($):</span><span>$${aperturaUsd.toFixed(2)}</span></div>
        ${(!hideZeros || pagosEfectivoUsd > 0) ? `<div class="row-flex"><span>(+) Ventas Efectivo ($):</span><span>+$${pagosEfectivoUsd.toFixed(2)}</span></div>` : ''}
        ${entradaUsd > 0 ? `<div class="row-flex"><span>(+) Entradas ($):</span><span>+$${entradaUsd.toFixed(2)}</span></div>` : ''}
        ${abonosUsd > 0 ? `<div class="row-flex"><span>(+) Abonos ($):</span><span>+$${abonosUsd.toFixed(2)}</span></div>` : ''}
        ${salidaUsd > 0 ? `<div class="row-flex"><span>(-) Salidas ($):</span><span>-$${salidaUsd.toFixed(2)}</span></div>` : ''}
        ${vueltosUsd > 0 ? `<div class="row-flex"><span>(-) Vueltos ($):</span><span>-$${vueltosUsd.toFixed(2)}</span></div>` : ''}
        ${devUsd > 0 ? `<div class="row-flex"><span>(-) Devoluciones ($):</span><span>-$${devUsd.toFixed(2)}</span></div>` : ''}
        <div class="row-flex bold" style="border-top: 1px dashed #000; margin-top: 2px; padding-top: 1px;">
          <span>= Gaveta Esperada ($):</span>
          <span>$${expectedUsd.toFixed(2)}</span>
        </div>

        <div style="margin-top: 4px;"></div>
        <div class="row-flex"><span>Fondo Apertura (Bs):</span><span>${formatBs(aperturaVes)}</span></div>
        ${(!hideZeros || pagosEfectivoBsVes > 0) ? `<div class="row-flex"><span>(+) Ventas Efectivo (Bs):</span><span>+${formatBs(pagosEfectivoBsVes)}</span></div>` : ''}
        ${entradaVes > 0 ? `<div class="row-flex"><span>(+) Entradas (Bs):</span><span>+${formatBs(entradaVes)}</span></div>` : ''}
        ${abonosVes > 0 ? `<div class="row-flex"><span>(+) Abonos (Bs):</span><span>+${formatBs(abonosVes)}</span></div>` : ''}
        ${salidaVes > 0 ? `<div class="row-flex"><span>(-) Salidas (Bs):</span><span>-${formatBs(salidaVes)}</span></div>` : ''}
        ${vueltosVes > 0 ? `<div class="row-flex"><span>(-) Vueltos (Bs):</span><span>-${formatBs(vueltosVes)}</span></div>` : ''}
        ${devVes > 0 ? `<div class="row-flex"><span>(-) Devoluciones (Bs):</span><span>-${formatBs(devVes)}</span></div>` : ''}
        <div class="row-flex bold" style="border-top: 1px dashed #000; margin-top: 2px; padding-top: 1px;">
          <span>= Gaveta Esperada (Bs):</span>
          <span>${formatBs(expectedVes)}</span>
        </div>

        <div class="divider"></div>
        <div class="bold">ARQUEO FÍSICO Y AUDITORÍA:</div>
        <div class="row-flex"><span>Gaveta Esperada ($):</span><span class="bold">$${expectedUsd.toFixed(2)}</span></div>
        <div class="row-flex">
          <span>Físico Recibido ($):</span>
          <span class="bold">${isOpenShift ? 'EN CURSO (POR ARQUEAR)' : `$${realUsd.toFixed(2)}`}</span>
        </div>
        <div class="row-flex bold">
          <span>Diferencia USD:</span>
          <span>${isOpenShift ? 'PENDIENTE DE CIERRE' : `${diffUsd >= 0 ? '+' : ''}$${diffUsd.toFixed(2)} (${Math.abs(diffUsd) < 0.001 ? 'CUADRADA' : diffUsd > 0 ? 'SOBRANTE' : 'FALTANTE'})`}</span>
        </div>

        <div class="row-flex" style="margin-top: 3px;"><span>Gaveta Esperada (Bs):</span><span class="bold">${formatBs(expectedVes)}</span></div>
        <div class="row-flex">
          <span>Físico Recibido (Bs):</span>
          <span class="bold">${isOpenShift ? 'EN CURSO (POR ARQUEAR)' : formatBs(realVes)}</span>
        </div>
        <div class="row-flex bold">
          <span>Diferencia Bs:</span>
          <span>${isOpenShift ? 'PENDIENTE DE CIERRE' : `${diffVes >= 0 ? '+' : ''}${formatBs(diffVes)} (${Math.abs(diffVes) < 0.01 ? 'CUADRADA' : diffVes > 0 ? 'SOBRANTE' : 'FALTANTE'})`}</span>
        </div>

        <div class="divider"></div>
        <div class="bold" style="margin-bottom: 2px;">DETALLE DE TRANSACCIONES (${validSales.length}):</div>
        <table class="table-sales">
          <thead>
            <tr>
              <th style="text-align: left;">DOC</th>
              <th style="text-align: left;">CLIENTE</th>
              <th style="text-align: right;">USD</th>
              <th style="text-align: right;">PAGO</th>
            </tr>
          </thead>
          <tbody>
            ${salesTableHtml}
          </tbody>
        </table>

        ${(cierreData.utilidadUsd || 0) !== 0 ? `
          <div class="divider"></div>
          <div class="row-flex bold" style="font-size: 10px;">
            <span>UTILIDAD NETA TOTAL:</span>
            <span>$${(cierreData.utilidadUsd || 0).toFixed(2)}</span>
          </div>
        ` : ''}

        <div class="divider-double"></div>
        <div style="margin-top: 25px; text-align: center;">
          <div style="border-top: 1px solid #000; width: 75%; margin: 0 auto; padding-top: 2px;">
            Firma Cajero / Operador
          </div>
          <div style="font-size: 8px; margin-top: 1px;">${cajero}</div>
        </div>

        <div style="margin-top: 20px; text-align: center;">
          <div style="border-top: 1px solid #000; width: 75%; margin: 0 auto; padding-top: 2px;">
            Firma Supervisor / Administración
          </div>
        </div>

        <div class="text-center" style="font-size: 7.5px; margin-top: 12px; color: #444;">
          ${isOpenShift ? 'WINTERPOS CLOUD - AUDITORÍA DE TURNO EN CURSO' : 'WINTERPOS CLOUD - CONTROL INMUTABLE DE CIERRE'}
        </div>

        <script>
          window.onload = function() {
            window.print();
            setTimeout(function() {
              window.close();
            }, 800);
          };
        </script>
      </body>
    </html>
  `;

  printWindow.document.write(htmlContent);
  printWindow.document.close();
}

// ==========================================
// SHARED API HELPER FUNCTIONS
// ==========================================

export function getApiBaseUrl(): string {
  const browserHost = window.location.hostname;
  const isLocalHost = browserHost === 'localhost' || browserHost === '127.0.0.1';
  const savedIp = (localStorage.getItem('pos_lan_ip') || '').trim();
  const savedPort = (localStorage.getItem('pos_lan_port') || '5000').trim() || '5000';
  const dbMode = localStorage.getItem('pos_db_mode');

  // Si se está navegando desde una IP remota / red (como Tailscale 100.x.y.z o IP LAN en navegador móvil),
  // la API backend SIEMPRE debe apuntar al mismo host que sirvió la página web.
  if (!isLocalHost) {
    return `http://${browserHost}:${savedPort}/api`;
  }

  // Si estamos en localhost (ej: App de Escritorio Electron o navegador local) y se configuró servidor central remoto:
  if (dbMode === 'remote' && savedIp) {
    return `http://${savedIp}:${savedPort}/api`;
  }
  
  // En servidor de desarrollo Vite (puerto 5173), usar proxy same-origin /api para evitar bloqueos CORS/PNA de Chrome
  if (window.location.port === '5173') {
    return '/api';
  }

  return `http://127.0.0.1:${savedPort}/api`;
}

export function formatImageUrl(url: string | undefined | null): string {
  if (!url || !url.trim()) return '';
  const trimmed = url.trim();
  if (
    trimmed.startsWith('http://') || 
    trimmed.startsWith('https://') || 
    trimmed.startsWith('data:') || 
    trimmed.startsWith('blob:')
  ) {
    return trimmed;
  }
  const cleanPath = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  if (cleanPath.startsWith('/api/')) {
    return `${getApiBaseUrl()}${cleanPath.substring(4)}`;
  }
  return `${getApiBaseUrl()}/ai/images${cleanPath}`;
}

export function getLocalISODateString(d: any = new Date()): string {
  if (!d) return '';
  if (typeof d === 'string') {
    const trimmed = d.trim();
    if (!trimmed) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    if (/^\d{4}-\d{2}-\d{2}[\sT]+\d{2}:\d{2}/.test(trimmed) && !trimmed.includes('Z') && !trimmed.includes('+')) {
      return trimmed.replace('T', ' ').substring(0, 16);
    }
    const parsed = new Date(trimmed);
    if (!isNaN(parsed.getTime())) d = parsed;
    else return trimmed.replace('T', ' ').substring(0, 16);
  }
  const dateObj = d as Date;
  if (!(dateObj instanceof Date) || isNaN(dateObj.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dateObj.getFullYear()}-${pad(dateObj.getMonth() + 1)}-${pad(dateObj.getDate())} ${pad(dateObj.getHours())}:${pad(dateObj.getMinutes())}`;
}

export async function fetchApiData(path: string): Promise<any> {
  try {
    const res = await fetch(`${getApiBaseUrl()}${path}`);
    if (res.ok) {
      return await res.json();
    }
    const errData = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(errData.message || errData.error || `HTTP ${res.status}`);
  } catch (err: any) {
    console.error(`[API GET] Error en ${path}:`, err.message);
    throw err;
  }
}

export async function postApiData(path: string, body: any): Promise<any> {
  const res = await fetch(`${getApiBaseUrl()}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({ error: res.statusText }));
  if (!res.ok) {
    throw new Error(data.message || data.error || `HTTP ${res.status}`);
  }
  return data;
}

export async function deleteApiData(path: string): Promise<any> {
  const res = await fetch(`${getApiBaseUrl()}${path}`, { method: 'DELETE' });
  if (!res.ok) {
    const errData = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(errData.message || errData.error || `HTTP ${res.status}`);
  }
  return await res.json().catch(() => ({ success: true }));
}

export const formatStockVal = (val: any, aGranel?: boolean): string => {
  const num = parseFloat(val);
  if (isNaN(num)) return '0';
  if (!aGranel) return Math.round(num).toString();

  const isNegative = num < 0;
  const abs = Math.abs(num);
  const kg = Math.floor(abs);
  const gr = Math.round((abs - kg) * 1000);

  const parts: string[] = [];
  if (kg > 0) parts.push(`${kg} Kg`);
  if (gr > 0) parts.push(`${gr} Gr`);
  if (parts.length === 0) parts.push('0 Kg');

  const formatted = parts.join(' ');
  return isNegative ? `-${formatted}` : formatted;
};

/**
 * Genera el desglose formateado para WhatsApp de los métodos de pago que hayan recibido ingresos (> 0).
 */
export const generateMetodosPagoDesglose = (cierre: any, tasaBcv?: number): string => {
  if (!cierre) return '• _Sin movimientos registrados en este turno_';
  
  const lines: string[] = [];
  const tasa = (typeof tasaBcv === 'number' && tasaBcv > 0) ? tasaBcv : 1;

  const fmtVes = (num: number) => {
    return num.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };
  const fmtUsd = (num: number) => {
    return num.toFixed(2);
  };

  // 1. Efectivo $
  const efUsd = (Number(cierre.pagosEfectivoUsd) || 0) + (Number(cierre.abonosEfectivoUsd) || 0);
  if (efUsd > 0.009) {
    lines.push(`• *Efectivo ($):* $ ${fmtUsd(efUsd)} USD`);
  }

  // 2. Efectivo Bs
  const efVes = Number(cierre.pagosEfectivoBsVes) || 0;
  if (efVes > 0.009) {
    const equivUsd = tasa > 1 ? (efVes / tasa) : (Number(cierre.pagosEfectivoBsUsd) || 0);
    lines.push(`• *Efectivo (Bs):* Bs ${fmtVes(efVes)} ($${fmtUsd(equivUsd)} USD)`);
  }

  // 3. Punto de Venta (Tarjeta Débito Bs)
  const puntoVes = Number(cierre.pagosPuntoVes) || 0;
  if (puntoVes > 0.009) {
    const equivUsd = tasa > 1 ? (puntoVes / tasa) : (Number(cierre.pagosPuntoUsd) || 0);
    lines.push(`• *Punto de Venta:* Bs ${fmtVes(puntoVes)} ($${fmtUsd(equivUsd)} USD)`);
  }

  // 4. Pago Móvil (Bs)
  const pmVes = Number(cierre.pagosPagoMovilVes) || 0;
  if (pmVes > 0.009) {
    const equivUsd = tasa > 1 ? (pmVes / tasa) : (Number(cierre.pagosPagoMovilUsd) || 0);
    lines.push(`• *Pago Móvil:* Bs ${fmtVes(pmVes)} ($${fmtUsd(equivUsd)} USD)`);
  }

  // 5. Biopago (Bs)
  const bioVes = Number(cierre.pagosBiopagoVes) || 0;
  if (bioVes > 0.009) {
    const equivUsd = tasa > 1 ? (bioVes / tasa) : (Number(cierre.pagosBiopagoUsd) || 0);
    lines.push(`• *Biopago:* Bs ${fmtVes(bioVes)} ($${fmtUsd(equivUsd)} USD)`);
  }

  // 6. Transferencia Bancaria (Bs)
  const transVes = Number(cierre.pagosTransferenciaVes) || 0;
  if (transVes > 0.009) {
    const equivUsd = tasa > 1 ? (transVes / tasa) : (Number(cierre.pagosTransferenciaUsd) || 0);
    lines.push(`• *Transferencia:* Bs ${fmtVes(transVes)} ($${fmtUsd(equivUsd)} USD)`);
  }

  // 7. Tarjeta Internacional ($)
  const tarjUsd = Number(cierre.pagosTarjetaUsd) || 0;
  if (tarjUsd > 0.009) {
    lines.push(`• *Tarjeta ($):* $ ${fmtUsd(tarjUsd)} USD`);
  }

  // 8. Binance ($)
  const binUsd = (Number(cierre.pagosBinanceUsd) || 0) + (Number(cierre.abonosBinanceUsd) || 0);
  if (binUsd > 0.009) {
    lines.push(`• *Binance ($):* $ ${fmtUsd(binUsd)} USD`);
  }

  // 9. PayPal ($)
  const payUsd = (Number(cierre.pagosPayPalUsd) || 0) + (Number(cierre.abonosPayPalUsd) || 0);
  if (payUsd > 0.009) {
    lines.push(`• *PayPal ($):* $ ${fmtUsd(payUsd)} USD`);
  }

  // 10. Zelle ($)
  const zelleUsd = Number(cierre.abonosZelleUsd) || 0;
  if (zelleUsd > 0.009) {
    lines.push(`• *Zelle ($):* $ ${fmtUsd(zelleUsd)} USD`);
  }

  // 11. Crédito Cliente ($)
  const credUsd = Number(cierre.pagosCreditoUsd) || 0;
  if (credUsd > 0.009) {
    lines.push(`• *Crédito Cliente:* $ ${fmtUsd(credUsd)} USD`);
  }

  // 12. Cashea (BNPL $)
  const casheaUsd = Number(cierre.pagosCasheaUsd) || 0;
  if (casheaUsd > 0.009) {
    lines.push(`• *Cashea:* $ ${fmtUsd(casheaUsd)} USD`);
  }

  if (lines.length === 0) {
    return '• _Sin ingresos registrados en este turno_';
  }

  return lines.join('\n');
};

/**
 * Captura un elemento DOM como imagen PNG base64 con soporte de alta resolución y scroll completo
 */
export async function captureElementAsImage(element: HTMLElement): Promise<string | null> {
  let imageBase64: string | null = null;
  try {
    const { toPng } = await import('html-to-image');
    imageBase64 = await toPng(element, {
      backgroundColor: '#ffffff',
      quality: 0.95,
      pixelRatio: 2,
      skipFonts: true,
      cacheBust: true,
      height: element.scrollHeight,
      style: {
        maxHeight: 'none',
        overflow: 'visible'
      }
    });
  } catch (hErr) {
    console.warn('[CaptureImage] html-to-image falló, probando html2canvas fallback:', hErr);
  }

  if (!imageBase64 || imageBase64.length < 500 || imageBase64.includes('AAAABJRU5ErkJggg==')) {
    try {
      const html2canvas = (await import('html2canvas')).default;
      const canvas = await html2canvas(element, {
        backgroundColor: '#ffffff',
        scale: 1.5,
        useCORS: true,
        logging: false,
        height: element.scrollHeight,
        windowHeight: element.scrollHeight + 100
      });
      imageBase64 = canvas.toDataURL('image/png', 0.95);
    } catch (h2Err) {
      console.warn('[CaptureImage] html2canvas fallback también falló:', h2Err);
    }
  }

  return imageBase64;
}

/**
 * Comparte el comprobante fiscal y su fotografía vía WhatsApp (Bot directo o WhatsApp Web/App)
 */
export async function sendTicketWhatsAppWithImage({
  ticketData,
  targetPhone,
  companyConfig,
  elementId = 'pos-ticket-receipt-card'
}: {
  ticketData: any;
  targetPhone: string;
  companyConfig: any;
  ticketCurrency?: 'USD' | 'VES';
  elementId?: string;
}): Promise<{ success: boolean; simulated?: boolean; openedWeb?: boolean; message: string }> {
  const cleanDigits = (targetPhone || '').replace(/\D/g, '');
  if (cleanDigits.length < 7) {
    throw new Error('Ingrese un número telefónico o WhatsApp válido de al menos 7 dígitos.');
  }

  // 1. Capturar imagen del ticket
  let imageBase64: string | null = null;
  const ticketEl = document.getElementById(elementId);
  if (ticketEl) {
    imageBase64 = await captureElementAsImage(ticketEl);
  }

  // 2. Formatear mensaje resumen
  const tasaVenta = (ticketData.totalUSD > 0 && ticketData.totalVES > 0)
    ? (ticketData.totalVES / ticketData.totalUSD)
    : (companyConfig?.tasa_oficial_bcv || 1);
  const totalVES = ticketData.totalVES || (ticketData.totalUSD * tasaVenta);
  const nroFac = ticketData.nro_fiscal || ticketData.factura_nro || 'FE-00000001';
  const nroCtrl = ticketData.nro_control || ('00-' + nroFac.replace(/\D/g, '').padStart(8, '0'));
  const clientNom = (ticketData.client?.nombre || ticketData.cliente_nombre || 'PUBLICO GENERAL').toUpperCase();
  const clientDoc = ticketData.client?.cedula_rif || ticketData.cliente_cedula || 'V-00000000';
  const fechaDoc = ticketData.fecha || new Date().toLocaleString('es-VE');

  const captionText = `🧾 *COMPROBANTE FISCAL DIGITAL*\n` +
    `🏢 *${companyConfig?.nombre_comercio || 'COMERCIO'}*\n` +
    `RIF: ${companyConfig?.rif || '---'}\n` +
    `--------------------------------\n` +
    `📄 *Factura Fiscal:* ${nroFac}\n` +
    `🔢 *N° de Control:* ${nroCtrl}\n` +
    `📅 *Fecha:* ${fechaDoc}\n` +
    `👤 *Cliente:* ${clientNom} (${clientDoc})\n` +
    `--------------------------------\n` +
    `💵 *TOTAL USD:* $${(ticketData.totalUSD || 0).toFixed(2)}\n` +
    `🇻🇪 *TOTAL VES:* ${formatBs(totalVES)}\n` +
    `--------------------------------\n` +
    `_Comprobante homologado bajo Providencia SENIAT SNAT/2026/00093._\n` +
    `_¡Gracias por su compra!_`;

  // 3. Intento de envío directo vía Bot WhatsApp del servidor
  let botSuccess = false;
  let isSimulated = false;
  try {
    const res = await fetch('/api/whatsapp/send-direct', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        phone: targetPhone,
        textMessage: captionText,
        imageBase64: imageBase64
      })
    });
    if (res.ok) {
      const data = await res.json();
      if (data.success || data.simulated) {
        botSuccess = true;
        isSimulated = !!data.simulated;
      }
    }
  } catch (apiErr) {
    console.warn('[WhatsApp Ticket] Error llamando a /api/whatsapp/send-direct:', apiErr);
  }

  if (botSuccess) {
    return {
      success: true,
      simulated: isSimulated,
      message: `¡Comprobante con foto del ticket enviado exitosamente por WhatsApp a ${targetPhone}!${isSimulated ? ' (Modo simulación)' : ''}`
    };
  }

  // 4. Fallback: Copiar imagen al portapapeles y abrir WhatsApp Web/App
  if (imageBase64) {
    try {
      const blob = await (await fetch(imageBase64)).blob();
      if (navigator.clipboard && (window as any).ClipboardItem) {
        await navigator.clipboard.write([
          new ClipboardItem({ 'image/png': blob })
        ]);
      }
    } catch (clipErr) {
      console.warn('[WhatsApp Ticket] No se pudo copiar al portapapeles:', clipErr);
    }
  }

  const fullPhone = cleanDigits.startsWith('58')
    ? cleanDigits
    : (cleanDigits.startsWith('0') ? `58${cleanDigits.slice(1)}` : `58${cleanDigits}`);
  const waUrl = `https://wa.me/${fullPhone}?text=${encodeURIComponent(captionText)}`;
  window.open(waUrl, '_blank');

  return {
    success: true,
    openedWeb: true,
    message: `📲 Se abrió WhatsApp para enviar el comprobante a ${targetPhone}.\n\n📋 Además, la foto del ticket se ha copiado a su portapapeles: solo presione 'Pegar' (Ctrl + V) en el chat para adjuntar la foto del ticket.`
  };
}
