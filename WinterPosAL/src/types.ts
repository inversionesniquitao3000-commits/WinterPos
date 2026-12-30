export interface Product {
  id: number;
  barcode: string;
  codigo_barras_clave?: string;
  description: string;
  descripcion?: string;
  category: string;
  categoria?: string;
  stock_actual: number;
  stock_minimo: number;
  precio_costo_usd: number;
  precio_detalle_usd: number;
  precio_mayor_usd: number;
  precio_bulto_usd?: number;
  priceUSD?: number;
  cantidad_mayorista: number;
  cant_bulto?: number;
  ganancia_detalle?: number;
  ganancia_mayor?: number;
  ganancia_bulto?: number;
  fijar_margen?: boolean;
  usar_margen_sugerido?: boolean;
  exento_impuesto: boolean;
  imagen_url: string;
  estado: 'Activo' | 'Inactivo';
  a_granel?: boolean;
  fecha_vencimiento?: string;
  porcentaje_impuesto?: number;
  es_combo?: boolean;
  receta_items?: {
    producto_hijo_id: number;
    cantidad: number;
    barcode?: string;
    descripcion?: string;
    stock_actual?: number;
  }[];
  receta_resumen?: string;
  producto_bulto_padre_id?: number | null;
  factor_conversion_bulto?: number;
  etiqueta_mayor?: string;
  imagen_mayor_url?: string;
  etiqueta_bulto?: string;
  imagen_bulto_url?: string;
  preguntar_presentacion?: boolean;
}

export type PriceType = 'DETALLE' | 'MAYOR' | 'BULTO';

export interface CategoryMarginPolicy {
  id?: number;
  categoria: string;
  detalle_min: number;
  detalle_sugerido: number;
  detalle_max: number;
  mayor_min: number;
  mayor_sugerido: number;
  mayor_max: number;
  bulto_min: number;
  bulto_sugerido: number;
  bulto_max: number;
  criterio_observaciones: string;
  activo: boolean;
  updated_at?: string;
}

export interface MarginExceptionRule {
  id?: number;
  nombre: string;
  palabras_clave: string;
  categorias_aplicables: string;
  detalle_min: number;
  detalle_sugerido: number;
  detalle_max: number;
  mayor_min: number;
  mayor_sugerido: number;
  mayor_max: number;
  bulto_min: number;
  bulto_sugerido: number;
  bulto_max: number;
  criterio_observaciones: string;
  activo: boolean;
  updated_at?: string;
}

export interface Client {
  id: number;
  cedula_rif: string;
  nombre: string;
  telefono: string;
  direccion: string;
  limite_credito: number;
  credito_disponible: number;
  porcentaje_descuento: number;
  estado: 'Activo' | 'Inactivo';
  saldo_pendiente: number;
  aplica_precio_costo?: boolean;
}

export interface BiometricConfig {
  habilitado: boolean;
  proveedor: 'FUTRONIC' | 'DIGITAL_PERSONA' | 'SECUGEN' | 'ZKTECO' | 'UNIVERSAL_REST';
  modoAutenticacion: '1_A_N' | '1_A_1';
  puertoServicio: number;
  urlServicio: string;
  umbralSeguridad: 'NORMAL' | 'ALTO' | 'ESTRICTO';
  permitirFallbackClave: boolean;
  autorizarMasterPass: boolean;
  autoEscanearEnLogin: boolean;
}

export interface UserFingerprint {
  dedo: string;
  template: string;
  fecha: string;
}

export interface User {
  id: number;
  usuario: string;
  nombre: string;
  rol: string; // custom role name or core roles
  estado: 'Activo' | 'Inactivo';
  clave?: string;
  huella_template?: string;
  huella_dedo?: string;
  huella_fecha?: string;
  huellas?: UserFingerprint[];
  permisos?: {
    [modulo: string]: {
      ver: boolean;
      crear: boolean;
      editar: boolean;
      eliminar: boolean;
      admin?: boolean;
      ver_costos?: boolean;
      emitir_no_fiscal?: boolean;
      aplicar_descuentos?: boolean;
      ver_todas_facturas?: boolean;
      categorias?: boolean;
      ajustes_avanzados?: boolean;
    }
  };
}

export interface Role {
  id: number;
  nombre: string;
  permisos: {
    [modulo: string]: {
      ver: boolean;
      crear: boolean;
      editar: boolean;
      eliminar: boolean;
      admin?: boolean;
      ver_costos?: boolean;
      emitir_no_fiscal?: boolean;
      aplicar_descuentos?: boolean;
      ver_todas_facturas?: boolean;
      categorias?: boolean;
      ajustes_avanzados?: boolean;
    }
  };
}

export interface PrinterConfig {
  puerto: string; // 'USB' | 'IP' | 'SISTEMA' | 'NINGUNA'
  ipAddress?: string;
  anchoPapel: '58mm' | '80mm';
  cortarAutomatico: boolean;
  copiaTicket: boolean;
}

export interface ScaleConfig {
  puerto: string; // 'COM1' | 'COM2' | 'USB' | 'RED' | 'MANUAL'
  baudRate: number;
  protocolo: string; // 'CAS' | 'Toledo' | 'Custom'
  taraPrevia: number;
}

export interface TasaHistoryItem {
  id: number;
  tasa_cobro: number;
  tasa_vuelto: number;
  fecha_actualizacion: string;
  usuario: string;
}

export interface SaleItem {
  product: Product | any;
  productId?: number;
  product_id?: number;
  qty: number;
  cantidad?: number;
  priceType?: 'Detalle' | 'Mayor' | 'Bulto' | 'Costo' | string;
  tipo_precio?: string;
  priceUSD: number;
  precio_unitario_usd?: number;
  totalUSD: number;
  total_fila_usd?: number;
  description?: string;
  isManualPriceType?: boolean;
  exento_impuesto?: boolean;
  porcentaje_impuesto?: number;
}

export interface Payment {
  metodo: 'Efectivo$' | 'EfectivoBs' | 'Tarjeta$' | 'TarjetaBs' | 'PagoMovil' | 'Biopago' | 'Binance' | 'PayPal' | 'CreditoCliente' | 'Cashea';
  monto: number; // in the currency of the payment (VES for Bs, USD for $)
  montoUSD: number; // calculated in USD
  montoVES?: number;
  montoBs?: number;
  reference?: string;
  bancoEmisor?: string;
  telefonoPagoMovil?: string;
}

export interface InventoryMovement {
  id: number;
  date: string;
  productCode: string;
  productDescription: string;
  type: 'Entrada' | 'Salida' | 'Merma' | 'Venta' | 'Devolucion' | 'Devolución' | 'Entrada Rápida' | 'Ajuste';
  qty: number;
  stock_anterior: number;
  stock_posterior: number;
  motivo: string;
  usuario: string;
}

export interface PriceAdjustmentHistory {
  id: number;
  date: string;
  productCode: string;
  productDescription: string;
  type: 'Costo' | 'Detalle' | 'Mayor' | 'Bulto';
  precio_anterior: number;
  precio_nuevo: number;
  motivo: string;
  usuario: string;
}

export interface CompanyConfig {
  rif: string;
  nombre_comercio: string;
  nombre?: string;
  direccion: string;
  telefono: string;
  correo: string;
  moneda_base: string;
  mensaje_pie_ticket: string;
  metodos_pago_activos: string[];
  permitir_multisesion?: boolean;
  compartir_apertura_caja?: boolean;
  mostrar_fotos_en_buscador_pos?: boolean;
  tamano_foto_buscador_pos?: 'pequena' | 'mediana' | 'grande' | 'extragrande' | 'gigante' | 'enorme';
  limite_productos_buscador_pos?: number;
  tasa_oficial_bcv?: number;
  logo_url?: string;
  moneda_ticket_default?: 'USD' | 'VES';
  estadoFiscal?: 'ACTIVA' | 'DESACTIVADA' | 'MODO_PRUEBA' | 'IMPRENTA_DIGITAL' | 'PAFE_ELECTRONICA';
  imprentaRif?: string;
  imprentaRazonSocial?: string;
  providenciaSeniat?: string;
  rangoControlDesde?: string;
  rangoControlHasta?: string;
  tipoContribuyente?: 'ORDINARIO' | 'ESPECIAL' | 'FORMAL';
  porcentajeRetencionIvaDefault?: 75 | 100;
  imprentaApiUrl?: string;
  imprentaApiToken?: string;
  ultimoNroControl?: string;
  biometrico?: BiometricConfig;
  auto_tasa_mode?: 'off' | 'usd' | 'eur' | 'binance';
  auto_tasa_interval?: string;
  auto_tasa_fixed_time?: string;
}

export interface CompanyDocument {
  id: number | string;
  categoria: 'SENIAT' | 'MERCANTIL' | 'MUNICIPAL' | 'PARAFISCAL' | 'OTROS';
  titulo: string;
  descripcion?: string;
  nombre_archivo: string;
  ruta_archivo: string;
  mime_type?: string;
  tamano_bytes?: number;
  fecha_emision?: string | null;
  fecha_vencimiento?: string | null;
  estatus?: 'Vigente' | 'Vencido' | 'En Tramite' | 'Historico';
  es_historico?: boolean;
  requisito_key?: string;
  created_by?: string;
  created_at?: string;
}

export interface Sale {
  id?: number;
  factura_nro: string;
  client: Client;
  items: SaleItem[];
  subtotal: number;
  descuento: number;
  totalUSD: number;
  totalVES: number;
  pagos: Payment[];
  vueltoUSD: number;
  vueltoVES: number;
  fecha: string;
  usuario: string;
  usuario_id?: number;
  caja_id?: number;
  caja_estatus?: 'Abierta' | 'Cerrada' | string;
  tasa_cambio?: number;
  estatus?: string;
  iva?: number;
  terminal?: string;
  client_uuid?: string;
  offlineQueued?: boolean;
  tipo_documento?: 'FACTURA_FISCAL' | 'NOTA_ENTREGA' | string;
  nro_fiscal?: string;
  serial_fiscal?: string;
  nro_z?: string;
  estatus_fiscal?: 'EMITIDA' | 'PENDIENTE' | 'FALLO' | 'NO_APLICA' | string;
  base_imponible_usd?: number;
  iva_usd?: number;
  exento_usd?: number;
  igtf_usd?: number;
  nro_control?: string;
  factura_afectada?: string;
  fecha_factura_afectada?: string;
  serial_maquina_afectada?: string;
  comprobante_retencion_iva?: string;
  monto_retencion_iva_ves?: number;
}

export interface CierreDetails {
  fechaApertura?: string;
  fechaCierre?: string;
  fecha?: string;
  aperturaUsd?: number;
  aperturaVes?: number;
  expectedVes?: number;
  costoTotalUsd?: number;
  utilidadUsd?: number;
  ventasEfectivoUsd?: number;
  ventasEfectivoVes?: number;
  abonoClientesUsd?: number;
  abonoClientesVes?: number;
  abonosEfectivoUsd?: number;
  abonosEfectivoBsVes?: number;
  abonosEfectivoBsUsd?: number;
  abonosBiopagoVes?: number;
  abonosBiopagoUsd?: number;
  abonosPagoMovilVes?: number;
  abonosPagoMovilUsd?: number;
  abonosPuntoVes?: number;
  abonosPuntoUsd?: number;
  abonosZelleUsd?: number;
  abonosBinanceUsd?: number;
  abonosPayPalUsd?: number;
  entradaEfectivoUsd?: number;
  entradaEfectivoVes?: number;
  salidaEfectivoUsd?: number;
  salidaEfectivoVes?: number;
  devolucionEfectivoUsd?: number;
  devolucionEfectivoVes?: number;
  vueltosEntregadosUsd?: number;
  vueltosEntregadosVes?: number;
  dineroEnCajaExpected?: number;
  ventasTotalesUsd?: number;
  descuentosUsd?: number;
  ventaBrutaUsd?: number;
  pagosEfectivoUsd?: number;
  pagosEfectivoBsUsd?: number;
  pagosEfectivoBsVes?: number;
  pagosBiopagoUsd?: number;
  pagosBiopagoVes?: number;
  pagosPuntoUsd?: number;
  pagosPuntoVes?: number;
  pagosPagoMovilUsd?: number;
  pagosPagoMovilVes?: number;
  pagosBinanceUsd?: number;
  pagosPayPalUsd?: number;
  pagosTarjetaUsd?: number;
  pagosCreditoUsd?: number;
  pagosCasheaUsd?: number;
  pagosPuntosUsd?: number;
  devolucionVentasUsd?: number;
  devolucionVentasVes?: number;
  ventaTotalUsd?: number;
  subtotalNetoUsd?: number;
  terminal?: string;

  // Movimientos de Cambio de Divisas y Venta de Efectivo (Avance)
  cambioDivisasCount?: number;
  cambioDivisasUsd?: number;
  cambioDivisasEur?: number;
  cambioDivisasVesSalida?: number;
  ventaEfectivoCount?: number;
  ventaEfectivoVesSalida?: number;
  ventaEfectivoDigitalEntradaVes?: number;
  ventaEfectivoComisionUsd?: number;
  ventaEfectivoComisionVes?: number;
}

export interface DivisaOperation {
  id?: number;
  tipo_operacion: 'COMPRA_DIVISA' | 'VENTA_EFECTIVO';
  currency: 'USD' | 'EUR';
  monto_divisa: number;
  tasa_aplicada: number;
  es_tasa_manual?: boolean;
  monto_ves_entregado: number;
  metodo_cobro?: 'BIOPAGO' | 'PUNTO' | 'PAGO_MOVIL' | 'TRANSFERENCIA' | 'EFECTIVO_USD';
  comision_pct?: number;
  comision_monto_ves?: number;
  comision_monto_usd?: number;
  monto_digital_cobrado_ves?: number;
  monto_digital_cobrado_usd?: number;
  observacion?: string;
  usuario: string;
  fecha: string;
}

export interface CierreCaja {
  id: number;
  fecha: string;
  fechaCierre?: string;
  fechaApertura?: string;
  costoTotalUsd?: number;
  utilidadUsd?: number;
  totalTickets?: number;
  ventaEfectivoComisionVes?: number;
  ventaEfectivoComisionUsd?: number;
  usuario: string;
  usuarioId?: number;
  aperturaUsd: number;
  aperturaVes: number;
  terminal?: string;
  status?: string;
  diffUsd?: number;
  
  // Detailed cash registry metrics
  ventasEfectivoUsd: number;
  ventasEfectivoVes?: number;
  abonoClientesUsd: number;
  abonoClientesVes?: number;
  abonosEfectivoUsd?: number;
  abonosEfectivoBsVes?: number;
  abonosEfectivoBsUsd?: number;
  abonosBiopagoVes?: number;
  abonosBiopagoUsd?: number;
  abonosPagoMovilVes?: number;
  abonosPagoMovilUsd?: number;
  abonosPuntoVes?: number;
  abonosPuntoUsd?: number;
  abonosZelleUsd?: number;
  abonosBinanceUsd?: number;
  abonosPayPalUsd?: number;
  entradaEfectivoUsd: number;
  entradaEfectivoVes?: number;
  salidaEfectivoUsd: number;
  salidaEfectivoVes?: number;
  devolucionEfectivoUsd: number;
  devolucionEfectivoVes?: number;
  vueltosEntregadosUsd?: number;
  vueltosEntregadosVes?: number;
  dineroEnCajaExpected: number;
  realUsd: number; 
  realVes?: number;
  realEur?: number;
  diffEur?: number;
  diffVes?: number;
  
  // Detailed sales metrics
  ventasTotalesUsd: number;
  descuentosUsd: number;
  ventaBrutaUsd: number;
  pagosEfectivoUsd: number;      // Efectivo $
  pagosEfectivoBsUsd: number;    // Efectivo Bs (USD equivalent)
  pagosEfectivoBsVes: number;    // Efectivo Bs (monto real)
  pagosBiopagoUsd: number;       // Biopago (USD equivalent)
  pagosBiopagoVes: number;       // Biopago (monto real)
  pagosPuntoUsd: number;         // Punto (Tarjeta/PagoMovil USD equivalent)
  pagosPuntoVes: number;         // Punto (Tarjeta/PagoMovil monto real)
  pagosPagoMovilUsd?: number;    // Pago Móvil USD
  pagosPagoMovilVes?: number;    // Pago Móvil VES
  pagosTransferenciaUsd?: number; // Transferencia USD
  pagosTransferenciaVes?: number; // Transferencia VES
  pagosBinanceUsd?: number;      // Binance $
  pagosPayPalUsd?: number;       // PayPal $
  pagosTarjetaUsd: number;
  pagosCreditoUsd: number;
  pagosCasheaUsd?: number;
  pagosPuntosUsd: number;
  devolucionVentasUsd: number;
  devolucionVentasVes?: number;
  ventaTotalUsd: number;
  subtotalNetoUsd?: number;
  cambioDivisasCount?: number;
  cambioDivisasUsd?: number;
  cambioDivisasEur?: number;
  cambioDivisasVesSalida?: number;
  expectedVes: number;
}

export type MetodoPagoAbono = 'Efectivo$' | 'EfectivoBs' | 'Tarjeta$' | 'TarjetaBs' | 'PagoMovil' | 'Biopago' | 'Binance' | 'PayPal' | 'Zelle';

/** A single payment line within a multi-payment abono */
export interface AbonoPayment {
  metodo_pago: MetodoPagoAbono;
  monto_usd: number;   // amount in USD (0 if Bs-based method)
  monto_ves: number;   // amount in VES (0 if USD-based method)
  referencia?: string;
}

export interface Abono {
  id: number;
  cliente_id: number;
  nombre: string;
  cedula_rif: string;
  monto: number;        // total abono in USD (used for local state display)
  metodo_pago?: MetodoPagoAbono;
  monto_ves?: number;
  referencia?: string;
  observacion?: string;
  usuario?: string;
  fecha: string;
}

export interface Accionista {
  id: number;
  nombre: string;
  cedula_rif?: string;
  telefono?: string;
  estado: 'Activo' | 'Inactivo';
  created_at?: string;
}

export interface InversionAccionista {
  id: number;
  accionista_id: number;
  fecha: string;
  monto_usd: number;
  observacion?: string;
  created_at?: string;
}

export interface ResumenAccionista {
  accionista: Accionista;
  totalInvertido: number;
  porcentajeParticipacion: number;
}

export interface GastoOperativo {
  id: number;
  concepto: string;
  monto_usd: number;
  fecha: string;
  observacion?: string;
  usuario?: string;
  created_at?: string;
}

export interface Proveedor {
  id: number;
  rif: string;
  razon_social: string;
  contacto_nombre?: string;
  telefono: string;
  correo?: string;
  direccion?: string;
  dias_credito: number;
  limite_credito_usd: number;
  saldo_pendiente_usd: number;
  estado: 'Activo' | 'Inactivo';
  created_at?: string;
}

export interface CompraDetalleItem {
  id?: number;
  compra_id?: number;
  producto_id: number;
  descripcion?: string;
  codigo_barras_clave?: string;
  cantidad: number;
  costo_unitario_usd: number;
  total_usd: number;
  // helper fields for UI
  margen_detalle_pct?: number;
  precio_detalle_sugerido_usd?: number;
  margen_mayor_pct?: number;
  precio_mayor_sugerido_usd?: number;
}

export interface Compra {
  id?: number;
  numero_factura: string;
  proveedor_id: number;
  proveedor_nombre?: string;
  proveedor_rif?: string;
  usuario_id?: number;
  usuario_nombre?: string;
  fecha_emision: string;
  fecha_vencimiento?: string;
  condicion_pago: 'Contado' | 'Credito';
  subtotal_usd: number;
  impuesto_usd: number;
  iva_usd?: number;
  descuento_usd: number;
  total_usd: number;
  total_ves: number;
  saldo_pendiente_usd: number;
  estatus: 'Pendiente' | 'Parcial' | 'Pagada' | 'Anulada';
  observaciones?: string;
  tasa_cambio?: number;
  numero_control?: string;
  monto_exento_usd?: number;
  base_imponible_usd?: number;
  alicuota_iva_pct?: number;
  retencion_iva_pct?: number;
  monto_retencion_iva_usd?: number;
  nro_comprobante_ret_iva?: string;
  retencion_islr_pct?: number;
  concepto_islr_codigo?: string;
  monto_retencion_islr_usd?: number;
  nro_comprobante_ret_islr?: string;
  items: CompraDetalleItem[];
  created_at?: string;
}

export interface PagoProveedor {
  id?: number;
  compra_id?: number | null;
  compra_factura?: string;
  proveedor_id: number;
  proveedor_nombre?: string;
  proveedor_rif?: string;
  usuario_id?: number;
  usuario_nombre?: string;
  caja_id?: number | null;
  monto_usd: number;
  monto_ves: number;
  tasa_cambio: number;
  metodo_pago: 'Efectivo$' | 'EfectivoBs' | 'TransferenciaVES' | 'PagoMovil' | 'Punto' | 'Zelle' | 'Binance' | 'PayPal';
  banco_origen?: string;
  numero_referencia?: string;
  afecto_caja_efectivo?: boolean;
  observacion?: string;
  fecha: string;
}

export interface CotizacionProveedorItem {
  producto_id?: number;
  codigo_barras_clave?: string;
  descripcion: string;
  cantidad: number;
  costo_unitario_usd: number;
  total_usd: number;
}

export interface CotizacionProveedor {
  id?: number;
  numero_cotizacion: string;
  proveedor_id: number;
  proveedor_nombre?: string;
  proveedor_rif?: string;
  usuario_id?: number;
  usuario_nombre?: string;
  fecha: string;
  fecha_vigencia?: string;
  total_usd: number;
  total_ves: number;
  estatus: 'Pendiente' | 'Aprobada' | 'Rechazada' | 'Convertida';
  detalles_json: {
    items: CotizacionProveedorItem[];
    notas?: string;
    dias_validez?: number;
  };
}

export interface ExpedienteDocumentoEmpleado {
  id: string;
  tipo: 'CEDULA' | 'RIF' | 'CONTRATO' | 'IVSS' | 'INPSASEL' | 'SALUD' | 'CURRICULUM' | 'OTRO';
  titulo: string;
  nombre_archivo: string;
  ruta_archivo: string;
  fecha_subida: string;
  fecha_vencimiento?: string;
  estatus?: 'Vigente' | 'Por Vencer' | 'Vencido';
}

export interface Empleado {
  id: string | number;
  nombre: string;
  cedula: string;
  rif?: string;
  telefono?: string;
  correo?: string;
  direccion?: string;
  cargo: string;
  departamento?: string;
  fecha_ingreso: string;
  tipo_contrato: 'INDETERMINADO' | 'DETERMINADO' | 'PRUEBA' | 'SERVICIOS';
  sueldo_base_usd: number;
  bono_alimentacion_usd?: number;
  modalidad_pago: 'QUINCENAL' | 'SEMANAL' | 'MENSUAL';
  banco_pago?: string;
  cuenta_bancaria?: string;
  pago_movil_telefono?: string;
  estatus: 'Activo' | 'Vacaciones' | 'Reposo' | 'Liquidado';
  foto_url?: string;
  documentos_expediente?: ExpedienteDocumentoEmpleado[];
  created_at?: string;
}

export interface PlantillaDocumentoLaboral {
  id: string;
  tipo: 'CONSTANCIA' | 'CONTRATO' | 'VACACIONES' | 'FINIQUITO' | 'RECIBO_NOMINA' | 'RECIBO';
  nombre: string;
  descripcion: string;
  contenido: string;
  variables_disponibles: string[];
  tamano_papel?: 'letter' | 'legal' | 'folio' | 'a4';
}

export interface ReciboPagoNomina {
  id: string;
  empleado_id: string | number;
  empleado_nombre: string;
  empleado_cedula: string;
  empleado_cargo: string;
  periodo_desde: string;
  periodo_hasta: string;
  fecha_pago: string;
  tasa_bcv: number;
  dias_laborados: number;
  asignaciones: Array<{ concepto: string; monto_usd: number; monto_ves: number }>;
  deducciones: Array<{ concepto: string; monto_usd: number; monto_ves: number }>;
  total_asignaciones_usd: number;
  total_deducciones_usd: number;
  neto_pagar_usd: number;
  neto_pagar_ves: number;
}
