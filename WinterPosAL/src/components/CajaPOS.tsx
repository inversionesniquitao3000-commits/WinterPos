import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { Product, Client, User, CompanyConfig, SaleItem, Payment, Sale, CierreCaja, CierreDetails, Abono, DivisaOperation } from '../types';
import {
  ShoppingBag, Search, Trash2,
  XCircle, ArrowUpRight,
  Calculator, CheckCircle2, Ticket,
  Clock, ListOrdered, Plus, AlertCircle, DollarSign, RotateCcw, Printer,
  Calendar, Lock, Coins, RefreshCw, ShieldCheck, FileText,
  Banknote, Eye, LogOut, X, Image as ImageIcon, ZoomIn,
  Edit, Minus, Sparkles, Package, QrCode, UploadCloud, Link as LinkIcon, Save,
  CreditCard, Smartphone, Fingerprint, Wallet, Globe, CalendarClock,
  Landmark, PackageCheck, Send
} from 'lucide-react';
import { formatNumberToWordsUSD, printTicketReceipt, printCierreTicketReport, formatBs, formatImageUrl, generateMetodosPagoDesglose, sendTicketWhatsAppWithImage } from '../utils';
import { useDialog } from '../hooks/useDialog';
import CambioDivisasModal from './CambioDivisasModal';
import AuxiliarCalculoPrecios from './AuxiliarCalculoPrecios';
import { BarcodeVisualizer } from './BarcodeVisualizer';
import { ModalCobroCashea, CasheaSaleData } from './ModalCobroCashea';
import { ModalConciliacionPagoMovil } from './ModalConciliacionPagoMovil';
import ModalGestionFotoProducto from './ModalGestionFotoProducto';

interface CajaPOSProps {
  products: Product[];
  clients: Client[];
  companyConfig: CompanyConfig;
  tasaDia: number;
  tasaVuelto: number;
  currentUser: User;
  onAddClient?: (cli: Client) => Promise<Client | void> | Client | void;
  onRegisterSale: (sale: {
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
  }) => Promise<Sale | undefined> | void;
  onRegisterCajaMovement: (type: 'Entrada' | 'Salida' | 'Devolucion', description: string, usd: number, ves: number, metodoPago?: string, comisionVes?: number, comisionUsd?: number) => void;
  onProcessDivisaOperation?: (op: DivisaOperation) => Promise<boolean> | void;
  cajaAbierta: boolean;
  montoAperturaUsd: number;
  montoAperturaVes: number;
  onAbrirCaja: (usd: number, ves: number) => void;
  onCerrarCaja: (
    realUsd: number,
    realVes: number,
    details?: CierreDetails
  ) => Promise<CierreCaja>;
  shiftSales: Sale[];
  shiftAbonosUsd: number;
  shiftEntradasUsd: number;
  shiftEntradasVes: number;
  shiftSalidasUsd: number;
  shiftSalidasVes: number;
  shiftDevolucionesUsd: number;
  shiftDevolucionesVes: number;
  onUpdateProductStock: (
    prodId: number,
    type: 'Entrada' | 'Salida' | 'Merma' | 'Devolucion' | 'Entrada Rápida' | 'Devolución',
    qty: number,
    reason: string
  ) => Promise<void>;
  onUpdateProduct?: (prod: Product) => Promise<any> | any;
  onDeleteProduct?: (prodId: number) => Promise<any> | any;
  hasPermission?: (modulo: string, accion: 'ver' | 'crear' | 'editar' | 'eliminar') => boolean;
  onRegisterAbono: (
    clientId: number,
    amountUSD: number,
    payments: import('../types').AbonoPayment[],
    observacion?: string
  ) => void;
  abonos?: Abono[];
  getApiUrl: (path: string) => string;
  nextInvoiceNumber: string;
  lastInvoiceNumber: string | null;
  onLogout: () => void;
  onEnsureOfflineSynced?: () => Promise<{ synced: boolean; remainingLocal: number; remainingServer: number; dbConnected: boolean }>;
  onOpenFullProductEditor?: (prod: Product) => void;
}

const formatStockVal = (val: any, aGranel?: boolean) => {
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

export default function CajaPOS({
  products,
  clients,
  onAddClient,
  companyConfig,
  tasaDia,
  tasaVuelto,
  currentUser,
  onRegisterSale,
  onRegisterCajaMovement,
  onProcessDivisaOperation,
  cajaAbierta,
  montoAperturaUsd: _montoAperturaUsd,
  montoAperturaVes: _montoAperturaVes,
  onAbrirCaja,
  onCerrarCaja,
  shiftSales,
  shiftAbonosUsd: _shiftAbonosUsd,
  shiftEntradasUsd,
  shiftEntradasVes,
  shiftSalidasUsd,
  shiftSalidasVes,
  shiftDevolucionesUsd,
  shiftDevolucionesVes,
  onUpdateProductStock,
  onUpdateProduct,
  onDeleteProduct,
  hasPermission: _hasPermission,
  onRegisterAbono,
  abonos,
  getApiUrl,
  nextInvoiceNumber,
  lastInvoiceNumber,
  onLogout,
  onEnsureOfflineSynced,
  onOpenFullProductEditor
}: CajaPOSProps) {
  const { showAlert, showConfirm } = useDialog();
  const [isClosingCaja, setIsClosingCaja] = useState(false);
  const [userDismissedApertura, setUserDismissedApertura] = useState(false);
  const [showAperturaModal, setShowAperturaModal] = useState(!cajaAbierta);

  // Permisos de inventario según el rol del usuario activo
  const canEditInventory = _hasPermission
    ? _hasPermission('inventario', 'editar')
    : (currentUser?.rol === 'Administrador' || currentUser?.rol === 'Supervisor');
  const canDeleteInventory = _hasPermission
    ? _hasPermission('inventario', 'eliminar')
    : (currentUser?.rol === 'Administrador');

  // Right-Click Context Menu State
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; product: Product } | null>(null);

  const openProductContextMenu = (e: React.MouseEvent, prod: Product) => {
    e.preventDefault();
    e.stopPropagation();
    const menuWidth = 265;
    const menuHeight = canEditInventory ? 320 : 170;
    const x = Math.min(e.clientX, window.innerWidth - menuWidth - 15);
    const y = Math.min(e.clientY, window.innerHeight - menuHeight - 15);
    setContextMenu({ x: Math.max(10, x), y: Math.max(10, y), product: prod });
  };

  // Selector Visual Rápido de Presentación (Unidad / Mayor-Medio / Bulto-Cartón)
  const [presentationModal, setPresentationModal] = useState<{
    product: Product;
    mode: 'add' | 'replace';
    packCount: number;
    selectedIndex?: number;
  } | null>(null);

  const getProductPresentations = (prod: Product) => {
    const detailPrice = parseFloat(prod.precio_detalle_usd as any) || 0;
    const mayorPrice = parseFloat(prod.precio_mayor_usd as any) || 0;
    const bultoPrice = parseFloat(prod.precio_bulto_usd as any) || 0;
    const cantMayor = parseInt(prod.cantidad_mayorista as any) || 0;
    const cantBulto = parseInt(prod.cant_bulto as any) || 0;

    const options: {
      tier: 'Detalle' | 'Mayor' | 'Bulto';
      shortcut: string;
      label: string;
      unitsPerPack: number;
      unitPriceUSD: number;
      packPriceUSD: number;
      imageUrl: string;
      accent: 'emerald' | 'blue' | 'amber';
    }[] = [
      {
        tier: 'Detalle',
        shortcut: '1',
        label: 'UNIDAD (DETAL)',
        unitsPerPack: 1,
        unitPriceUSD: detailPrice,
        packPriceUSD: detailPrice,
        imageUrl: prod.imagen_url || '',
        accent: 'emerald'
      }
    ];

    if (mayorPrice > 0 && cantMayor > 1) {
      options.push({
        tier: 'Mayor',
        shortcut: '2',
        label: (prod.etiqueta_mayor || '').trim().toUpperCase() || `MAYOR (x${cantMayor})`,
        unitsPerPack: cantMayor,
        unitPriceUSD: mayorPrice,
        packPriceUSD: mayorPrice * cantMayor,
        imageUrl: (prod.imagen_mayor_url || '').trim() || prod.imagen_url || '',
        accent: 'blue'
      });
    }

    if (bultoPrice > 0 && cantBulto > 1) {
      options.push({
        tier: 'Bulto',
        shortcut: options.length === 1 ? '2' : '3',
        label: (prod.etiqueta_bulto || '').trim().toUpperCase() || `BULTO / CAJA (x${cantBulto})`,
        unitsPerPack: cantBulto,
        unitPriceUSD: bultoPrice,
        packPriceUSD: bultoPrice * cantBulto,
        imageUrl: (prod.imagen_bulto_url || '').trim() || prod.imagen_url || '',
        accent: 'amber'
      });
    }

    return options;
  };

  // Smart Cascade Unpack Confirmation Modal (Pilar #1 & ACID)
  const [smartUnpackModal, setSmartUnpackModal] = useState<{
    isOpen: boolean;
    detalId: number;
    detalDescription: string;
    bultoId: number;
    bultoDescription: string;
    bultoStock: number;
    factorConversion: number;
    targetProductToAdd: Product;
    targetQty: number;
    isComboChild?: boolean;
    comboDescription?: string;
  } | null>(null);
  const [isUnpackingSmartBulto, setIsUnpackingSmartBulto] = useState<boolean>(false);

  // Cache de recetas de combos para visualización garantizada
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
        console.error('Error cargando recetas en CajaPOS:', e);
      }
    };
    loadCombos();
    window.addEventListener('pos_refresh_products', loadCombos);
    return () => {
      isMounted = false;
      window.removeEventListener('pos_refresh_products', loadCombos);
    };
  }, [getApiUrl]);

  const getComboSummary = useCallback((p: Product | any): string => {
    if (!p) return '';
    if (p.receta_resumen && typeof p.receta_resumen === 'string' && p.receta_resumen.trim().length > 0) {
      return p.receta_resumen;
    }
    if (Array.isArray(p.receta_items) && p.receta_items.length > 0) {
      return p.receta_items.map((it: any) => `${it.cantidad}x ${it.descripcion}`).join(' • ');
    }
    const fromMap = comboRecipesMap[p.id];
    if (Array.isArray(fromMap) && fromMap.length > 0) {
      return fromMap.map((it: any) => `${it.cantidad}x ${it.descripcion}`).join(' • ');
    }
    const catP = products.find(cp => cp.id === p.id);
    if (catP?.receta_resumen) return catP.receta_resumen;
    if (Array.isArray(catP?.receta_items) && catP.receta_items.length > 0) {
      return catP.receta_items.map((it: any) => `${it.cantidad}x ${it.descripcion}`).join(' • ');
    }
    return '';
  }, [comboRecipesMap, products]);

  const getComboItems = useCallback((p: Product | any): any[] => {
    if (!p) return [];
    if (Array.isArray(p.receta_items) && p.receta_items.length > 0) return p.receta_items;
    if (Array.isArray(comboRecipesMap[p.id]) && comboRecipesMap[p.id].length > 0) return comboRecipesMap[p.id];
    const catP = products.find(cp => cp.id === p.id);
    if (Array.isArray(catP?.receta_items) && catP.receta_items.length > 0) return catP.receta_items;
    return [];
  }, [comboRecipesMap, products]);

  // Quick Product Modals from Context Menu
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [imageManagerProduct, setImageManagerProduct] = useState<Product | null>(null);
  const [isGeneratingAiImage, setIsGeneratingAiImage] = useState<boolean>(false);

  // States for MODIFICAR FICHA DE PRODUCTO Modal
  const [editClave, setEditClave] = useState('');
  const [editBarcode, setEditBarcode] = useState('');
  const [editCat, setEditCat] = useState('GENERAL');
  const [editTaxActive, setEditTaxActive] = useState(true);
  const [editTaxName, setEditTaxName] = useState('IVA');
  const [editTaxPct, setEditTaxPct] = useState('16');
  const [editDesc, setEditDesc] = useState('');
  const [editAGranel, setEditAGranel] = useState(false);
  const [editVencimiento, setEditVencimiento] = useState('');
  const [editCost, setEditCost] = useState('0');
  const [editDetail, setEditDetail] = useState('0');
  const [editMayor, setEditMayor] = useState('0');
  const [editBulto, setEditBulto] = useState('0');
  const [editCantBulto, setEditCantBulto] = useState('0');
  const [editGananciaBulto, setEditGananciaBulto] = useState('0');
  const [editMinStock, setEditMinStock] = useState('5');
  const [editWholesaleQty, setEditWholesaleQty] = useState('6');
  const [editImageUrl, setEditImageUrl] = useState('');
  const [isUploadingManualImage, setIsUploadingManualImage] = useState(false);
  const [showQuickAddCatModal, setShowQuickAddCatModal] = useState(false);
  const [newCatInputName, setNewCatInputName] = useState('');
  const [customCategories, setCustomCategories] = useState<string[]>([]);

  const handleUploadImageFile = (file: File) => {
    setIsUploadingManualImage(true);
    const reader = new FileReader();
    reader.onload = () => {
      setEditImageUrl(reader.result as string);
      setIsUploadingManualImage(false);
    };
    reader.onerror = () => {
      setIsUploadingManualImage(false);
    };
    reader.readAsDataURL(file);
  };

  const allCategories = useMemo(() => {
    const set = new Set<string>();
    set.add('GENERAL');
    (Array.isArray(products) ? products : []).forEach(p => { 
      if (p && p.category) set.add(String(p.category).toUpperCase()); 
    });
    (Array.isArray(customCategories) ? customCategories : []).forEach(c => {
      if (c) set.add(String(c).toUpperCase());
    });
    return Array.from(set);
  }, [products, customCategories]);

  useEffect(() => {
    if (editingProduct) {
      setEditClave((editingProduct as any).clave || editingProduct.barcode || '');
      setEditBarcode(editingProduct.barcode || '');
      setEditCat(editingProduct.category || 'GENERAL');
      setEditTaxActive(editingProduct.exento_impuesto !== true);
      setEditTaxName((editingProduct as any).tax_name || 'IVA');
      setEditTaxPct((editingProduct as any).tax_pct?.toString() || editingProduct.porcentaje_impuesto?.toString() || '16');
      setEditDesc(editingProduct.description || '');
      setEditAGranel(editingProduct.a_granel === true);
      setEditVencimiento(editingProduct.fecha_vencimiento || '');
      setEditCost(editingProduct.precio_costo_usd?.toString() || '0');
      setEditDetail(editingProduct.precio_detalle_usd?.toString() || '0');
      setEditMayor(editingProduct.precio_mayor_usd?.toString() || '0');
      setEditBulto(editingProduct.precio_bulto_usd?.toString() || '0');
      setEditCantBulto((editingProduct.cant_bulto || 0).toString());
      setEditGananciaBulto((editingProduct.ganancia_bulto || 0).toString());
      setEditMinStock(editingProduct.stock_minimo?.toString() || '5');
      setEditWholesaleQty(editingProduct.cantidad_mayorista?.toString() || '6');
      setEditImageUrl(editingProduct.imagen_url || '');
    }
  }, [editingProduct]);

  const handleUpdateProductSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct) return;

    const desc = editDesc.trim();
    if (!desc) {
      showAlert('La descripción del artículo es obligatoria.', 'Campo Requerido', 'warning');
      return;
    }

    const cost = parseFloat(editCost) || 0;
    const detail = parseFloat(editDetail) || 0;
    const mayor = parseFloat(editMayor) || 0;
    const bulto = parseFloat(editBulto) || 0;

    if (detail <= cost) {
      showAlert('El precio de venta al detalle debe ser mayor al precio de costo.', 'Precios Inválidos', 'warning');
      return;
    }
    if (mayor <= cost) {
      showAlert('El precio de venta al mayor debe ser mayor al precio de costo.', 'Precios Inválidos', 'warning');
      return;
    }
    if (mayor >= detail) {
      showAlert('El precio de venta al mayor debe ser estrictamente menor al precio de venta al detalle.', 'Precios Inválidos', 'warning');
      return;
    }
    const cantBulto = parseInt(editCantBulto) || 0;
    const isBultoActive = cantBulto > 0 && bulto > 0;
    if (isBultoActive) {
      if (cost > 0 && bulto < cost) {
        showAlert(`El precio de Bulto / Caja ($${bulto.toFixed(2)}) no puede ser menor al precio de costo ($${cost.toFixed(2)}). Recuerde la jerarquía: Costo < Bulto < Mayor < Detalle.`, 'Precio de Bulto Inválido', 'warning');
        return;
      }
      if (mayor > 0 && bulto > mayor) {
        showAlert(`El precio de Bulto / Caja ($${bulto.toFixed(2)}) no puede ser mayor al precio de venta al mayor ($${mayor.toFixed(2)}). Recuerde la jerarquía: Costo < Bulto < Mayor < Detalle.`, 'Precio de Bulto Inválido', 'warning');
        return;
      }
      if (detail > 0 && bulto > detail) {
        showAlert(`El precio de Bulto / Caja ($${bulto.toFixed(2)}) no puede ser mayor al precio de venta al detalle ($${detail.toFixed(2)}). Recuerde la jerarquía: Costo < Bulto < Mayor < Detalle.`, 'Precio de Bulto Inválido', 'warning');
        return;
      }
    }

    const gananciaBulto = parseFloat(editGananciaBulto) || 0;
    const minStock = parseInt(editMinStock) || 5;
    const wholesaleQty = parseInt(editWholesaleQty) || 6;
    const taxPctNum = editTaxActive ? (parseFloat(editTaxPct) || 16) : 0;

    let gananciaDetalle = editingProduct.ganancia_detalle || 0;
    let gananciaMayor = editingProduct.ganancia_mayor || 0;
    if (cost > 0 && detail > cost) {
      gananciaDetalle = parseFloat((((detail - cost) / cost) * 100).toFixed(2));
    }
    if (cost > 0 && mayor > cost) {
      gananciaMayor = parseFloat((((mayor - cost) / cost) * 100).toFixed(2));
    }

    const updated: Product = {
      ...editingProduct,
      barcode: editBarcode.trim() || editClave.trim(),
      category: editCat.toUpperCase(),
      description: desc.toUpperCase(),
      a_granel: editAGranel,
      exento_impuesto: !editTaxActive,
      porcentaje_impuesto: taxPctNum,
      fecha_vencimiento: editVencimiento || undefined,
      precio_costo_usd: cost,
      precio_detalle_usd: detail,
      precio_mayor_usd: mayor,
      precio_bulto_usd: cantBulto > 0 ? bulto : 0,
      cant_bulto: cantBulto,
      ganancia_detalle: gananciaDetalle,
      ganancia_mayor: gananciaMayor,
      ganancia_bulto: gananciaBulto,
      fijar_margen: editingProduct.fijar_margen,
      stock_minimo: minStock,
      cantidad_mayorista: wholesaleQty,
      imagen_url: editImageUrl.trim()
    };
    (updated as any).clave = editClave.trim() || editBarcode.trim();
    (updated as any).tax_name = editTaxActive ? editTaxName : undefined;
    (updated as any).tax_pct = taxPctNum;

    if (onUpdateProduct) {
      await onUpdateProduct(updated);
    }
    setEditingProduct(null);
    showAlert('✅ Ficha técnica del producto actualizada exitosamente.', 'Producto Guardado', 'info');
  };

  useEffect(() => {
    const handleCloseContextMenu = () => setContextMenu(null);
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('click', handleCloseContextMenu);
    window.addEventListener('scroll', handleCloseContextMenu, true);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('click', handleCloseContextMenu);
      window.removeEventListener('scroll', handleCloseContextMenu, true);
      window.removeEventListener('keydown', handleEsc);
    };
  }, []);

  const handleGenerateAiImageForProduct = async (prod: Product) => {
    setIsGeneratingAiImage(true);
    try {
      const res = await fetch(getApiUrl('/ai/generate-product-image'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          description: prod.description,
          category: prod.category,
          barcode: prod.barcode,
          saveLocal: true
        })
      });
      const data = await res.json();
      if (res.ok && data.success && data.imageUrl) {
        const updatedProd = { ...prod, imagen_url: data.imageUrl };
        setSaleItems(prev => prev.map(i => i.product.id === updatedProd.id ? { ...i, product: { ...i.product, ...updatedProd } } : i));
        setZoomedProduct(prev => prev && prev.id === updatedProd.id ? { ...prev, ...updatedProd } : prev);
        setImageManagerProduct(prev => prev && prev.id === updatedProd.id ? { ...prev, ...updatedProd } : prev);
        if (onUpdateProduct) await onUpdateProduct(updatedProd);
        showAlert('✅ Imagen generada con Inteligencia Artificial y asociada al producto con éxito.', 'Imagen Generada', 'info');
      } else {
        showAlert('No se pudo generar la imagen: ' + (data.error || 'Respuesta no exitosa'), 'Error IA', 'warning');
      }
    } catch (err: any) {
      showAlert(`Error conectando con servicio de IA: ${err.message}`, 'Error IA', 'warning');
    } finally {
      setIsGeneratingAiImage(false);
    }
  };

  // Quick Client Registration Modal State
  const [showQuickClientModal, setShowQuickClientModal] = useState(false);
  const [quickDoc, setQuickDoc] = useState('V-');
  const [quickName, setQuickName] = useState('');
  const [quickPhone, setQuickPhone] = useState('');
  const [quickAddress, setQuickAddress] = useState('');
  const [quickCreditLimit, setQuickCreditLimit] = useState('0');
  const [quickDiscount, setQuickDiscount] = useState('0');
  const [quickPrecioCosto, setQuickPrecioCosto] = useState(false);
  const [aperturaUsdVal, setAperturaUsdVal] = useState('');
  const [aperturaVesVal, setAperturaVesVal] = useState('');

  // Sync showAperturaModal whenever cajaAbierta prop changes
  useEffect(() => {
    if (isClosingCaja || cajaAbierta) {
      setShowAperturaModal(false);
      setUserDismissedApertura(false);
    } else if (!userDismissedApertura) {
      setShowAperturaModal(true);
    }
  }, [cajaAbierta, isClosingCaja, userDismissedApertura]);

  const isAdmin = useMemo(() => {
    if (!currentUser) return false;
    const r = (currentUser.rol || '').toLowerCase();
    return r.includes('admin') || r === 'administrador';
  }, [currentUser]);

  const canApplyDiscounts = useMemo(() => {
    if (!currentUser) return false;
    return isAdmin || Boolean(currentUser.permisos?.caja?.aplicar_descuentos) || Boolean(currentUser.permisos?.caja?.admin);
  }, [currentUser, isAdmin]);

  const canViewAllSales = useMemo(() => {
    if (!currentUser) return false;
    return isAdmin || Boolean(currentUser.permisos?.caja?.ver_todas_facturas) || Boolean(currentUser.permisos?.caja?.admin);
  }, [currentUser, isAdmin]);

  const isPaymentMethodActive = (method: string): boolean => {
    return Array.isArray(companyConfig?.metodos_pago_activos) && companyConfig.metodos_pago_activos.includes(method);
  };

  const [showCierreModal, setShowCierreModal] = useState(false);
  const [cierreRealUsd, setCierreRealUsd] = useState('0');
  const [cierreRealVes, setCierreRealVes] = useState('0');
  const [cierreRealEur, setCierreRealEur] = useState('0');
  const [hasEurInShift, setHasEurInShift] = useState(false);
  const [cierreResult, setCierreResult] = useState<CierreCaja | null>(null);

  // Product Image Zoom State
  const [zoomedProduct, setZoomedProduct] = useState<Product | null>(null);

  useEffect(() => {
    if (!zoomedProduct) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setZoomedProduct(null);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [zoomedProduct]);

  // Manual movements state
  const [showMovementsModal, setShowMovementsModal] = useState(false);

  // WhatsApp Cierre State
  const [waCierreStatus, setWaCierreStatus] = useState({
    status: 'DISCONNECTED',
    enabled: false,
    groupId: '',
    messageTemplate: ''
  });
  const [sendToWhatsApp, setSendToWhatsApp] = useState(true);
  const [hideZeroLines, setHideZeroLines] = useState(true);
  const [printCierreTicket, setPrintCierreTicket] = useState(false);
  const [isSendingWa, setIsSendingWa] = useState(false);

  const fetchWaCierreStatus = async () => {
    try {
      const res = await fetch(getApiUrl('/whatsapp/status'));
      if (res.ok) {
        const data = await res.json();
        setWaCierreStatus({
          status: data.status,
          enabled: data.config?.enabled || false,
          groupId: data.config?.groupId || '',
          messageTemplate: data.config?.messageTemplate || ''
        });
      }
    } catch (err) {
      console.error('Error fetching WhatsApp status for closeout:', err);
    }
  };

  useEffect(() => {
    if (showCierreModal) {
      fetchWaCierreStatus();
      // Check if there are EUR operations or EUR sales in active shift
      const checkEurOps = async () => {
        try {
          const termName = localStorage.getItem('pos_terminal_name') || 'CAJA_01';
          const uKey = currentUser?.id || currentUser?.usuario || 'default';
          let aperturaStr = localStorage.getItem(`pos_apertura_fecha_${uKey}`) || localStorage.getItem(`pos_apertura_fecha_${currentUser?.usuario}`) || localStorage.getItem('pos_apertura_fecha') || '';

          // Also try to get fresh estado from server
          try {
            const estadoRes = await fetch(getApiUrl(`/cajas/estado?terminal=${encodeURIComponent(termName)}&usuarioId=${currentUser.id}&usuarioNombre=${encodeURIComponent(currentUser.nombre)}`));
            if (estadoRes.ok) {
              const cajaData = await estadoRes.json();
              if (cajaData?.fechaApertura) {
                aperturaStr = cajaData.fechaApertura;
              }
            }
          } catch (err) {
            // fallback to local aperturaStr
          }

          const aperturaMs = aperturaStr ? new Date(aperturaStr).getTime() : 0;

          let hasEurInOps = false;
          const res = await fetch(getApiUrl('/cajas/divisas-operaciones'));
          if (res.ok) {
            const list = await res.json();
            if (Array.isArray(list)) {
              const eurOps = list.filter((op: any) => {
                const opTime = op.timestamp || (op.fecha ? new Date(op.fecha).getTime() : 0);
                // Exclude operations prior to current session opening
                if (aperturaMs > 0 && opTime > 0 && opTime < (aperturaMs - 60000)) return false;
                // If aperturaMs is not available, do not include historical operations from past days
                if (!aperturaMs && opTime > 0 && (Date.now() - opTime > 12 * 60 * 60 * 1000)) return false;
                if (op.terminal && op.terminal !== termName) return false;
                if (op.usuario_id && currentUser?.id && Number(op.usuario_id) !== Number(currentUser.id)) return false;
                return op.currency === 'EUR' || (op.tipo_operacion === 'COMPRA_DIVISA' && op.currency === 'EUR');
              });
              hasEurInOps = eurOps.length > 0;
            }
          }

          // Check if any sale in current shift had Euro payments
          const hasEurInSales = (shiftSales || []).some(s =>
            s && !s.factura_nro?.startsWith('DEV-') && (s.pagos || []).some((p: any) =>
              p.metodo === 'Efectivo€' || p.metodo === 'EUR' || (p as any).currency === 'EUR' || (p.metodo && p.metodo.includes('€'))
            )
          );

          setHasEurInShift(hasEurInOps || hasEurInSales);
        } catch (e) {
          console.warn('⚠️ Error al verificar operaciones de Euro para el cierre:', e);
          setHasEurInShift(false);
        }
      };
      checkEurOps();
    }
  }, [showCierreModal, shiftSales]);
  const [movType, setMovType] = useState<'Entrada' | 'Salida'>('Entrada');
  const [movDesc, setMovDesc] = useState('');
  const [movUsd, setMovUsd] = useState('');
  const [movVes, setMovVes] = useState('');

  // Devolución state variables
  const [showDevolucionModal, setShowDevolucionModal] = useState(false);
  const [showCambioDivisasModal, setShowCambioDivisasModal] = useState(false);

  const handleProcessDivisaOperation = (op: any) => {
    if (op.tipo_operacion === 'COMPRA_DIVISA') {
      const usdAmount = op.currency === 'USD'
        ? op.monto_divisa
        : (op.monto_ves_entregado && tasaDia > 0 ? op.monto_ves_entregado / tasaDia : op.monto_divisa);
      const vesSalida = op.monto_ves_entregado;
      onRegisterCajaMovement('Entrada', `[CAMBIO DIVISAS] Recepción ${op.monto_divisa} ${op.currency} a tasa ${op.tasa_aplicada.toFixed(2)}`, usdAmount, 0);
      onRegisterCajaMovement('Salida', `[CAMBIO DIVISAS] Entrega de Bs Efectivo (${op.monto_divisa} ${op.currency} @ ${op.tasa_aplicada.toFixed(2)})`, 0, vesSalida);
    } else if (op.tipo_operacion === 'VENTA_EFECTIVO') {
      const vesSalida = op.monto_ves_entregado;
      const vesEntradaDigital = op.monto_digital_cobrado_ves;
      const metodoCobro = op.metodo_cobro || 'BIOPAGO';
      const cVes = op.comision_monto_ves || 0;
      const cUsd = op.comision_monto_usd || 0;
      // 1. Salida de billetes en Bs de la gaveta física
      onRegisterCajaMovement('Salida', `[VENTA EFECTIVO] Entrega Bs Efectivo (Comisión ${op.comision_pct}%)`, 0, vesSalida, 'EFECTIVO', 0, 0);
      // 2. Entrada digital con su método de pago correspondiente (para guardar en la tabla Movimientos_Caja de Postgres)
      onRegisterCajaMovement('Entrada', `[VENTA EFECTIVO] Cobro Digital via ${metodoCobro} (+${op.comision_pct}% comisión)`, 0, vesEntradaDigital, metodoCobro, cVes, cUsd);
    }

    if (onProcessDivisaOperation) {
      onProcessDivisaOperation(op);
    }
  };
  const [devSearchTerm, setDevSearchTerm] = useState('');
  const [allSalesList, setAllSalesList] = useState<Sale[]>([]);
  const [devSelectedSale, setDevSelectedSale] = useState<Sale | null>(null);
  const [devItems, setDevItems] = useState<Array<{
    product: Product;
    qty: number;
    prevReturnedQty: number;
    remainingQty: number;
    priceUSD: number;
    returnQty: number;
    inventoryDest: 'disponible' | 'merma';
  }>>([]);
  const [devMotivo, setDevMotivo] = useState('');
  const [devRefundCurrency, setDevRefundCurrency] = useState<'USD' | 'VES' | 'MIXTO'>('USD');
  const [devPhysicalUsdToReturn, setDevPhysicalUsdToReturn] = useState<number>(0);
  const [showDevConfirmModal, setShowDevConfirmModal] = useState(false);

  // Canje / Reemplazo State
  const [devExchangeSearch, setDevExchangeSearch] = useState('');
  const [devExchangeItems, setDevExchangeItems] = useState<Array<{
    product: Product;
    qty: number;
    priceUSD: number;
  }>>([]);
  const [devExchangeDiffMethod, setDevExchangeDiffMethod] = useState<'Efectivo$' | 'EfectivoBs' | 'PagoMovil' | 'TarjetaBs' | 'Biopago' | 'CreditoCliente'>('Efectivo$');

  const [devDateFilter, setDevDateFilter] = useState<string>(() => {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  });

  const handleOpenDevolucion = async () => {
    let salesData: Sale[] = [];
    try {
      const res = await fetch(getApiUrl('/sales'));
      if (res.ok) {
        salesData = await res.json();
      }
    } catch (e) {
      console.error('Error fetching sales for devolucion:', e);
    }

    if (!salesData || salesData.length === 0) {
      try {
        const local = JSON.parse(localStorage.getItem('pos_sales_log') || '[]');
        salesData = Array.isArray(local) && local.length > 0 ? local : shiftSales;
      } catch (err) {
        salesData = shiftSales;
      }
    }

    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const todayStr = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

    setAllSalesList(salesData);
    setDevSelectedSale(null);
    setDevItems([]);
    setDevMotivo('');
    setDevSearchTerm('');
    setDevDateFilter(todayStr);
    setDevRefundCurrency('USD');
    setDevPhysicalUsdToReturn(0);
    setShowDevolucionModal(true);
  };

  const filteredDevSales = useMemo(() => {
    const safeShiftSales = Array.isArray(shiftSales) ? shiftSales : [];
    const listToUse = Array.isArray(allSalesList) && allSalesList.length > 0 ? allSalesList : safeShiftSales;

    let sourceSales: Sale[] = [];
    if (canViewAllSales) {
      // Administrator or authorized users can view all sales across dates, filtered by date selector if active
      sourceSales = listToUse.filter(s => {
        if (!s || !s.factura_nro || String(s.factura_nro).startsWith('DEV-')) return false;
        if (devDateFilter.trim() !== '') {
          const saleDateStr = (s.fecha || '').substring(0, 10);
          return saleDateStr === devDateFilter.trim();
        }
        return true;
      });
    } else {
      // Non-authorized users can ONLY view and return invoices from their current active open session
      sourceSales = safeShiftSales.filter(s => s && s.factura_nro && !String(s.factura_nro).startsWith('DEV-'));
    }

    const sortedSales = [...sourceSales].sort((a, b) => {
      const idA = typeof a.id === 'number' ? a.id : (parseInt(a.id as any, 10) || 0);
      const idB = typeof b.id === 'number' ? b.id : (parseInt(b.id as any, 10) || 0);
      if (idA !== idB) return idB - idA;
      return String(b.factura_nro || '').localeCompare(String(a.factura_nro || ''));
    });

    if (devSearchTerm.trim() === '') return sortedSales;
    const term = devSearchTerm.toLowerCase();
    return sortedSales.filter(sale =>
      sale && (
        String(sale.factura_nro || '').toLowerCase().includes(term) ||
        (sale.client?.nombre || '').toLowerCase().includes(term) ||
        (sale.client?.cedula_rif || '').toLowerCase().includes(term)
      )
    );
  }, [devSearchTerm, devDateFilter, allSalesList, shiftSales, canViewAllSales]);

  // Helper para auditar las devoluciones previamente aplicadas a una factura
  const getSaleReturnInfo = useCallback((sale: Sale, salesList: Sale[]) => {
    if (!sale || !sale.factura_nro) {
      return { isFullyReturned: false, isPartiallyReturned: false, itemReturnedQtys: {} as Record<string, number>, totalReturnedUsd: 0, totalOriginalQty: 0, totalReturnedQty: 0 };
    }

    const rawDevCode = `DEV-${sale.factura_nro.replace('FAC-', '')}`;
    const affectedSales = salesList.filter(s =>
      s && s.factura_nro && s.factura_nro.startsWith('DEV-') &&
      ((s as any).factura_afectada === sale.factura_nro ||
        s.factura_nro === rawDevCode ||
        s.factura_nro.startsWith(`${rawDevCode}-`))
    );

    const itemReturnedQtys: Record<string, number> = {};
    let totalReturnedUsd = 0;

    affectedSales.forEach(devSale => {
      totalReturnedUsd += Math.abs(devSale.totalUSD || 0);
      (devSale.items || []).forEach(devItem => {
        const code = devItem.product?.barcode || (devItem as any).barcode || '';
        const qty = Math.abs(typeof devItem.qty === 'number' ? devItem.qty : (parseFloat(String(devItem.qty)) || 0));
        if (code) {
          itemReturnedQtys[code] = (itemReturnedQtys[code] || 0) + qty;
        }
      });
    });

    let totalOriginalQty = 0;
    let totalReturnedQty = 0;

    (sale.items || []).forEach(item => {
      const code = item.product?.barcode || (item as any).barcode || '';
      const originalQty = typeof item.qty === 'number' ? item.qty : (parseFloat(String(item.qty || 0)) || 0);
      const returnedQty = itemReturnedQtys[code] || 0;

      totalOriginalQty += originalQty;
      totalReturnedQty += Math.min(originalQty, returnedQty);
    });

    const isFullyReturned = totalOriginalQty > 0 && totalReturnedQty >= totalOriginalQty - 0.001;
    const isPartiallyReturned = !isFullyReturned && totalReturnedQty > 0.001;

    return {
      isFullyReturned,
      isPartiallyReturned,
      totalReturnedQty,
      totalOriginalQty,
      itemReturnedQtys,
      totalReturnedUsd
    };
  }, []);

  const handleSelectDevSale = (sale: Sale) => {
    setDevSelectedSale(sale);
    setDevMotivo('');
    setDevExchangeSearch('');
    setDevExchangeItems([]);
    const paidInBs = (sale.pagos || []).some(p => p.metodo !== 'Efectivo$' && p.metodo !== 'CreditoCliente');
    setDevRefundCurrency(paidInBs ? 'VES' : 'USD');
    setDevPhysicalUsdToReturn(0);

    const salesList = allSalesList.length > 0 ? allSalesList : shiftSales;
    const returnInfo = getSaleReturnInfo(sale, salesList);

    const items = (sale.items || []).map(item => {
      const barcode = item?.product?.barcode || '';
      const description = item?.product?.description || 'Producto sin descripción';
      const price = parseFloat(String((item as any)?.precio_unitario_usd || item?.priceUSD || item?.product?.precio_detalle_usd || 0));
      const qty = typeof item?.qty === 'number' ? item.qty : (parseFloat(String(item?.qty || 0)) || 0);
      const prevReturnedQty = returnInfo.itemReturnedQtys[barcode] || 0;
      const remainingQty = Math.max(0, parseFloat((qty - prevReturnedQty).toFixed(3)));

      const fullProd = products.find(p => p.barcode === barcode) || {
        id: item?.product?.id || Date.now() + Math.random(),
        barcode: barcode,
        description: description,
        precio_costo_usd: item?.product?.precio_costo_usd || 0
      } as Product;

      return {
        product: fullProd,
        qty: qty,
        prevReturnedQty,
        remainingQty,
        priceUSD: price,
        returnQty: 0,
        inventoryDest: 'disponible' as const
      };
    });
    setDevItems(items);
  };

  const handleUpdateDevQty = (index: number, val: number) => {
    setDevItems(prev => prev.map((item, idx) => {
      if (idx === index) {
        const cleanVal = item.product.a_granel ? val : Math.round(val);
        const clampedVal = Math.max(0, Math.min(item.remainingQty, cleanVal));
        return { ...item, returnQty: clampedVal };
      }
      return item;
    }));
  };

  const handleUpdateDevDest = (index: number, dest: 'disponible' | 'merma') => {
    setDevItems(prev => prev.map((item, idx) => idx === index ? { ...item, inventoryDest: dest } : item));
  };

  const handleSelectAllForDev = () => {
    setDevItems(prev => prev.map(item => ({
      ...item,
      returnQty: item.remainingQty
    })));
  };

  const handleAddExchangeProduct = (prod: Product) => {
    setDevExchangeItems(prev => {
      const exists = prev.find(p => p.product.id === prod.id || p.product.barcode === prod.barcode);
      if (exists) {
        return prev.map(p => (p.product.id === prod.id || p.product.barcode === prod.barcode) ? { ...p, qty: p.qty + 1 } : p);
      }
      return [...prev, { product: prod, qty: 1, priceUSD: prod.precio_detalle_usd }];
    });
    setDevExchangeSearch('');
  };

  const handleUpdateExchangeQty = (index: number, val: number) => {
    setDevExchangeItems(prev => prev.map((item, idx) => {
      if (idx === index) {
        const cleanVal = item.product.a_granel ? Math.max(0, val) : Math.max(0, Math.round(val));
        return { ...item, qty: cleanVal };
      }
      return item;
    }).filter(i => i.qty > 0));
  };

  const handleRemoveExchangeItem = (index: number) => {
    setDevExchangeItems(prev => prev.filter((_, idx) => idx !== index));
  };

  const devRefundTotal = useMemo(() => {
    return devItems.reduce((acc, item) => acc + (item.returnQty * item.priceUSD), 0);
  }, [devItems]);

  const devExchangeTotal = useMemo(() => {
    return devExchangeItems.reduce((acc, item) => acc + (item.qty * item.priceUSD), 0);
  }, [devExchangeItems]);

  const devNetBalance = useMemo(() => {
    return devRefundTotal - devExchangeTotal;
  }, [devRefundTotal, devExchangeTotal]);

  const handleProcessDevolucion = () => {
    if (!devSelectedSale || devRefundTotal === 0 || !devMotivo.trim()) return;
    setShowDevConfirmModal(true);
  };

  const executeDevolucionProcess = async () => {
    const currentSale = devSelectedSale;
    if (!currentSale) return;
    setShowDevConfirmModal(false);
    try {
      const isCreditSale = currentSale.pagos?.some(p => p.metodo === 'CreditoCliente');
      const hasExchange = devExchangeItems.length > 0;

      let returnPagos: Payment[] = [];

      if (devNetBalance > 0) {
        // Client receives refund or credit reduction
        if (isCreditSale) {
          returnPagos = [{
            metodo: 'CreditoCliente',
            monto: -devNetBalance,
            montoUSD: -devNetBalance
          }];
        } else {
          let refundUsd = 0;
          let refundVes = 0;
          let refundCurrencyDesc = '';

          if (devRefundCurrency === 'USD') {
            refundUsd = devNetBalance;
            refundVes = 0;
            refundCurrencyDesc = 'Efectivo $';
          } else if (devRefundCurrency === 'VES') {
            refundUsd = 0;
            refundVes = devNetBalance * tasaDia;
            refundCurrencyDesc = 'Efectivo Bs';
          } else {
            // MIXTO: $ en físico + resto en Bs
            refundUsd = Math.max(0, Math.min(devNetBalance, devPhysicalUsdToReturn));
            refundVes = Math.max(0, devNetBalance - refundUsd) * tasaDia;
            refundCurrencyDesc = `Mixto ($${refundUsd.toFixed(2)} + Bs ${refundVes.toFixed(2)})`;
          }

          onRegisterCajaMovement(
            'Devolucion',
            `Devolución/Canje Saldo a Favor FAC: ${currentSale.factura_nro} (${refundCurrencyDesc}) - Motivo: ${devMotivo}`,
            refundUsd,
            refundVes
          );

          returnPagos = [];
          if (refundUsd > 0) {
            returnPagos.push({
              metodo: 'Efectivo$' as any,
              monto: -refundUsd,
              montoUSD: -refundUsd
            });
          }
          if (refundVes > 0) {
            returnPagos.push({
              metodo: 'EfectivoBs' as any,
              monto: -refundVes,
              montoUSD: -(devNetBalance - refundUsd)
            });
          }
          if (returnPagos.length === 0) {
            returnPagos.push({
              metodo: 'Efectivo$',
              monto: 0,
              montoUSD: 0
            });
          }
        }
      } else if (devNetBalance < 0) {
        // Client pays extra difference for higher price replacement items
        const extraToPay = Math.abs(devNetBalance);
        const extraVes = extraToPay * tasaDia;

        if (devExchangeDiffMethod === 'CreditoCliente') {
          returnPagos = [{
            metodo: 'CreditoCliente',
            monto: extraToPay,
            montoUSD: extraToPay
          }];
        } else {
          const payUsd = devExchangeDiffMethod === 'Efectivo$' ? extraToPay : 0;
          const payVes = devExchangeDiffMethod !== 'Efectivo$' ? extraVes : 0;

          onRegisterCajaMovement(
            'Entrada',
            `Diferencia Cobrada por Canje FAC: ${currentSale.factura_nro} - Motivo: ${devMotivo}`,
            payUsd,
            payVes,
            devExchangeDiffMethod
          );

          returnPagos = [{
            metodo: devExchangeDiffMethod as any,
            monto: devExchangeDiffMethod === 'Efectivo$' ? extraToPay : extraVes,
            montoUSD: extraToPay
          }];
        }
      } else {
        // Even exchange ($0 net difference)
        returnPagos = [{
          metodo: 'Efectivo$',
          monto: 0,
          montoUSD: 0
        }];
      }

      // Register return sale DEV-...
      const rawDevCode = `DEV-${currentSale.factura_nro.replace('FAC-', '')}`;
      const salesList = allSalesList.length > 0 ? allSalesList : shiftSales;
      const existingDevs = salesList.filter(s =>
        s && s.factura_nro && s.factura_nro.startsWith('DEV-') &&
        ((s as any).factura_afectada === currentSale.factura_nro ||
          s.factura_nro === rawDevCode ||
          s.factura_nro.startsWith(`${rawDevCode}-`))
      );

      const devFacturaNro = existingDevs.length === 0
        ? rawDevCode
        : `${rawDevCode}-${existingDevs.length + 1}`;

      const devClient = (currentSale.client?.id
        ? currentSale.client
        : (clients.find(c => c.cedula_rif && c.cedula_rif === currentSale.client?.cedula_rif) || currentSale.client || defaultClient)
      );

      const returnSaleResult = {
        factura_nro: devFacturaNro,
        factura_afectada: currentSale.factura_nro,
        client: devClient,
        items: devItems.filter(i => i.returnQty > 0).map(i => ({
          product: i.product,
          qty: i.returnQty,
          priceType: 'Detalle' as const,
          priceUSD: i.priceUSD,
          totalUSD: -(i.returnQty * i.priceUSD),
          inventoryDest: i.inventoryDest || 'disponible'
        })),
        subtotal: -devRefundTotal,
        descuento: 0,
        totalUSD: -devRefundTotal,
        totalVES: -(devRefundTotal * tasaDia),
        pagos: returnPagos,
        vueltoUSD: 0,
        vueltoVES: 0
      };

      await onRegisterSale(returnSaleResult);

      // Register replacement products sale if exchange items were selected
      if (hasExchange) {
        const exchangeSaleResult = {
          factura_nro: '',
          client: devClient,
          items: devExchangeItems.map(i => ({
            product: i.product,
            qty: i.qty,
            priceType: 'Detalle' as const,
            priceUSD: i.priceUSD,
            totalUSD: i.qty * i.priceUSD
          })),
          subtotal: devExchangeTotal,
          descuento: 0,
          totalUSD: devExchangeTotal,
          totalVES: devExchangeTotal * tasaDia,
          pagos: returnPagos.map(p => ({ ...p, monto: Math.abs(p.monto), montoUSD: Math.abs(p.montoUSD) })),
          vueltoUSD: 0,
          vueltoVES: 0
        };

        await onRegisterSale(exchangeSaleResult);
      }

      if (hasExchange) {
        showToast(`Canje y devolución procesados con éxito. Mercancía e inventario actualizados.`, 'success');
      } else if (isCreditSale) {
        showToast(`Devolución de $${devRefundTotal.toFixed(2)} USD procesada con éxito. Se abonó el monto a la cuenta del cliente y el inventario fue actualizado.`, 'success');
      } else {
        showToast(`Devolución de $${devRefundTotal.toFixed(2)} USD procesada con éxito. El inventario y la caja han sido actualizados.`, 'success');
      }

      setShowDevolucionModal(false);
      setDevSelectedSale(null);
      setDevItems([]);
      setDevExchangeItems([]);
      setDevMotivo('');
    } catch (e: any) {
      console.error(e);
      const errorMsg = e?.message || "Error al registrar la devolución o canje de mercancía.";
      showToast(errorMsg, "error");
    }
  };

  // Helper to find generic / default client (Consumidor Final / Publico General)
  const defaultClient: Client = useMemo(() => {
    const fallback: Client = {
      id: 1,
      cedula_rif: 'V-00000000',
      nombre: 'CONSUMIDOR FINAL',
      telefono: '',
      direccion: 'LOCAL',
      limite_credito: 0,
      credito_disponible: 0,
      porcentaje_descuento: 0,
      estado: 'Activo' as const,
      saldo_pendiente: 0
    };
    if (!clients || !Array.isArray(clients) || clients.length === 0) {
      return fallback;
    }
    const found = clients.find(c => {
      if (!c) return false;
      const doc = (c.cedula_rif || '').trim().toUpperCase();
      const nom = (c.nombre || '').trim().toLowerCase();
      return doc === 'V-00000000' || doc === 'V-0' || doc === '00000000' || /consumidor\s*final|publico\s*general|público\s*general|cliente\s*ocasional/i.test(nom);
    });
    return found || clients[0] || fallback;
  }, [clients]);

  // POS State
  const [selectedClient, setSelectedClient] = useState<Client>(() => {
    try {
      const savedDoc = localStorage.getItem('pos_current_client_doc');
      if (savedDoc && Array.isArray(clients)) {
        const match = clients.find(c => c && c.cedula_rif === savedDoc);
        if (match) return match;
      }
    } catch (e) {
      console.error(e);
    }
    return defaultClient;
  });

  // Whenever clients list updates, ensure selectedClient is synchronized if it became invalid
  useEffect(() => {
    if (clients && Array.isArray(clients) && clients.length > 0) {
      setSelectedClient(prev => {
        if (!prev || !clients.some(c => c && String(c.id) === String(prev.id))) {
          return defaultClient;
        }
        return prev;
      });
    }
  }, [clients, defaultClient]);

  // Searchable Client Combobox State
  const [clientSearchTerm, setClientSearchTerm] = useState<string>('');
  const [isClientDropdownOpen, setIsClientDropdownOpen] = useState<boolean>(false);
  const [clientSelectedIndex, setClientSelectedIndex] = useState<number>(-1);
  const clientDropdownRef = useRef<HTMLDivElement>(null);
  const clientListContainerRef = useRef<HTMLDivElement>(null);

  const filteredClients = useMemo(() => {
    const term = clientSearchTerm.trim().toLowerCase();
    const list = Array.isArray(clients) ? clients : [];
    if (!term) return list;
    return list.filter(c =>
      c && (
        (c.nombre || '').toLowerCase().includes(term) ||
        (c.cedula_rif || '').toLowerCase().includes(term) ||
        (c.telefono && String(c.telefono).toLowerCase().includes(term))
      )
    );
  }, [clients, clientSearchTerm]);

  // Scroll active client item into view
  useEffect(() => {
    if (clientSelectedIndex >= 0 && clientListContainerRef.current) {
      const activeItem = clientListContainerRef.current.children[clientSelectedIndex] as HTMLElement;
      if (activeItem) {
        activeItem.scrollIntoView({ block: 'nearest' });
      }
    }
  }, [clientSelectedIndex]);

  // Click outside to close client dropdown
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (clientDropdownRef.current && !clientDropdownRef.current.contains(event.target as Node)) {
        setIsClientDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const determinePriceAndType = (prod: Product, qty: number, appliesCost: boolean): { priceUSD: number; priceType: 'Detalle' | 'Mayor' | 'Bulto' | 'Costo' } => {
    const costPrice = parseFloat(prod.precio_costo_usd as any) || 0;
    const detailPrice = parseFloat(prod.precio_detalle_usd as any) || 0;
    const mayorPrice = parseFloat(prod.precio_mayor_usd as any) || 0;
    const bultoPrice = parseFloat(prod.precio_bulto_usd as any) || 0;

    const cantMayor = parseInt(prod.cantidad_mayorista as any) || 12;
    const cantBulto = parseInt(prod.cant_bulto as any) || 0;

    if (appliesCost) {
      return { priceUSD: costPrice, priceType: 'Costo' };
    }

    // Automatic evaluation hierarchy strictly based on quantity:
    if (cantBulto > 0 && bultoPrice > 0 && qty >= cantBulto) {
      return { priceUSD: bultoPrice, priceType: 'Bulto' };
    }

    if (cantMayor > 0 && mayorPrice > 0 && qty >= cantMayor) {
      return { priceUSD: mayorPrice, priceType: 'Mayor' };
    }

    return { priceUSD: detailPrice, priceType: 'Detalle' };
  };

  const handleSelectClient = (cli: Client) => {
    setSelectedClient(cli);
    setDiscountPct(cli.porcentaje_descuento);
    setClientSearchTerm('');
    setClientSelectedIndex(-1);
    setIsClientDropdownOpen(false);
    localStorage.setItem('pos_current_client_doc', cli.cedula_rif);

    // Recalculate cart item prices for the selected client
    setSaleItems(prev => prev.map(item => {
      const { priceUSD, priceType } = determinePriceAndType(item.product, item.qty, !!cli.aplica_precio_costo);
      return { ...item, priceUSD, priceType, totalUSD: item.qty * priceUSD };
    }));

    focusSearchInput();
  };

  const handleCyclePriceLevel = (prodId: number) => {
    const existingItem = saleItems.find(i => i.product.id === prodId);
    if (existingItem && !existingItem.product.a_granel) {
      const presOptions = getProductPresentations(existingItem.product);
      if (presOptions.length > 1) {
        setPresentationModal({ product: existingItem.product, mode: 'replace', packCount: 1 });
        return;
      }
    }
    setSaleItems(prev => prev.map(item => {
      if (item.product.id !== prodId) return item;

      const prod = item.product;
      const cantMayor = parseInt(prod.cantidad_mayorista as any) || 6;
      const cantBulto = parseInt(prod.cant_bulto as any) || 0;
      const hasMayor = (parseFloat(prod.precio_mayor_usd as any) || 0) > 0 && cantMayor > 0;
      const hasBulto = (parseFloat(prod.precio_bulto_usd as any) || 0) > 0 && cantBulto > 0;

      // Cycle hierarchy: Detalle (qty 1) -> Mayor (qty cantMayor) -> Bulto (qty cantBulto) -> Detalle (qty 1)
      let targetQty = 1;
      if (item.priceType === 'Detalle') {
        if (hasMayor) {
          targetQty = cantMayor;
        } else if (hasBulto) {
          targetQty = cantBulto;
        } else {
          targetQty = 1;
        }
      } else if (item.priceType === 'Mayor') {
        if (hasBulto) {
          targetQty = cantBulto;
        } else {
          targetQty = 1;
        }
      } else {
        targetQty = 1;
      }

      // Verify available stock
      if (targetQty > prod.stock_actual) {
        showToast(`Stock insuficiente para alcanzar volumen (${targetQty} uds). Disponible: ${formatStockVal(prod.stock_actual, prod.a_granel)}${!prod.a_granel ? ' uds' : ''}`, 'error');
        return item;
      }

      const { priceUSD, priceType } = determinePriceAndType(prod, targetQty, !!selectedClient?.aplica_precio_costo);
      showToast(`Cantidad ajustada a ${targetQty} uds (${priceType})`, 'info');

      return {
        ...item,
        qty: targetQty,
        priceUSD,
        priceType,
        totalUSD: targetQty * priceUSD
      };
    }));
  };

  const [selectedSeller, setSelectedSeller] = useState<string>(currentUser?.nombre || currentUser?.usuario || 'SISTEMA');

  const [searchProdTerm, setSearchProdTerm] = useState<string>(() => {
    return sessionStorage.getItem('pos_caja_search_term') || '';
  });

  useEffect(() => {
    if (searchProdTerm) {
      sessionStorage.setItem('pos_caja_search_term', searchProdTerm);
    } else {
      sessionStorage.removeItem('pos_caja_search_term');
    }
  }, [searchProdTerm]);
  const [searchSelectedIndex, setSearchSelectedIndex] = useState<number>(-1);
  const searchDropdownRef = useRef<HTMLDivElement>(null);

  const productsByBarcodeMap = useMemo(() => {
    const map = new Map<string, Product>();
    const prods = Array.isArray(products) ? products : [];
    for (let i = 0; i < prods.length; i++) {
      const p = prods[i];
      if (!p || p.estado === 'Inactivo') continue;
      if (p.barcode) {
        map.set(String(p.barcode).toUpperCase().trim(), p);
      }
      if (p.id !== undefined && p.id !== null) {
        map.set(String(p.id), p);
      }
    }
    return map;
  }, [products]);

  const searchSuggestions = useMemo(() => {
    const term = searchProdTerm.trim().toLowerCase();
    if (!term) return [];

    // Si coincide exactamente con un código de barra, priorizar de inmediato
    const exact = productsByBarcodeMap.get(term.toUpperCase());
    if (exact && term.length >= 5) {
      return [exact];
    }

    const prods = Array.isArray(products) ? products : [];
    const matches: Product[] = [];
    for (let i = 0; i < prods.length; i++) {
      const p = prods[i];
      if (!p || p.estado === 'Inactivo') continue;
      const desc = (p.description || '').toLowerCase();
      const code = (p.barcode || '').toLowerCase();
      if (code.startsWith(term) || desc.includes(term) || code.includes(term)) {
        matches.push(p);
        if (matches.length >= 35) break; // Límite de colección para máximo rendimiento
      }
    }

    return matches.sort((a, b) => {
      const aStock = typeof a.stock_actual === 'number' ? a.stock_actual : (parseFloat(a.stock_actual as any) || 0);
      const bStock = typeof b.stock_actual === 'number' ? b.stock_actual : (parseFloat(b.stock_actual as any) || 0);
      const aHasStock = aStock > 0 ? 1 : 0;
      const bHasStock = bStock > 0 ? 1 : 0;

      // 1. Con stock primero
      if (aHasStock !== bHasStock) return bHasStock - aHasStock;

      // 2. Coincidencia al inicio por código
      const aCodeStarts = (a.barcode || '').toLowerCase().startsWith(term) ? 1 : 0;
      const bCodeStarts = (b.barcode || '').toLowerCase().startsWith(term) ? 1 : 0;
      if (aCodeStarts !== bCodeStarts) return bCodeStarts - aCodeStarts;

      // 3. Coincidencia al inicio por descripción
      const aDescStarts = (a.description || '').toLowerCase().startsWith(term) ? 1 : 0;
      const bDescStarts = (b.description || '').toLowerCase().startsWith(term) ? 1 : 0;
      if (aDescStarts !== bDescStarts) return bDescStarts - aDescStarts;

      // 4. Comparación rápida alfabética
      return (a.description || '').localeCompare(b.description || '');
    }).slice(0, 35); // Límite de 35 resultados navegables con scroll y teclado
  }, [products, searchProdTerm, productsByBarcodeMap]);

  useEffect(() => {
    if (searchSelectedIndex >= 0 && searchDropdownRef.current) {
      const activeItem = searchDropdownRef.current.children[searchSelectedIndex] as HTMLElement;
      if (activeItem) {
        activeItem.scrollIntoView({ block: 'nearest' });
      }
    }
  }, [searchSelectedIndex]);

  const [saleItems, setSaleItems] = useState<SaleItem[]>(() => {
    try {
      const saved = localStorage.getItem('pos_current_cart');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.filter(item => item && item.product && typeof item.product === 'object');
        }
      }
      return [];
    } catch (e) {
      console.error(e);
      return [];
    }
  });

  const [discountPct, setDiscountPct] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('pos_current_discount');
      return saved ? parseFloat(saved) || 0 : 0;
    } catch (e) {
      console.error(e);
      return 0;
    }
  });

  // Tickets on hold state
  const [ticketsOnHold, setTicketsOnHold] = useState<any[]>(() => {
    try {
      const saved = localStorage.getItem('pos_tickets_on_hold');
      if (saved) {
        const parsed = JSON.parse(saved);
        return Array.isArray(parsed) ? parsed : [];
      }
      return [];
    } catch (e) {
      console.error(e);
      return [];
    }
  });

  const [showOnHoldModal, setShowOnHoldModal] = useState(false);

  // Entrada Rápida states
  const [showEntradaRapidaModal, setShowEntradaRapidaModal] = useState(false);
  const [entradaBarcode, setEntradaBarcode] = useState('');
  const [entradaQty, setEntradaQty] = useState('1');
  const [matchedProduct, setMatchedProduct] = useState<Product | null>(null);



  // Search autocomplete dropdown visibility for Entrada Rápida
  const showEntradaDropdown = entradaBarcode.trim() !== "" && (!matchedProduct || matchedProduct.barcode !== entradaBarcode);

  const filteredSearchProducts = useMemo(() => {
    if (!entradaBarcode || entradaBarcode.trim() === "") return [];
    const term = entradaBarcode.toLowerCase();
    const prods = Array.isArray(products) ? products : [];
    return prods.filter(
      p => p && p.estado !== 'Inactivo' && (
        (p.description || '').toLowerCase().includes(term) ||
        (p.barcode || '').toLowerCase().includes(term)
      )
    );
  }, [entradaBarcode, products]);

  // Automatically match if the entered text is an exact match for a barcode or id
  useEffect(() => {
    if (!entradaBarcode || entradaBarcode.trim() === "") {
      setMatchedProduct(null);
      return;
    }
    const cleanEntry = entradaBarcode.trim().toUpperCase();
    const prods = Array.isArray(products) ? products : [];
    const exactMatch = prods.find(
      p => p && p.estado !== 'Inactivo' && (
        String(p.barcode || '').toUpperCase() === cleanEntry ||
        String(p.id) === cleanEntry
      )
    );
    if (exactMatch) {
      setMatchedProduct(exactMatch);
    }
  }, [entradaBarcode, products]);

  const handleExecuteEntradaRapida = async () => {
    if (!matchedProduct) return;
    const qty = matchedProduct.a_granel ? parseFloat(entradaQty) : parseInt(entradaQty);
    if (isNaN(qty) || qty <= 0) {
      showAlert('Por favor ingrese una cantidad válida mayor a 0.', 'Cantidad Inválida', 'warning');
      return;
    }
    if (!matchedProduct.a_granel && !Number.isInteger(parseFloat(entradaQty))) {
      showAlert('Este producto se vende por unidad. La cantidad debe ser un número entero.', 'Cantidad Inválida', 'warning');
      return;
    }

    try {
      await onUpdateProductStock(
        matchedProduct.id,
        'Entrada Rápida',
        qty,
        'Entrada Rápida desde Caja POS'
      );
      showToast(`Entrada Rápida procesada con éxito: Se añadieron ${qty} unidades a "${matchedProduct.description}".`, 'success');
      setShowEntradaRapidaModal(false);
      setEntradaBarcode('');
      setEntradaQty('1');
    } catch (e) {
      console.error(e);
      showToast("Ocurrió un error al registrar la entrada rápida de inventario.", "error");
    }
  };

  // Persist POS state to localStorage
  useEffect(() => {
    localStorage.setItem('pos_current_cart', JSON.stringify(saleItems));
  }, [saleItems]);

  useEffect(() => {
    localStorage.setItem('pos_current_discount', String(discountPct));
  }, [discountPct]);

  useEffect(() => {
    if (selectedClient?.cedula_rif) {
      localStorage.setItem('pos_current_client_doc', selectedClient.cedula_rif);
    }
  }, [selectedClient]);

  useEffect(() => {
    localStorage.setItem('pos_tickets_on_hold', JSON.stringify(ticketsOnHold));
  }, [ticketsOnHold]);

  const handlePutOnHold = () => {
    if (saleItems.length === 0) return;
    const defaultTag = `Ticket ${ticketsOnHold.length + 1} - ${selectedClient?.nombre || 'CONSUMIDOR FINAL'}`;
    setHoldTag(defaultTag);
    setShowHoldModal(true);
  };

  const handleConfirmHold = () => {
    const finalTag = holdTag.trim() || `Ticket ${ticketsOnHold.length + 1} - ${selectedClient?.nombre || 'CONSUMIDOR FINAL'}`;

    const newHold = {
      id: Date.now(),
      fecha: new Date().toLocaleString(),
      tag: finalTag,
      client: selectedClient,
      items: saleItems,
      discount: discountPct
    };

    setTicketsOnHold(prev => [...prev, newHold]);
    setShowHoldModal(false);

    // Clear active POS state
    setSaleItems([]);
    setDiscountPct(0);
    const defaultClient = clients.find(c => c.cedula_rif === 'V-00000000') || clients[0];
    if (defaultClient) {
      setSelectedClient(defaultClient);
    }
    localStorage.removeItem('pos_current_cart');
    localStorage.removeItem('pos_current_discount');
    localStorage.removeItem('pos_current_client_doc');
  };



  const handleRetrieveHold = async (hold: any) => {
    if (saleItems.length > 0) {
      const confirmReplace = await showConfirm(
        'Ya hay artículos en el carrito actual. ¿Desea reemplazarlos con el ticket recuperado?',
        'Reemplazar Carrito',
        { confirmLabel: 'Sí, Reemplazar' }
      );
      if (!confirmReplace) return;
    }

    setSaleItems(hold.items);
    setDiscountPct(hold.discount);
    setSelectedClient(hold.client);

    setTicketsOnHold(prev => prev.filter(h => h.id !== hold.id));
    setShowOnHoldModal(false);
  };

  const handleRemoveHold = async (holdId: number) => {
    const ok = await showConfirm(
      '¿Está seguro de eliminar permanentemente este ticket en espera?',
      'Eliminar Ticket',
      { confirmLabel: 'Eliminar', isDanger: true }
    );
    if (ok) {
      setTicketsOnHold(prev => prev.filter(h => h.id !== holdId));
    }
  };

  // Checkout modal state & Tipo de Comprobante Persistence
  const [showCheckoutModal, setShowCheckoutModal] = useState(false);
  const [tipoDocumento, setTipoDocumento] = useState<'FACTURA_FISCAL' | 'NOTA_ENTREGA'>(() => {
    try {
      const active = localStorage.getItem('pos_tipo_documento_activo');
      if (active === 'NOTA_ENTREGA' || active === 'FACTURA_FISCAL') return active;
      const savedFiscal = localStorage.getItem('pos_fiscal_printer_config');
      if (savedFiscal) {
        const parsed = JSON.parse(savedFiscal);
        if (parsed.tipoDocumentoDefault === 'NOTA_ENTREGA' || parsed.tipoDocumentoDefault === 'FACTURA_FISCAL') {
          return parsed.tipoDocumentoDefault;
        }
      }
      const def = localStorage.getItem('pos_default_tipo_documento');
      if (def === 'NOTA_ENTREGA' || def === 'FACTURA_FISCAL') return def;
    } catch (_) { }
    return 'FACTURA_FISCAL';
  });

  const canEmitNoFiscal = useMemo(() => {
    if (currentUser?.rol?.toLowerCase() === 'administrador') return true;
    return !!currentUser?.permisos?.caja?.emitir_no_fiscal;
  }, [currentUser]);

  const handleSelectTipoDoc = (tipo: 'FACTURA_FISCAL' | 'NOTA_ENTREGA') => {
    if (tipo === 'NOTA_ENTREGA' && !canEmitNoFiscal) {
      showAlert('Su usuario no tiene permisos para emitir Notas de Entrega no fiscales. Contacte a un administrador.', 'Permiso Denegado', 'error');
      return;
    }
    setTipoDocumento(tipo);
    try {
      localStorage.setItem('pos_tipo_documento_activo', tipo);
    } catch (_) { }
  };

  // If user has no permission to emit no-fiscal, force FACTURA_FISCAL
  useEffect(() => {
    if (!canEmitNoFiscal && tipoDocumento === 'NOTA_ENTREGA') {
      setTipoDocumento('FACTURA_FISCAL');
      try {
        localStorage.setItem('pos_tipo_documento_activo', 'FACTURA_FISCAL');
      } catch (_) { }
    }
  }, [canEmitNoFiscal, tipoDocumento]);

  // Keyboard row selection and mixed change state
  const [selectedItemIndex, setSelectedItemIndex] = useState<number>(0);
  const [mixedChangeUSDVal, setMixedChangeUSDVal] = useState('');
  const [abonoMode, setAbonoMode] = useState<'unico' | 'mixto'>('unico');
  const [abonoMethod, setAbonoMethod] = useState<import('../types').MetodoPagoAbono>('Efectivo$');
  const [abonoRef, setAbonoRef] = useState('');
  const [abonoLineAmount, setAbonoLineAmount] = useState('');
  const [abonoObservacion, setAbonoObservacion] = useState('');
  // Multi-payment lines for a single abono
  const [abonoPayments, setAbonoPayments] = useState<import('../types').AbonoPayment[]>([]);

  // Reset mixed change on open/close
  useEffect(() => {
    if (!showCheckoutModal) {
      setMixedChangeUSDVal('');
    }
  }, [showCheckoutModal]);

  // Sincronizar artículos en carrito cuando cambia el catálogo (foto IA, edición de ficha, precios o presentaciones)
  useEffect(() => {
    if (!products || products.length === 0) return;
    setSaleItems(prev => {
      if (prev.length === 0) return prev;
      let changed = false;
      const next = prev.map(item => {
        const fresh = products.find(p => p.id === item.product.id);
        if (!fresh) return item;
        const p = item.product;
        const fieldsChanged =
          p.imagen_url !== fresh.imagen_url ||
          p.imagen_mayor_url !== fresh.imagen_mayor_url ||
          p.imagen_bulto_url !== fresh.imagen_bulto_url ||
          p.etiqueta_mayor !== fresh.etiqueta_mayor ||
          p.etiqueta_bulto !== fresh.etiqueta_bulto ||
          p.preguntar_presentacion !== fresh.preguntar_presentacion ||
          p.description !== fresh.description ||
          p.barcode !== fresh.barcode ||
          p.stock_actual !== fresh.stock_actual ||
          p.precio_detalle_usd !== fresh.precio_detalle_usd ||
          p.precio_mayor_usd !== fresh.precio_mayor_usd ||
          p.precio_bulto_usd !== fresh.precio_bulto_usd ||
          p.cantidad_mayorista !== fresh.cantidad_mayorista ||
          p.cant_bulto !== fresh.cant_bulto ||
          p.exento_impuesto !== fresh.exento_impuesto ||
          p.porcentaje_impuesto !== fresh.porcentaje_impuesto ||
          p.es_combo !== fresh.es_combo;
        if (!fieldsChanged) return item;
        changed = true;
        return {
          ...item,
          product: fresh,
          exento_impuesto: fresh.exento_impuesto,
          porcentaje_impuesto: fresh.porcentaje_impuesto
        };
      });
      return changed ? next : prev;
    });
  }, [products]);

  // Clamp selection index
  useEffect(() => {
    if (saleItems.length === 0) {
      setSelectedItemIndex(-1);
    } else if (selectedItemIndex >= saleItems.length) {
      setSelectedItemIndex(saleItems.length - 1);
    } else if (selectedItemIndex < 0) {
      setSelectedItemIndex(0);
    }
  }, [saleItems, selectedItemIndex]);

  // Keyboard navigation & quantity control inside the cart (ArrowUp/Down select row, ArrowRight/Left or +/- adjust qty)
  useEffect(() => {
    const handleCartKeys = (e: KeyboardEvent) => {
      if (saleItems.length === 0) return;

      // No interceptar atajos si hay algún modal/dialogo abierto sobre Caja POS
      const anyModalOpen =
        showCheckoutModal || showCierreModal || showAperturaModal ||
        Boolean(presentationModal) || Boolean(smartUnpackModal) ||
        Boolean(document.querySelector('.fixed.inset-0'));
      if (anyModalOpen) return;

      const activeEl = document.activeElement;
      const isEmptySearchInput = activeEl === searchInputRef.current && !searchProdTerm.trim();
      const isInputActive = activeEl && (
        activeEl.tagName === 'INPUT' ||
        activeEl.tagName === 'SELECT' ||
        activeEl.tagName === 'TEXTAREA'
      );
      if (isInputActive && !isEmptySearchInput) return;

      const activeIdx = selectedItemIndex >= 0 && selectedItemIndex < saleItems.length ? selectedItemIndex : saleItems.length - 1;
      const selectedItem = saleItems[activeIdx];

      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedItemIndex(Math.max(0, activeIdx - 1));
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedItemIndex(Math.min(saleItems.length - 1, activeIdx + 1));
      } else if (e.key === 'ArrowRight' || e.key === '+' || e.key === 'Add') {
        e.preventDefault();
        if (selectedItem) {
          const step = selectedItem.product.a_granel ? 0.1 : 1;
          handleUpdateItemQty(selectedItem.product.id, selectedItem.qty + step);
        }
      } else if (e.key === 'ArrowLeft' || e.key === '-' || e.key === 'Subtract') {
        e.preventDefault();
        if (selectedItem) {
          const step = selectedItem.product.a_granel ? 0.1 : 1;
          const minQty = selectedItem.product.a_granel ? 0.1 : 1;
          const nextQty = Math.max(minQty, Math.round((selectedItem.qty - step) * 1000) / 1000);
          if (nextQty !== selectedItem.qty) {
            handleUpdateItemQty(selectedItem.product.id, nextQty);
          }
        }
      } else if (!isEmptySearchInput && (e.key === 'Delete' || e.key === 'Del')) {
        e.preventDefault();
        if (selectedItem) {
          handleRemoveItem(selectedItem.product.id);
        }
      }
    };
    window.addEventListener('keydown', handleCartKeys);
    return () => window.removeEventListener('keydown', handleCartKeys);
  }, [
    saleItems, selectedItemIndex, searchProdTerm,
    showCheckoutModal, showCierreModal, showAperturaModal,
    presentationModal, smartUnpackModal
  ]);


  // Mixed payment values
  const [payCashUSD, setPayCashUSD] = useState('');
  const [payCashVES, setPayCashVES] = useState('');
  const [payCardVES, setPayCardVES] = useState('');
  const [payCardUSD, setPayCardUSD] = useState('');    // Tarjeta $ USD
  const [payPagoMovilVES, setPayPagoMovilVES] = useState('');
  const [payBiopagoVES, setPayBiopagoVES] = useState('');
  const [payBinanceUSD, setPayBinanceUSD] = useState('');  // Binance $
  const [payPaypalUSD, setPayPaypalUSD] = useState('');    // PayPal $
  const [payCreditUSD, setPayCreditUSD] = useState('');
  const [payCasheaUSD, setPayCasheaUSD] = useState('');

  const [refPagoMovil, setRefPagoMovil] = useState('');
  const [bankPagoMovil, setBankPagoMovil] = useState('');
  const [refCashea, setRefCashea] = useState('');

  // Modales Cashea & Conciliación Pago Móvil BDV
  const [showCasheaModal, setShowCasheaModal] = useState(false);
  const [showConciliacionModal, setShowConciliacionModal] = useState(false);

  // Generated Ticket Modal state
  const [showTicketModal, setShowTicketModal] = useState(false);
  const [printedTicketData, setPrintedTicketData] = useState<any>(null);
  const [ticketCurrency, setTicketCurrency] = useState<'USD' | 'VES'>('USD');
  const [whatsappTicketPhone, setWhatsappTicketPhone] = useState('');
  const [isSendingTicketWhatsApp, setIsSendingTicketWhatsApp] = useState(false);

  // Search input ref and auto-focus handlers
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchContainerRef = useRef<HTMLDivElement>(null);
  const checkoutModalRef = useRef<HTMLDivElement>(null);
  const confirmCheckoutBtnRef = useRef<HTMLButtonElement>(null);

  // Helper to re-focus the search / barcode input reliably
  const focusSearchInput = useCallback(() => {
    setTimeout(() => {
      if (searchInputRef.current) {
        searchInputRef.current.focus();
      }
    }, 50);
  }, []);

  const [showHoldModal, setShowHoldModal] = useState(false);
  const [holdTag, setHoldTag] = useState('');
  const holdModalRef = useRef<HTMLDivElement>(null);

  // Client Abono modal in Cashier view
  const [showCajaAbonoModal, setShowCajaAbonoModal] = useState(false);
  const [abonoClient, setAbonoClient] = useState<Client | null>(null);
  const [abonoAmount, setAbonoAmount] = useState('');
  const [abonoSearchTerm, setAbonoSearchTerm] = useState('');
  const abonoModalRef = useRef<HTMLDivElement>(null);

  // Bulk / Granel product modal state
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkProduct, setBulkProduct] = useState<Product | null>(null);
  const [bulkQtyVal, setBulkQtyVal] = useState('1.000');
  const bulkModalRef = useRef<HTMLDivElement>(null);

  // Quantity edit modal state
  const [showQtyEditModal, setShowQtyEditModal] = useState(false);
  const [qtyEditItem, setQtyEditItem] = useState<SaleItem | null>(null);
  const [qtyEditVal, setQtyEditVal] = useState('');
  const qtyEditModalRef = useRef<HTMLDivElement>(null);

  // Anti-Double-Click & Concurrent Checkout Lock
  const [isSubmittingSale, setIsSubmittingSale] = useState(false);
  const isSubmittingRef = useRef(false);

  // Toast notifications state
  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' | 'info' } | null>(null);
  const showToast = (text: string, type: 'success' | 'error' | 'info' = 'success') => {
    setToast({ text, type });
    setTimeout(() => setToast(null), 4000);
  };

  // ESC key listener to close modals with priority (capture phase)
  useEffect(() => {
    const handleEscKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (contextMenu) {
          e.preventDefault(); e.stopPropagation(); setContextMenu(null); return;
        }
        if (zoomedProduct) {
          e.preventDefault(); e.stopPropagation(); setZoomedProduct(null); return;
        }
        if (showQuickAddCatModal) {
          e.preventDefault(); e.stopPropagation(); setShowQuickAddCatModal(false); return;
        }
        if (editingProduct) {
          e.preventDefault(); e.stopPropagation(); setEditingProduct(null); return;
        }
        if (imageManagerProduct) {
          e.preventDefault(); e.stopPropagation(); setImageManagerProduct(null); return;
        }
        if (showQuickClientModal) {
          e.preventDefault(); e.stopPropagation(); setShowQuickClientModal(false); return;
        }
        if (showDevConfirmModal) {
          e.preventDefault(); e.stopPropagation(); setShowDevConfirmModal(false); return;
        }
        if (showDevolucionModal) {
          e.preventDefault(); e.stopPropagation(); setShowDevolucionModal(false); return;
        }
        if (showCambioDivisasModal) {
          e.preventDefault(); e.stopPropagation(); setShowCambioDivisasModal(false); return;
        }
        if (showBulkModal) {
          e.preventDefault(); e.stopPropagation(); setShowBulkModal(false); return;
        }
        if (showQtyEditModal) {
          e.preventDefault(); e.stopPropagation(); setShowQtyEditModal(false); return;
        }
        if (showHoldModal) {
          e.preventDefault(); e.stopPropagation(); setShowHoldModal(false); return;
        }
        if (showCajaAbonoModal) {
          e.preventDefault(); e.stopPropagation(); setShowCajaAbonoModal(false); return;
        }
        if (showMovementsModal) {
          e.preventDefault(); e.stopPropagation(); setShowMovementsModal(false); return;
        }
        if (cierreResult) {
          e.preventDefault(); e.stopPropagation(); setCierreResult(null); return;
        }
        if (showCierreModal) {
          e.preventDefault(); e.stopPropagation(); setShowCierreModal(false); return;
        }
        if (showTicketModal) {
          e.preventDefault(); e.stopPropagation(); setShowTicketModal(false); return;
        }
        if (showCheckoutModal) {
          e.preventDefault(); e.stopPropagation(); setShowCheckoutModal(false); return;
        }
        if (searchProdTerm) {
          e.preventDefault(); e.stopPropagation(); setSearchProdTerm(''); return;
        }
      }
    };
    window.addEventListener('keydown', handleEscKey, true);
    return () => window.removeEventListener('keydown', handleEscKey, true);
  }, [
    contextMenu, zoomedProduct, showQuickAddCatModal, editingProduct, imageManagerProduct,
    showQuickClientModal, showDevConfirmModal, showDevolucionModal, showCambioDivisasModal,
    showBulkModal, showQtyEditModal, showHoldModal, showCajaAbonoModal, showMovementsModal,
    cierreResult, showCierreModal, showTicketModal, showCheckoutModal, searchProdTerm
  ]);

  // Auto-focus on state changes or mounting
  useEffect(() => {
    if (cajaAbierta && !showAperturaModal && !showCheckoutModal && !showCierreModal && !showMovementsModal && !showTicketModal) {
      focusSearchInput();
    }
  }, [cajaAbierta, showAperturaModal, showCheckoutModal, showCierreModal, showMovementsModal, showTicketModal, focusSearchInput]);

  // Close search suggestions on click outside (acting like ESC key)
  useEffect(() => {
    if (!searchProdTerm) return;

    const handleOutsideClick = (e: MouseEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
        setSearchProdTerm('');
        setSearchSelectedIndex(-1);
        focusSearchInput();
      }
    };

    document.addEventListener('mousedown', handleOutsideClick);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
    };
  }, [searchProdTerm, focusSearchInput]);

  // Click on blank / whitespace areas of Caja POS to refocus search bar
  const handlePosContainerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const isModalOpen =
      showCheckoutModal ||
      showMovementsModal ||
      showCierreModal ||
      showTicketModal ||
      showEntradaRapidaModal ||
      showHoldModal ||
      showCajaAbonoModal ||
      showBulkModal ||
      showQtyEditModal ||
      showOnHoldModal ||
      showDevolucionModal ||
      showQuickClientModal ||
      showCambioDivisasModal ||
      showAperturaModal ||
      editingProduct !== null ||
      showQuickAddCatModal ||
      imageManagerProduct !== null ||
      zoomedProduct !== null;

    if (isModalOpen) return;

    const target = e.target as HTMLElement;
    if (!target) return;

    // Check if clicked element is interactive (buttons, inputs, quantity edits, selectors)
    const isInteractive = target.closest(
      'input, textarea, select, button, a, [role="button"], [contenteditable="true"], .select-text, .cursor-pointer'
    );

    if (!isInteractive) {
      const sel = window.getSelection();
      if (sel && sel.toString().length > 0) return;
      focusSearchInput();
    }
  };

  // Listener for F6 and Escape (modals closing)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F6') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'Escape') {
        if (showConciliacionModal) {
          setShowConciliacionModal(false);
          return;
        }
        if (showQuickAddCatModal) {
          setShowQuickAddCatModal(false);
          return;
        }
        if (editingProduct !== null) {
          setEditingProduct(null);
          return;
        }
        if (imageManagerProduct !== null) {
          setImageManagerProduct(null);
          return;
        }
        if (zoomedProduct !== null) {
          setZoomedProduct(null);
          return;
        }
        setShowCheckoutModal(false);
        setShowMovementsModal(false);
        setShowCierreModal(false);
        setShowTicketModal(false);
        setShowEntradaRapidaModal(false);
        setShowHoldModal(false);
        setShowCajaAbonoModal(false);
        setShowBulkModal(false);
        setShowQtyEditModal(false);
        setShowOnHoldModal(false);
        setCierreResult(null);
        setShowDevolucionModal(false);
        setShowQuickClientModal(false);
        setShowCambioDivisasModal(false);
        setShowCasheaModal(false);
        setShowConciliacionModal(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [editingProduct, showQuickAddCatModal, imageManagerProduct, zoomedProduct, showConciliacionModal]);

  // Focus Trap for Caja Abono Modal
  useEffect(() => {
    if (!showCajaAbonoModal) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Tab') {
        if (!abonoModalRef.current) return;
        const focusable = abonoModalRef.current.querySelectorAll<HTMLElement>(
          'input:not([disabled]), button:not([disabled]), select:not([disabled])'
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];

        if (e.shiftKey) {
          if (document.activeElement === first) {
            last.focus();
            e.preventDefault();
          }
        } else {
          if (document.activeElement === last) {
            first.focus();
            e.preventDefault();
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showCajaAbonoModal]);

  // Focus Trap & Keyboard navigation for Hold Modal
  useEffect(() => {
    if (!showHoldModal) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Tab') {
        if (!holdModalRef.current) return;
        const focusable = holdModalRef.current.querySelectorAll<HTMLElement>(
          'input:not([disabled]), button:not([disabled])'
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];

        if (e.shiftKey) {
          if (document.activeElement === first) {
            last.focus();
            e.preventDefault();
          }
        } else {
          if (document.activeElement === last) {
            first.focus();
            e.preventDefault();
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showHoldModal]);

  // F12 keydown handler
  useEffect(() => {
    const handleF12Key = (e: KeyboardEvent) => {
      if (e.key === 'F12') {
        e.preventDefault();
        if (cajaAbierta && saleItems.length > 0 && !showCheckoutModal) {
          handleOpenCheckout();
        }
      }
    };

    window.addEventListener('keydown', handleF12Key);
    return () => window.removeEventListener('keydown', handleF12Key);
  }, [cajaAbierta, saleItems, showCheckoutModal]);

  // End keydown handler (Limpiar Pantalla / Cancelar Venta)
  useEffect(() => {
    const handleEndKey = (e: KeyboardEvent) => {
      if (e.key === 'End' || e.code === 'End') {
        const isModalOpen =
          showCheckoutModal ||
          showMovementsModal ||
          showCierreModal ||
          showTicketModal ||
          showEntradaRapidaModal ||
          showHoldModal ||
          showCajaAbonoModal ||
          showBulkModal ||
          showQtyEditModal ||
          showOnHoldModal ||
          showDevolucionModal ||
          showQuickClientModal ||
          showCambioDivisasModal ||
          editingProduct !== null ||
          showQuickAddCatModal ||
          imageManagerProduct !== null ||
          zoomedProduct !== null;

        if (!isModalOpen) {
          e.preventDefault();
          if (saleItems.length > 0) {
            handleClearSale();
          } else {
            focusSearchInput();
          }
        }
      }
    };

    window.addEventListener('keydown', handleEndKey);
    return () => window.removeEventListener('keydown', handleEndKey);
  }, [
    saleItems,
    showCheckoutModal,
    showMovementsModal,
    showCierreModal,
    showTicketModal,
    showEntradaRapidaModal,
    showHoldModal,
    showCajaAbonoModal,
    showBulkModal,
    showQtyEditModal,
    showOnHoldModal,
    showDevolucionModal,
    showQuickClientModal,
    showCambioDivisasModal,
    editingProduct,
    showQuickAddCatModal,
    imageManagerProduct,
    zoomedProduct,
    focusSearchInput
  ]);

  // Focus Trap for Quantity Edit Modal
  useEffect(() => {
    if (!showQtyEditModal) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Tab') {
        if (!qtyEditModalRef.current) return;
        const focusable = qtyEditModalRef.current.querySelectorAll<HTMLElement>(
          'input:not([disabled]), button:not([disabled])'
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];

        if (e.shiftKey) {
          if (document.activeElement === first) {
            last.focus();
            e.preventDefault();
          }
        } else {
          if (document.activeElement === last) {
            first.focus();
            e.preventDefault();
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showQtyEditModal]);

  // Focus Trap for Bulk Modal
  useEffect(() => {
    if (!showBulkModal) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Tab') {
        if (!bulkModalRef.current) return;
        const focusable = bulkModalRef.current.querySelectorAll<HTMLElement>(
          'input:not([disabled]), button:not([disabled])'
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];

        if (e.shiftKey) {
          if (document.activeElement === first) {
            last.focus();
            e.preventDefault();
          }
        } else {
          if (document.activeElement === last) {
            first.focus();
            e.preventDefault();
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showBulkModal]);

  // Sync selected seller with currentUser
  useEffect(() => {
    setSelectedSeller(currentUser?.nombre || currentUser?.usuario || 'SISTEMA');
  }, [currentUser]);

  // Auto-focus opening modal if closed
  useEffect(() => {
    setShowAperturaModal(!cajaAbierta);
  }, [cajaAbierta]);

  // Compute Totals
  const validSaleItems = useMemo(() => {
    return Array.isArray(saleItems) ? saleItems.filter(item => item && item.product && typeof item.product === 'object') : [];
  }, [saleItems]);

  const subtotalUSD = Math.round(validSaleItems.reduce((acc, item) => acc + (item.totalUSD || 0), 0) * 100) / 100;
  const discountAmountUSD = Math.round((subtotalUSD * (discountPct / 100)) * 100) / 100;
  const discountFactor = (1 - discountPct / 100);

  // Tax calculations (Venezuelan standard: shelf prices are tax-inclusive for taxable items)
  const grossTaxableUSD = Math.round(validSaleItems.reduce((acc, item) => {
    const isExempt = item.product.exento_impuesto === true || (item.product.porcentaje_impuesto !== undefined && item.product.porcentaje_impuesto === 0);
    return acc + (isExempt ? 0 : (item.totalUSD || 0));
  }, 0) * 100) / 100;

  const grossExemptUSD = Math.round((subtotalUSD - grossTaxableUSD) * 100) / 100;

  const netTaxableUSD = Math.round((grossTaxableUSD * discountFactor) * 100) / 100;
  const netExemptUSD = Math.round((grossExemptUSD * discountFactor) * 100) / 100;

  const baseImponibleUSD = Math.round((netTaxableUSD / 1.16) * 100) / 100;
  const ivaAmount = Math.round((netTaxableUSD - baseImponibleUSD) * 100) / 100;

  const totalUSD = Math.round((netTaxableUSD + netExemptUSD) * 100) / 100;
  const totalVES = Math.round((totalUSD * tasaDia) * 100) / 100;

  const executeAddProduct = (prod: Product, finalQty: number) => {
    setSaleItems(prev => {
      const existing = prev.find(item => item.product.id === prod.id);
      const itemUnit = prod.a_granel ? 'kg' : 'und';
      const formattedQty = prod.a_granel ? finalQty.toFixed(3) : finalQty.toString();

      // Determine price based on client's aplica_precio_costo flag
      const useCostPrice = !!selectedClient?.aplica_precio_costo;

      if (existing) {
        const existingIdx = prev.findIndex(item => item.product.id === prod.id);
        const nextQty = existing.qty + finalQty;
        if (nextQty > prod.stock_actual) {
          showToast(`No hay disponibilidad suficiente. Stock máximo disponible: ${formatStockVal(prod.stock_actual, prod.a_granel)}${!prod.a_granel ? ' uds' : ''}`, 'error');
          return prev;
        }
        if (existingIdx >= 0) setSelectedItemIndex(existingIdx);
        showToast(`Se agregaron ${formattedQty} ${itemUnit} de "${prod.description}" al carrito.`, 'success');
        const { priceUSD, priceType } = determinePriceAndType(prod, nextQty, useCostPrice);
        return prev.map(item =>
          item.product.id === prod.id
            ? { ...item, qty: nextQty, priceUSD, priceType, totalUSD: nextQty * priceUSD }
            : item
        );
      } else {
        setSelectedItemIndex(prev.length);
        const { priceUSD, priceType } = determinePriceAndType(prod, finalQty, useCostPrice);
        showToast(`Se agregó "${prod.description}" (${formattedQty} ${itemUnit}) al carrito.`, 'success');
        return [...prev, {
          product: prod,
          qty: finalQty,
          priceType,
          priceUSD,
          totalUSD: finalQty * priceUSD
        }];
      }
    });
    focusSearchInput();
  };

  const handleAddProduct = async (prod: Product, qty: number = 1) => {
    if (!cajaAbierta) {
      showToast('Debe abrir la caja registradora para poder realizar ventas.', 'error');
      return;
    }

    // Pilar #1: Combo cascading unpack verification
    if (prod.es_combo) {
      try {
        const res = await fetch(`/api/combos?padreId=${prod.id}`);
        const recipes = await res.json();
        if (Array.isArray(recipes) && recipes.length > 0) {
          for (const recipe of recipes) {
            const reqQty = (parseFloat(recipe.cantidad) || 1) * qty;
            const childProd = products.find(p => p.id === recipe.producto_hijo_id);
            const childStock = childProd ? childProd.stock_actual : parseFloat(recipe.stock_actual || 0);

            if (childStock < reqQty) {
              const bultoPadreId = childProd?.producto_bulto_padre_id || recipe.producto_bulto_padre_id;
              const bultoProd = products.find(p => p.id === bultoPadreId);

              if (bultoProd && (bultoProd.stock_actual || 0) > 0) {
                setSmartUnpackModal({
                  isOpen: true,
                  detalId: recipe.producto_hijo_id,
                  detalDescription: recipe.descripcion,
                  bultoId: bultoProd.id,
                  bultoDescription: bultoProd.description || bultoProd.descripcion || 'Bulto Padre',
                  bultoStock: bultoProd.stock_actual,
                  factorConversion: recipe.factor_conversion_bulto || childProd?.factor_conversion_bulto || 24,
                  targetProductToAdd: prod,
                  targetQty: qty,
                  isComboChild: true,
                  comboDescription: prod.description
                });
                return;
              } else {
                showToast(`Stock insuficiente en componente "${recipe.descripcion}" del combo "${prod.description}". Requerido: ${reqQty}, Disponible: ${childStock}`, 'error');
                return;
              }
            }
          }
        }
      } catch (err) {
        console.error('Error verificando receta del combo:', err);
      }
    } else if (prod.stock_actual <= 0) {
      if (prod.producto_bulto_padre_id) {
        const bultoProd = products.find(p => p.id === prod.producto_bulto_padre_id);
        if (bultoProd && (bultoProd.stock_actual || 0) > 0) {
          setSmartUnpackModal({
            isOpen: true,
            detalId: prod.id,
            detalDescription: prod.description,
            bultoId: bultoProd.id,
            bultoDescription: bultoProd.description || bultoProd.descripcion || 'Bulto Padre',
            bultoStock: bultoProd.stock_actual,
            factorConversion: prod.factor_conversion_bulto || 24,
            targetProductToAdd: prod,
            targetQty: qty,
            isComboChild: false
          });
          return;
        }
      }

      showToast(`Sin Existencias: El producto "${prod.description}" no cuenta con stock disponible en almacén.`, 'error');
      return;
    }

    if (prod.a_granel) {
      setBulkProduct(prod);
      setBulkQtyVal('1.000');
      setShowBulkModal(true);
      return;
    }

    // Selector Visual de Presentación: solo abre automáticamente en los productos marcados con "Preguntar presentación al escanear"
    if (prod.preguntar_presentacion === true) {
      const presOptions = getProductPresentations(prod);
      if (presOptions.length > 1) {
        setPresentationModal({ product: prod, mode: 'add', packCount: Math.max(1, Math.round(qty) || 1) });
        return;
      }
    }

    executeAddProduct(prod, qty);
  };

  const handleSelectPresentationOption = (unitsPerPack: number, tierLabel: string) => {
    if (!presentationModal) return;
    const { product, mode, packCount } = presentationModal;
    const totalUnits = Math.max(1, Math.round(unitsPerPack * Math.max(1, packCount)));

    if (mode === 'replace') {
      if (totalUnits > product.stock_actual) {
        showToast(`Stock insuficiente para ${tierLabel} (${totalUnits} uds). Disponible: ${formatStockVal(product.stock_actual, product.a_granel)} uds`, 'error');
        return;
      }
      const useCostPrice = !!selectedClient?.aplica_precio_costo;
      const { priceUSD, priceType } = determinePriceAndType(product, totalUnits, useCostPrice);
      setSaleItems(prev => prev.map(item =>
        item.product.id === product.id
          ? { ...item, qty: totalUnits, priceUSD, priceType, totalUSD: totalUnits * priceUSD }
          : item
      ));
      showToast(`Presentación cambiada a ${tierLabel} (${totalUnits} uds)`, 'info');
      setPresentationModal(null);
      focusSearchInput();
    } else {
      const existingInCart = saleItems.find(i => i.product.id === product.id)?.qty || 0;
      if (existingInCart + totalUnits > product.stock_actual) {
        showToast(`Stock insuficiente para agregar ${tierLabel} (${totalUnits} uds). Disponible restante: ${Math.max(0, product.stock_actual - existingInCart)} uds`, 'error');
        return;
      }
      setPresentationModal(null);
      executeAddProduct(product, totalUnits);
    }
  };

  useEffect(() => {
    if (!presentationModal) return;

    // Quitar foco del buscador de fondo al abrir el selector visual (también tras 60ms por si focusSearchInput tenía un timeout pendiente)
    const blurOutsideModal = () => {
      const el = document.activeElement;
      if (el instanceof HTMLElement && el.dataset.presentationQtyInput !== 'true') {
        el.blur();
      }
      if (searchInputRef.current && document.activeElement === searchInputRef.current) {
        searchInputRef.current.blur();
      }
    };
    blurOutsideModal();
    const blurTimer = window.setTimeout(blurOutsideModal, 60);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setPresentationModal(null);
        focusSearchInput();
        return;
      }

      // Permitir escribir números SOLO si el foco está explícitamente en el input "Cant." del modal
      const activeEl = document.activeElement;
      const isModalQtyInput = activeEl instanceof HTMLElement && activeEl.dataset.presentationQtyInput === 'true';
      if (isModalQtyInput) {
        if (e.key === 'Enter') {
          e.preventDefault();
          activeEl.blur();
        }
        return;
      }

      // Asegurar que ninguna tecla se filtre hacia el buscador trasero
      if (searchInputRef.current && document.activeElement === searchInputRef.current) {
        searchInputRef.current.blur();
      }

      const normalizedDigit =
        /^[1-9]$/.test(e.key) ? e.key :
        /^Digit([1-9])$/.test(e.code) ? e.code.slice(5) :
        /^Numpad([1-9])$/.test(e.code) ? e.code.slice(6) : '';

      if (normalizedDigit) {
        const options = getProductPresentations(presentationModal.product);
        const matched = options.find(opt => opt.shortcut === normalizedDigit);
        e.preventDefault();
        e.stopPropagation();
        if (matched) {
          handleSelectPresentationOption(matched.unitsPerPack, matched.label);
        }
        return;
      }

      const options = getProductPresentations(presentationModal.product);
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        setPresentationModal(prev => {
          if (!prev || options.length === 0) return prev;
          const curr = prev.selectedIndex ?? 0;
          return { ...prev, selectedIndex: (curr + 1) % options.length };
        });
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        setPresentationModal(prev => {
          if (!prev || options.length === 0) return prev;
          const curr = prev.selectedIndex ?? 0;
          return { ...prev, selectedIndex: (curr - 1 + options.length) % options.length };
        });
        return;
      }
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        const curr = Math.min(options.length - 1, Math.max(0, presentationModal.selectedIndex ?? 0));
        const chosen = options[curr];
        if (chosen) {
          handleSelectPresentationOption(chosen.unitsPerPack, chosen.label);
        }
        return;
      }
      if (e.key === '+' || e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        setPresentationModal(prev => prev ? { ...prev, packCount: Math.max(1, prev.packCount + 1) } : null);
        return;
      }
      if (e.key === '-' || e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        setPresentationModal(prev => prev ? { ...prev, packCount: Math.max(1, prev.packCount - 1) } : null);
        return;
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.clearTimeout(blurTimer);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [presentationModal, saleItems, selectedClient]);

  const handleConfirmSmartUnpack = async () => {
    if (!smartUnpackModal) return;
    setIsUnpackingSmartBulto(true);
    try {
      const res = await fetch('/api/inventory/unpack-bulto', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          detalId: smartUnpackModal.detalId,
          bultoId: smartUnpackModal.bultoId,
          cantidadBultos: 1,
          usuario: currentUser?.nombre || currentUser?.usuario || 'CAJERO POS'
        })
      });
      const data = await res.json();
      if (data.success) {
        showToast(`✅ Desempaque Exitoso: 1 Bulto desempacado (+${data.detalQtyAdded} uds agregadas a ${smartUnpackModal.detalDescription}).`, 'success');
        if (onUpdateProduct) {
          const bultoProd = products.find(p => p.id === smartUnpackModal.bultoId);
          const detalProd = products.find(p => p.id === smartUnpackModal.detalId);
          if (bultoProd) onUpdateProduct({ ...bultoProd, stock_actual: data.bultoNewStock });
          if (detalProd) onUpdateProduct({ ...detalProd, stock_actual: data.detalNewStock, precio_costo_usd: data.unitCostNew });
        }
        const targetProd = smartUnpackModal.targetProductToAdd;
        const targetQty = smartUnpackModal.targetQty;
        setSmartUnpackModal(null);
        executeAddProduct(targetProd, targetQty);
      } else {
        throw new Error(data.error || 'Error al desempacar bulto');
      }
    } catch (err: any) {
      console.error('Error desempacando bulto:', err);
      showToast(`Error al desempacar: ${err.message}`, 'error');
    } finally {
      setIsUnpackingSmartBulto(false);
    }
  };

  const handleConfirmBulkAdd = () => {
    if (!bulkProduct) return;
    const parsed = parseFloat(bulkQtyVal);
    if (isNaN(parsed) || parsed <= 0) {
      showToast("Cantidad ingresada no es válida.", "error");
      return;
    }

    // Check availability (including existing in cart)
    const existing = saleItems.find(item => item.product.id === bulkProduct.id);
    const existingQty = existing ? existing.qty : 0;
    if (parsed + existingQty > bulkProduct.stock_actual) {
      showToast(`No hay disponibilidad suficiente. Stock máximo disponible: ${formatStockVal(bulkProduct.stock_actual, bulkProduct.a_granel)}${!bulkProduct.a_granel ? ' uds' : ''}`, "error");
      return;
    }

    executeAddProduct(bulkProduct, parsed);
    setShowBulkModal(false);
    setBulkProduct(null);
    focusSearchInput();
  };

  const handleConfirmQtyEdit = () => {
    if (!qtyEditItem) return;
    const parsed = parseFloat(qtyEditVal);
    if (isNaN(parsed) || parsed <= 0) {
      showToast("Cantidad ingresada no es válida.", "error");
      return;
    }

    // If unit item, ensure it's integer
    if (!qtyEditItem.product.a_granel && !Number.isInteger(parsed)) {
      showToast("Este producto se vende por unidades enteras.", "error");
      return;
    }

    if (parsed > qtyEditItem.product.stock_actual) {
      showToast(`No hay disponibilidad suficiente. Stock máximo disponible: ${formatStockVal(qtyEditItem.product.stock_actual, qtyEditItem.product.a_granel)}${!qtyEditItem.product.a_granel ? ' uds' : ''}`, "error");
      return;
    }

    handleUpdateItemQty(qtyEditItem.product.id, parsed);
    setShowQtyEditModal(false);
    setQtyEditItem(null);
    focusSearchInput();
  };

  const handleUpdateItemQty = (prodId: number, nextQty: number) => {
    const prod = products.find(p => p.id === prodId);
    if (!prod) return;

    if (nextQty <= 0) {
      handleRemoveItem(prodId);
      return;
    }

    if (nextQty > prod.stock_actual) {
      showAlert(`No hay disponibilidad suficiente. Stock máximo disponible: ${formatStockVal(prod.stock_actual, prod.a_granel)}${!prod.a_granel ? ' uds' : ''}`, 'Stock Insuficiente', 'warning');
      return;
    }

    setSaleItems(prev =>
      prev.map(item => {
        if (item.product.id !== prodId) return item;
        const { priceUSD, priceType } = determinePriceAndType(item.product, nextQty, !!selectedClient?.aplica_precio_costo);
        return {
          ...item,
          qty: nextQty,
          priceUSD,
          priceType,
          totalUSD: nextQty * priceUSD
        };
      })
    );
  };

  const handleRemoveItem = (prodId: number) => {
    setSaleItems(prev => prev.filter(item => item.product.id !== prodId));
    focusSearchInput();
  };

  const handleClearSale = () => {
    setSaleItems([]);
    setDiscountPct(0);
    const defaultClient = clients.find(c => c.cedula_rif === 'V-00000000') || clients[0];
    if (defaultClient) {
      setSelectedClient(defaultClient);
    }
    localStorage.removeItem('pos_current_cart');
    localStorage.removeItem('pos_current_discount');
    localStorage.removeItem('pos_current_client_doc');
    showToast('🗑️ Pantalla de venta limpiada.');
    focusSearchInput();
  };

  const resetPaymentFields = useCallback(() => {
    setPayCashUSD('');
    setPayCashVES('');
    setPayCardVES('');
    setPayCardUSD('');
    setPayPagoMovilVES('');
    setPayBiopagoVES('');
    setPayBinanceUSD('');
    setPayPaypalUSD('');
    setPayCreditUSD('');
    setPayCasheaUSD('');
    setRefPagoMovil('');
    setBankPagoMovil('');
    setRefCashea('');
    setMixedChangeUSDVal('');
  }, []);

  const handleOpenCheckout = () => {
    if (saleItems.length === 0) return;

    resetPaymentFields();
    setShowCheckoutModal(true);
  };

  // Mixed currency calculations
  const cashUSDVal = parseFloat(payCashUSD) || 0;
  const cashVESVal = parseFloat(payCashVES) || 0;
  const cardVESVal = parseFloat(payCardVES) || 0;
  const cardUSDVal = parseFloat(payCardUSD) || 0;      // Tarjeta $ USD
  const pagoMovilVESVal = parseFloat(payPagoMovilVES) || 0;
  const biopagoVESVal = parseFloat(payBiopagoVES) || 0;
  const binanceUSDVal = parseFloat(payBinanceUSD) || 0;  // Binance $
  const paypalUSDVal = parseFloat(payPaypalUSD) || 0;    // PayPal $
  const creditUSDVal = parseFloat(payCreditUSD) || 0;
  const casheaUSDVal = parseFloat(payCasheaUSD) || 0;    // Cashea $

  // Round paid USD calculation to 2 decimals to avoid floating-point issues
  const totalPaidUSD = Math.round((
    cashUSDVal +
    (cashVESVal / tasaDia) +
    (cardVESVal / tasaDia) +
    cardUSDVal +
    (pagoMovilVESVal / tasaDia) +
    (biopagoVESVal / tasaDia) +
    binanceUSDVal +
    paypalUSDVal +
    creditUSDVal +
    casheaUSDVal
  ) * 100) / 100;

  const remainingUSD = Math.max(0, Math.round((totalUSD - totalPaidUSD) * 100) / 100);
  const changeUSD = Math.max(0, Math.round((totalPaidUSD - totalUSD) * 100) / 100);
  const changeVES = Math.round((changeUSD * tasaVuelto) * 100) / 100;

  const isPagoMovilValid = pagoMovilVESVal === 0 || (refPagoMovil.trim().length >= 4 && bankPagoMovil !== '');
  const isBiopagoValid = true;
  const isCreditValid = creditUSDVal === 0 || creditUSDVal <= (selectedClient?.credito_disponible || 0);
  const isCasheaValid = casheaUSDVal === 0 || refCashea.trim().length >= 3;

  const canConfirmCheckout = totalPaidUSD >= totalUSD && isPagoMovilValid && isBiopagoValid && isCreditValid && isCasheaValid;
  const isPaymentSettled = totalPaidUSD >= totalUSD;

  const getRemainingUSDForMethod = (method: string): number => {
    const cashUSD = method === 'cashUSD' ? 0 : (parseFloat(payCashUSD) || 0);
    const cashVESInUSD = method === 'cashVES' ? 0 : ((parseFloat(payCashVES) || 0) / tasaDia);
    const cardVESInUSD = method === 'cardVES' ? 0 : ((parseFloat(payCardVES) || 0) / tasaDia);
    const cardUSD = method === 'cardUSD' ? 0 : (parseFloat(payCardUSD) || 0);
    const pagoMovilVESInUSD = method === 'pagoMovilVES' ? 0 : ((parseFloat(payPagoMovilVES) || 0) / tasaDia);
    const biopagoVESInUSD = method === 'biopagoVES' ? 0 : ((parseFloat(payBiopagoVES) || 0) / tasaDia);
    const binanceUSD = method === 'binanceUSD' ? 0 : (parseFloat(payBinanceUSD) || 0);
    const paypalUSD = method === 'paypalUSD' ? 0 : (parseFloat(payPaypalUSD) || 0);
    const creditUSD = method === 'creditUSD' ? 0 : (parseFloat(payCreditUSD) || 0);
    const casheaUSD = method === 'casheaUSD' ? 0 : (parseFloat(payCasheaUSD) || 0);

    const paidOtherUSD = cashUSD + cashVESInUSD + cardVESInUSD + cardUSD +
      pagoMovilVESInUSD + biopagoVESInUSD + binanceUSD +
      paypalUSD + creditUSD + casheaUSD;

    return Math.max(0, Math.round((totalUSD - paidOtherUSD) * 100) / 100);
  };

  const handlePaymentKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, method: string) => {
    if (e.key.toLowerCase() === 'l' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      e.stopPropagation();
      resetPaymentFields();
      return;
    }

    if (e.key !== 'Enter') return;

    // Si ya está totalmente cancelado y se presiona Enter, procesar el cobro de inmediato
    if (canConfirmCheckout && !isSubmittingRef.current && !isSubmittingSale) {
      e.preventDefault();
      e.stopPropagation();
      handleConfirmCheckout(false);
      return;
    }

    e.preventDefault();
    e.stopPropagation();

    const remUSD = getRemainingUSDForMethod(method);

    let targetValStr = '0.00';
    let targetValNum = 0;

    if (['cashUSD', 'cardUSD', 'binanceUSD', 'paypalUSD', 'casheaUSD'].includes(method)) {
      targetValNum = remUSD;
      targetValStr = remUSD > 0 ? remUSD.toFixed(2) : '0.00';
    } else if (['cashVES', 'cardVES', 'pagoMovilVES', 'biopagoVES'].includes(method)) {
      const remVES = Math.round((remUSD * tasaDia) * 100) / 100;
      targetValNum = remVES;
      targetValStr = remVES > 0 ? remVES.toFixed(2) : '0.00';
    } else if (method === 'creditUSD') {
      const maxCredit = selectedClient?.credito_disponible || 0;
      targetValNum = Math.min(remUSD, maxCredit);
      targetValStr = targetValNum > 0 ? targetValNum.toFixed(2) : '0.00';
    }

    const currentValNum = parseFloat(e.currentTarget.value) || 0;

    if (Math.abs(currentValNum - targetValNum) > 0.001 || e.currentTarget.value.trim() === '') {
      switch (method) {
        case 'cashUSD': setPayCashUSD(targetValStr); break;
        case 'cashVES': setPayCashVES(targetValStr); break;
        case 'cardVES': setPayCardVES(targetValStr); break;
        case 'cardUSD': setPayCardUSD(targetValStr); break;
        case 'pagoMovilVES': setPayPagoMovilVES(targetValStr); break;
        case 'biopagoVES': setPayBiopagoVES(targetValStr); break;
        case 'binanceUSD': setPayBinanceUSD(targetValStr); break;
        case 'paypalUSD': setPayPaypalUSD(targetValStr); break;
        case 'creditUSD': setPayCreditUSD(targetValStr); break;
        case 'casheaUSD': setPayCasheaUSD(targetValStr); break;
      }
      setTimeout(() => {
        confirmCheckoutBtnRef.current?.focus();
      }, 50);
    } else {
      if (canConfirmCheckout) {
        handleConfirmCheckout(false);
      } else {
        setTimeout(() => {
          confirmCheckoutBtnRef.current?.focus();
        }, 50);
      }
    }
  };

  const handleCreateQuickClient = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanDoc = quickDoc.trim().toUpperCase();
    const cleanName = quickName.trim().toUpperCase();

    if (!cleanDoc || !cleanName) {
      showAlert('Por favor ingrese la Cédula/RIF y el Nombre o Razón Social del cliente.', 'Campos Requeridos', 'warning');
      return;
    }

    const docDigits = cleanDoc.replace(/\D/g, '');
    if (docDigits.length < 4) {
      showAlert('La Cédula o RIF debe contener al menos 4 dígitos numéricos válidos (ej. V-12345678).', 'Documento Inválido', 'warning');
      return;
    }

    const existingCli = clients.find(c => (c.cedula_rif || '').trim().toUpperCase() === cleanDoc);
    if (existingCli) {
      showAlert(`Ya existe un cliente registrado con la cédula/RIF ${cleanDoc} (${existingCli.nombre}). Se seleccionará dicho cliente.`, 'Cliente Existente', 'info');
      setSelectedClient(existingCli);
      setDiscountPct(existingCli.porcentaje_descuento || 0);
      localStorage.setItem('pos_current_client_doc', existingCli.cedula_rif);
      setShowQuickClientModal(false);
      return;
    }

    const limit = parseFloat(quickCreditLimit) || 0;
    const discount = parseFloat(quickDiscount) || 0;

    const newCli: Client = {
      id: Date.now(),
      cedula_rif: cleanDoc,
      nombre: cleanName,
      telefono: quickPhone.trim(),
      direccion: quickAddress.trim(),
      limite_credito: limit,
      credito_disponible: limit,
      porcentaje_descuento: discount,
      estado: 'Activo',
      aplica_precio_costo: quickPrecioCosto,
      saldo_pendiente: 0
    };

    try {
      let clientToSelect = newCli;
      if (onAddClient) {
        const savedCli = await onAddClient(newCli);
        if (savedCli) {
          clientToSelect = savedCli as Client;
        }
      }

      // Automatically set as active POS client
      setSelectedClient(clientToSelect);
      setDiscountPct(clientToSelect.porcentaje_descuento);
      localStorage.setItem('pos_current_client_doc', clientToSelect.cedula_rif);
      showToast(`Cliente "${clientToSelect.nombre}" registrado y seleccionado exitosamente.`, 'success');

      // Reset fields & close modal
      setQuickDoc('');
      setQuickName('');
      setQuickPhone('');
      setQuickAddress('');
      setQuickCreditLimit('0');
      setQuickDiscount('0');
      setQuickPrecioCosto(false);
      setShowQuickClientModal(false);
    } catch (err: any) {
      showAlert(err.message || 'Ocurrió un error al registrar el cliente en el servidor.', 'Error al Registrar', 'error');
    }
  };

  const handleConfirmCheckout = async (shouldPrint: boolean = false, customPagos?: Payment[]) => {
    // Atomic Anti-Double-Click Lock: reject any concurrent or rapid secondary click
    if (isSubmittingRef.current || isSubmittingSale) {
      console.warn('⚠️ [Seguridad POS] Intento de cobro concurrente/doble clic bloqueado.');
      return;
    }
    isSubmittingRef.current = true;
    setIsSubmittingSale(true);

    try {
      if (!customPagos && !canConfirmCheckout) {
        showAlert('Información de cobro incompleta o inválida. Verifique los montos ingresados.', 'Pago Incompleto', 'warning');
        return;
      }

      // Reference validations (Pago Móvil)
      if (!customPagos && pagoMovilVESVal > 0) {
        if (!refPagoMovil.trim() || refPagoMovil.trim().length < 4) {
          showAlert('La referencia bancaria es obligatoria y debe tener mínimo 4 caracteres para pagos por Pago Móvil.', 'Referencia Requerida', 'warning');
          return;
        }
        if (!bankPagoMovil) {
          showAlert('Debe especificar el banco emisor para Pago Móvil.', 'Banco Requerido', 'warning');
          return;
        }
      }

      // Limit credit validations
      if (!customPagos && creditUSDVal > 0) {
        const clientCredit = selectedClient?.credito_disponible || 0;
        if (creditUSDVal > clientCredit) {
          showAlert(`Crédito insuficiente. Límite disponible del cliente: $${clientCredit.toFixed(2)} USD.`, 'Crédito Insuficiente', 'warning');
          return;
        }
      }

      // Build payment array with precise USD and VES values
      const rate = tasaDia || 1;
      let pagos: Payment[] = [];

      if (customPagos && customPagos.length > 0) {
        pagos = customPagos;
      } else {
        if (cashUSDVal > 0) {
          pagos.push({ metodo: 'Efectivo$', monto: cashUSDVal, montoUSD: cashUSDVal, montoVES: cashUSDVal * rate });
        }
        if (cashVESVal > 0) {
          pagos.push({ metodo: 'EfectivoBs', monto: cashVESVal, montoUSD: cashVESVal / rate, montoVES: cashVESVal });
        }
        if (cardVESVal > 0) {
          pagos.push({ metodo: 'TarjetaBs', monto: cardVESVal, montoUSD: cardVESVal / rate, montoVES: cardVESVal });
        }
        if (cardUSDVal > 0) {
          pagos.push({ metodo: 'Tarjeta$', monto: cardUSDVal, montoUSD: cardUSDVal, montoVES: cardUSDVal * rate });
        }
        if (pagoMovilVESVal > 0) {
          pagos.push({
            metodo: 'PagoMovil',
            monto: pagoMovilVESVal,
            montoUSD: pagoMovilVESVal / rate,
            montoVES: pagoMovilVESVal,
            reference: refPagoMovil,
            bancoEmisor: bankPagoMovil
          });
        }
        if (biopagoVESVal > 0) {
          pagos.push({
            metodo: 'Biopago',
            monto: biopagoVESVal,
            montoUSD: biopagoVESVal / rate,
            montoVES: biopagoVESVal,
            reference: '',
            bancoEmisor: ''
          });
        }
        if (binanceUSDVal > 0) {
          pagos.push({ metodo: 'Binance', monto: binanceUSDVal, montoUSD: binanceUSDVal, montoVES: binanceUSDVal * rate });
        }
        if (paypalUSDVal > 0) {
          pagos.push({ metodo: 'PayPal', monto: paypalUSDVal, montoUSD: paypalUSDVal, montoVES: paypalUSDVal * rate });
        }
        if (creditUSDVal > 0) {
          pagos.push({ metodo: 'CreditoCliente', monto: creditUSDVal, montoUSD: creditUSDVal, montoVES: creditUSDVal * rate });
        }
        if (casheaUSDVal > 0) {
          pagos.push({
            metodo: 'Cashea',
            monto: casheaUSDVal,
            montoUSD: casheaUSDVal,
            montoVES: casheaUSDVal * rate,
            reference: refCashea || 'CASHEA-APROBADO',
            bancoEmisor: 'Cashea BNPL'
          });
        }
      }

      let finalVueltoUSD = 0;
      let finalVueltoVES = 0;

      if (changeUSD > 0) {
        const mixedUsdInput = parseFloat(mixedChangeUSDVal);
        if (!isNaN(mixedUsdInput) && mixedChangeUSDVal.trim() !== '') {
          // Auxiliary mixed change calculator explicitly specified a USD amount to return in bills
          finalVueltoUSD = Math.min(changeUSD, Math.max(0, mixedUsdInput));
          finalVueltoVES = parseFloat(((changeUSD - finalVueltoUSD) * tasaVuelto).toFixed(2));
        } else {
          // Default change currency logic: if Auxiliar Vuelto field is left empty, return 0 USD bills and 100% in Bolívares (VES)
          const paidInCashUSD = cashUSDVal > 0;
          const paidInCashVES = cashVESVal > 0;

          if (paidInCashUSD && !paidInCashVES) {
            finalVueltoUSD = 0;
            finalVueltoVES = parseFloat((changeUSD * tasaVuelto).toFixed(2));
          } else if (paidInCashVES && !paidInCashUSD) {
            finalVueltoUSD = 0;
            finalVueltoVES = changeVES;
          } else {
            finalVueltoUSD = 0;
            finalVueltoVES = parseFloat((changeUSD * tasaVuelto).toFixed(2));
          }
        }
      }

      let nroFiscal: string | null = null;
      let serialFiscal: string | null = null;
      let nroZ: string | null = null;
      let estatusFiscal = 'NO_APLICA';

      // If document is marked as FACTURA_FISCAL, process with fiscal service
      if (tipoDocumento === 'FACTURA_FISCAL') {
        try {
          const savedFiscalConfig = localStorage.getItem('pos_fiscal_printer_config');
          const fiscalConfig = savedFiscalConfig ? JSON.parse(savedFiscalConfig) : { estadoFiscal: 'MODO_PRUEBA' };

          if (fiscalConfig.estadoFiscal !== 'DESACTIVADA') {
            const fiscalRes = await fetch(getApiUrl('/fiscal/print-invoice'), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                saleData: {
                  client: selectedClient,
                  items: saleItems,
                  subtotal: subtotalUSD,
                  iva: ivaAmount,
                  totalUSD,
                  totalVES,
                  pagos
                },
                fiscalConfig
              })
            });

            if (fiscalRes.ok) {
              const fData = await fiscalRes.json();
              if (fData.ok) {
                nroFiscal = fData.nroFiscal || null;
                serialFiscal = fData.serialFiscal || null;
                nroZ = fData.nroZ || null;
                estatusFiscal = 'EMITIDA';
              }
            } else {
              const errData = await fiscalRes.json().catch(() => ({}));
              const proceed = await showConfirm(
                `⚠️ Error en la Máquina Fiscal SENIAT: ${errData.error || 'Fallo de conexión o impresora sin papel'}.\n\n¿Desea registrar esta venta como NOTA DE ENTREGA / CONTINGENCIA sin emisión física en la máquina fiscal?`,
                'Fallo de Impresión Fiscal',
                { confirmLabel: 'Emitir como Nota de Entrega', cancelLabel: 'Cancelar y Reintentar', isDanger: true }
              );
              if (!proceed) return;
              estatusFiscal = 'FALLO';
            }
          }
        } catch (fErr: any) {
          console.warn('Fallo de conexión con servicio fiscal:', fErr.message);
        }
      }

      const isActuallyFiscal = tipoDocumento === 'FACTURA_FISCAL' && estatusFiscal !== 'FALLO';

      const salePayload = {
        factura_nro: 'FAC-PENDIENTE', // Server will assign the real number via seq_factura
        client: selectedClient,
        items: saleItems,
        subtotal: subtotalUSD,
        descuento: discountAmountUSD,
        iva: ivaAmount,
        totalUSD,
        totalVES,
        pagos,
        vueltoUSD: finalVueltoUSD,
        vueltoVES: finalVueltoVES,
        tipo_documento: isActuallyFiscal ? 'FACTURA_FISCAL' : 'NOTA_ENTREGA',
        nro_fiscal: nroFiscal,
        serial_fiscal: serialFiscal,
        nro_z: nroZ,
        estatus_fiscal: estatusFiscal,
        base_imponible_usd: baseImponibleUSD,
        iva_usd: ivaAmount,
        exento_usd: netExemptUSD,
        igtf_usd: 0
      };

      // Await the server response to get the confirmed factura_nro
      let confirmedSale: any;
      try {
        confirmedSale = await onRegisterSale(salePayload);
      } catch (err: any) {
        // Server failed to save the sale — show error and abort
        showAlert(
          `❌ Error al guardar la venta en el servidor: ${err.message || 'Error desconocido'}. La venta NO fue registrada. Verifique la conexión con el servidor e intente de nuevo.`,
          'Error Crítico de Venta',
          'error'
        );
        return;
      }
      const finalSaleForTicket = confirmedSale ?? salePayload;

      setShowCheckoutModal(false);
      if (shouldPrint) {
        const defaultCur = companyConfig?.moneda_ticket_default || 'USD';
        setPrintedTicketData(finalSaleForTicket as any);
        setTicketCurrency(defaultCur);
        setWhatsappTicketPhone(finalSaleForTicket.client?.telefono || '');
        setShowTicketModal(true);
        setTimeout(() => {
          printTicketReceipt(finalSaleForTicket, companyConfig, currentUser, selectedSeller, defaultCur);
        }, 300);
      }

      // Clear sale state and reset client to default 'Público General'
      setSaleItems([]);
      setDiscountPct(0);
      localStorage.removeItem('pos_current_cart');
      localStorage.removeItem('pos_current_discount');
      localStorage.removeItem('pos_current_client_doc');

      const defaultCli = clients.find(c => c.cedula_rif === 'V-00000000') || clients[0];
      if (defaultCli) {
        setSelectedClient(defaultCli);
        setDiscountPct(defaultCli.porcentaje_descuento);
        setClientSearchTerm('');
      }
    } finally {
      // Cooldown timer to prevent accidental multi-key bounces
      setTimeout(() => {
        isSubmittingRef.current = false;
        setIsSubmittingSale(false);
      }, 500);
    }
  };

  const handleConfirmCasheaSale = async (data: CasheaSaleData) => {
    if (saleItems.length === 0 || !cajaAbierta || isSubmittingRef.current || isSubmittingSale) return;

    const rate = tasaDia > 0 ? tasaDia : 1;
    const pagos: Payment[] = [];

    // 1. Inicial en tienda (si aplica)
    if (data.inicialUSD > 0) {
      if (data.metodoInicial === 'Efectivo$') {
        pagos.push({ metodo: 'Efectivo$', monto: data.inicialUSD, montoUSD: data.inicialUSD, montoVES: data.inicialUSD * rate });
      } else if (data.metodoInicial === 'EfectivoBs') {
        pagos.push({ metodo: 'EfectivoBs', monto: data.inicialVES, montoUSD: data.inicialUSD, montoVES: data.inicialVES });
      } else if (data.metodoInicial === 'TarjetaBs') {
        pagos.push({ metodo: 'TarjetaBs', monto: data.inicialVES, montoUSD: data.inicialUSD, montoVES: data.inicialVES, reference: data.refInicial || '' });
      } else if (data.metodoInicial === 'Biopago') {
        pagos.push({ metodo: 'Biopago', monto: data.inicialVES, montoUSD: data.inicialUSD, montoVES: data.inicialVES, reference: data.refInicial || '', bancoEmisor: 'Biopago BDV' });
      } else if (data.metodoInicial === 'PagoMovil') {
        pagos.push({ metodo: 'PagoMovil', monto: data.inicialVES, montoUSD: data.inicialUSD, montoVES: data.inicialVES, reference: data.refInicial || '', bancoEmisor: 'Pago Móvil Inicial' });
      } else if (data.metodoInicial === 'AppCashea') {
        pagos.push({ metodo: 'Cashea', monto: data.inicialUSD, montoUSD: data.inicialUSD, montoVES: data.inicialVES, reference: `${data.codigoCashea} (Inicial App)`, bancoEmisor: 'Cashea App' });
      }
    }

    // 2. Monto Financiado por Cashea
    if (data.financiadoUSD > 0) {
      pagos.push({
        metodo: 'Cashea',
        monto: data.financiadoUSD,
        montoUSD: data.financiadoUSD,
        montoVES: data.financiadoVES,
        reference: data.codigoCashea,
        bancoEmisor: `Cashea (${data.nivelNombre})`
      });
    }

    // Si el cliente en Cashea fue ingresado, intentar asociarlo
    if (data.cedulaCliente && selectedClient?.cedula_rif === 'V-00000000') {
      const matchCli = clients.find(c => (c.cedula_rif || '').toLowerCase() === data.cedulaCliente?.toLowerCase());
      if (matchCli) {
        setSelectedClient(matchCli);
      }
    }

    await handleConfirmCheckout(false, pagos);
  };

  // Focus Trap & Enter key listener for Checkout Modal
  useEffect(() => {
    if (!showCheckoutModal) return;

    // Focus the first enabled input
    const inputs = checkoutModalRef.current?.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement>(
      'input, select, button'
    );
    if (inputs && inputs.length > 0) {
      const firstInput = Array.from(inputs).find(el => !el.disabled && el.tabIndex !== -1);
      if (firstInput) {
        setTimeout(() => firstInput.focus(), 80);
      }
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === 'Tab') {
        if (!checkoutModalRef.current) return;
        const focusable = Array.from(
          checkoutModalRef.current.querySelectorAll<HTMLElement>(
            'input:not([disabled]):not([tabindex="-1"]), select:not([disabled]):not([tabindex="-1"]), button:not([disabled]):not([tabindex="-1"])'
          )
        ).filter(el => el.offsetParent !== null && !el.hasAttribute('disabled') && el.tabIndex !== -1);

        if (focusable.length === 0) return;

        const currentIndex = focusable.indexOf(document.activeElement as HTMLElement);

        if (e.shiftKey) {
          if (currentIndex <= 0) {
            focusable[focusable.length - 1].focus();
            e.preventDefault();
          } else {
            focusable[currentIndex - 1].focus();
            e.preventDefault();
          }
        } else {
          if (currentIndex >= focusable.length - 1 || currentIndex === -1) {
            focusable[0].focus();
            e.preventDefault();
          } else {
            focusable[currentIndex + 1].focus();
            e.preventDefault();
          }
        }
      }

      if (e.key.toLowerCase() === 'l' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        resetPaymentFields();
      }

      if (e.key === 'Enter') {
        if (canConfirmCheckout && !isSubmittingRef.current && !isSubmittingSale) {
          e.preventDefault();
          e.stopPropagation();
          handleConfirmCheckout(false); // Cobrar sin imprimir
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showCheckoutModal, canConfirmCheckout, isSubmittingSale]);

  // Auto-focus "Cobrar Sin Imprimir" button when total cancelado is reached / payment is complete
  useEffect(() => {
    if (showCheckoutModal && canConfirmCheckout && !isSubmittingSale) {
      const timer = setTimeout(() => {
        if (confirmCheckoutBtnRef.current) {
          confirmCheckoutBtnRef.current.focus();
        }
      }, 60);
      return () => clearTimeout(timer);
    }
  }, [showCheckoutModal, canConfirmCheckout, isSubmittingSale]);

  const handleSaveApertura = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanUsdStr = (aperturaUsdVal || '').toString().trim().replace(/[^\d.]/g, '');
    const cleanVesStr = (aperturaVesVal || '').toString().trim().replace(/[^\d.,]/g, '').replace(/\./g, '').replace(/,/g, '.');

    if (cleanUsdStr === "" && cleanVesStr === "") {
      const confirmZero = await showConfirm(
        'No ha ingresado montos de apertura. ¿Desea iniciar la caja en cero ($0 USD / Bs 0,00 VES)?',
        'Apertura en Cero',
        { confirmLabel: 'Sí, Iniciar en Cero' }
      );
      if (!confirmZero) {
        return;
      }
    }

    const usd = Math.round(parseFloat(cleanUsdStr) || 0);
    const ves = parseFloat(cleanVesStr) || 0;
    onAbrirCaja(usd, ves);
    setShowAperturaModal(false);
  };

  const formatReportDateTime = (dVal: any): string => {
    if (!dVal) return '';
    if (typeof dVal === 'string' && /^\d{2}\/\d{2}\/\d{4},\s*\d{2}:\d{2}/.test(dVal)) {
      return dVal;
    }
    let d = new Date(dVal);
    if (isNaN(d.getTime()) && typeof dVal === 'string') {
      d = new Date(dVal.replace(' ', 'T'));
    }
    if (!isNaN(d.getTime())) {
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}, ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    }
    return String(dVal);
  };

  const handleSaveCierre = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const cleanUsdStr = (cierreRealUsd || '').toString().trim().replace(/[^\d.]/g, '');
      const cleanVesStr = (cierreRealVes || '').toString().trim().replace(/[^\d.,]/g, '').replace(/\./g, '').replace(/,/g, '.');
      const cleanEurStr = (cierreRealEur || '').toString().trim().replace(/[^\d.]/g, '');

      const realUsd = parseFloat(cleanUsdStr) || 0;
      const realVes = parseFloat(cleanVesStr) || 0;
      const realEur = parseFloat(cleanEurStr) || 0;

      let targetShiftSales = Array.isArray(shiftSales) ? shiftSales : [];
      let targetShiftAbonos = Array.isArray(abonos) ? abonos : [];
      let targetAperturaUsd = _montoAperturaUsd;
      let targetAperturaVes = _montoAperturaVes;
      let targetEntradaUsd = shiftEntradasUsd;
      let targetEntradaVes = shiftEntradasVes;
      let targetSalidaUsd = shiftSalidasUsd;
      let targetSalidaVes = shiftSalidasVes;
      let targetDevolucionUsd = shiftDevolucionesUsd;
      let targetDevolucionVes = shiftDevolucionesVes;

      let serverPuntoVes = 0;
      let serverBiopagoVes = 0;
      let serverPagoMovilVes = 0;
      let serverTransferenciaVes = 0;

      const uKey = currentUser?.id || currentUser?.usuario || 'default';
      let fetchedFechaApertura = localStorage.getItem(`pos_apertura_fecha_u_${currentUser?.id}`) ||
        localStorage.getItem(`pos_apertura_fecha_${currentUser?.id}`) ||
        localStorage.getItem(`pos_apertura_fecha_${uKey}`) ||
        localStorage.getItem(`pos_apertura_fecha_${currentUser?.usuario}`) ||
        localStorage.getItem('pos_apertura_fecha') || '';
      // Fetch fresh unified caja estado from server before generating final cierre card
      try {
        const termName = localStorage.getItem('pos_terminal_name') || 'CAJA_01';
        const res = await fetch(getApiUrl(`/cajas/estado?terminal=${encodeURIComponent(termName)}&usuarioId=${currentUser?.id || ''}&usuarioNombre=${encodeURIComponent(currentUser?.nombre || '')}`));
        if (res.ok) {
          const cajaData = await res.json();
          if (cajaData && cajaData.abierta) {
            if (cajaData.fechaApertura) {
              fetchedFechaApertura = cajaData.fechaApertura;
              const formattedApertura = formatReportDateTime(cajaData.fechaApertura);
              localStorage.setItem('pos_apertura_fecha', formattedApertura);
              if (currentUser?.id) {
                localStorage.setItem(`pos_apertura_fecha_u_${currentUser.id}`, formattedApertura);
                localStorage.setItem(`pos_apertura_fecha_${currentUser.id}`, formattedApertura);
              }
            }
            if (Array.isArray(cajaData.shiftSales)) targetShiftSales = cajaData.shiftSales;
            if (Array.isArray(cajaData.shiftAbonosList)) targetShiftAbonos = cajaData.shiftAbonosList;
            if (typeof cajaData.aperturaUsd === 'number') targetAperturaUsd = cajaData.aperturaUsd;
            if (typeof cajaData.aperturaVes === 'number') targetAperturaVes = cajaData.aperturaVes;
            if (typeof cajaData.shiftEntradasUsd === 'number') targetEntradaUsd = cajaData.shiftEntradasUsd;
            if (typeof cajaData.shiftEntradasVes === 'number') targetEntradaVes = cajaData.shiftEntradasVes;
            if (typeof cajaData.shiftSalidasUsd === 'number') targetSalidaUsd = cajaData.shiftSalidasUsd;
            if (typeof cajaData.shiftSalidasVes === 'number') targetSalidaVes = cajaData.shiftSalidasVes;
            if (typeof cajaData.shiftDevolucionesUsd === 'number') targetDevolucionUsd = cajaData.shiftDevolucionesUsd;
            if (typeof cajaData.shiftDevolucionesVes === 'number') targetDevolucionVes = cajaData.shiftDevolucionesVes;
            if (typeof cajaData.shiftPuntoVesMovs === 'number') serverPuntoVes = cajaData.shiftPuntoVesMovs;
            if (typeof cajaData.shiftBiopagoVesMovs === 'number') serverBiopagoVes = cajaData.shiftBiopagoVesMovs;
            if (typeof cajaData.shiftPagoMovilVesMovs === 'number') serverPagoMovilVes = cajaData.shiftPagoMovilVesMovs;
            if (typeof cajaData.shiftTransferenciaVesMovs === 'number') serverTransferenciaVes = cajaData.shiftTransferenciaVesMovs;
          }
        }
      } catch (err) {
        console.warn('⚠️ No se pudo refrescar el estado de caja desde el servidor antes del cierre, utilizando cache local:', err);
      }

      let shiftDivisaOps: any[] = [];
      try {
        const resOps = await fetch(getApiUrl('/cajas/divisas-operaciones'));
        if (resOps.ok) {
          const opsData = await resOps.json();
          if (Array.isArray(opsData)) {
            const aperturaMs = fetchedFechaApertura ? new Date(fetchedFechaApertura).getTime() : 0;
            const termName = localStorage.getItem('pos_terminal_name') || 'CAJA_01';

            shiftDivisaOps = opsData.filter((op: any) => {
              const opTime = op.timestamp || (op.fecha ? new Date(op.fecha).getTime() : 0);
              // Exclude operations prior to current session opening
              if (aperturaMs > 0 && opTime > 0 && opTime < (aperturaMs - 60000)) {
                return false;
              }
              if (op.terminal && op.terminal !== termName) {
                return false;
              }
              if (op.usuario_id && currentUser?.id && Number(op.usuario_id) !== Number(currentUser.id)) {
                return false;
              }
              return true;
            });
          }
        }
      } catch (e) {
        console.warn('⚠️ Error al consultar divisas-operaciones para el cierre:', e);
      }

      const avanceBiopagoVes = Math.max(serverBiopagoVes, shiftDivisaOps.reduce((acc, op) => {
        const isVentaEfectivo = op.tipo_operacion === 'VENTA_EFECTIVO' || String(op.descripcion || '').includes('[VENTA EFECTIVO]');
        const isBiopago = op.metodo_cobro === 'BIOPAGO' || op.metodo_pago === 'BIOPAGO' || String(op.descripcion || '').includes('BIOPAGO');
        if (isVentaEfectivo && isBiopago) {
          return acc + (op.monto_digital_cobrado_ves || op.monto_ves || op.ves || 0);
        }
        return acc;
      }, 0));

      const avancePuntoVes = Math.max(serverPuntoVes, shiftDivisaOps.reduce((acc, op) => {
        const isVentaEfectivo = op.tipo_operacion === 'VENTA_EFECTIVO' || String(op.descripcion || '').includes('[VENTA EFECTIVO]');
        const isPunto = op.metodo_cobro === 'PUNTO' || op.metodo_pago === 'PUNTO' || String(op.descripcion || '').includes('PUNTO');
        if (isVentaEfectivo && isPunto) {
          return acc + (op.monto_digital_cobrado_ves || op.monto_ves || op.ves || 0);
        }
        return acc;
      }, 0));

      const avancePagoMovilVes = Math.max(serverPagoMovilVes, shiftDivisaOps.reduce((acc, op) => {
        const isVentaEfectivo = op.tipo_operacion === 'VENTA_EFECTIVO' || String(op.descripcion || '').includes('[VENTA EFECTIVO]');
        const isPagoMovil = op.metodo_cobro === 'PAGO_MOVIL' || op.metodo_pago === 'PAGO_MOVIL' || String(op.descripcion || '').includes('PAGO MÓVIL') || String(op.descripcion || '').includes('PAGO_MOVIL');
        if (isVentaEfectivo && isPagoMovil) {
          return acc + (op.monto_digital_cobrado_ves || op.monto_ves || op.ves || 0);
        }
        return acc;
      }, 0));

      const avanceTransferenciaVes = Math.max(serverTransferenciaVes, shiftDivisaOps.reduce((acc, op) => {
        const isVentaEfectivo = op.tipo_operacion === 'VENTA_EFECTIVO' || String(op.descripcion || '').includes('[VENTA EFECTIVO]');
        const isTransferencia = op.metodo_cobro === 'TRANSFERENCIA' || op.metodo_pago === 'TRANSFERENCIA' || String(op.descripcion || '').includes('TRANSFERENCIA');
        if (isVentaEfectivo && isTransferencia) {
          return acc + (op.monto_digital_cobrado_ves || op.monto_ves || op.ves || 0);
        }
        return acc;
      }, 0));

      const avanceComisionTotalVes = shiftDivisaOps.reduce((acc, op) => {
        if (op.tipo_operacion === 'VENTA_EFECTIVO') {
          return acc + (op.comision_monto_ves || 0);
        }
        return acc;
      }, 0);

      const avanceComisionTotalUsd = shiftDivisaOps.reduce((acc, op) => {
        if (op.tipo_operacion === 'VENTA_EFECTIVO') {
          return acc + (op.comision_monto_usd || 0);
        }
        return acc;
      }, 0);

      const cambioDivisasUsd = shiftDivisaOps.reduce((acc, op) => {
        if (op.tipo_operacion === 'COMPRA_DIVISA' && (op.currency === 'USD' || !op.currency)) {
          return acc + (Number(op.monto_divisa) || 0);
        }
        return acc;
      }, 0);

      const cambioDivisasEur = shiftDivisaOps.reduce((acc, op) => {
        if (op.tipo_operacion === 'COMPRA_DIVISA' && op.currency === 'EUR') {
          return acc + (Number(op.monto_divisa) || 0);
        }
        return acc;
      }, 0);

      const cambioDivisasVesSalida = shiftDivisaOps.reduce((acc, op) => {
        if (op.tipo_operacion === 'COMPRA_DIVISA') {
          return acc + (Number(op.monto_ves_entregado) || 0);
        }
        return acc;
      }, 0);

      const cambioDivisasCount = shiftDivisaOps.filter(op => op.tipo_operacion === 'COMPRA_DIVISA').length;

      // Helper payment conversion functions
      const getPayUsd = (p: Payment) => {
        if (!p) return 0;
        if (typeof p.montoUSD === 'number' && !isNaN(p.montoUSD) && p.montoUSD > 0) return p.montoUSD;
        if (p.metodo === 'Efectivo$' || p.metodo === 'Tarjeta$' || p.metodo === 'Binance' || p.metodo === 'PayPal' || p.metodo === 'CreditoCliente') {
          return typeof p.monto === 'number' && !isNaN(p.monto) ? p.monto : 0;
        }
        const ves = typeof p.montoVES === 'number' && !isNaN(p.montoVES) && p.montoVES > 0
          ? p.montoVES
          : (typeof (p as any).montoBs === 'number' && !isNaN((p as any).montoBs) && (p as any).montoBs > 0
            ? (p as any).montoBs
            : (typeof (p as any).monto_entregado_ves === 'number' && !isNaN((p as any).monto_entregado_ves) && (p as any).monto_entregado_ves > 0
              ? (p as any).monto_entregado_ves
              : (typeof p.monto === 'number' && !isNaN(p.monto) ? p.monto : 0)));
        return (tasaDia && tasaDia > 0) ? (ves / tasaDia) : (p.monto || 0);
      };

      const getPayVes = (p: Payment) => {
        if (!p) return 0;
        if (typeof p.montoVES === 'number' && !isNaN(p.montoVES) && p.montoVES > 0) return p.montoVES;
        if (typeof (p as any).montoBs === 'number' && !isNaN((p as any).montoBs) && (p as any).montoBs > 0) return (p as any).montoBs;
        if (typeof (p as any).monto_entregado_ves === 'number' && !isNaN((p as any).monto_entregado_ves) && (p as any).monto_entregado_ves > 0) return (p as any).monto_entregado_ves;

        const isBs = ['efectivobs', 'tarjetabs', 'pagomovil', 'biopago'].includes(String(p.metodo || '').toLowerCase());
        if (isBs) {
          if (typeof p.monto === 'number' && !isNaN(p.monto)) {
            if (p.montoUSD && Math.abs(p.monto - p.montoUSD) < 0.001) {
              return p.monto * (tasaDia || 1);
            }
            return p.monto > 50 ? p.monto : p.monto * (tasaDia || 1);
          }
        }

        if (typeof p.montoUSD === 'number' && !isNaN(p.montoUSD) && p.montoUSD > 0) {
          return p.montoUSD * (tasaDia || 1);
        }
        return (typeof p.monto === 'number' && !isNaN(p.monto) ? p.monto : 0) * (tasaDia || 1);
      };

      // Detailed metrics calculation
      const aperturaUsd = targetAperturaUsd;
      const aperturaVes = targetAperturaVes;
      const ventasEfectivoUsd = targetShiftSales.reduce((acc, sale) => {
        if (sale.factura_nro?.startsWith('DEV-')) return acc;
        const cashPay = (sale.pagos || []).find(p => p.metodo === 'Efectivo$');
        return acc + (cashPay ? getPayUsd(cashPay) : 0);
      }, 0);
      const ventasEfectivoVes = targetShiftSales.reduce((acc, sale) => {
        if (sale.factura_nro?.startsWith('DEV-')) return acc;
        const cashPay = (sale.pagos || []).find(p => p.metodo === 'EfectivoBs');
        return acc + (cashPay ? getPayVes(cashPay) : 0);
      }, 0);
      // Detailed abonos metrics calculation for active shift
      const abonosEfectivoUsd = targetShiftAbonos.reduce((acc, a) => {
        const m = String(a.metodo_pago || '');
        if (m === 'Efectivo$' || m === 'USD') return acc + (a.monto || 0);
        return acc;
      }, 0);
      const abonosEfectivoBsVes = targetShiftAbonos.reduce((acc, a) => {
        const m = String(a.metodo_pago || '');
        if (m === 'EfectivoBs' || m === 'VES' || m === 'Bolivares') return acc + (a.monto_ves || (a.monto || 0) * tasaDia);
        return acc;
      }, 0);
      const abonosEfectivoBsUsd = targetShiftAbonos.reduce((acc, a) => {
        const m = String(a.metodo_pago || '');
        if (m === 'EfectivoBs' || m === 'VES' || m === 'Bolivares') return acc + (a.monto || 0);
        return acc;
      }, 0);
      const abonosBiopagoVes = targetShiftAbonos.reduce((acc, a) => {
        const m = String(a.metodo_pago || '');
        if (m === 'Biopago') return acc + (a.monto_ves || (a.monto || 0) * tasaDia);
        return acc;
      }, 0);
      const abonosBiopagoUsd = targetShiftAbonos.reduce((acc, a) => {
        const m = String(a.metodo_pago || '');
        if (m === 'Biopago') return acc + (a.monto || 0);
        return acc;
      }, 0);
      const abonosPagoMovilVes = targetShiftAbonos.reduce((acc, a) => {
        const m = String(a.metodo_pago || '');
        if (m === 'PagoMovil') return acc + (a.monto_ves || (a.monto || 0) * tasaDia);
        return acc;
      }, 0);
      const abonosPagoMovilUsd = targetShiftAbonos.reduce((acc, a) => {
        const m = String(a.metodo_pago || '');
        if (m === 'PagoMovil') return acc + (a.monto || 0);
        return acc;
      }, 0);
      const abonosPuntoVes = targetShiftAbonos.reduce((acc, a) => {
        const m = String(a.metodo_pago || '');
        if (m === 'TarjetaBs' || m === 'Punto') return acc + (a.monto_ves || (a.monto || 0) * tasaDia);
        return acc;
      }, 0);
      const abonosPuntoUsd = targetShiftAbonos.reduce((acc, a) => {
        const m = String(a.metodo_pago || '');
        if (m === 'TarjetaBs' || m === 'Punto') return acc + (a.monto || 0);
        return acc;
      }, 0);
      const abonosTarjetaUsd = targetShiftAbonos.reduce((acc, a) => {
        const m = String(a.metodo_pago || '');
        if (m === 'Tarjeta$') return acc + (a.monto || 0);
        return acc;
      }, 0);
      const abonosZelleUsd = targetShiftAbonos.reduce((acc, a) => {
        const m = String(a.metodo_pago || '');
        if (m === 'Zelle') return acc + (a.monto || 0);
        return acc;
      }, 0);
      const abonosBinanceUsd = targetShiftAbonos.reduce((acc, a) => {
        const m = String(a.metodo_pago || '');
        if (m === 'Binance') return acc + (a.monto || 0);
        return acc;
      }, 0);
      const abonosPayPalUsd = targetShiftAbonos.reduce((acc, a) => {
        const m = String(a.metodo_pago || '');
        if (m === 'PayPal') return acc + (a.monto || 0);
        return acc;
      }, 0);
      const abonoClientesUsd = abonosEfectivoUsd + abonosEfectivoBsUsd + abonosBiopagoUsd + abonosPagoMovilUsd + abonosPuntoUsd + abonosTarjetaUsd + abonosZelleUsd + abonosBinanceUsd + abonosPayPalUsd;

      const entradaEfectivoUsd = targetEntradaUsd;
      const entradaEfectivoVes = targetEntradaVes;
      const salidaEfectivoUsd = targetSalidaUsd;
      const salidaEfectivoVes = targetSalidaVes;
      const devolucionEfectivoUsd = targetDevolucionUsd;
      const devolucionEfectivoVes = targetDevolucionVes;
      const vueltosEntregadosUsd = targetShiftSales.reduce((acc, sale) => {
        if (sale.factura_nro?.startsWith('DEV-')) return acc;
        if (typeof sale.vueltoUSD === 'number' && sale.vueltoUSD > 0) return acc + sale.vueltoUSD;
        if (typeof (sale as any).vuelto_usd === 'number' && (sale as any).vuelto_usd > 0) return acc + (sale as any).vuelto_usd;
        return acc;
      }, 0);

      const vueltosEntregadosVes = targetShiftSales.reduce((acc, sale) => {
        if (sale.factura_nro?.startsWith('DEV-')) return acc;
        if (typeof sale.vueltoVES === 'number' && sale.vueltoVES > 0) return acc + sale.vueltoVES;
        if (typeof (sale as any).vuelto_ves === 'number' && (sale as any).vuelto_ves > 0) return acc + (sale as any).vuelto_ves;

        const cashPayUsd = (sale.pagos || []).find((p: any) => p.metodo === 'Efectivo$');
        const cashPayVes = (sale.pagos || []).find((p: any) => p.metodo === 'EfectivoBs');
        const cashUsdMonto = cashPayUsd ? (cashPayUsd.montoUSD || cashPayUsd.monto || 0) : 0;
        const cashVesMonto = cashPayVes ? (cashPayVes.montoVES || cashPayVes.montoBs || (cashPayVes.monto && cashPayVes.monto > 100 ? cashPayVes.monto : 0)) : 0;

        if (cashUsdMonto > sale.totalUSD) {
          const diffUsd = cashUsdMonto - sale.totalUSD;
          return acc + parseFloat((diffUsd * tasaDia).toFixed(2));
        } else if (cashVesMonto > (sale.totalVES || sale.totalUSD * tasaDia)) {
          const diffVes = cashVesMonto - (sale.totalVES || sale.totalUSD * tasaDia);
          return acc + parseFloat(diffVes.toFixed(2));
        }
        return acc;
      }, 0);

      const cambioDivisasTotalUsdEquiv = cambioDivisasUsd + (tasaDia > 0 ? (cambioDivisasVesSalida - (cambioDivisasUsd * tasaDia)) / tasaDia : cambioDivisasEur);
      const rawExpectedUsd = aperturaUsd + ventasEfectivoUsd + abonosEfectivoUsd + entradaEfectivoUsd + cambioDivisasTotalUsdEquiv - salidaEfectivoUsd - devolucionEfectivoUsd - vueltosEntregadosUsd;
      const dineroEnCajaExpected = Math.max(0, parseFloat(rawExpectedUsd.toFixed(2)));

      const rawExpectedVes = aperturaVes + ventasEfectivoVes + abonosEfectivoBsVes + entradaEfectivoVes - salidaEfectivoVes - devolucionEfectivoVes - vueltosEntregadosVes;
      const expectedVes = Math.max(0, parseFloat(rawExpectedVes.toFixed(2)));

      const ventasTotalesUsd = targetShiftSales.reduce((acc, sale) => {
        if (sale.factura_nro?.startsWith('DEV-')) return acc;
        return acc + (sale.totalUSD || 0);
      }, 0);
      const descuentosUsd = targetShiftSales.reduce((acc, sale) => {
        if (sale.factura_nro?.startsWith('DEV-')) return acc;
        return acc + (sale.descuento || 0);
      }, 0);
      const ventaBrutaUsd = ventasTotalesUsd + descuentosUsd;

      const pagosEfectivoUsd = targetShiftSales.reduce((acc, sale) => {
        if (sale.factura_nro?.startsWith('DEV-')) return acc;
        return acc + (sale.pagos || []).reduce((a, p) => p.metodo === 'Efectivo$' ? a + getPayUsd(p) : a, 0);
      }, 0);

      const pagosEfectivoBsUsd = targetShiftSales.reduce((acc, sale) => {
        if (sale.factura_nro?.startsWith('DEV-')) return acc;
        return acc + (sale.pagos || []).reduce((a, p) => p.metodo === 'EfectivoBs' ? a + getPayUsd(p) : a, 0);
      }, 0);

      const pagosEfectivoBsVes = targetShiftSales.reduce((acc, sale) => {
        if (sale.factura_nro?.startsWith('DEV-')) return acc;
        return acc + (sale.pagos || []).reduce((a, p) => p.metodo === 'EfectivoBs' ? a + getPayVes(p) : a, 0);
      }, 0) + abonosEfectivoBsVes;

      const pagosBiopagoUsd = targetShiftSales.reduce((acc, sale) => {
        if (sale.factura_nro?.startsWith('DEV-')) return acc;
        return acc + (sale.pagos || []).reduce((a, p) => p.metodo === 'Biopago' ? a + getPayUsd(p) : a, 0);
      }, 0);

      const pagosBiopagoVes = targetShiftSales.reduce((acc, sale) => {
        if (sale.factura_nro?.startsWith('DEV-')) return acc;
        return acc + (sale.pagos || []).reduce((a, p) => p.metodo === 'Biopago' ? a + getPayVes(p) : a, 0);
      }, 0) + abonosBiopagoVes + avanceBiopagoVes;

      const pagosPagoMovilUsd = targetShiftSales.reduce((acc, sale) => {
        if (sale.factura_nro?.startsWith('DEV-')) return acc;
        return acc + (sale.pagos || []).reduce((a, p) => p.metodo === 'PagoMovil' ? a + getPayUsd(p) : a, 0);
      }, 0);

      const pagosPagoMovilVes = targetShiftSales.reduce((acc, sale) => {
        if (sale.factura_nro?.startsWith('DEV-')) return acc;
        return acc + (sale.pagos || []).reduce((a, p) => p.metodo === 'PagoMovil' ? a + getPayVes(p) : a, 0);
      }, 0) + abonosPagoMovilVes + avancePagoMovilVes;

      const pagosTransferenciaUsd = 0;
      const pagosTransferenciaVes = avanceTransferenciaVes;

      const pagosPuntoUsd = targetShiftSales.reduce((acc, sale) => {
        if (sale.factura_nro?.startsWith('DEV-')) return acc;
        return acc + (sale.pagos || []).reduce((a, p) => p.metodo === 'TarjetaBs' ? a + getPayUsd(p) : a, 0);
      }, 0);

      const pagosPuntoVes = targetShiftSales.reduce((acc, sale) => {
        if (sale.factura_nro?.startsWith('DEV-')) return acc;
        return acc + (sale.pagos || []).reduce((a, p) => p.metodo === 'TarjetaBs' ? a + getPayVes(p) : a, 0);
      }, 0) + abonosPuntoVes + avancePuntoVes;

      const pagosTarjetaUsd = targetShiftSales.reduce((acc, sale) => {
        if (sale.factura_nro?.startsWith('DEV-')) return acc;
        return acc + (sale.pagos || []).reduce((a, p) => p.metodo === 'Tarjeta$' ? a + getPayUsd(p) : a, 0);
      }, 0) + abonosTarjetaUsd;

      const pagosCreditoUsd = targetShiftSales.reduce((acc, sale) => {
        if (sale.factura_nro?.startsWith('DEV-')) return acc;
        return acc + (sale.pagos || []).reduce((a, p) => p.metodo === 'CreditoCliente' ? a + getPayUsd(p) : a, 0);
      }, 0);

      const pagosCasheaUsd = targetShiftSales.reduce((acc, sale) => {
        if (sale.factura_nro?.startsWith('DEV-')) return acc;
        return acc + (sale.pagos || []).reduce((a, p) => p.metodo === 'Cashea' ? a + getPayUsd(p) : a, 0);
      }, 0);
      const pagosPuntosUsd = pagosBiopagoUsd;

      const totalDevolucionesUsd = targetShiftSales.reduce((acc, sale) => {
        if (sale.factura_nro?.startsWith('DEV-')) {
          const val = typeof sale.totalUSD === 'number' && !isNaN(sale.totalUSD) ? Math.abs(sale.totalUSD) : 0;
          return acc + val;
        }
        return acc;
      }, 0);

      const devolucionVentasUsd = targetShiftSales.reduce((acc, sale) => {
        if (sale.factura_nro?.startsWith('DEV-')) {
          const isUsdDev = (sale.pagos || []).some(p => {
            const m = String(p.metodo || '');
            return m === 'Efectivo$' || m.endsWith('$') || m === 'Binance' || m === 'PayPal' || m === 'Zelle';
          });
          const isVesDev = (sale.pagos || []).some(p => {
            const m = String(p.metodo || '');
            return m === 'EfectivoBs' || m.endsWith('Bs') || m === 'PagoMovil' || m === 'Biopago';
          });

          if (isUsdDev) {
            const val = typeof sale.totalUSD === 'number' && !isNaN(sale.totalUSD) ? Math.abs(sale.totalUSD) : 0;
            return acc + val;
          } else if (!isVesDev) {
            const val = (sale.totalUSD && (!sale.totalVES || sale.totalVES === 0)) ? Math.abs(sale.totalUSD) : 0;
            return acc + val;
          }
        }
        return acc;
      }, 0);

      const devolucionVentasVes = targetShiftSales.reduce((acc, sale) => {
        if (sale.factura_nro?.startsWith('DEV-')) {
          const isVesDev = (sale.pagos || []).some(p => {
            const m = String(p.metodo || '');
            return m === 'EfectivoBs' || m.endsWith('Bs') || m === 'PagoMovil' || m === 'Biopago';
          });
          const isUsdDev = (sale.pagos || []).some(p => {
            const m = String(p.metodo || '');
            return m === 'Efectivo$' || m.endsWith('$') || m === 'Binance' || m === 'PayPal' || m === 'Zelle';
          });

          if (isVesDev) {
            const val = typeof sale.totalVES === 'number' && !isNaN(sale.totalVES) ? Math.abs(sale.totalVES) : 0;
            return acc + val;
          } else if (!isUsdDev && typeof sale.totalVES === 'number' && sale.totalVES > 0) {
            const val = Math.abs(sale.totalVES);
            return acc + val;
          }
        }
        return acc;
      }, 0);

      const rawVentaTotal = ventasTotalesUsd - totalDevolucionesUsd;
      const ventaTotalUsd = isNaN(rawVentaTotal) ? 0 : parseFloat(rawVentaTotal.toFixed(2));

      const getItemUnitCost = (item: any) => {
        if (!item) return 0;
        let cost = 0;
        if (typeof item.product?.precio_costo_usd === 'number' && item.product.precio_costo_usd > 0) {
          cost = item.product.precio_costo_usd;
        } else if (typeof item.precio_costo_usd === 'number' && item.precio_costo_usd > 0) {
          cost = item.precio_costo_usd;
        } else if (typeof item.costo_usd === 'number' && item.costo_usd > 0) {
          cost = item.costo_usd;
        }

        if (!cost) {
          const code = item.product?.barcode || item.barcode || item.productCode || item.code;
          if (code) {
            const match = products.find(p => p.barcode === code);
            if (match && typeof match.precio_costo_usd === 'number' && match.precio_costo_usd > 0) {
              cost = match.precio_costo_usd;
            }
          }
        }
        return isNaN(cost) ? 0 : cost;
      };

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

      const subtotalNetoUsd = targetShiftSales.reduce((acc, sale) => {
        return acc + calculateSaleNetWithoutIVA(sale);
      }, 0);

      const costoTotalUsd = targetShiftSales.reduce((acc, sale) => {
        const isDev = sale.factura_nro?.startsWith('DEV-');
        const mult = isDev ? -1 : 1;
        return acc + (sale.items || []).reduce((itemAcc, item) => {
          const qty = typeof item.qty === 'number' && !isNaN(item.qty) ? item.qty : (parseFloat(String(item.qty)) || 0);
          return itemAcc + (getItemUnitCost(item) * qty * mult);
        }, 0);
      }, 0);

      const utilidadUsd = subtotalNetoUsd - costoTotalUsd;

      const pagosBinanceUsd = targetShiftSales.reduce((acc, sale) => {
        if (sale.factura_nro?.startsWith('DEV-')) return acc;
        return acc + (sale.pagos || []).reduce((a, p) => p.metodo === 'Binance' ? a + getPayUsd(p) : a, 0);
      }, 0);

      const pagosPayPalUsd = targetShiftSales.reduce((acc, sale) => {
        if (sale.factura_nro?.startsWith('DEV-')) return acc;
        return acc + (sale.pagos || []).reduce((a, p) => p.metodo === 'PayPal' ? a + getPayUsd(p) : a, 0);
      }, 0);

      const nowClose = new Date();
      const closeDateTimeFormatted = formatReportDateTime(nowClose);
      const openDateTimeFormatted = formatReportDateTime(
        fetchedFechaApertura ||
        (currentUser?.id ? localStorage.getItem(`pos_apertura_fecha_u_${currentUser.id}`) : null) ||
        (currentUser?.id ? localStorage.getItem(`pos_apertura_fecha_${currentUser.id}`) : null) ||
        localStorage.getItem(`pos_apertura_fecha_${uKey}`) ||
        localStorage.getItem('pos_apertura_fecha') ||
        nowClose
      );

      const localCierreResult: CierreCaja = {
        id: Date.now(),
        fecha: closeDateTimeFormatted,
        fechaCierre: closeDateTimeFormatted,
        fechaApertura: openDateTimeFormatted,
        usuario: currentUser?.nombre || 'SISTEMA',
        aperturaUsd,
        aperturaVes,
        realUsd,
        realVes,
        expectedVes,
        costoTotalUsd,
        utilidadUsd,
        totalTickets: targetShiftSales.filter(s => !s.factura_nro?.startsWith('DEV-')).length,
        ventasEfectivoUsd,
        ventasEfectivoVes,
        abonoClientesUsd,
        abonosEfectivoUsd,
        abonosEfectivoBsVes,
        abonosEfectivoBsUsd,
        abonosBiopagoVes,
        abonosBiopagoUsd,
        abonosPagoMovilVes,
        abonosPagoMovilUsd,
        abonosPuntoVes,
        abonosPuntoUsd,
        abonosZelleUsd,
        abonosBinanceUsd,
        abonosPayPalUsd,
        entradaEfectivoUsd,
        entradaEfectivoVes,
        salidaEfectivoUsd,
        salidaEfectivoVes,
        devolucionEfectivoUsd,
        devolucionEfectivoVes,
        vueltosEntregadosUsd,
        vueltosEntregadosVes,
        dineroEnCajaExpected,
        ventasTotalesUsd,
        descuentosUsd,
        ventaBrutaUsd,
        pagosEfectivoUsd,
        pagosEfectivoBsUsd,
        pagosEfectivoBsVes,
        pagosBiopagoUsd,
        pagosBiopagoVes,
        pagosPuntoUsd,
        pagosPuntoVes,
        pagosPagoMovilUsd,
        pagosPagoMovilVes,
        pagosTransferenciaUsd,
        pagosTransferenciaVes,
        pagosBinanceUsd,
        pagosPayPalUsd,
        pagosTarjetaUsd,
        pagosCreditoUsd,
        pagosCasheaUsd,
        pagosPuntosUsd,
        devolucionVentasUsd,
        devolucionVentasVes,
        ventaTotalUsd,
        subtotalNetoUsd,
        cambioDivisasCount,
        cambioDivisasUsd,
        cambioDivisasEur,
        cambioDivisasVesSalida,
        realEur,
        diffEur: realEur - cambioDivisasEur,
        diffVes: realVes - expectedVes,
        diffUsd: realUsd - dineroEnCajaExpected,
        ventaEfectivoComisionVes: avanceComisionTotalVes,
        ventaEfectivoComisionUsd: avanceComisionTotalUsd
      };

      setCierreResult(localCierreResult);
    } catch (err: any) {
      console.error('Error al generar arqueo y cierre:', err);
      showAlert(`Error al procesar el cierre: ${err?.message || err}`, 'Error de Cierre', 'error');
    }
  };

  const handleConfirmCierre = async () => {
    if (!cierreResult) return;

    // Sincronización exprés automática antes de cerrar caja si existen ventas en contingencia
    if (onEnsureOfflineSynced) {
      setIsSendingWa(true);
      let syncCheck = await onEnsureOfflineSynced();
      const totalPending = (syncCheck.remainingLocal || 0) + (syncCheck.remainingServer || 0);
      if (totalPending > 0 || !syncCheck.dbConnected) {
        setIsSendingWa(false);
        const retryNow = await showConfirm(
          `La base de datos está terminando de reconectar${totalPending > 0 ? ` (${totalPending} venta(s) en respaldo local)` : ''}.\n\n` +
          `• Pulse "Reintentar Conexión" para recuperar la BD automáticamente ahora.\n` +
          `• Pulse "Cerrar Igual" para continuar (las ventas y el cierre se sincronizarán solos al reconectar).`,
          'Sincronización de Respaldo Activa',
          { confirmLabel: 'Reintentar Conexión', cancelLabel: 'Cerrar Igual' }
        );
        if (retryNow) {
          setIsSendingWa(true);
          syncCheck = await onEnsureOfflineSynced();
          setIsSendingWa(false);
          const stillPending = (syncCheck.remainingLocal || 0) + (syncCheck.remainingServer || 0);
          if (stillPending > 0 || !syncCheck.dbConnected) {
            return;
          }
        }
      }
    }

    setIsClosingCaja(true);
    setShowAperturaModal(false);
    setIsSendingWa(true);


    const realUsd = parseFloat(cierreRealUsd) || 0;
    const realVes = parseFloat(cierreRealVes) || 0;
    const diffUsd = realUsd - cierreResult.dineroEnCajaExpected;
    const diffVes = realVes - cierreResult.expectedVes;

    const defaultFullTemplate = `📊 *REPORTE DE ARQUEO Y CIERRE DE CAJA*\n\n` +
      `🗓️ *Apertura:* {fechaApertura}\n` +
      `🔒 *Cierre:* {fechaCierre}\n` +
      `👤 *Cajero:* {usuario}\n` +
      `🖥️ *Terminal:* {terminal}\n` +
      `🧾 *Tickets Emitidos:* {totalTickets}\n\n` +
      `💵 *EFECTIVO ESPERADO EN GAVETA:*\n` +
      `• Dólares (USD): $ {dineroEnCajaExpected}\n` +
      `• Bolívares (VES): Bs {expectedVes}\n\n` +
      `📥 *EFECTIVO FÍSICO RECIBIDO:*\n` +
      `• Dólares (USD): $ {realUsd}\n` +
      `• Bolívares (VES): Bs {realVes}\n\n` +
      `⚖️ *DIFERENCIA (BALANCE):*\n` +
      `• Dólares (USD): {diffUsd}\n` +
      `• Bolívares (VES): {diffVes}\n\n` +
      `💳 *INGRESOS POR MEDIOS DE PAGO:*\n` +
      `{desglosePagos}\n\n` +
      `🛍️ *VENTAS TOTALES DEL TURNO:* $ {ventaTotalUsd} USD\n` +
      `📉 *DESCUENTOS APLICADOS:* $ {descuentosUsd} USD\n` +
      `💰 *UTILIDAD NETA DEL TURNO:* $ {utilidadNetaUsd} USD\n\n` +
      `*WinterPosAL Cloud System*`;

    let template = waCierreStatus.messageTemplate || defaultFullTemplate;
    if (template.includes('EFECTIVO ESPERADO EN GAVETA') && !template.includes('{desglosePagos}') && !template.includes('{totalTickets}')) {
      template = defaultFullTemplate;
    }
    if (template.includes('{fecha}') && !template.includes('{fechaApertura}')) {
      template = template.replace(/(?:🗓️|📅)?\s*\*Fecha:\*\s*\{fecha\}/g, '🗓️ *Apertura:* {fechaApertura}\n🔒 *Cierre:* {fechaCierre}');
    }

    const totalTicketsCount = cierreResult.totalTickets != null ? cierreResult.totalTickets : (Array.isArray(shiftSales) ? shiftSales.filter(s => !s.factura_nro?.startsWith('DEV-')).length : 0);
    const desglosePagosFormatted = generateMetodosPagoDesglose(cierreResult, tasaDia);
    const utilidadNetaVal = cierreResult.utilidadUsd != null ? cierreResult.utilidadUsd : (cierreResult.ventaTotalUsd - (cierreResult.costoTotalUsd || 0));
    const utilidadNetaUsdStr = utilidadNetaVal.toFixed(2);
    const utilidadNetaVesStr = (utilidadNetaVal * (tasaDia || 1)).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    const userKey = currentUser?.id || currentUser?.usuario || 'default';
    const savedApertura = (currentUser?.id ? localStorage.getItem(`pos_apertura_fecha_u_${currentUser.id}`) : null) ||
      (currentUser?.id ? localStorage.getItem(`pos_apertura_fecha_${currentUser.id}`) : null) ||
      localStorage.getItem(`pos_apertura_fecha_${userKey}`) ||
      localStorage.getItem('pos_apertura_fecha') || '';
    const fApertura = formatReportDateTime(cierreResult.fechaApertura || savedApertura || cierreResult.fecha || '');
    const fCierre = formatReportDateTime(cierreResult.fechaCierre || cierreResult.fecha || new Date());

    const summaryText = template
      .replace(/{fechaApertura}/g, fApertura)
      .replace(/{fechaCierre}/g, fCierre)
      .replace(/{fecha}/g, fCierre)
      .replace(/{usuario}/g, cierreResult.usuario.toUpperCase())
      .replace(/{terminal}/g, localStorage.getItem('pos_terminal_name') || 'CAJA_01')
      .replace(/{totalTickets}/g, String(totalTicketsCount))
      .replace(/{cantTickets}/g, String(totalTicketsCount))
      .replace(/{dineroEnCajaExpected}/g, cierreResult.dineroEnCajaExpected.toFixed(2))
      .replace(/{expectedVes}/g, cierreResult.expectedVes.toFixed(2))
      .replace(/{realUsd}/g, realUsd.toFixed(2))
      .replace(/{realVes}/g, realVes.toFixed(2))
      .replace(/{diffUsd}/g, diffUsd >= 0 ? `+$${diffUsd.toFixed(2)} (Sobrante)` : `-$${Math.abs(diffUsd).toFixed(2)} (Faltante)`)
      .replace(/{diffVes}/g, diffVes >= 0 ? `+Bs ${diffVes.toFixed(2)} (Sobrante)` : `-Bs ${Math.abs(diffVes).toFixed(2)} (Faltante)`)
      .replace(/{desglosePagos}/g, desglosePagosFormatted)
      .replace(/{ingresosPorMetodo}/g, desglosePagosFormatted)
      .replace(/{ventaTotalUsd}/g, cierreResult.ventaTotalUsd.toFixed(2))
      .replace(/{descuentosUsd}/g, cierreResult.descuentosUsd.toFixed(2))
      .replace(/{utilidadNetaUsd}/g, utilidadNetaUsdStr)
      .replace(/{utilidadNetaVes}/g, utilidadNetaVesStr)
      .replace(/{utilidadNeta}/g, utilidadNetaUsdStr)
      .replace(/{pagoEfectivoUsd}/g, `$${((cierreResult.pagosEfectivoUsd || 0) + (cierreResult.abonosEfectivoUsd || 0)).toFixed(2)} USD`)
      .replace(/{pagoEfectivoBs}/g, `Bs ${(cierreResult.pagosEfectivoBsVes || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
      .replace(/{pagoPuntoVes}/g, `Bs ${(cierreResult.pagosPuntoVes || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
      .replace(/{pagoBiopagoVes}/g, `Bs ${(cierreResult.pagosBiopagoVes || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
      .replace(/{pagoPagoMovilVes}/g, `Bs ${(cierreResult.pagosPagoMovilVes || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
      .replace(/{pagoTransferenciaVes}/g, `Bs ${(cierreResult.pagosTransferenciaVes || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
      .replace(/{pagoBinanceUsd}/g, `$${((cierreResult.pagosBinanceUsd || 0) + (cierreResult.abonosBinanceUsd || 0)).toFixed(2)} USD`)
      .replace(/{pagoPayPalUsd}/g, `$${((cierreResult.pagosPayPalUsd || 0) + (cierreResult.abonosPayPalUsd || 0)).toFixed(2)} USD`)
      .replace(/{pagoTarjetaUsd}/g, `$${(cierreResult.pagosTarjetaUsd || 0).toFixed(2)} USD`)
      .replace(/{pagoCreditoUsd}/g, `$${(cierreResult.pagosCreditoUsd || 0).toFixed(2)} USD`)
      .replace(/{pagoCasheaUsd}/g, `$${(cierreResult.pagosCasheaUsd || 0).toFixed(2)} USD`);

    let waSuccess = false;
    let fallbackTriggered = false;
    let imageBase64 = '';

    if (waCierreStatus.enabled && sendToWhatsApp) {
      try {
        const element = document.getElementById('cierre-arqueo-card');

        if (element) {
          // Micro-pausa de estabilización para asegurar que el DOM esté completamente pintado
          await new Promise(r => setTimeout(r, 150));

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
            console.warn('[WhatsApp] html-to-image no pudo generar la captura, activando fallback:', hErr);
          }

          // 2. Fallback de alta resistencia con html2canvas si falla o queda vacía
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
              console.warn('[WhatsApp] Fallback html2canvas falló:', h2Err);
            }
          }
        }

        const res = await fetch(getApiUrl('/whatsapp/send-cierre'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: imageBase64 || '',
            textSummary: summaryText
          })
        });

        if (res.ok) {
          waSuccess = true;
        } else {
          const errData = await res.json();
          console.warn('Failed to send closure to WhatsApp server:', errData.error);
        }
      } catch (err) {
        console.error('Error generating/sending WhatsApp cierre:', err);
      }

      if (!waSuccess) {
        fallbackTriggered = true;
        try {
          if (imageBase64 && imageBase64.length > 500 && !imageBase64.includes('AAAABJRU5ErkJggg==')) {
            const resBlob = await fetch(imageBase64);
            const blob = await resBlob.blob();
            await navigator.clipboard.write([
              new ClipboardItem({ [blob.type]: blob })
            ]);
          } else {
            await navigator.clipboard.writeText(summaryText);
          }
        } catch (clipErr) {
          console.warn('Failed to copy to clipboard:', clipErr);
        }
      }
    }

    // Imprimir reporte de cierre físico/ticket si el usuario lo marcó
    if (printCierreTicket) {
      try {
        printCierreTicketReport(cierreResult, shiftSales, companyConfig, currentUser);
      } catch (printErr) {
        console.error('Error imprimiendo ticket de cierre:', printErr);
      }
    }

    await onCerrarCaja(cierreResult.realUsd, cierreResult.realVes ?? 0, {
      ...cierreResult,
      terminal: localStorage.getItem('pos_terminal_name') || 'CAJA_01'
    });

    setIsSendingWa(false);
    setShowCierreModal(false);
    setCierreResult(null);

    if (waCierreStatus.enabled && sendToWhatsApp && fallbackTriggered) {
      await showAlert(
        '⚠️ El reporte no pudo enviarse automáticamente por WhatsApp (sin conexión o bot inactivo).\n\n' +
        'El cierre se guardó con éxito en el sistema. Hemos copiado la información al portapapeles.',
        'Cierre Guardado con Alerta',
        'warning'
      );
    } else if (waCierreStatus.enabled && sendToWhatsApp && waSuccess) {
      await showAlert('¡Cierre registrado y notificado exitosamente por WhatsApp al grupo!', 'Cierre Exitoso', 'success');
    }
  };


  const handleSaveCajaMovement = (e: React.FormEvent) => {
    e.preventDefault();
    const usd = parseFloat(movUsd) || 0;
    const ves = parseFloat(movVes) || 0;
    if (!movDesc.trim()) {
      showAlert('Debe especificar una descripción para el movimiento de caja.', 'Descripción Requerida', 'warning');
      return;
    }
    onRegisterCajaMovement(movType, movDesc.trim(), usd, ves);
    setShowMovementsModal(false);
    setMovDesc('');
    setMovUsd('');
    setMovVes('');
    showToast('Movimiento de caja registrado exitosamente.', 'success');
  };

  const venezuelanBanks = [
    'BANCO DE VENEZUELA S.A.',
    'BANESCO BANCO UNIVERSAL',
    'BANCO MERCANTIL C.A.',
    'BANCO PROVINCIAL',
    'BANCO OCCIDENTAL DE DESCUENTO (BOD)',
    'BANCO EXTERIOR C.A.',
    'BANCO NACIONAL DE CREDITO (BNC)',
    'BANCO FONDO COMUN (BFC)'
  ];

  return (
    <div
      onClick={handlePosContainerClick}
      className="grid grid-cols-1 xl:grid-cols-4 gap-6 font-mono text-xs text-slate-800 select-none"
    >

      {/* WARNING BANNER: MODO CONSULTA */}
      {!cajaAbierta && (
        <div className="xl:col-span-4 bg-amber-50 border border-amber-300 rounded-xl p-3.5 flex flex-col md:flex-row items-center justify-between gap-3 shadow-sm font-sans mb-1">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-5 h-5 text-amber-600 flex-shrink-0" />
            <div>
              <span className="text-xs font-bold text-amber-900 block">Modo Solo Consulta Activo (Caja Cerrada)</span>
              <span className="text-[11px] text-amber-800 block">Puede consultar catálogo, inventario, ventas pasadas y tasas. Para procesar cobros debe aperturar caja.</span>
            </div>
          </div>
          <button
            onClick={() => {
              setUserDismissedApertura(false);
              setShowAperturaModal(true);
            }}
            className="bg-amber-600 hover:bg-amber-700 text-white font-extrabold px-3.5 py-1.5 rounded-lg text-xs tracking-wide transition-all shadow whitespace-nowrap"
          >
            Aperturar Caja Ahora
          </button>
        </div>
      )}

      {/* LEFT TERMINAL AREA: PRODUCTS SELECTION & SALE TABLE */}
      <div className="xl:col-span-3 space-y-4 flex flex-col h-[calc(100vh-180px)]">

        {/* INPUTS HEADER STACK - Light Mode with 12-Column Responsive Proportions */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-2.5 bg-white p-2.5 sm:p-3 border border-slate-200 rounded-xl shadow-sm items-end">

          {/* SEARCH PRODUCT SELECTOR (4 Cols - 33.3% Width) */}
          <div className="md:col-span-1 lg:col-span-4 space-y-1">
            <label className="text-[10px] text-slate-500 font-sans block font-semibold">Buscar Producto (F6)</label>
            <div ref={searchContainerRef} className="relative">
              <Search className="absolute left-2.5 top-2.5 w-4 h-4 text-slate-400 pointer-events-none" />
              <input
                ref={searchInputRef}
                autoFocus={true}
                type="text"
                placeholder="Escriba código o descripción..."
                value={searchProdTerm}
                onChange={(e) => {
                  setSearchProdTerm(e.target.value);
                  setSearchSelectedIndex(-1);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    if (searchSuggestions.length > 0) {
                      e.preventDefault();
                      setSearchSelectedIndex(prev => (prev < searchSuggestions.length - 1 ? prev + 1 : 0));
                    }
                  } else if (e.key === 'ArrowUp') {
                    if (searchSuggestions.length > 0) {
                      e.preventDefault();
                      setSearchSelectedIndex(prev => (prev > 0 ? prev - 1 : searchSuggestions.length - 1));
                    }
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    setSearchProdTerm('');
                    setSearchSelectedIndex(-1);
                    focusSearchInput();
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    const term = searchProdTerm.trim();
                    if (!term) return;

                    let matched: Product | undefined;

                    if (searchSelectedIndex >= 0 && searchSelectedIndex < searchSuggestions.length) {
                      matched = searchSuggestions[searchSelectedIndex];
                    } else {
                      // Búsqueda ultra rápida O(1) por código de barra exacto
                      matched = productsByBarcodeMap.get(term.toUpperCase()) || productsByBarcodeMap.get(term);

                      // Si no hay código de barra exacto pero hay sugerencias, tomar la primera
                      if (!matched && searchSuggestions.length > 0) {
                        matched = searchSuggestions[0];
                      }
                    }

                    if (matched) {
                      handleAddProduct(matched);
                      setSearchProdTerm('');
                      setSearchSelectedIndex(-1);
                      focusSearchInput();
                    } else {
                      showToast(`Código "${term}" no registrado o inexistente en el inventario.`, 'error');
                      setSearchProdTerm('');
                      setSearchSelectedIndex(-1);
                      focusSearchInput();
                    }
                  }
                }}
                className="w-full h-[38px] bg-slate-50 border border-slate-350 rounded-lg p-2 pl-9 text-xs outline-none text-slate-800 focus:bg-white focus:border-winter-blueBtn font-sans"
              />

              {/* Autocomplete Dropdown - Light Styled with Visual Support */}
              {searchProdTerm && searchSuggestions.length > 0 && (() => {
                const showPhotos = companyConfig?.mostrar_fotos_en_buscador_pos !== false;
                const photoSize = companyConfig?.tamano_foto_buscador_pos || 'mediana';

                // Configuración de dimensiones y tipografía armónica según tamaño
                const sizeStyles = {
                  pequena: {
                    imgBox: 'w-8 h-8 rounded-md',
                    icon: 'w-3.5 h-3.5',
                    btnPad: 'p-1.5 gap-2.5',
                    titleClass: 'text-[11px]',
                    priceUSDClass: 'text-[11.5px]',
                    priceVESClass: 'text-[10px]',
                    stockClass: 'text-[9.5px]',
                    barcodeClass: 'text-[9.5px]',
                    itemHeightPx: 48
                  },
                  mediana: {
                    imgBox: 'w-11 h-11 rounded-lg',
                    icon: 'w-5 h-5',
                    btnPad: 'p-2 gap-3',
                    titleClass: 'text-[12px]',
                    priceUSDClass: 'text-[13px]',
                    priceVESClass: 'text-[11px]',
                    stockClass: 'text-[10.5px]',
                    barcodeClass: 'text-[10px]',
                    itemHeightPx: 64
                  },
                  grande: {
                    imgBox: 'w-14 h-14 rounded-xl',
                    icon: 'w-6 h-6',
                    btnPad: 'p-2.5 gap-3.5',
                    titleClass: 'text-[13.5px]',
                    priceUSDClass: 'text-[14.5px]',
                    priceVESClass: 'text-[12px]',
                    stockClass: 'text-[11.5px]',
                    barcodeClass: 'text-[11px]',
                    itemHeightPx: 80
                  },
                  extragrande: {
                    imgBox: 'w-18 h-18 sm:w-20 sm:h-20 rounded-2xl',
                    icon: 'w-8 h-8',
                    btnPad: 'p-3 gap-4',
                    titleClass: 'text-[15px] font-bold',
                    priceUSDClass: 'text-[16.5px]',
                    priceVESClass: 'text-[13.5px]',
                    stockClass: 'text-[12.5px]',
                    barcodeClass: 'text-[12px]',
                    itemHeightPx: 100
                  },
                  gigante: {
                    imgBox: 'w-24 h-24 rounded-2xl',
                    icon: 'w-10 h-10',
                    btnPad: 'p-3 gap-4',
                    titleClass: 'text-[15.5px] font-bold',
                    priceUSDClass: 'text-[18px]',
                    priceVESClass: 'text-[14px]',
                    stockClass: 'text-[13px]',
                    barcodeClass: 'text-[12px]',
                    itemHeightPx: 124
                  },
                  enorme: {
                    imgBox: 'w-[120px] h-[120px] rounded-2xl',
                    icon: 'w-12 h-12',
                    btnPad: 'p-3.5 gap-4.5',
                    titleClass: 'text-[17px] font-extrabold',
                    priceUSDClass: 'text-[20px]',
                    priceVESClass: 'text-[15px]',
                    stockClass: 'text-[13.5px]',
                    barcodeClass: 'text-[12.5px]',
                    itemHeightPx: 152
                  }
                }[photoSize] || {
                  imgBox: 'w-11 h-11 rounded-lg',
                  icon: 'w-5 h-5',
                  btnPad: 'p-2 gap-3',
                  titleClass: 'text-[12px]',
                  priceUSDClass: 'text-[13px]',
                  priceVESClass: 'text-[11px]',
                  stockClass: 'text-[10.5px]',
                  barcodeClass: 'text-[10px]',
                  itemHeightPx: 64
                };

                const visibleRows = companyConfig?.limite_productos_buscador_pos || 5;
                const dynamicMaxHeight = showPhotos
                  ? `${visibleRows * sizeStyles.itemHeightPx + 4}px`
                  : `${visibleRows * 42 + 4}px`;

                return (
                  <div
                    ref={searchDropdownRef}
                    style={{ maxHeight: dynamicMaxHeight }}
                    className={`absolute left-0 top-11 bg-white border border-slate-250 rounded-xl overflow-y-auto z-40 shadow-2xl divide-y divide-slate-100 ${showPhotos
                        ? (photoSize === 'gigante' || photoSize === 'enorme'
                            ? 'w-full min-w-[420px] sm:min-w-[580px] md:min-w-[720px]'
                            : 'w-full min-w-[380px] sm:min-w-[530px] md:min-w-[645px]')
                        : 'w-full'
                      }`}
                  >
                    {searchSuggestions.map((p, idx) => {
                      const hasStock = p.stock_actual > 0;
                      const priceVES = p.precio_detalle_usd * tasaDia;
                      const isSelected = idx === searchSelectedIndex;

                      if (showPhotos) {
                        return (
                          <button
                            key={p.id}
                            type="button"
                            disabled={!hasStock}
                            onMouseEnter={() => setSearchSelectedIndex(idx)}
                            onClick={() => {
                              if (!hasStock) return;
                              handleAddProduct(p);
                              setSearchProdTerm('');
                              setSearchSelectedIndex(-1);
                              focusSearchInput();
                            }}
                            className={`w-full text-left font-sans flex items-center transition-all ${sizeStyles.btnPad} ${isSelected
                                ? 'bg-blue-50/90 text-slate-900 border-l-4 border-winter-blueBtn font-semibold shadow-inner'
                                : hasStock
                                  ? 'hover:bg-slate-50 text-slate-800 hover:text-slate-900'
                                  : 'opacity-50 cursor-not-allowed text-slate-400 bg-slate-50'
                              }`}
                          >
                            {/* Miniatura de Imagen Dinámica */}
                            <div className={`${sizeStyles.imgBox} bg-white border border-slate-200 flex-shrink-0 overflow-hidden flex items-center justify-center relative shadow-2xs`}>
                              {p.imagen_url ? (
                                <img
                                  key={`pos-search-img-${p.id}-${p.imagen_url}`}
                                  src={formatImageUrl(p.imagen_url)}
                                  alt={p.description}
                                  className="w-full h-full object-contain p-0.5"
                                  onLoad={(e) => {
                                    (e.currentTarget as HTMLElement).style.display = 'block';
                                    const fb = (e.currentTarget.parentElement as HTMLElement)?.querySelector('.img-fallback');
                                    if (fb) {
                                      fb.classList.remove('flex');
                                      fb.classList.add('hidden');
                                    }
                                  }}
                                  onError={(e) => {
                                    (e.currentTarget as HTMLElement).style.display = 'none';
                                    const fb = (e.currentTarget.parentElement as HTMLElement)?.querySelector('.img-fallback');
                                    if (fb) {
                                      fb.classList.remove('hidden');
                                      fb.classList.add('flex');
                                    }
                                  }}
                                />
                              ) : null}
                              <div className={`img-fallback w-full h-full items-center justify-center text-slate-400 bg-slate-100 ${p.imagen_url ? 'hidden' : 'flex'}`}>
                                <Package className={`${sizeStyles.icon} text-slate-400`} />
                              </div>
                            </div>

                            {/* Información del Producto */}
                            <div className="flex-1 min-w-0 pr-1">
                              <div className="flex items-center gap-1.5 mb-0.5">
                                <span className={`font-mono text-slate-500 font-bold tracking-tight ${sizeStyles.barcodeClass}`}>{p.barcode}</span>
                                {p.exento_impuesto === true ? (
                                  <span className="bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-[8px] px-1 py-0.2 rounded font-mono inline-block shadow-2xs" title="Producto Exento de IVA (0%)">
                                    (E)
                                  </span>
                                ) : (
                                  <span className="bg-sky-50 text-sky-800 border border-sky-200 font-bold text-[7.5px] px-1 py-0.2 rounded font-mono inline-block" title="Producto Gravable con IVA">
                                    (G)
                                  </span>
                                )}
                                {p.es_combo && (
                                  <span className="bg-purple-100 text-purple-900 border border-purple-300 font-extrabold text-[8px] px-1 py-0.2 rounded font-sans inline-block shadow-2xs" title="Producto Combo / Receta Promocional">
                                    🎁 COMBO
                                  </span>
                                )}
                              </div>
                              <div className={`font-semibold text-slate-800 leading-snug truncate ${sizeStyles.titleClass} ${!hasStock ? 'line-through text-slate-400' : ''}`} title={p.description}>
                                {p.description}
                              </div>
                              {p.es_combo && (
                                <div className="text-[9px] text-purple-700 font-medium truncate flex items-center gap-1 mt-0.5" title={getComboSummary(p)}>
                                  <span className="font-bold text-purple-900 bg-purple-50 px-1 rounded border border-purple-200 flex-shrink-0">Incluye:</span>
                                  <span className="truncate">{getComboSummary(p) || 'Receta de componentes'}</span>
                                </div>
                              )}
                            </div>

                            {/* Precios y Stock */}
                            <div className="text-right flex-shrink-0 flex flex-col items-end justify-center">
                              <div className={`${hasStock ? 'text-emerald-600' : 'text-slate-700'} font-bold font-mono ${sizeStyles.priceUSDClass} leading-tight`}>
                                ${p.precio_detalle_usd.toFixed(2)}{' '}
                                <span className={`${hasStock ? 'text-slate-600 font-bold' : 'text-slate-500 font-medium'} font-mono ${sizeStyles.priceVESClass}`}>
                                  / {formatBs(priceVES)}
                                </span>
                              </div>
                              {hasStock ? (
                                <span className={`${sizeStyles.stockClass} text-slate-500 font-sans font-semibold mt-0.5 flex items-center gap-1`}>
                                  <span>Stock: {formatStockVal(p.stock_actual, p.a_granel)}{!p.a_granel ? ' uds' : ''}</span>
                                  {p.es_combo && (
                                    <span className="text-[9px] text-purple-700 font-bold bg-purple-50 border border-purple-200 px-1 rounded">
                                      receta
                                    </span>
                                  )}
                                </span>
                              ) : (
                                <div className="flex items-center gap-1.5 mt-0.5">
                                  <span className="text-[9px] font-bold text-red-600 bg-red-100/90 px-1 py-0.2 rounded font-sans border border-red-200">
                                    SIN STOCK
                                  </span>
                                  <span className={`${sizeStyles.stockClass} text-slate-400 font-sans font-normal`}>
                                    Stock: {formatStockVal(p.stock_actual, p.a_granel)}{!p.a_granel ? ' uds' : ''}
                                  </span>
                                </div>
                              )}
                            </div>
                          </button>
                        );
                      }

                      // MODO COMPACTO TRADICIONAL (Sin Fotos)
                      return (
                        <button
                          key={p.id}
                          type="button"
                          disabled={!hasStock}
                          onMouseEnter={() => setSearchSelectedIndex(idx)}
                          onClick={() => {
                            if (!hasStock) return;
                            handleAddProduct(p);
                            setSearchProdTerm('');
                            setSearchSelectedIndex(-1);
                            focusSearchInput();
                          }}
                          className={`w-full text-left p-2.5 text-[11px] font-sans block transition-all ${isSelected
                              ? 'bg-blue-100 text-slate-900 border-l-4 border-winter-blueBtn font-semibold shadow-inner'
                              : hasStock
                                ? 'hover:bg-slate-100 text-slate-800 hover:text-slate-900'
                                : 'opacity-50 cursor-not-allowed text-slate-400 bg-slate-50'
                            }`}
                        >
                          <span className="font-mono text-slate-500 font-bold mr-1.5">{p.barcode}</span>
                          <span className={`${!hasStock ? 'line-through' : ''}`}>{p.description}</span>
                          {p.exento_impuesto === true ? (
                            <span className="bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-[8.5px] px-1 py-0.2 rounded font-mono ml-1.5 inline-block shadow-2xs" title="Producto Exento de IVA (0%)">
                              (E)
                            </span>
                          ) : (
                            <span className="bg-sky-50 text-sky-800 border border-sky-200 font-bold text-[8px] px-1 py-0.2 rounded font-mono ml-1.5 inline-block" title="Producto Gravable con IVA">
                              (G)
                            </span>
                          )}
                          {p.es_combo && (
                            <span className="bg-purple-100 text-purple-900 border border-purple-300 font-extrabold text-[8px] px-1 py-0.2 rounded font-sans ml-1.5 inline-block shadow-2xs" title="Producto Combo / Receta Promocional">
                              🎁 COMBO
                            </span>
                          )}
                          {p.es_combo && (
                            <div className="text-[9.5px] text-purple-700 font-medium truncate mt-0.5" title={getComboSummary(p)}>
                              <span className="font-bold text-purple-900 bg-purple-50 px-1 rounded border border-purple-200 mr-1">Incluye:</span>
                              <span>{getComboSummary(p) || 'Receta de componentes'}</span>
                            </div>
                          )}
                          <span className="float-right text-right flex flex-col items-end">
                            <span className={`${hasStock ? 'text-emerald-600' : 'text-slate-700'} font-bold font-mono`}>
                              ${p.precio_detalle_usd.toFixed(2)}{' '}
                              <span className={`${hasStock ? 'text-slate-600 font-bold' : 'text-slate-500 font-medium'} text-[11px] font-mono`}>
                                / {formatBs(priceVES)}
                              </span>
                            </span>
                            {hasStock ? (
                              <span className="text-[9px] text-slate-500 font-sans font-semibold flex items-center gap-1">
                                <span>Stock: {formatStockVal(p.stock_actual, p.a_granel)}{!p.a_granel ? ' uds' : ''}</span>
                                {p.es_combo && (
                                  <span className="text-[8.5px] text-purple-700 font-bold bg-purple-50 border border-purple-200 px-1 rounded">receta</span>
                                )}
                              </span>
                            ) : (
                              <span className="text-[9px] text-red-500 font-sans font-bold flex items-center gap-1">
                                <span className="bg-red-50 text-red-600 px-1 rounded border border-red-200">SIN STOCK</span>
                                <span className="text-slate-400 font-normal">({formatStockVal(p.stock_actual, p.a_granel)}{!p.a_granel ? ' uds' : ''})</span>
                              </span>
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
          </div>

          {/* SEARCHABLE CLIENT SELECTOR (4 Cols - 33.3% Width) */}
          <div className="md:col-span-1 lg:col-span-4 space-y-1 relative" ref={clientDropdownRef}>
            <label className="text-[10px] text-slate-500 font-sans block font-semibold">Cliente Facturación</label>
            <div className="flex items-center gap-1.5">
              <div className="relative flex-grow">
                <input
                  type="text"
                  placeholder="Buscar por Nombre o Cédula/RIF..."
                  value={isClientDropdownOpen ? clientSearchTerm : `${selectedClient?.nombre || 'CONSUMIDOR FINAL'} (${selectedClient?.cedula_rif || 'V-00000000'})${selectedClient?.aplica_precio_costo ? ' ★ P.COSTO' : ''}${(selectedClient?.porcentaje_descuento || 0) > 0 ? ` [Desc ${selectedClient?.porcentaje_descuento}%]` : ''}`}
                  onFocus={() => {
                    setIsClientDropdownOpen(true);
                    setClientSearchTerm('');
                    setClientSelectedIndex(-1);
                  }}
                  onChange={(e) => {
                    setClientSearchTerm(e.target.value);
                    setClientSelectedIndex(-1);
                    if (!isClientDropdownOpen) setIsClientDropdownOpen(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown') {
                      if (filteredClients.length > 0) {
                        e.preventDefault();
                        if (!isClientDropdownOpen) setIsClientDropdownOpen(true);
                        setClientSelectedIndex(prev => (prev < filteredClients.length - 1 ? prev + 1 : 0));
                      }
                    } else if (e.key === 'ArrowUp') {
                      if (filteredClients.length > 0) {
                        e.preventDefault();
                        if (!isClientDropdownOpen) setIsClientDropdownOpen(true);
                        setClientSelectedIndex(prev => (prev > 0 ? prev - 1 : filteredClients.length - 1));
                      }
                    } else if (e.key === 'Enter') {
                      if (isClientDropdownOpen) {
                        e.preventDefault();
                        e.stopPropagation();
                        if (clientSelectedIndex >= 0 && clientSelectedIndex < filteredClients.length) {
                          handleSelectClient(filteredClients[clientSelectedIndex]);
                        } else if (filteredClients.length === 1) {
                          handleSelectClient(filteredClients[0]);
                        }
                      }
                    } else if (e.key === 'Escape') {
                      setIsClientDropdownOpen(false);
                      setClientSelectedIndex(-1);
                    }
                  }}
                  className={`w-full h-[38px] border rounded-lg p-2 pr-7 text-slate-800 text-xs font-sans font-bold outline-none focus:bg-white focus:border-winter-blueBtn transition-all ${selectedClient?.aplica_precio_costo ? 'bg-amber-50 border-amber-400 text-amber-900' : 'bg-slate-50 border-slate-350'
                    }`}
                />

                <button
                  type="button"
                  onClick={() => {
                    setIsClientDropdownOpen(prev => !prev);
                    if (!isClientDropdownOpen) {
                      setClientSearchTerm('');
                      setClientSelectedIndex(-1);
                    }
                  }}
                  className="absolute right-2 top-2.5 text-slate-400 hover:text-slate-600 font-sans font-bold text-[10px]"
                >
                  ▼
                </button>

                {/* SEARCHABLE CLIENTS DROPDOWN LIST */}
                {isClientDropdownOpen && (
                  <div
                    ref={clientListContainerRef}
                    className="absolute left-0 right-0 top-11 bg-white border border-slate-250 rounded-lg max-h-60 overflow-y-auto z-50 shadow-2xl divide-y divide-slate-100 animate-fade-in font-sans"
                  >
                    {filteredClients.length > 0 ? (
                      filteredClients.map((c, idx) => {
                        const isSelected = selectedClient ? (String(c.id) === String(selectedClient.id)) : false;
                        const isHighlighted = idx === clientSelectedIndex;
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onMouseEnter={() => setClientSelectedIndex(idx)}
                            onClick={() => handleSelectClient(c)}
                            className={`w-full text-left p-2.5 text-xs block transition-all ${isHighlighted
                                ? 'bg-blue-100 text-slate-900 border-l-4 border-winter-blueBtn font-bold shadow-inner'
                                : isSelected
                                  ? 'bg-blue-50 text-slate-900 font-semibold'
                                  : 'hover:bg-slate-100 text-slate-800 hover:text-slate-900 font-medium'
                              }`}
                          >
                            <div className="flex justify-between items-center">
                              <div>
                                <span className="font-bold uppercase text-slate-800">{c.nombre}</span>
                                <span className="text-[11px] font-mono font-bold text-slate-500 ml-2">({c.cedula_rif})</span>
                              </div>
                              <div className="flex items-center gap-1">
                                {c.porcentaje_descuento > 0 && (
                                  <span className="bg-sky-100 text-sky-800 border border-sky-200 rounded px-1.5 py-0.5 text-[9px] font-bold">
                                    Desc {c.porcentaje_descuento}%
                                  </span>
                                )}
                                {c.aplica_precio_costo && (
                                  <span className="bg-amber-100 text-amber-800 border border-amber-300 rounded px-1.5 py-0.5 text-[9px] font-extrabold">
                                    ★ P.COSTO
                                  </span>
                                )}
                              </div>
                            </div>
                            {c.telefono && (
                              <div className="text-[10px] text-slate-400 font-sans mt-0.5">
                                Tel: {c.telefono}
                              </div>
                            )}
                          </button>
                        );
                      })
                    ) : (
                      <div className="p-3 text-center text-xs text-slate-400 font-sans italic">
                        No se encontraron clientes registrados con "{clientSearchTerm}".
                      </div>
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  if (!quickDoc || quickDoc.trim() === '') setQuickDoc('V-');
                  setShowQuickClientModal(true);
                }}
                className="h-[38px] w-[38px] bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-black text-base rounded-lg shadow-sm transition-all flex items-center justify-center flex-shrink-0"
                title="Registrar Nuevo Cliente (+)"
              >
                +
              </button>
            </div>
            {selectedClient?.aplica_precio_costo && (
              <div className="flex items-center gap-1.5 bg-amber-100 border border-amber-300 rounded px-2 py-0.5 mt-1">
                <span className="text-amber-700 text-[9.5px] font-bold font-sans">⚠ CLIENTE A PRECIO COSTO — Facturación al costo</span>
              </div>
            )}
          </div>

          {/* VENDEDOR SELECTOR (2 Cols - 16.6% Width) */}
          <div className="md:col-span-1 lg:col-span-2 space-y-1">
            <label className="text-[10px] text-slate-500 font-sans block font-semibold truncate" title="Vendedor Asignado">
              Vendedor Asignado
            </label>
            <select
              value={selectedSeller}
              disabled={true}
              onChange={(e) => setSelectedSeller(e.target.value)}
              className="w-full h-[38px] bg-slate-100 border border-slate-300 rounded-lg px-2 text-slate-600 text-xs font-sans font-bold outline-none cursor-not-allowed truncate"
            >
              <option value={currentUser.nombre}>{currentUser.nombre}</option>
            </select>
          </div>

          {/* SELECTOR TIPO DE COMPROBANTE (2 Cols - 16.6% Width) */}
          <div className="md:col-span-1 lg:col-span-2 space-y-1">
            <label className="text-[10px] text-slate-500 font-sans block font-semibold flex items-center justify-between truncate">
              <span>Comprobante</span>
              {!canEmitNoFiscal && (
                <span className="text-[8px] text-amber-700 bg-amber-100 px-1 rounded font-mono font-bold">Solo Fiscal</span>
              )}
            </label>
            <div className="flex bg-slate-100 p-0.5 rounded-lg border border-slate-300 gap-0.5 h-[38px] items-center">
              <button
                type="button"
                onClick={() => handleSelectTipoDoc('FACTURA_FISCAL')}
                className={`flex-1 h-full rounded-md font-bold text-[10px] font-sans transition-all flex items-center justify-center gap-1 cursor-pointer truncate px-1 ${tipoDocumento === 'FACTURA_FISCAL'
                    ? 'bg-emerald-600 text-white shadow-xs ring-1 ring-emerald-500'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
                  }`}
                title="Emite Factura Fiscal Homologada por el SENIAT"
              >
                <ShieldCheck className="w-3 h-3 flex-shrink-0" />
                <span className="truncate">Fiscal</span>
              </button>

              <button
                type="button"
                onClick={() => handleSelectTipoDoc('NOTA_ENTREGA')}
                className={`flex-1 h-full rounded-md font-bold text-[10px] font-sans transition-all flex items-center justify-center gap-1 cursor-pointer truncate px-1 ${tipoDocumento === 'NOTA_ENTREGA'
                    ? 'bg-blue-600 text-white shadow-xs ring-1 ring-blue-500'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
                  }`}
                title={canEmitNoFiscal ? "Emite Nota de Entrega / Comprobante de Control Interno" : "No autorizado para emitir notas de entrega"}
              >
                <FileText className="w-3 h-3 flex-shrink-0" />
                <span className="truncate">Nota Entrega</span>
              </button>
            </div>
          </div>

        </div>

        {/* SALE ITEMS TABLE - Light Mode */}
        <div className="flex-grow bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm flex flex-col min-h-0">
          <div className="flex-grow overflow-y-auto">
            {(() => {
              const cartPhotoSize = companyConfig?.tamano_foto_buscador_pos || 'mediana';
              const cartImgStylesMap: Record<string, { box: string; icon: string; col: string }> = {
                pequena: { box: 'w-8 h-8 rounded-md', icon: 'w-3.5 h-3.5', col: 'w-[6%]' },
                mediana: { box: 'w-11 h-11 rounded-lg', icon: 'w-5 h-5', col: 'w-[8%]' },
                grande: { box: 'w-14 h-14 rounded-xl', icon: 'w-6 h-6', col: 'w-[9%]' },
                extragrande: { box: 'w-16 h-16 sm:w-20 sm:h-20 rounded-2xl', icon: 'w-8 h-8', col: 'w-[11%]' },
                enorme: { box: 'w-20 h-20 sm:w-24 sm:h-24 rounded-2xl', icon: 'w-9 h-9', col: 'w-[12%]' },
                gigante: { box: 'w-24 h-24 sm:w-28 sm:h-28 rounded-2xl', icon: 'w-10 h-10', col: 'w-[13%]' }
              };
              const cartImgStyles = cartImgStylesMap[cartPhotoSize] || cartImgStylesMap.mediana;
              const descColWidth = cartPhotoSize === 'extragrande' ? 'w-[25%]' : cartPhotoSize === 'grande' ? 'w-[27%]' : cartPhotoSize === 'mediana' ? 'w-[28%]' : 'w-[30%]';
              return (
            <table className="w-full table-fixed border-collapse text-left">
              <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 z-10">
                <tr className="text-slate-550 text-xs">
                  <th className={`px-2 py-2.5 ${cartImgStyles.col} text-center whitespace-nowrap`}>FOTO</th>
                  <th className="px-3 py-2.5 w-[12%] whitespace-nowrap">CÓDIGO</th>
                  <th className={`px-3 py-2.5 ${descColWidth}`}>DESCRIPCIÓN</th>
                  <th className="px-2 py-2.5 w-[11%] text-center whitespace-nowrap">TIPO P.</th>
                  <th className="px-2 py-2.5 w-[13%] text-center whitespace-nowrap">CANTIDAD</th>
                  <th className="px-3 py-2.5 w-[12%] text-right whitespace-nowrap font-extrabold">PRECIO U.</th>
                  <th className="px-3 py-2.5 w-[13%] text-right whitespace-nowrap font-extrabold">TOTAL</th>
                  <th className="px-1 py-2.5 w-[3%] text-center">
                    {saleItems.length > 0 && (
                      <button
                        type="button"
                        onClick={handleClearSale}
                        className="text-red-400 hover:text-red-600 transition-all p-1 rounded hover:bg-red-50"
                        title="Limpiar Pantalla / Cancelar Venta (End)"
                      >
                        <Trash2 className="w-3.5 h-3.5 mx-auto" />
                      </button>
                    )}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {saleItems.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="text-center py-16 text-slate-450 font-sans text-xs">
                      No hay artículos cargados en la venta actual. Use el buscador de arriba.
                    </td>
                  </tr>
                ) : (
                  saleItems.map((item, idx) => {
                    const isSelected = idx === selectedItemIndex;
                    const liveProd = products.find(p => p.id === item.product.id) || item.product;
                    const activePhotoUrl =
                      item.priceType === 'Bulto' && liveProd.imagen_bulto_url
                        ? liveProd.imagen_bulto_url
                        : item.priceType === 'Mayor' && liveProd.imagen_mayor_url
                        ? liveProd.imagen_mayor_url
                        : liveProd.imagen_url;
                    return (
                      <tr
                        key={item.product.id}
                        onClick={() => setSelectedItemIndex(idx)}
                        onContextMenu={(e) => {
                          setSelectedItemIndex(idx);
                          openProductContextMenu(e, liveProd);
                        }}
                        className={`cursor-pointer hover:bg-slate-50/50 transition-all ${isSelected ? 'bg-blue-50/70 border-l-2 border-winter-blueBtn shadow-sm' : ''
                          }`}
                      >
                        <td className="px-2 py-1.5 text-center align-middle">
                          <div
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedItemIndex(idx);
                              setZoomedProduct(liveProd);
                            }}
                            onContextMenu={(e) => {
                              setSelectedItemIndex(idx);
                              openProductContextMenu(e, liveProd);
                            }}
                            title="Clic Izquierdo: Ampliar | Clic Derecho: Menú del Producto"
                            className={`mx-auto ${cartImgStyles.box} bg-slate-50 border border-slate-200 flex items-center justify-center overflow-hidden shadow-2xs hover:border-sky-400 hover:shadow-sm transition-all`}
                          >
                            {activePhotoUrl ? (
                              <img
                                key={`cart-img-${item.product.id}-${activePhotoUrl}`}
                                src={formatImageUrl(activePhotoUrl)}
                                alt={item.product.description}
                                className="w-full h-full object-contain p-0.5"
                                onLoad={(e) => {
                                  (e.currentTarget as HTMLImageElement).style.display = 'block';
                                }}
                                onError={(e) => {
                                  (e.currentTarget as HTMLImageElement).style.display = 'none';
                                }}
                              />
                            ) : (
                              <Package className={`${cartImgStyles.icon} text-slate-400`} />
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 font-bold font-mono text-slate-450 truncate" title={item.product.barcode}>{item.product.barcode}</td>
                        <td className="px-3 py-2.5 font-sans select-text">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-bold text-slate-850 truncate">{item.product.description}</span>
                            {item.product.exento_impuesto === true ? (
                              <span className="bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-[9px] px-1.5 py-0.5 rounded font-mono shadow-2xs flex-shrink-0" title="Producto Exento de IVA (0%)">
                                (E)
                              </span>
                            ) : (
                              <span className="bg-sky-50 text-sky-800 border border-sky-200 font-bold text-[8.5px] px-1 py-0.5 rounded font-mono flex-shrink-0" title="Producto Gravable con IVA">
                                (G)
                              </span>
                            )}
                            {item.product.es_combo && (
                              <span className="bg-purple-100 text-purple-900 border border-purple-300 font-extrabold text-[8.5px] px-1.5 py-0.5 rounded font-sans shadow-2xs flex-shrink-0" title="Producto Combo / Receta Promocional">
                                🎁 COMBO
                              </span>
                            )}
                            {item.product.a_granel && (
                              <span className="bg-orange-100 text-orange-800 text-[9px] px-1.5 py-0.5 rounded font-bold font-sans flex-shrink-0">A Granel</span>
                            )}
                          </div>
                          {item.product.es_combo && (
                            <div className="mt-1 text-[10px] text-purple-900 bg-purple-50/90 border border-purple-200 rounded-md px-2 py-0.5 flex items-center gap-1.5 shadow-2xs w-fit max-w-full">
                              <span className="text-purple-700 font-extrabold flex-shrink-0">🎁 Contenido:</span>
                              <span className="font-semibold text-purple-950 truncate">
                                {getComboSummary(item.product) || 'Cargando componentes de la receta...'}
                              </span>
                            </div>
                          )}
                        </td>
                        <td className="px-2 py-2.5 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleCyclePriceLevel(item.product.id);
                            }}
                            className={`px-2 py-0.5 rounded text-[9.5px] border font-black transition-all cursor-pointer shadow-2xs hover:scale-105 active:scale-95 ${(item.priceType as string) === 'Bulto' || (item.priceType as string) === 'BULTO'
                                ? 'bg-amber-100 border-amber-300 text-amber-900 hover:bg-amber-200'
                                : (item.priceType as string) === 'Mayor' || (item.priceType as string) === 'MAYOR'
                                  ? 'bg-purple-100 border-purple-300 text-purple-900 hover:bg-purple-200'
                                  : item.priceType === 'Costo'
                                    ? 'bg-rose-100 border-rose-300 text-rose-900'
                                    : 'bg-emerald-100 border-emerald-300 text-emerald-900 hover:bg-emerald-200'
                              }`}
                            title="Haga clic para autocompletar la cantidad y alternar nivel: Detalle (x1) ➡️ Mayor ➡️ Bulto"
                          >
                            {item.priceType}
                          </button>
                        </td>
                        <td className="px-2 py-2.5 text-center font-mono">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); handleUpdateItemQty(item.product.id, item.qty - (item.product.a_granel ? 0.1 : 1)); }}
                              className="bg-slate-100 border border-slate-205 hover:bg-slate-200 hover:border-slate-350 w-6 h-6 flex items-center justify-center rounded text-slate-700 text-sm font-bold flex-shrink-0 active:scale-90 transition-transform select-none"
                            >
                              -
                            </button>
                            <span
                              onClick={(e) => {
                                e.stopPropagation();
                                setQtyEditItem(item);
                                setQtyEditVal(item.product.a_granel ? item.qty.toFixed(3) : item.qty.toString());
                                setShowQtyEditModal(true);
                              }}
                              className="font-bold text-center text-slate-800 text-sm cursor-pointer underline decoration-dotted text-blue-600 hover:text-blue-800 px-0.5 min-w-[36px] inline-block select-none"
                            >
                              {item.product.a_granel ? item.qty.toFixed(3) : item.qty}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); handleUpdateItemQty(item.product.id, item.qty + (item.product.a_granel ? 0.1 : 1)); }}
                              className="bg-slate-100 border border-slate-205 hover:bg-slate-200 hover:border-slate-350 w-6 h-6 flex items-center justify-center rounded text-slate-700 text-sm font-bold flex-shrink-0 active:scale-90 transition-transform select-none"
                            >
                              +
                            </button>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono">
                          <div className="flex flex-col text-right">
                            <span className="text-sm font-black text-slate-900 font-mono">${item.priceUSD.toFixed(2)}</span>
                            <span className="text-[12px] font-extrabold text-blue-700 font-mono tracking-tight">{formatBs(item.priceUSD * tasaDia)}</span>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono">
                          <div className="flex flex-col text-right">
                            <span className="text-base font-black text-emerald-600 font-mono">${item.totalUSD.toFixed(2)}</span>
                            <span className="text-[12px] font-extrabold text-emerald-700 font-mono tracking-tight">{formatBs(item.totalUSD * tasaDia)}</span>
                          </div>
                        </td>
                        <td className="px-1 py-2.5 text-center">
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); handleRemoveItem(item.product.id); }}
                            className="text-red-500 hover:text-red-655 p-1 rounded hover:bg-red-50 transition-colors"
                          >
                            <Trash2 className="w-4 h-4 mx-auto" />
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
              );
            })()}
          </div>
        </div>

      </div>

      {/* RIGHT SIDEBAR: FINANCIALS & CONTROL BUTTONS */}
      <div className="space-y-2.5 flex flex-col xl:h-[calc(100vh-180px)] xl:overflow-y-auto pr-1 pb-1">

        {/* PRODUCT VISUAL PREVIEW CARD (Selected or Active Item in Cart) */}
        {(() => {
          const rawActiveItem = (selectedItemIndex >= 0 && saleItems[selectedItemIndex])
            ? saleItems[selectedItemIndex].product
            : (saleItems.length > 0 ? saleItems[saleItems.length - 1].product : null);
          const activeItem = rawActiveItem ? (products.find(p => p.id === rawActiveItem.id) || rawActiveItem) : null;

          if (!activeItem) return null;

          return (
            <div
              onClick={() => activeItem.imagen_url && setZoomedProduct(activeItem)}
              onContextMenu={(e) => openProductContextMenu(e, activeItem)}
              className="bg-white border border-blue-200 rounded-xl p-3 shadow-sm flex items-center gap-3 bg-gradient-to-r from-blue-50/40 to-white transition-all cursor-pointer hover:border-blue-400 hover:shadow-md group select-none"
              title="Clic Izquierdo: Ampliar Foto | Clic Derecho: Menú de Opciones del Producto"
            >
              <div className="w-14 h-14 rounded-lg bg-slate-100 border border-slate-200 flex-shrink-0 flex items-center justify-center overflow-hidden relative shadow-inner group-hover:ring-2 group-hover:ring-blue-400 transition-all">
                <div className="text-slate-400 text-center text-[9px] font-bold">
                  <ImageIcon className="w-5 h-5 mx-auto text-slate-300 mb-0.5" />
                  Sin Foto
                </div>
                {activeItem.imagen_url && (
                  <>
                    <img
                      key={`pos-item-img-${activeItem.id}-${activeItem.imagen_url}`}
                      src={formatImageUrl(activeItem.imagen_url)}
                      alt={activeItem.description}
                      className="w-full h-full object-cover absolute inset-0 bg-white group-hover:scale-105 transition-transform"
                      onLoad={(e) => { (e.currentTarget as HTMLElement).style.display = 'block'; }}
                      onError={(e) => { (e.currentTarget as HTMLElement).style.display = 'none'; }}
                    />
                    <div className="absolute inset-0 bg-slate-900/30 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity text-white">
                      <ZoomIn className="w-4 h-4" />
                    </div>
                  </>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[9.5px] text-slate-400 font-mono font-bold block">{activeItem.barcode || 'S/C'}</span>
                    {activeItem.es_combo && (
                      <span className="bg-purple-100 text-purple-900 border border-purple-300 font-extrabold text-[8px] px-1 py-0.2 rounded font-sans inline-block shadow-2xs">
                        🎁 COMBO
                      </span>
                    )}
                  </div>
                  {activeItem.imagen_url && (
                    <span className="text-[8.5px] text-blue-600 font-bold bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200 flex items-center gap-0.5 opacity-80 group-hover:opacity-100">
                      <ZoomIn className="w-2.5 h-2.5" /> Ver Grande
                    </span>
                  )}
                </div>
                <h4 className="text-xs font-black text-slate-900 truncate leading-tight mt-0.5">{activeItem.description}</h4>
                <div className="flex items-center gap-2 mt-1 flex-wrap">
                  <div className="flex items-baseline gap-1">
                    <span className="text-[9px] font-bold text-slate-400 uppercase">Detal:</span>
                    <span className="text-xs font-black text-emerald-600 font-mono">${activeItem.precio_detalle_usd.toFixed(2)}</span>
                    <span className="text-[9.5px] font-extrabold text-slate-500 font-mono">({formatBs(activeItem.precio_detalle_usd * tasaDia)})</span>
                  </div>

                  <div className="flex items-baseline gap-1 pl-1 border-l border-slate-200">
                    <span className="text-[9px] font-bold text-blue-600 uppercase">Mayor:</span>
                    <span className="text-xs font-black text-blue-700 font-mono">${activeItem.precio_mayor_usd.toFixed(2)}</span>
                    <span className="text-[8.5px] font-bold text-blue-700 font-mono bg-blue-50 px-1 py-0.2 rounded border border-blue-200">≥{activeItem.cantidad_mayorista || 12}</span>
                  </div>

                  <span className="text-[9px] text-slate-500 ml-auto bg-slate-100 px-1.5 py-0.5 rounded font-bold font-mono">
                    Stock: {formatStockVal(activeItem.stock_actual, activeItem.a_granel)} {activeItem.es_combo ? '(receta)' : ''}
                  </span>
                </div>

                {/* Composición de la Receta del Combo si aplica */}
                {activeItem.es_combo && (
                  <div className="mt-2 pt-1.5 border-t border-purple-150 flex flex-col gap-1">
                    <div className="flex items-center justify-between text-[9.5px] font-bold text-purple-900">
                      <span className="flex items-center gap-1">
                        <span>🎁 Composición del Combo:</span>
                      </span>
                      <span className="text-[8px] bg-purple-100 text-purple-800 px-1 rounded font-sans">
                        {getComboItems(activeItem).length > 0 ? `${getComboItems(activeItem).length} componentes` : 'receta'}
                      </span>
                    </div>
                    <div className="space-y-0.5 max-h-24 overflow-y-auto pr-0.5">
                      {getComboItems(activeItem).length > 0 ? (
                        getComboItems(activeItem).map((ing: any, iIdx: number) => {
                          const childP = products.find(cp => cp.id === ing.producto_hijo_id);
                          const curStock = childP ? childP.stock_actual : ing.stock_actual;
                          return (
                            <div key={iIdx} className="flex items-center justify-between text-[9.5px] font-sans text-slate-700 bg-purple-50/70 px-1.5 py-0.5 rounded border border-purple-100">
                              <span className="font-semibold truncate max-w-[170px]" title={ing.descripcion}>
                                <span className="text-purple-700 font-bold">{ing.cantidad}x</span> {ing.descripcion}
                              </span>
                              <span className="text-[8.5px] text-slate-500 font-mono flex-shrink-0" title={`Stock en almacén de ${ing.descripcion}: ${curStock}`}>
                                disp: <span className={curStock < ing.cantidad ? 'text-red-600 font-bold' : 'text-slate-700 font-semibold'}>{curStock}</span>
                              </span>
                            </div>
                          );
                        })
                      ) : (
                        <p className="text-[9.5px] text-purple-800 font-medium italic">
                          {getComboSummary(activeItem) || 'Cargando componentes de la receta...'}
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        {/* TOTALS CARD - Light Mode */}
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-2.5 shadow-sm">
          <div className="flex justify-between items-center text-[10.5px] border-b border-slate-100 pb-1.5">
            <div className="flex flex-col gap-0.5">
              <span className="font-sans text-slate-400 uppercase tracking-tight">SUCURSAL NIQUITAO 3000</span>
              {lastInvoiceNumber && (
                <span className="text-[9.5px] font-mono text-slate-500 tracking-wider">
                  ÚLT: <span className="text-emerald-600 font-bold">{lastInvoiceNumber}</span>
                </span>
              )}
              <span className="text-[11.5px] font-mono font-extrabold text-slate-800 tracking-wider">
                PRÓX: <span className="text-winter-blueBtn">{nextInvoiceNumber === '---' ? 'Cargando...' : nextInvoiceNumber}</span>
              </span>
            </div>
            <span className="text-winter-blueBtn font-black uppercase text-[10px]">MONEDA: USD</span>
          </div>

          <div className="space-y-1.5">
            <div className="flex justify-between text-slate-600 text-[11px]">
              <span className="font-sans">Subtotal</span>
              <span className="font-mono">${subtotalUSD.toFixed(2)}</span>
            </div>

            {grossTaxableUSD > 0 && (
              <div className="flex justify-between text-slate-500 text-[10.5px]">
                <span className="font-sans">Base Imponible (G 16%)</span>
                <span className="font-mono">${baseImponibleUSD.toFixed(2)}</span>
              </div>
            )}

            {ivaAmount > 0 && (
              <div className="flex justify-between text-slate-600 text-[11px]">
                <span className="font-sans text-slate-700 font-bold">IVA (16%)</span>
                <span className="font-mono text-slate-750 font-bold">${ivaAmount.toFixed(2)}</span>
              </div>
            )}

            {netExemptUSD > 0 && (
              <div className="flex justify-between text-emerald-700 text-[10.5px]">
                <span className="font-sans font-medium">Monto Exento (E)</span>
                <span className="font-mono font-bold">${netExemptUSD.toFixed(2)}</span>
              </div>
            )}

            <div className="flex justify-between items-center text-slate-655 text-[11px]">
              <span className="flex items-center gap-1 font-sans">
                Descuento
                <input
                  type="number"
                  min="0"
                  max="100"
                  value={discountPct}
                  onChange={(e) => {
                    if (!canApplyDiscounts) return;
                    setDiscountPct(Math.min(100, Math.max(0, parseInt(e.target.value) || 0)));
                  }}
                  disabled={!canApplyDiscounts || ((selectedClient?.porcentaje_descuento || 0) > 0)}
                  className={`w-12 text-center rounded p-0.5 font-bold font-mono text-[10px] transition-all ${!canApplyDiscounts || ((selectedClient?.porcentaje_descuento || 0) > 0)
                      ? 'bg-slate-200/80 border-slate-300 text-slate-500 cursor-not-allowed opacity-90 select-none'
                      : 'bg-slate-50 border-slate-300 text-emerald-700 hover:border-emerald-500 focus:border-emerald-600'
                    }`}
                  title={
                    !canApplyDiscounts
                      ? "🔒 Requiere permiso de Descuentos en Caja otorgado por el Administrador"
                      : ((selectedClient?.porcentaje_descuento || 0) > 0)
                        ? "Descuento fijado automáticamente desde la ficha del cliente"
                        : "Porcentaje de descuento manual"
                  }
                />
                %
              </span>
              <span className="text-red-500 font-mono">-${discountAmountUSD.toFixed(2)}</span>
            </div>

            <div className="border-t border-slate-150 pt-2 flex justify-between items-baseline">
              <span className="font-extrabold text-slate-700 text-xs font-sans">TOTAL USD:</span>
              <span className="text-xl font-black text-emerald-600 font-mono">${totalUSD.toFixed(2)}</span>
            </div>

            <div className="flex justify-between items-baseline text-slate-500 border-t border-dashed border-slate-200 pt-1.5">
              <span className="text-[10px] font-sans uppercase font-bold text-slate-500">Ref VES (Tasa {formatBs(tasaDia, false)}):</span>
              <span className="text-sm font-black font-mono text-slate-800">{formatBs(totalVES)}</span>
            </div>
          </div>
        </div>

        {/* CONTROLS BUTTONS GRID - 3 ROWS X 2 COLUMNS */}
        <div className="grid grid-cols-2 gap-1.5">

          {/* FILA 1: Movimiento Caja y Cierre de Caja */}
          <button
            onClick={() => setShowMovementsModal(true)}
            disabled={!cajaAbierta}
            className="flex flex-col items-center justify-center py-2.5 px-2 bg-white border border-slate-200 rounded-lg hover:border-slate-350 hover:bg-slate-50 transition-all gap-1.5 text-center text-[11.5px] font-sans font-bold text-slate-700 shadow-sm disabled:opacity-40"
          >
            <ArrowUpRight className="w-[17px] h-[17px] text-green-600" />
            Movimiento Caja
          </button>

          <button
            onClick={() => setShowCierreModal(true)}
            disabled={!cajaAbierta}
            className="flex flex-col items-center justify-center py-2.5 px-2 bg-white border border-slate-200 rounded-lg hover:border-slate-350 hover:bg-slate-50 transition-all gap-1.5 text-center text-[11.5px] font-sans font-bold text-slate-700 shadow-sm disabled:opacity-40"
          >
            <XCircle className="w-[17px] h-[17px] text-red-500" />
            Cierre de Caja
          </button>

          {/* FILA 2: Entrada Rápida y Abono Cliente */}
          <button
            onClick={() => {
              setEntradaBarcode('');
              setEntradaQty('1');
              setShowEntradaRapidaModal(true);
            }}
            disabled={!cajaAbierta}
            className="flex flex-col items-center justify-center py-2.5 px-2 bg-white border border-slate-200 rounded-lg hover:border-slate-350 hover:bg-slate-50 transition-all gap-1.5 text-center text-[11.5px] font-sans font-bold text-slate-700 shadow-sm disabled:opacity-40"
            title="Ingreso rápido de mercancía a inventario"
          >
            <Plus className="w-[17px] h-[17px] text-sky-500" />
            Entrada Rápida
          </button>

          <button
            onClick={() => {
              setAbonoClient(null);
              setAbonoAmount('');
              setAbonoSearchTerm('');
              setShowCajaAbonoModal(true);
            }}
            disabled={!cajaAbierta}
            className="flex flex-col items-center justify-center py-2.5 px-2 bg-white border border-slate-200 rounded-lg hover:border-slate-350 hover:bg-slate-50 transition-all gap-1.5 text-center text-[11.5px] font-sans font-bold text-slate-700 shadow-sm disabled:opacity-40"
            title="Registrar abono de deuda de un cliente"
          >
            <DollarSign className="w-[17px] h-[17px] text-emerald-600" />
            Abono Cliente
          </button>

          {/* FILA 3: Devolución de Producto y Cambio / Venta Efectivo */}
          <button
            onClick={handleOpenDevolucion}
            disabled={!cajaAbierta}
            className="flex flex-col items-center justify-center py-2.5 px-2 bg-white border border-slate-200 rounded-lg hover:border-slate-350 hover:bg-slate-50 transition-all gap-1.5 text-center text-[11.5px] font-sans font-bold text-slate-700 shadow-sm disabled:opacity-40"
            title="Registrar devolución de algún producto vendido"
          >
            <RotateCcw className="w-[17px] h-[17px] text-rose-500" />
            Devolución de Producto (Ticket)
          </button>

          <button
            onClick={() => setShowCambioDivisasModal(true)}
            disabled={!cajaAbierta}
            className="flex flex-col items-center justify-center py-2.5 px-2 bg-white border border-slate-200 rounded-lg hover:border-slate-350 hover:bg-slate-50 transition-all gap-1 text-center text-[11px] font-sans font-bold text-slate-700 shadow-sm disabled:opacity-40"
            title="Cambio de divisas ($/€) y Venta de efectivo en Bs con comisión"
          >
            <div className="flex items-center gap-1">
              <RefreshCw className="w-3.5 h-3.5 text-emerald-600" />
              <Coins className="w-3.5 h-3.5 text-indigo-600" />
            </div>
            Cambio / Venta Efectivo
          </button>

          {/* FILA 4: Cobro Cashea y Conciliación Pago Móvil */}
          <button
            onClick={() => {
              if (saleItems.length === 0) {
                showAlert('Agregue al menos un producto a la venta para calcular y cobrar con Cashea.', 'Venta Vacía', 'warning');
                return;
              }
              setShowCasheaModal(true);
            }}
            disabled={!cajaAbierta || saleItems.length === 0}
            className="flex flex-col items-center justify-center py-2 px-2 bg-gradient-to-b from-indigo-50/90 to-violet-50/70 border border-indigo-200 rounded-lg hover:border-indigo-400 hover:from-indigo-100 hover:to-violet-100 transition-all gap-1 text-center text-[11px] font-sans font-bold text-indigo-900 shadow-sm disabled:opacity-40"
            title="Cobro a cuotas sin interés mediante Cashea (BNPL)"
          >
            <div className="flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5 text-yellow-500 animate-pulse" />
              <CreditCard className="w-3.5 h-3.5 text-indigo-600" />
            </div>
            Cobro Cashea
          </button>

          <button
            onClick={() => setShowConciliacionModal(true)}
            disabled={!cajaAbierta}
            className="flex flex-col items-center justify-center py-2 px-2 bg-gradient-to-b from-rose-50/90 to-red-50/70 border border-rose-200 rounded-lg hover:border-rose-400 hover:from-rose-100 hover:to-red-100 transition-all gap-1 text-center text-[11px] font-sans font-bold text-rose-900 shadow-sm disabled:opacity-40"
            title="Validar acreditación de Pago Móvil en Banco de Venezuela"
          >
            <div className="flex items-center gap-1">
              <Landmark className="w-3.5 h-3.5 text-rose-600" />
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            </div>
            Conciliación Pago Móvil
          </button>

        </div>

        {/* BIG COBRAR ACTION BUTTON - WinterPOS Blue */}
        <button
          onClick={handleOpenCheckout}
          disabled={saleItems.length === 0 || !cajaAbierta}
          className="w-full bg-winter-blueBtn hover:bg-winter-blueBtnHover disabled:bg-slate-300 disabled:text-slate-500 text-white font-black text-xs tracking-wider py-2.5 rounded-xl transition-all shadow-[0_4px_12px_rgba(11,95,165,0.2)] flex items-center justify-center gap-2 select-none font-sans"
        >
          <ShoppingBag className="w-4 h-4" />
          COBRAR (F12)
        </button>

        {/* TICKETS EN ESPERA CONTROLS */}
        <div className="space-y-1.5 pt-1.5 border-t border-slate-200 mt-1 flex flex-col gap-1">
          {saleItems.length > 0 && (
            <button
              onClick={handlePutOnHold}
              className="w-full bg-amber-500 hover:bg-amber-600 text-white py-1.5 rounded-lg text-xs font-sans font-bold transition-all flex items-center justify-center gap-1.5 shadow-sm"
              title="Poner venta actual en espera"
            >
              <Clock className="w-3.5 h-3.5" />
              Poner en Espera
            </button>
          )}

          {ticketsOnHold.length > 0 && (
            <button
              onClick={() => setShowOnHoldModal(true)}
              className="w-full bg-slate-700 hover:bg-slate-800 text-white py-1.5 rounded-lg text-xs font-sans font-bold transition-all flex items-center justify-center gap-1.5 shadow-sm relative"
              title="Ver ventas en espera"
            >
              <ListOrdered className="w-3.5 h-3.5 text-sky-400" />
              <span>Tickets en Espera</span>
              <span className="absolute -top-1.5 -right-1.5 bg-red-650 text-white text-[9px] font-black w-4.5 h-4.5 rounded-full flex items-center justify-center border border-white animate-bounce">
                {ticketsOnHold.length}
              </span>
            </button>
          )}

          {/* BOTÓN LIMPIAR PANTALLA (TECLA END / FIN) */}
          <button
            type="button"
            onClick={handleClearSale}
            disabled={saleItems.length === 0}
            className={`w-full py-2 rounded-xl text-xs font-sans font-black transition-all flex items-center justify-center gap-2 shadow-sm ${saleItems.length > 0
                ? 'bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 active:scale-95 cursor-pointer'
                : 'bg-slate-100 text-slate-400 border border-slate-200 opacity-60 cursor-not-allowed'
              }`}
            title="Limpiar todos los productos de la pantalla y cancelar venta actual (Tecla End / Fin)"
          >
            <Trash2 className="w-4 h-4 text-rose-500" />
            <span>LIMPIAR PANTALLA (End)</span>
          </button>
        </div>

      </div>

      {/* MODAL: CAJA APERTURA - Ultra-Modern High Visibility Styled with Focus Trap */}
      {showAperturaModal && (
        <div
          onKeyDown={(e) => {
            if (e.key === 'Tab') {
              const container = e.currentTarget;
              const focusable = Array.from(
                container.querySelectorAll<HTMLElement>(
                  'input:not([disabled]):not([tabindex="-1"]), button:not([disabled]):not([tabindex="-1"])'
                )
              );
              if (focusable.length === 0) return;
              const first = focusable[0];
              const last = focusable[focusable.length - 1];

              if (e.shiftKey) {
                if (document.activeElement === first || !container.contains(document.activeElement)) {
                  e.preventDefault();
                  last.focus();
                }
              } else {
                if (document.activeElement === last || !container.contains(document.activeElement)) {
                  e.preventDefault();
                  first.focus();
                }
              }
            } else if (e.key === 'Escape') {
              e.preventDefault();
              onLogout();
            }
          }}
          className="fixed inset-0 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4 z-50 font-sans text-slate-800 animate-fade-in"
        >
          <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden w-full max-w-[480px] shadow-[0_25px_50px_-12px_rgba(0,0,0,0.3)] flex flex-col">

            {/* Top Accent Gradient Line */}
            <div className="h-1.5 w-full bg-gradient-to-r from-emerald-500 via-sky-500 to-indigo-600 flex-shrink-0" />

            <div className="p-5 sm:p-6 space-y-4">

              {/* HEADER SECTION */}
              <div className="text-center space-y-2">
                <div className="inline-flex p-3 bg-gradient-to-br from-emerald-50 to-teal-100 border border-emerald-200 rounded-2xl shadow-inner text-emerald-600">
                  <Banknote className="w-7 h-7 animate-pulse" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-black tracking-wide text-slate-900 uppercase">
                    Apertura de Caja Registradora
                  </h3>
                  <p className="text-xs text-slate-500 font-medium mt-0.5">
                    Indique los fondos físicos en gaveta al inicio del turno
                  </p>
                </div>

                {/* Station & Cashier Info Pills */}
                <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1 text-[11px] font-semibold text-slate-600">
                  <span className="bg-slate-100 border border-slate-250 px-2.5 py-0.5 rounded-full flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block animate-ping" />
                    Estación: <strong className="text-slate-800">{localStorage.getItem('pos_terminal_name') || 'CAJA_01'}</strong>
                  </span>
                  <span className="bg-slate-100 border border-slate-250 px-2.5 py-0.5 rounded-full flex items-center gap-1">
                    Cajero: <strong className="text-slate-800">{currentUser?.nombre || 'Operador'}</strong>
                  </span>
                  {tasaDia > 0 && (
                    <span className="bg-blue-50 border border-blue-200 text-blue-800 px-2.5 py-0.5 rounded-full flex items-center gap-1">
                      Tasa: <strong>{formatBs(tasaDia)}</strong>
                    </span>
                  )}
                </div>
              </div>

              {/* FORM CONTROLS */}
              <form onSubmit={handleSaveApertura} className="space-y-3.5">

                {/* 1. DÓLARES USD INPUT CARD */}
                <div className="bg-gradient-to-br from-emerald-50/70 via-emerald-50/30 to-white border-2 border-emerald-300 hover:border-emerald-500 focus-within:border-emerald-600 focus-within:ring-4 focus-within:ring-emerald-500/25 focus-within:shadow-md rounded-xl p-3.5 transition-all shadow-sm">
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-black text-emerald-950 flex items-center gap-1.5 uppercase tracking-wide">
                      <DollarSign className="w-4 h-4 text-emerald-600" />
                      Efectivo en Dólares ($ USD)
                    </label>
                    <span className="text-[10px] font-extrabold bg-emerald-100/90 text-emerald-800 px-2 py-0.5 rounded-md border border-emerald-200/80">
                      Billetes Enteros
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="bg-emerald-600 text-white font-black font-mono text-xl px-3.5 py-2 rounded-lg flex items-center justify-center shadow-sm select-none">
                      $
                    </div>
                    <div className="relative flex-1">
                      <input
                        autoFocus
                        type="text"
                        inputMode="numeric"
                        placeholder="0"
                        value={aperturaUsdVal ? parseInt(aperturaUsdVal.replace(/\D/g, '') || '0', 10).toLocaleString('es-VE') : ''}
                        onChange={(e) => {
                          const digits = e.target.value.replace(/\D/g, '');
                          setAperturaUsdVal(digits);
                        }}
                        className="w-full bg-white border-2 border-emerald-200 rounded-lg px-3 py-2 text-3xl sm:text-4xl font-black font-mono text-emerald-950 text-right tracking-tight focus:outline-none focus:border-emerald-600 focus:ring-4 focus:ring-emerald-400/40 focus:bg-emerald-50/20 shadow-inner transition-all"
                      />
                      {aperturaUsdVal !== '' && aperturaUsdVal !== '0' && (
                        <button
                          type="button"
                          tabIndex={-1}
                          onClick={() => setAperturaUsdVal('')}
                          className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-rose-500 p-1 rounded transition-colors"
                          title="Limpiar monto en $"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                    <span className="text-xs font-black font-mono text-emerald-800 bg-emerald-100/80 px-2 py-2.5 rounded-lg border border-emerald-200 select-none">
                      USD
                    </span>
                  </div>
                </div>

                {/* 2. BOLÍVARES VES INPUT CARD */}
                <div className="bg-gradient-to-br from-indigo-50/70 via-indigo-50/30 to-white border-2 border-indigo-300 hover:border-indigo-500 focus-within:border-indigo-600 focus-within:ring-4 focus-within:ring-indigo-500/25 focus-within:shadow-md rounded-xl p-3.5 transition-all shadow-sm">
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-black text-indigo-950 flex items-center gap-1.5 uppercase tracking-wide">
                      <Coins className="w-4 h-4 text-indigo-600" />
                      Efectivo en Bolívares (Bs VES)
                    </label>
                    <span className="text-[10px] font-extrabold bg-indigo-100/90 text-indigo-800 px-2 py-0.5 rounded-md border border-indigo-200/80">
                      Billetes Enteros
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="bg-indigo-600 text-white font-black font-mono text-base px-3 py-2 rounded-lg flex items-center justify-center shadow-sm select-none">
                      Bs
                    </div>
                    <div className="relative flex-1">
                      <input
                        type="text"
                        inputMode="numeric"
                        placeholder="0"
                        value={aperturaVesVal ? parseInt(aperturaVesVal.replace(/\D/g, '') || '0', 10).toLocaleString('es-VE') : ''}
                        onChange={(e) => {
                          const digits = e.target.value.replace(/\D/g, '');
                          setAperturaVesVal(digits);
                        }}
                        className="w-full bg-white border-2 border-indigo-200 rounded-lg px-3 py-2 text-3xl sm:text-4xl font-black font-mono text-indigo-950 text-right tracking-tight focus:outline-none focus:border-indigo-600 focus:ring-4 focus:ring-indigo-400/40 focus:bg-indigo-50/20 shadow-inner transition-all"
                      />
                      {aperturaVesVal !== '' && aperturaVesVal !== '0' && (
                        <button
                          type="button"
                          tabIndex={-1}
                          onClick={() => setAperturaVesVal('')}
                          className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-rose-500 p-1 rounded transition-colors"
                          title="Limpiar monto en Bs"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                    <span className="text-xs font-black font-mono text-indigo-800 bg-indigo-100/80 px-2 py-2.5 rounded-lg border border-indigo-200 select-none">
                      VES
                    </span>
                  </div>
                </div>

                {/* 3. RESUMEN EN VIVO DE FONDO EN CAJA */}
                <div className="bg-slate-50 border border-slate-250 rounded-xl p-2.5 flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <Calculator className="w-4 h-4 text-slate-500" />
                    <span className="text-slate-600 font-bold">Total Inicial en Gaveta:</span>
                  </div>
                  <div className="text-right font-mono font-black text-sm">
                    <span className="text-slate-900">
                      ${parseInt(aperturaUsdVal.replace(/\D/g, '') || '0', 10).toLocaleString('es-VE')} USD
                    </span>
                    <span className="text-slate-400 mx-1.5">+</span>
                    <span className="text-indigo-700">
                      Bs {parseInt(aperturaVesVal.replace(/\D/g, '') || '0', 10).toLocaleString('es-VE')} VES
                    </span>
                  </div>
                </div>

                {/* 4. BOTONES DE ACCIÓN CON FOCO DE ALTO CONTRASTE */}
                <div className="space-y-2 pt-1">
                  <button
                    type="submit"
                    className="w-full bg-gradient-to-r from-winter-blueBtn to-indigo-700 hover:from-winter-blueBtnHover hover:to-indigo-800 focus:from-winter-blueBtnHover focus:to-indigo-900 text-white py-3.5 rounded-xl font-black font-sans text-xs sm:text-sm tracking-wider transition-all shadow-lg shadow-blue-500/25 flex items-center justify-center gap-2 active:scale-[0.99] cursor-pointer focus:outline-none focus:ring-4 focus:ring-blue-400 focus:ring-offset-2 focus:scale-[1.02] border-2 border-transparent focus:border-white"
                  >
                    <CheckCircle2 className="w-5 h-5 text-emerald-300" />
                    CONFIRMAR E INICIAR APERTURA (Enter)
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setUserDismissedApertura(true);
                      setShowAperturaModal(false);
                    }}
                    className="w-full bg-amber-500 hover:bg-amber-600 focus:bg-amber-600 text-slate-950 font-black py-2.5 rounded-xl font-sans text-xs tracking-wider transition-all shadow-sm flex items-center justify-center gap-2 active:scale-[0.99] cursor-pointer focus:outline-none focus:ring-4 focus:ring-amber-400 focus:ring-offset-2 focus:scale-[1.02] border-2 border-transparent focus:border-slate-900"
                  >
                    <Eye className="w-4 h-4" />
                    INGRESAR EN MODO CONSULTA (SIN APERTURA)
                  </button>

                  <button
                    type="button"
                    onClick={onLogout}
                    className="w-full bg-slate-100 hover:bg-slate-200 focus:bg-rose-50 text-slate-600 focus:text-rose-950 border-2 border-slate-300 focus:border-rose-400 py-2 rounded-xl font-bold font-sans text-xs tracking-wider transition-all flex items-center justify-center gap-2 cursor-pointer focus:outline-none focus:ring-4 focus:ring-rose-400 focus:ring-offset-2 focus:scale-[1.02]"
                  >
                    <LogOut className="w-4 h-4" />
                    CANCELAR Y CERRAR SESIÓN (Esc)
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: CHECKOUT - Light Styled */}
      {showCheckoutModal && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fade-in font-mono text-slate-800">
          <div ref={checkoutModalRef} className="bg-white border border-slate-200 rounded-xl overflow-hidden w-full max-w-3xl shadow-2xl flex flex-col my-auto max-h-[92vh]">

            <div className="bg-slate-100 border-b border-slate-250 px-6 py-3.5 flex justify-between items-center flex-shrink-0">
              <div className="flex items-center gap-3">
                <span className="text-xs font-black text-slate-700 tracking-widest uppercase flex items-center gap-1.5">
                  <Calculator className="w-4 h-4 text-winter-blueBtn" />
                  Liquidación (Checkout)
                </span>

                {/* DOCUMENT TYPE BADGE IN MODAL */}
                <div className="flex items-center bg-white border border-slate-250 rounded-lg p-0.5 shadow-2xs">
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => setTipoDocumento('FACTURA_FISCAL')}
                    className={`px-2.5 py-0.5 rounded text-[10px] font-sans font-extrabold flex items-center gap-1 transition-all ${tipoDocumento === 'FACTURA_FISCAL'
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'text-slate-500 hover:text-slate-800'
                      }`}
                  >
                    <ShieldCheck className="w-3 h-3" />
                    Fiscal SENIAT
                  </button>
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => {
                      if (!canEmitNoFiscal) {
                        showAlert('No posee permisos para emitir comprobantes no fiscales.', 'Acceso Restringido', 'error');
                        return;
                      }
                      setTipoDocumento('NOTA_ENTREGA');
                    }}
                    className={`px-2.5 py-0.5 rounded text-[10px] font-sans font-extrabold flex items-center gap-1 transition-all ${tipoDocumento === 'NOTA_ENTREGA'
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'text-slate-500 hover:text-slate-800'
                      }`}
                  >
                    <FileText className="w-3 h-3" />
                    Nota Entrega
                  </button>
                </div>
              </div>
              <button
                type="button"
                tabIndex={-1}
                onClick={() => setShowCheckoutModal(false)}
                className="text-slate-400 hover:text-slate-700 focus:outline-none p-1 rounded"
              >
                ✕
              </button>
            </div>

            <div className="overflow-y-auto p-5 grid grid-cols-1 md:grid-cols-2 gap-5 items-start">

              {/* Payments Form */}
              <div className="space-y-3.5">
                <div className="flex justify-between items-center border-b border-slate-200 pb-1.5 mb-1 font-sans">
                  <h3 className="text-xs font-black text-slate-600 uppercase tracking-widest">
                    Métodos de Cobro
                  </h3>
                  <span
                    onClick={resetPaymentFields}
                    tabIndex={-1}
                    title="Presione 'L' para limpiar todos los montos de cobro"
                    className="text-[10px] font-black text-red-600 bg-red-50 border border-red-200 px-2.5 py-1 rounded flex items-center gap-1.5 cursor-pointer select-none hover:bg-red-100 transition-all whitespace-nowrap"
                  >
                    <span>🧹 Limpiar</span>
                    <span className="bg-red-200/70 text-red-800 px-1 py-0.2 rounded text-[9px] font-mono font-bold">(L)</span>
                  </span>
                </div>

                {/* ROW 1: EFECTIVO (USD & VES Side by Side) */}
                <div className="grid grid-cols-2 gap-3">
                  {isPaymentMethodActive('efectivo_usd') && (
                    <div className={isPaymentSettled && cashUSDVal <= 0 ? 'opacity-50' : ''}>
                      <label className={`text-[11.5px] mb-1 font-sans flex items-center justify-between gap-1 leading-none ${cashUSDVal > 0 ? 'text-emerald-800 font-black' : 'text-slate-700 font-bold'}`}>
                        <span className="flex items-center gap-1.5 min-w-0">
                          <DollarSign className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0" />
                          <span className="truncate">Efectivo ($ USD)</span>
                        </span>
                        {cashUSDVal > 0 && <span className="text-[8px] bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded font-sans uppercase font-black tracking-tight whitespace-nowrap flex-shrink-0">✓ EN USO</span>}
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="0.00"
                        value={payCashUSD}
                        disabled={isPaymentSettled && cashUSDVal <= 0}
                        onChange={(e) => {
                          const val = e.target.value.replace(',', '.');
                          if (/^[0-9]*\.?[0-9]*$/.test(val) || val === '') {
                            setPayCashUSD(val);
                          }
                        }}
                        onKeyDown={(e) => handlePaymentKeyDown(e, 'cashUSD')}
                        className={`w-full border-2 rounded-lg py-1.5 px-3 pos-payment-input font-mono font-black tracking-tight placeholder:font-normal placeholder:text-sm placeholder:text-slate-400 focus:bg-amber-50 focus:border-sky-600 focus:ring-4 focus:ring-sky-500/40 focus:shadow-md focus:outline-none disabled:opacity-40 disabled:bg-slate-100 disabled:border-slate-200 disabled:cursor-not-allowed transition-all ${cashUSDVal > 0
                            ? 'bg-emerald-50 border-emerald-500 text-emerald-950 ring-2 ring-emerald-400/40 shadow-sm'
                            : 'bg-slate-50 border-slate-300 font-bold text-slate-800'
                          }`}
                      />
                    </div>
                  )}

                  {isPaymentMethodActive('efectivo_ves') && (
                    <div className={isPaymentSettled && cashVESVal <= 0 ? 'opacity-50' : ''}>
                      <label className={`text-[11.5px] mb-1 font-sans flex items-center justify-between gap-1 leading-none ${cashVESVal > 0 ? 'text-purple-900 font-black' : 'text-slate-700 font-bold'}`}>
                        <span className="flex items-center gap-1.5 min-w-0">
                          <Coins className="w-3.5 h-3.5 text-purple-600 flex-shrink-0" />
                          <span className="truncate">Efectivo (Bs VES)</span>
                        </span>
                        {cashVESVal > 0 && <span className="text-[8px] bg-purple-100 text-purple-800 px-1.5 py-0.5 rounded font-sans uppercase font-black tracking-tight whitespace-nowrap flex-shrink-0">✓ EN USO</span>}
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="0.00"
                        value={payCashVES}
                        disabled={isPaymentSettled && cashVESVal <= 0}
                        onChange={(e) => {
                          const val = e.target.value.replace(',', '.');
                          if (/^[0-9]*\.?[0-9]*$/.test(val) || val === '') {
                            setPayCashVES(val);
                          }
                        }}
                        onKeyDown={(e) => handlePaymentKeyDown(e, 'cashVES')}
                        className={`w-full border-2 rounded-lg py-1.5 px-3 pos-payment-input font-mono font-black tracking-tight placeholder:font-normal placeholder:text-sm placeholder:text-slate-400 focus:bg-amber-50 focus:border-sky-600 focus:ring-4 focus:ring-sky-500/40 focus:shadow-md focus:outline-none disabled:opacity-40 disabled:bg-slate-100 disabled:border-slate-200 disabled:cursor-not-allowed transition-all ${cashVESVal > 0
                            ? 'bg-emerald-50 border-emerald-500 text-purple-950 ring-2 ring-emerald-400/40 shadow-sm'
                            : 'bg-slate-50 border-slate-300 font-bold text-slate-800'
                          }`}
                      />
                    </div>
                  )}
                </div>

                {/* ROW 2: PAGO MÓVIL & BIOPAGO (Side by Side) */}
                <div className="grid grid-cols-2 gap-3 border-t border-slate-200 pt-2">
                  {isPaymentMethodActive('pago_movil') && (
                    <div className={`space-y-1 ${isPaymentSettled && pagoMovilVESVal <= 0 ? 'opacity-50' : ''}`}>
                      <label className={`text-[11.5px] font-sans flex items-center justify-between gap-1 leading-none ${pagoMovilVESVal > 0 ? 'text-emerald-800 font-black' : 'text-emerald-700 font-bold'}`}>
                        <span className="flex items-center gap-1.5 min-w-0">
                          <Smartphone className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0" />
                          <span className="truncate">Pago Móvil (Bs VES)</span>
                        </span>
                        {pagoMovilVESVal > 0 && <span className="text-[8px] bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded font-sans uppercase font-black tracking-tight whitespace-nowrap flex-shrink-0">✓ EN USO</span>}
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="0.00"
                        value={payPagoMovilVES}
                        disabled={isPaymentSettled && pagoMovilVESVal <= 0}
                        onChange={(e) => {
                          const val = e.target.value.replace(',', '.');
                          if (/^[0-9]*\.?[0-9]*$/.test(val) || val === '') {
                            setPayPagoMovilVES(val);
                          }
                        }}
                        onKeyDown={(e) => handlePaymentKeyDown(e, 'pagoMovilVES')}
                        className={`w-full border-2 rounded-lg py-1.5 px-3 pos-payment-input font-mono font-black tracking-tight placeholder:font-normal placeholder:text-sm placeholder:text-slate-400 focus:bg-amber-50 focus:border-sky-600 focus:ring-4 focus:ring-sky-500/40 focus:shadow-md focus:outline-none disabled:opacity-40 disabled:bg-slate-100 disabled:border-slate-200 disabled:cursor-not-allowed transition-all ${pagoMovilVESVal > 0
                            ? 'bg-emerald-50 border-emerald-500 text-slate-950 ring-2 ring-emerald-400/40 shadow-sm'
                            : 'bg-slate-50 border-slate-300 font-bold text-slate-800'
                          }`}
                      />
                    </div>
                  )}

                  {isPaymentMethodActive('biopago') && (
                    <div className={`space-y-1 ${isPaymentSettled && biopagoVESVal <= 0 ? 'opacity-50' : ''}`}>
                      <label className={`text-[11.5px] font-sans flex items-center justify-between gap-1 leading-none ${biopagoVESVal > 0 ? 'text-purple-900 font-black' : 'text-purple-800 font-bold'}`}>
                        <span className="flex items-center gap-1.5 min-w-0">
                          <Fingerprint className="w-3.5 h-3.5 text-purple-600 flex-shrink-0" />
                          <span className="truncate">Biopago (Bs VES)</span>
                        </span>
                        {biopagoVESVal > 0 && <span className="text-[8px] bg-purple-100 text-purple-800 px-1.5 py-0.5 rounded font-sans uppercase font-black tracking-tight whitespace-nowrap flex-shrink-0">✓ EN USO</span>}
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="0.00"
                        value={payBiopagoVES}
                        disabled={isPaymentSettled && biopagoVESVal <= 0}
                        onChange={(e) => {
                          const val = e.target.value.replace(',', '.');
                          if (/^[0-9]*\.?[0-9]*$/.test(val) || val === '') {
                            setPayBiopagoVES(val);
                          }
                        }}
                        onKeyDown={(e) => handlePaymentKeyDown(e, 'biopagoVES')}
                        className={`w-full border-2 rounded-lg py-1.5 px-3 pos-payment-input font-mono font-black tracking-tight placeholder:font-normal placeholder:text-sm placeholder:text-slate-400 focus:bg-amber-50 focus:border-sky-600 focus:ring-4 focus:ring-sky-500/40 focus:shadow-md focus:outline-none disabled:opacity-40 disabled:bg-slate-100 disabled:border-slate-200 disabled:cursor-not-allowed transition-all ${biopagoVESVal > 0
                            ? 'bg-emerald-50 border-emerald-500 text-slate-950 ring-2 ring-emerald-400/40 shadow-sm'
                            : 'bg-slate-50 border-slate-300 font-bold text-slate-800'
                          }`}
                      />
                    </div>
                  )}
                </div>

                {/* Pago Movil Bank & Reference details expansion */}
                {pagoMovilVESVal > 0 && isPaymentMethodActive('pago_movil') && (
                  <div className="bg-emerald-50/70 border border-emerald-200 p-2.5 rounded-lg space-y-1.5 animate-fade-in">
                    <span className="text-[10px] font-black text-emerald-800 uppercase block font-sans">Datos de Pago Móvil:</span>
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={bankPagoMovil}
                        onChange={(e) => setBankPagoMovil(e.target.value)}
                        className="bg-white border-2 border-slate-300 text-xs p-2 rounded-lg text-slate-800 font-bold outline-none focus:bg-amber-50 focus:border-sky-600 focus:ring-4 focus:ring-sky-500/40 font-sans transition-all"
                      >
                        <option value="">Banco Emisor...</option>
                        {venezuelanBanks.map(b => <option key={b} value={b}>{b}</option>)}
                      </select>
                      <input
                        type="text"
                        placeholder="N° Referencia (>3 dig)..."
                        value={refPagoMovil}
                        onChange={(e) => setRefPagoMovil(e.target.value)}
                        className="bg-white border-2 border-slate-300 p-2 rounded-lg text-sm font-bold text-yellow-800 outline-none focus:bg-amber-50 focus:border-sky-600 focus:ring-4 focus:ring-sky-500/40 transition-all font-mono"
                      />
                    </div>
                    {!isPagoMovilValid && (
                      <span className="text-[9.5px] text-red-500 font-bold block mt-1 font-sans">
                        * Ingrese Banco y Referencia (mín. 4 caracteres)
                      </span>
                    )}
                  </div>
                )}

                {/* ROW 3: DEBIT CARD & CARDS/OTHER (Side by Side) */}
                <div className="grid grid-cols-2 gap-3 border-t border-slate-200 pt-2">
                  {isPaymentMethodActive('tarjeta_ves') && (
                    <div className={isPaymentSettled && cardVESVal <= 0 ? 'opacity-50' : ''}>
                      <label className={`text-[11.5px] mb-1 font-sans flex items-center justify-between gap-1 leading-none ${cardVESVal > 0 ? 'text-slate-900 font-black' : 'text-slate-700 font-bold'}`}>
                        <span className="flex items-center gap-1.5 min-w-0">
                          <CreditCard className="w-3.5 h-3.5 text-slate-700 flex-shrink-0" />
                          <span className="truncate">Tarjeta Débito (Bs VES)</span>
                        </span>
                        {cardVESVal > 0 && <span className="text-[8px] bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded font-sans uppercase font-black tracking-tight whitespace-nowrap flex-shrink-0">✓ EN USO</span>}
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="0.00"
                        value={payCardVES}
                        disabled={isPaymentSettled && cardVESVal <= 0}
                        onChange={(e) => {
                          const val = e.target.value.replace(',', '.');
                          if (/^[0-9]*\.?[0-9]*$/.test(val) || val === '') {
                            setPayCardVES(val);
                          }
                        }}
                        onKeyDown={(e) => handlePaymentKeyDown(e, 'cardVES')}
                        className={`w-full border-2 rounded-lg py-1.5 px-3 pos-payment-input font-mono font-black tracking-tight placeholder:font-normal placeholder:text-sm placeholder:text-slate-400 focus:bg-amber-50 focus:border-sky-600 focus:ring-4 focus:ring-sky-500/40 focus:shadow-md focus:outline-none disabled:opacity-40 disabled:bg-slate-100 disabled:border-slate-200 disabled:cursor-not-allowed transition-all ${cardVESVal > 0
                            ? 'bg-emerald-50 border-emerald-500 text-slate-950 ring-2 ring-emerald-400/40 shadow-sm'
                            : 'bg-slate-50 border-slate-300 font-bold text-slate-800'
                          }`}
                      />
                    </div>
                  )}

                  {isPaymentMethodActive('tarjeta_usd') && (
                    <div className={isPaymentSettled && cardUSDVal <= 0 ? 'opacity-50' : ''}>
                      <label className={`text-[11.5px] mb-1 font-sans flex items-center justify-between gap-1 leading-none ${cardUSDVal > 0 ? 'text-blue-900 font-black' : 'text-blue-800 font-bold'}`}>
                        <span className="flex items-center gap-1.5 min-w-0">
                          <CreditCard className="w-3.5 h-3.5 text-blue-600 flex-shrink-0" />
                          <span className="truncate">Tarjeta $ (USD)</span>
                        </span>
                        {cardUSDVal > 0 && <span className="text-[8px] bg-blue-100 text-blue-800 px-1.5 py-0.5 rounded font-sans uppercase font-black tracking-tight whitespace-nowrap flex-shrink-0">✓ EN USO</span>}
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="0.00"
                        value={payCardUSD}
                        disabled={isPaymentSettled && cardUSDVal <= 0}
                        onChange={(e) => {
                          const val = e.target.value.replace(',', '.');
                          if (/^[0-9]*\.?[0-9]*$/.test(val) || val === '') {
                            setPayCardUSD(val);
                          }
                        }}
                        onKeyDown={(e) => handlePaymentKeyDown(e, 'cardUSD')}
                        className={`w-full border-2 rounded-lg py-1.5 px-3 pos-payment-input font-mono font-black tracking-tight placeholder:font-normal placeholder:text-sm placeholder:text-slate-400 focus:bg-amber-50 focus:border-sky-600 focus:ring-4 focus:ring-sky-500/40 focus:shadow-md focus:outline-none disabled:opacity-40 disabled:bg-slate-100 disabled:border-slate-200 disabled:cursor-not-allowed transition-all ${cardUSDVal > 0
                            ? 'bg-emerald-50 border-emerald-500 text-blue-950 ring-2 ring-emerald-400/40 shadow-sm'
                            : 'bg-slate-50 border-slate-300 font-bold text-slate-800'
                          }`}
                      />
                    </div>
                  )}
                </div>

                {/* Binance & PayPal side by side if active */}
                {(isPaymentMethodActive('binance') || isPaymentMethodActive('paypal')) && (
                  <div className="grid grid-cols-2 gap-3 border-t border-slate-200 pt-2">
                    {isPaymentMethodActive('binance') && (
                      <div className={isPaymentSettled && binanceUSDVal <= 0 ? 'opacity-50' : ''}>
                        <label className={`text-[11.5px] mb-1 font-sans flex items-center justify-between gap-1 leading-none ${binanceUSDVal > 0 ? 'text-yellow-900 font-black' : 'text-yellow-800 font-bold'}`}>
                          <span className="flex items-center gap-1.5 min-w-0">
                            <Wallet className="w-3.5 h-3.5 text-yellow-600 flex-shrink-0" />
                            <span className="truncate">Binance ($ USD)</span>
                          </span>
                          {binanceUSDVal > 0 && <span className="text-[8px] bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded font-sans uppercase font-black tracking-tight whitespace-nowrap flex-shrink-0">✓ EN USO</span>}
                        </label>
                        <input
                          type="text"
                          inputMode="decimal"
                          placeholder="0.00"
                          value={payBinanceUSD}
                          disabled={isPaymentSettled && binanceUSDVal <= 0}
                          onChange={(e) => {
                            const val = e.target.value.replace(',', '.');
                            if (/^[0-9]*\.?[0-9]*$/.test(val) || val === '') {
                              setPayBinanceUSD(val);
                            }
                          }}
                          onKeyDown={(e) => handlePaymentKeyDown(e, 'binanceUSD')}
                          className={`w-full border-2 rounded-lg py-1.5 px-3 pos-payment-input font-mono font-black tracking-tight placeholder:font-normal placeholder:text-sm placeholder:text-slate-400 focus:bg-amber-50 focus:border-sky-600 focus:ring-4 focus:ring-sky-500/40 focus:shadow-md focus:outline-none disabled:opacity-40 disabled:bg-slate-100 disabled:border-slate-200 disabled:cursor-not-allowed transition-all ${binanceUSDVal > 0
                              ? 'bg-emerald-50 border-emerald-500 text-yellow-950 ring-2 ring-emerald-400/40 shadow-sm'
                              : 'bg-slate-50 border-slate-300 font-bold text-slate-800'
                            }`}
                        />
                      </div>
                    )}

                    {isPaymentMethodActive('paypal') && (
                      <div className={isPaymentSettled && paypalUSDVal <= 0 ? 'opacity-50' : ''}>
                        <label className={`text-[11.5px] mb-1 font-sans flex items-center justify-between gap-1 leading-none ${paypalUSDVal > 0 ? 'text-indigo-900 font-black' : 'text-indigo-800 font-bold'}`}>
                          <span className="flex items-center gap-1.5 min-w-0">
                            <Globe className="w-3.5 h-3.5 text-indigo-600 flex-shrink-0" />
                            <span className="truncate">PayPal ($ USD)</span>
                          </span>
                          {paypalUSDVal > 0 && <span className="text-[8px] bg-indigo-100 text-indigo-800 px-1.5 py-0.5 rounded font-sans uppercase font-black tracking-tight whitespace-nowrap flex-shrink-0">✓ EN USO</span>}
                        </label>
                        <input
                          type="text"
                          inputMode="decimal"
                          placeholder="0.00"
                          value={payPaypalUSD}
                          disabled={isPaymentSettled && paypalUSDVal <= 0}
                          onChange={(e) => {
                            const val = e.target.value.replace(',', '.');
                            if (/^[0-9]*\.?[0-9]*$/.test(val) || val === '') {
                              setPayPaypalUSD(val);
                            }
                          }}
                          onKeyDown={(e) => handlePaymentKeyDown(e, 'paypalUSD')}
                          className={`w-full border-2 rounded-lg py-1.5 px-3 pos-payment-input font-mono font-black tracking-tight placeholder:font-normal placeholder:text-sm placeholder:text-slate-400 focus:bg-amber-50 focus:border-sky-600 focus:ring-4 focus:ring-sky-500/40 focus:shadow-md focus:outline-none disabled:opacity-40 disabled:bg-slate-100 disabled:border-slate-200 disabled:cursor-not-allowed transition-all ${paypalUSDVal > 0
                              ? 'bg-emerald-50 border-emerald-500 text-indigo-950 ring-2 ring-emerald-400/40 shadow-sm'
                              : 'bg-slate-50 border-slate-300 font-bold text-slate-800'
                            }`}
                        />
                      </div>
                    )}
                  </div>
                )}

                {/* Client Credit limit option */}
                {isPaymentMethodActive('credito') && selectedClient && (selectedClient.limite_credito || 0) > 0 && (
                  <div className={`border-t border-slate-200 pt-2 space-y-1 ${isPaymentSettled && creditUSDVal <= 0 ? 'opacity-50' : ''}`}>
                    <label className={`text-[11.5px] font-sans flex items-center justify-between gap-1 leading-none ${creditUSDVal > 0 ? 'text-red-900 font-black' : 'text-red-700 font-bold'}`}>
                      <span className="flex items-center gap-1.5 min-w-0">
                        <CalendarClock className="w-3.5 h-3.5 text-red-600 flex-shrink-0" />
                        <span className="truncate">Financiar a Crédito ($ USD)</span>
                      </span>
                      {creditUSDVal > 0 && <span className="text-[8px] bg-red-100 text-red-800 px-1.5 py-0.5 rounded font-sans uppercase font-black tracking-tight whitespace-nowrap flex-shrink-0">✓ EN USO</span>}
                    </label>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder={`Máx $${(selectedClient?.credito_disponible || 0).toFixed(2)}`}
                        value={payCreditUSD}
                        disabled={isPaymentSettled && creditUSDVal <= 0}
                        onChange={(e) => {
                          const val = e.target.value.replace(',', '.');
                          if (/^[0-9]*\.?[0-9]*$/.test(val) || val === '') {
                            let numVal = parseFloat(val);
                            const totalPaidExcludingCreditUSD =
                              (parseFloat(payCashUSD) || 0) +
                              ((parseFloat(payCashVES) || 0) / tasaDia) +
                              ((parseFloat(payCardVES) || 0) / tasaDia) +
                              ((parseFloat(payPagoMovilVES) || 0) / tasaDia) +
                              ((parseFloat(payBiopagoVES) || 0) / tasaDia);
                            const remainingToPay = Math.max(0, totalUSD - totalPaidExcludingCreditUSD);

                            if (!isNaN(numVal) && numVal > remainingToPay) {
                              setPayCreditUSD(remainingToPay.toFixed(2));
                            } else {
                              setPayCreditUSD(val);
                            }
                          }
                        }}
                        onKeyDown={(e) => handlePaymentKeyDown(e, 'creditUSD')}
                        className={`flex-grow border-2 rounded-lg py-1.5 px-3 pos-payment-input font-mono font-black tracking-tight placeholder:font-normal placeholder:text-xs placeholder:text-slate-400 focus:bg-amber-50 focus:border-sky-600 focus:ring-4 focus:ring-sky-500/40 focus:shadow-md focus:outline-none transition-all ${creditUSDVal > 0
                            ? 'bg-emerald-50 border-emerald-500 text-red-950 ring-2 ring-emerald-400/40 shadow-sm'
                            : 'bg-slate-50 border-slate-300 font-bold text-slate-800'
                          }`}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const totalPaidExcludingCreditUSD =
                            (parseFloat(payCashUSD) || 0) +
                            ((parseFloat(payCashVES) || 0) / tasaDia) +
                            ((parseFloat(payCardVES) || 0) / tasaDia) +
                            ((parseFloat(payPagoMovilVES) || 0) / tasaDia) +
                            ((parseFloat(payBiopagoVES) || 0) / tasaDia);
                          const remainingToPay = Math.max(0, totalUSD - totalPaidExcludingCreditUSD);
                          setPayCreditUSD(remainingToPay.toFixed(2));
                        }}
                        className="bg-red-50 border border-red-200 hover:bg-red-100 text-red-650 px-2.5 rounded font-bold font-sans text-xs tracking-wider transition-all whitespace-nowrap flex items-center justify-center cursor-pointer"
                        title="Completar el saldo restante con crédito"
                      >
                        Completar
                      </button>
                    </div>
                    {!isCreditValid && (
                      <span className="text-[9.5px] text-red-550 font-bold block mt-1 font-sans">
                        * Límite de crédito excedido (máx: ${(selectedClient?.credito_disponible || 0).toFixed(2)} USD)
                      </span>
                    )}
                    <span className="text-[9px] text-slate-500 block font-sans">
                      * El saldo pendiente del cliente se incrementará al confirmar la venta.
                    </span>
                  </div>
                )}

                {/* CASHEA BNPL PAYMENT METHOD */}
                {isPaymentMethodActive('cashea') && (
                  <div className={`border-t border-slate-200 pt-2 space-y-1.5 ${isPaymentSettled && casheaUSDVal <= 0 ? 'opacity-50' : ''}`}>
                    <label className={`text-[11.5px] font-sans flex items-center justify-between gap-1 leading-none ${casheaUSDVal > 0 ? 'text-indigo-950 font-black' : 'text-indigo-800 font-bold'}`}>
                      <span className="flex items-center gap-1.5 min-w-0">
                        <Sparkles className="w-3.5 h-3.5 text-yellow-500 flex-shrink-0" />
                        <span className="truncate">Cashea - Financiado ($ USD)</span>
                      </span>
                      {casheaUSDVal > 0 && <span className="text-[8px] bg-indigo-100 text-indigo-800 px-1.5 py-0.5 rounded font-sans uppercase font-black tracking-tight whitespace-nowrap flex-shrink-0">✓ EN USO</span>}
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="Monto Cashea ($)"
                        value={payCasheaUSD}
                        disabled={isPaymentSettled && casheaUSDVal <= 0}
                        onChange={(e) => {
                          const val = e.target.value.replace(',', '.');
                          if (/^[0-9]*\.?[0-9]*$/.test(val) || val === '') {
                            setPayCasheaUSD(val);
                          }
                        }}
                        onKeyDown={(e) => handlePaymentKeyDown(e, 'casheaUSD')}
                        className={`w-full border-2 rounded-lg py-1.5 px-3 pos-payment-input font-mono font-black tracking-tight placeholder:font-normal placeholder:text-xs placeholder:text-slate-400 focus:bg-amber-50 focus:border-indigo-600 focus:ring-4 focus:ring-indigo-500/40 focus:shadow-md focus:outline-none transition-all ${casheaUSDVal > 0
                            ? 'bg-indigo-50 border-indigo-500 text-indigo-950 ring-2 ring-indigo-400/40 shadow-sm'
                            : 'bg-slate-50 border-slate-300 font-bold text-slate-800'
                          }`}
                      />
                      <input
                        type="text"
                        placeholder="Código Orden Cashea..."
                        value={refCashea}
                        onChange={(e) => setRefCashea(e.target.value.toUpperCase())}
                        disabled={casheaUSDVal <= 0}
                        className="w-full border-2 border-slate-300 rounded-lg py-1.5 px-2.5 font-mono font-bold text-xs uppercase bg-white text-indigo-900 outline-none focus:border-indigo-600 focus:ring-2 focus:ring-indigo-500/30 disabled:bg-slate-100 disabled:cursor-not-allowed"
                      />
                    </div>
                  </div>
                )}

                {/* BOTONERÍA DE COBRAR: UBICADA JUSTO DEBAJO DEL ÚLTIMO INPUT DE MÉTODO DE PAGO */}
                <div className="space-y-2.5 pt-3 border-t-2 border-slate-200">
                  <div className={`p-3 rounded-lg border text-center font-bold tracking-wider font-sans text-xs ${canConfirmCheckout
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-800 font-black text-sm'
                      : 'bg-red-50 border-red-200 text-red-700 font-black'
                    }`}>
                    {canConfirmCheckout
                      ? '✓ PAGO COMPLETO Y VALIDADO'
                      : (totalPaidUSD < totalUSD
                        ? 'INGRESE LOS MEDIOS DE PAGO'
                        : (!isPagoMovilValid || !isBiopagoValid
                          ? 'VERIFIQUE BANCO Y REFERENCIA'
                          : 'CRÉDITO EXCEDIDO'))}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      tabIndex={canConfirmCheckout ? 0 : -1}
                      onClick={() => handleConfirmCheckout(true)}
                      disabled={!canConfirmCheckout || isSubmittingSale}
                      className={`py-3.5 px-3 rounded-xl font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 font-sans focus:outline-none cursor-pointer disabled:cursor-not-allowed active:scale-[0.98] ${canConfirmCheckout
                          ? 'bg-sky-600 hover:bg-sky-500 text-white shadow-sm focus:ring-4 focus:ring-sky-300 focus:bg-sky-700'
                          : 'bg-slate-300 text-slate-500'
                        }`}
                    >
                      {isSubmittingSale ? (
                        <>
                          <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin flex-shrink-0" />
                          <span>Procesando...</span>
                        </>
                      ) : (
                        <>
                          <Ticket className="w-4 h-4" />
                          <span>Cobrar con Ticket</span>
                        </>
                      )}
                    </button>

                    <button
                      ref={confirmCheckoutBtnRef}
                      type="button"
                      tabIndex={canConfirmCheckout ? 0 : -1}
                      onClick={() => handleConfirmCheckout(false)}
                      disabled={!canConfirmCheckout || isSubmittingSale}
                      className={`py-3.5 px-3 rounded-xl font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 font-sans focus:outline-none cursor-pointer disabled:cursor-not-allowed active:scale-[0.98] ${canConfirmCheckout
                          ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg ring-4 ring-emerald-400/50 focus:ring-4 focus:ring-emerald-300 focus:bg-emerald-700'
                          : 'bg-slate-300 text-slate-500'
                        }`}
                      title="Presione Enter para confirmar y cobrar sin imprimir"
                    >
                      {isSubmittingSale ? (
                        <>
                          <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin flex-shrink-0" />
                          <span>Guardando Venta...</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-4 h-4" />
                          <span>Cobrar Sin Imprimir (Enter)</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

              </div>

              {/* Receipt Summary Card (Right Column) */}
              <div className="flex flex-col space-y-3.5">

                <div className="bg-slate-50 border border-slate-200 p-4 rounded-xl space-y-3 shadow-xs">

                  {/* CLIENT INFO BANNER FOR OPERATOR CHECK */}
                  <div className="bg-sky-50 border border-sky-100 py-1.5 px-3 rounded-lg flex flex-col font-sans text-xs leading-tight">
                    <span className="text-[9px] text-sky-800 font-bold uppercase tracking-wider mb-0.5">Cliente Facturación</span>
                    <span className="font-black text-slate-850 uppercase">{selectedClient?.nombre || 'CONSUMIDOR FINAL'}</span>
                    <span className="font-mono font-bold text-slate-550 text-[10px] mt-0.5">{selectedClient?.cedula_rif || 'V-00000000'}</span>
                  </div>

                  <h3 className="text-xs font-black text-slate-500 uppercase tracking-widest border-b border-slate-200 pb-1.5 font-sans">
                    Resumen de Liquidación
                  </h3>

                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-550 font-sans">Subtotal USD:</span>
                      <span className="font-bold text-slate-600 font-mono">${subtotalUSD.toFixed(2)}</span>
                    </div>
                    {discountAmountUSD > 0 && (
                      <div className="flex justify-between text-xs text-red-500">
                        <span className="font-sans">Descuento USD:</span>
                        <span className="font-bold font-mono">-${discountAmountUSD.toFixed(2)}</span>
                      </div>
                    )}
                    {grossTaxableUSD > 0 && (
                      <>
                        <div className="flex justify-between text-[11px] text-slate-500">
                          <span className="font-sans">Base Imponible (G 16%):</span>
                          <span className="font-mono">${baseImponibleUSD.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between text-xs text-slate-700">
                          <span className="font-sans">IVA (16%) USD:</span>
                          <span className="font-bold font-mono">${ivaAmount.toFixed(2)}</span>
                        </div>
                      </>
                    )}
                    {netExemptUSD > 0 && (
                      <div className="flex justify-between text-xs text-emerald-700 font-medium">
                        <span className="font-sans">Monto Exento (E):</span>
                        <span className="font-bold font-mono">${netExemptUSD.toFixed(2)}</span>
                      </div>
                    )}

                    {/* HIGHLIGHTED TOTALS BOX */}
                    <div className="bg-slate-100 border border-slate-250 p-2.5 rounded-xl my-1.5 space-y-1 shadow-2xs">
                      <div className="flex justify-between items-baseline text-slate-900">
                        <span className="font-sans font-black text-xs uppercase tracking-wide">TOTAL USD:</span>
                        <span className="font-mono text-2xl font-black text-emerald-600">${totalUSD.toFixed(2)}</span>
                      </div>
                      <div className="flex justify-between items-baseline text-slate-700 border-t border-slate-200/80 pt-1">
                        <span className="font-sans font-bold text-xs uppercase tracking-wide">TOTAL VES:</span>
                        <span className="font-mono text-xl font-black text-slate-900">{formatBs(totalVES)}</span>
                      </div>
                    </div>

                    <div className="border-t border-slate-200 pt-1.5 flex justify-between text-emerald-700 font-bold text-xs">
                      <span className="font-sans">Total Pagado USD:</span>
                      <span className="font-mono font-black text-sm">${totalPaidUSD.toFixed(2)}</span>
                    </div>

                    {/* MONTO POR LIQUIDAR */}
                    <div className={`p-2.5 rounded-xl transition-all ${remainingUSD > 0
                        ? 'bg-amber-200/90 border-2 border-amber-400 shadow-sm animate-pulse'
                        : 'bg-emerald-50 border border-emerald-200'
                      }`}>
                      <div className="flex justify-between items-center text-xs">
                        <span className={`font-sans font-black ${remainingUSD > 0 ? 'text-amber-950 uppercase tracking-wide text-xs' : 'text-emerald-800'}`}>
                          {remainingUSD > 0 ? '⚠️ Monto por Liquidar:' : '✅ Total Cancelado:'}
                        </span>
                        <div className="text-right font-mono flex flex-col items-end">
                          <span className={`font-black ${remainingUSD > 0 ? 'text-red-700 text-lg' : 'text-emerald-700 text-sm'}`}>
                            ${remainingUSD.toFixed(2)} USD
                          </span>
                          {remainingUSD > 0 && (
                            <span className="text-base text-red-800 font-black font-mono mt-0.5 tracking-tight">
                              {formatBs(remainingUSD * tasaDia)} VES
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* HIGHLIGHTED CHANGE / VUELTO BOX */}
                    <div className="border-t border-dashed border-slate-250 pt-2">
                      <span className="text-[10px] text-slate-500 block font-sans uppercase tracking-wider font-bold">Diferencia / Cambio (Vuelto):</span>
                      <div className="flex justify-between items-center mt-1 bg-purple-50 border border-purple-200 px-3 py-1.5 rounded-lg font-mono">
                        <span className="text-purple-700 font-black text-2xl">
                          {formatBs(changeVES)}
                        </span>
                        <span className="text-purple-800 font-extrabold text-xs">
                          (${changeUSD.toFixed(2)} USD)
                        </span>
                      </div>
                    </div>

                    {/* MIXED CHANGE HELPER CALCULATOR */}
                    {changeUSD > 0 && (
                      <div className="bg-purple-50/60 border border-purple-100 p-2.5 rounded-lg mt-2 space-y-1.5 text-[10px] font-sans text-purple-955">
                        <div className="font-bold border-b border-purple-100 pb-0.5 uppercase tracking-wider text-[9px] text-purple-800">
                          🧮 Auxiliar Vuelto Mixto
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="text-[9.5px] text-slate-500 block mb-0.5">Entregar en USD ($)</label>
                            <input
                              type="number"
                              step="0.01"
                              max={changeUSD}
                              min="0"
                              placeholder="Monto en $"
                              value={mixedChangeUSDVal}
                              onChange={(e) => {
                                const val = parseFloat(e.target.value) || 0;
                                if (val > changeUSD) {
                                  setMixedChangeUSDVal(changeUSD.toString());
                                } else {
                                  setMixedChangeUSDVal(e.target.value);
                                }
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  if (canConfirmCheckout && !isSubmittingRef.current && !isSubmittingSale) {
                                    handleConfirmCheckout(false);
                                  }
                                }
                              }}
                              className="w-full bg-white border-2 border-purple-300 rounded p-1 font-bold font-mono text-slate-800 outline-none text-xs focus:ring-2 focus:ring-purple-400"
                            />
                          </div>
                          <div>
                            <label className="text-[9.5px] text-slate-500 block mb-0.5">Restante en VES (Bs)</label>
                            <div className="w-full bg-purple-100/50 border border-purple-200 rounded p-1 font-bold font-mono text-purple-900 text-sm">
                              {formatBs((changeUSD - (Math.min(changeUSD, Math.max(0, parseFloat(mixedChangeUSDVal) || 0)))) * tasaVuelto)}
                            </div>
                          </div>
                        </div>
                        <div className="text-[8.5px] text-slate-500 italic mt-0.5 leading-tight">
                          * Ingrese el monto en USD que devolverá en billetes. El sistema calcula la diferencia a devolver en Bolívares usando la tasa de vuelto ({formatBs(tasaVuelto, false)} Bs).
                        </div>
                      </div>
                    )}
                  </div>
                </div>

              </div>

            </div>

          </div>
        </div>
      )}

      {/* MODAL: EDITAR CANTIDAD DE ITEM */}
      {showQtyEditModal && qtyEditItem && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fade-in font-mono text-slate-800">
          <div ref={qtyEditModalRef} className="bg-white border border-slate-200 rounded-xl overflow-hidden w-full max-w-sm shadow-2xl flex flex-col">

            <div className="bg-slate-100 border-b border-slate-250 px-5 py-3.5 flex justify-between items-center">
              <span className="text-xs font-black text-slate-700 tracking-widest uppercase flex items-center gap-1.5 font-sans">
                <Calculator className="w-4 h-4 text-sky-500" />
                Modificar Cantidad
              </span>
              <button onClick={() => setShowQtyEditModal(false)} className="text-slate-400 hover:text-slate-700 focus:ring-2 focus:ring-sky-500 focus:outline-none p-1 rounded">✕</button>
            </div>

            <div className="p-5 space-y-4">
              <div className="bg-sky-50 border border-sky-100 p-3 rounded-lg text-xs leading-tight font-sans">
                <div className="font-extrabold uppercase text-sky-900 mb-0.5">{qtyEditItem.product.description}</div>
                <div className="font-mono text-slate-500 text-[10px] font-bold">Código: {qtyEditItem.product.barcode}</div>
                <div className="flex justify-between font-mono font-bold mt-2">
                  <span>Existencia disponible:</span>
                  <span className="text-sky-700">{formatStockVal(qtyEditItem.product.stock_actual, qtyEditItem.product.a_granel)}{!qtyEditItem.product.a_granel ? ' und' : ''}</span>
                </div>
              </div>

              <div>
                <label className="text-[10px] text-slate-500 block mb-1.5 font-sans font-bold uppercase tracking-wider">
                  Ingrese nueva cantidad ({qtyEditItem.product.a_granel ? 'KG / Gramos' : 'Unidades'}):
                </label>
                <input
                  type="number"
                  step={qtyEditItem.product.a_granel ? "0.001" : "1"}
                  value={qtyEditVal}
                  onChange={(e) => setQtyEditVal(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded p-2 text-xs font-bold font-mono focus:bg-white focus:ring-2 focus:ring-sky-500 focus:border-transparent focus:outline-none text-center"
                  autoFocus
                  onFocus={(e) => e.target.select()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      handleConfirmQtyEdit();
                    }
                    if (e.key === 'Escape') {
                      setShowQtyEditModal(false);
                    }
                  }}
                />
              </div>
            </div>

            <div className="bg-slate-50 px-5 py-3.5 border-t border-slate-200 flex justify-end gap-2.5">
              <button
                onClick={() => setShowQtyEditModal(false)}
                className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-lg text-xs font-bold font-sans transition-all active:scale-95 focus:ring-2 focus:ring-slate-400 focus:outline-none"
              >
                Cancelar
              </button>
              <button
                onClick={handleConfirmQtyEdit}
                className="px-4 py-2 bg-sky-600 hover:bg-sky-700 text-white rounded-lg text-xs font-bold font-sans transition-all active:scale-95 focus:ring-2 focus:ring-sky-500 focus:outline-none"
              >
                Aceptar
              </button>
            </div>

          </div>
        </div>
      )}

      {/* MODAL: CANTIDAD A GRANEL (KG / GRAMOS) */}
      {showBulkModal && bulkProduct && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fade-in font-mono text-slate-800">
          <div ref={bulkModalRef} className="bg-white border border-slate-200 rounded-xl overflow-hidden w-full max-w-sm shadow-2xl flex flex-col">

            <div className="bg-slate-100 border-b border-slate-250 px-5 py-3.5 flex justify-between items-center">
              <span className="text-xs font-black text-slate-700 tracking-widest uppercase flex items-center gap-1.5 font-sans">
                <Calculator className="w-4 h-4 text-amber-500" />
                Producto a Granel
              </span>
              <button onClick={() => setShowBulkModal(false)} className="text-slate-400 hover:text-slate-700 focus:ring-2 focus:ring-amber-500 focus:outline-none p-1 rounded">✕</button>
            </div>

            <div className="p-5 space-y-4">
              <div className="bg-amber-50 border border-amber-100 p-3 rounded-lg text-xs leading-tight font-sans">
                <div className="font-extrabold uppercase text-amber-900 mb-0.5">{bulkProduct.description}</div>
                <div className="font-mono text-slate-500 text-[10px] font-bold">Código: {bulkProduct.barcode}</div>
                <div className="flex justify-between font-mono font-bold mt-2">
                  <span>Existencia disponible:</span>
                  <span className="text-amber-700">{formatStockVal(bulkProduct.stock_actual, true)}</span>
                </div>
              </div>

              <div>
                <label className="text-[10px] text-slate-500 block mb-1.5 font-sans font-bold uppercase tracking-wider">Ingrese cantidad (KG / Gramos):</label>
                <input
                  type="number"
                  step="0.001"
                  value={bulkQtyVal}
                  onChange={(e) => setBulkQtyVal(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded p-2 text-xs font-bold font-mono focus:bg-white focus:ring-2 focus:ring-amber-500 focus:border-transparent focus:outline-none text-center"
                  placeholder="1.000"
                  autoFocus
                  onFocus={(e) => e.target.select()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      handleConfirmBulkAdd();
                    }
                    if (e.key === 'Escape') {
                      setShowBulkModal(false);
                    }
                  }}
                />
              </div>
            </div>

            <div className="bg-slate-50 px-5 py-3.5 border-t border-slate-200 flex justify-end gap-2.5">
              <button
                onClick={() => setShowBulkModal(false)}
                className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-lg text-xs font-bold font-sans transition-all active:scale-95 focus:ring-2 focus:ring-slate-400 focus:outline-none"
              >
                Cancelar
              </button>
              <button
                onClick={handleConfirmBulkAdd}
                className="px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-xs font-bold font-sans transition-all active:scale-95 focus:ring-2 focus:ring-amber-500 focus:outline-none"
              >
                Aceptar
              </button>
            </div>

          </div>
        </div>
      )}

      {/* MODAL: CUSTOM PUT ON HOLD - Beautiful In-System Alert */}
      {showHoldModal && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fade-in font-mono text-slate-800">
          <div ref={holdModalRef} className="bg-white border border-slate-200 rounded-xl overflow-hidden w-full max-w-md shadow-2xl flex flex-col">

            <div className="bg-slate-100 border-b border-slate-250 px-5 py-3.5 flex justify-between items-center">
              <span className="text-xs font-black text-slate-700 tracking-widest uppercase flex items-center gap-1.5 font-sans">
                <Clock className="w-4 h-4 text-winter-blueBtn" />
                Guardar Ticket en Espera
              </span>
              <button onClick={() => setShowHoldModal(false)} className="text-slate-400 hover:text-slate-700 focus:ring-2 focus:ring-winter-blueBtn focus:outline-none p-1 rounded">✕</button>
            </div>

            <div className="p-5 space-y-4">
              <div>
                <label className="text-[10px] text-slate-500 block mb-1.5 font-sans font-bold uppercase tracking-wider">Nota o Referencia para el Ticket:</label>
                <input
                  type="text"
                  value={holdTag}
                  onChange={(e) => setHoldTag(e.target.value)}
                  className="w-full bg-slate-55 border border-slate-300 rounded p-2 text-xs font-bold focus:bg-white focus:ring-2 focus:ring-winter-blueBtn focus:border-transparent focus:outline-none font-sans"
                  placeholder="Ej: Mesa 5, Cliente Hugo, etc."
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      handleConfirmHold();
                    }
                    if (e.key === 'Escape') {
                      setShowHoldModal(false);
                    }
                  }}
                />
              </div>
            </div>

            <div className="bg-slate-50 px-5 py-3.5 border-t border-slate-200 flex justify-end gap-2.5">
              <button
                onClick={() => setShowHoldModal(false)}
                className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-lg text-xs font-bold font-sans transition-all active:scale-95 focus:ring-2 focus:ring-slate-400 focus:outline-none"
              >
                Cancelar
              </button>
              <button
                onClick={handleConfirmHold}
                className="px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-xs font-bold font-sans transition-all active:scale-95 focus:ring-2 focus:ring-amber-500 focus:outline-none"
              >
                Guardar Ticket
              </button>
            </div>

          </div>
        </div>
      )}

      {/* MODAL: CAJA REGISTRAR ABONO */}
      {showCajaAbonoModal && (() => {
        const filteredAbonoClients = clients.filter(c => {
          if (c.cedula_rif === 'V-00000000') return false;
          if ((c.saldo_pendiente || 0) <= 0.001) return false; // Mostrar únicamente clientes con deuda activa
          return (c.nombre || '').toLowerCase().includes(abonoSearchTerm.toLowerCase()) ||
            (c.cedula_rif || '').toLowerCase().includes(abonoSearchTerm.toLowerCase());
        }).sort((a, b) => {
          const debtA = a.saldo_pendiente || 0;
          const debtB = b.saldo_pendiente || 0;
          if (debtB !== debtA) {
            return debtB - debtA; // Mayor deuda primero
          }
          return (a.nombre || '').localeCompare(b.nombre || '');
        });

        const USD_METHODS: import('../types').MetodoPagoAbono[] = ['Efectivo$', 'Tarjeta$', 'Binance', 'PayPal', 'Zelle'];
        const isUsdMethod = (m: import('../types').MetodoPagoAbono) => USD_METHODS.includes(m);

        const totalPagadoUsd = abonoPayments.reduce((acc, p) => acc + (p.monto_usd > 0 ? p.monto_usd : (p.monto_ves / (tasaDia || 1))), 0);
        const totalAbono = parseFloat(abonoAmount || '0') || 0;
        const restanteUsd = parseFloat(Math.max(0, totalAbono - totalPagadoUsd).toFixed(2));
        const restanteVes = parseFloat((restanteUsd * tasaDia).toFixed(2));

        const handleAddPaymentLine = () => {
          const montoPago = parseFloat(abonoLineAmount.replace(',', '.')) || 0;
          if (montoPago <= 0) {
            showAlert('Ingrese un monto válido para esta forma de pago.', 'Monto Inválido', 'warning');
            return;
          }

          let usd = 0;
          let ves = 0;
          if (isUsdMethod(abonoMethod)) {
            usd = montoPago;
            ves = parseFloat((montoPago * tasaDia).toFixed(2));
            if (usd > restanteUsd + 0.01) {
              showAlert(`El monto ingresado ($${usd.toFixed(2)}) excede el saldo restante por cubrir ($${restanteUsd.toFixed(2)}).`, 'Monto Excedido', 'warning');
              return;
            }
          } else {
            ves = montoPago;
            usd = parseFloat((montoPago / (tasaDia || 1)).toFixed(2));
            if (ves > restanteVes + 0.5) {
              showAlert(`El monto ingresado (Bs ${ves.toFixed(2)}) excede el saldo restante por cubrir (Bs ${restanteVes.toFixed(2)}).`, 'Monto Excedido', 'warning');
              return;
            }
          }

          setAbonoPayments(prev => [...prev, { metodo_pago: abonoMethod, monto_usd: usd, monto_ves: ves, referencia: abonoRef.trim() }]);
          setAbonoLineAmount('');
          setAbonoRef('');
        };

        const handleSaveCajaAbono = () => {
          if (!abonoClient) return;
          const val = parseFloat(abonoAmount);
          if (isNaN(val) || val <= 0) {
            showAlert('Por favor ingrese un monto total válido para el abono.', 'Monto Inválido', 'warning');
            return;
          }
          if (val > abonoClient.saldo_pendiente + 0.01) {
            showAlert(`El abono ($${val.toFixed(2)}) no puede ser mayor que el saldo pendiente ($${abonoClient.saldo_pendiente.toFixed(2)}).`, 'Abono Excedido', 'warning');
            return;
          }

          let finalPayments: import('../types').AbonoPayment[];
          if (abonoMode === 'unico' || abonoPayments.length === 0) {
            // Pago único
            const usd = isUsdMethod(abonoMethod) ? val : 0;
            const ves = !isUsdMethod(abonoMethod) ? parseFloat((val * tasaDia).toFixed(2)) : 0;
            finalPayments = [{ metodo_pago: abonoMethod, monto_usd: usd, monto_ves: ves, referencia: abonoRef.trim() }];
          } else {
            // Pago mixto desglosado
            if (Math.abs(totalPagadoUsd - val) > 0.02) {
              showAlert(`Los pagos registrados en el desglose deben cubrir exactamente $${val.toFixed(2)}. Actualmente suman $${totalPagadoUsd.toFixed(2)}.`, 'Distribución Incompleta', 'warning');
              return;
            }
            finalPayments = abonoPayments;
          }

          onRegisterAbono(abonoClient.id, val, finalPayments, abonoObservacion.trim());
          setShowCajaAbonoModal(false);
          setAbonoMethod('Efectivo$');
          setAbonoRef('');
          setAbonoLineAmount('');
          setAbonoObservacion('');
          setAbonoPayments([]);
          setAbonoMode('unico');
          showToast('Abono registrado exitosamente en la base de datos.', 'success');
        };

        return (
          <div className="fixed inset-0 bg-slate-955/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 z-50 animate-fade-in font-mono text-slate-800">
            <div ref={abonoModalRef} className="bg-white border border-slate-200 rounded-2xl overflow-hidden w-full max-w-md shadow-2xl flex flex-col font-sans">

              {/* Header */}
              <div className="bg-slate-900 border-b border-slate-800 px-6 py-4 flex justify-between items-center text-white">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-emerald-500/20 rounded-xl border border-emerald-400/30">
                    <DollarSign className="w-5 h-5 text-emerald-400" />
                  </div>
                  <div>
                    <h3 className="text-sm font-black uppercase tracking-wider font-mono">
                      Registrar Abono de Crédito
                    </h3>
                    <p className="text-[11px] text-slate-300 font-medium">
                      Cobranza y abono a cuentas por cobrar
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setShowCajaAbonoModal(false)}
                  className="text-white/70 hover:text-white text-lg font-bold transition-colors cursor-pointer"
                >
                  ✕
                </button>
              </div>

              <div className="p-5 sm:p-6 space-y-4 bg-slate-50/40">

                {/* BÚSQUEDA DE CLIENTE DE CRÉDITO */}
                {!abonoClient ? (
                  <div className="space-y-2.5">
                    <label className="text-[11px] text-slate-600 block font-bold uppercase tracking-wide font-mono">
                      Buscar Cliente con Deuda:
                    </label>
                    <div className="relative">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={abonoSearchTerm}
                        onChange={(e) => setAbonoSearchTerm(e.target.value)}
                        placeholder="Buscar por cédula, RIF o nombre..."
                        className="w-full bg-white border border-slate-300 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/20 rounded-xl pl-9 pr-3 py-2.5 text-xs text-slate-900 focus:outline-none transition-all placeholder:text-slate-400 shadow-2xs font-medium"
                        autoFocus
                      />
                    </div>

                    <div className="border border-slate-200 rounded-xl max-h-48 overflow-y-auto divide-y divide-slate-100 text-xs bg-white shadow-2xs">
                      {filteredAbonoClients.length === 0 ? (
                        <div className="p-6 text-center text-slate-400 italic text-xs flex flex-col items-center gap-1.5">
                          <DollarSign className="w-6 h-6 text-slate-300" />
                          <span>No se encontraron clientes con deuda pendiente.</span>
                        </div>
                      ) : (
                        filteredAbonoClients.map(c => (
                          <div
                            key={c.id}
                            onClick={() => {
                              setAbonoClient(c);
                              setAbonoAmount(c.saldo_pendiente.toFixed(2));
                            }}
                            className="p-3 hover:bg-emerald-50/60 cursor-pointer flex justify-between items-center transition-colors group"
                          >
                            <div className="flex flex-col min-w-0 pr-2">
                              <span className="font-bold text-slate-900 uppercase group-hover:text-emerald-900 truncate">{c.nombre}</span>
                              <span className="text-[10px] text-slate-500 font-mono font-medium">{c.cedula_rif}</span>
                            </div>
                            <div className="text-right flex flex-col items-end flex-shrink-0">
                              <span className="bg-rose-50 border border-rose-200 text-rose-700 font-mono font-black text-xs px-2 py-0.5 rounded">
                                ${c.saldo_pendiente.toFixed(2)}
                              </span>
                              <span className="text-[9.5px] text-slate-400 font-mono mt-0.5">Bs {(c.saldo_pendiente * tasaDia).toFixed(2)}</span>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                ) : (

                  /* FORMULARIO DE ABONO DE CRÉDITO */
                  <div className="space-y-3.5">

                    {/* TARJETA DE DEUDA DEL CLIENTE */}
                    <div className="bg-white border border-slate-200 p-3.5 rounded-xl text-xs font-sans leading-tight shadow-2xs space-y-2">
                      <div className="flex justify-between items-start">
                        <div>
                          <div className="font-black uppercase text-slate-900 text-xs">{abonoClient.nombre}</div>
                          <div className="font-mono text-slate-500 text-[10px] font-bold mt-0.5">{abonoClient.cedula_rif}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => { setAbonoClient(null); setAbonoPayments([]); setAbonoRef(''); setAbonoMode('unico'); }}
                          className="text-[10px] text-blue-600 hover:text-blue-800 font-bold bg-blue-50 px-2 py-1 rounded border border-blue-100 transition-colors cursor-pointer"
                        >
                          Cambiar
                        </button>
                      </div>

                      <div className="bg-slate-50 border border-slate-200 p-2.5 rounded-lg flex justify-between items-center font-mono">
                        <span className="font-sans text-[11px] font-bold text-slate-600">Deuda Total:</span>
                        <div className="text-right">
                          <span className="text-rose-600 font-black text-sm block">${abonoClient.saldo_pendiente.toFixed(2)} USD</span>
                          <span className="text-slate-500 text-[10px] font-bold block">Bs {(abonoClient.saldo_pendiente * tasaDia).toFixed(2)} VES</span>
                        </div>
                      </div>
                    </div>

                    {/* SELECTOR DE TIPO DE ABONO: PAGO ÚNICO vs PAGO MIXTO */}
                    <div className="flex border border-slate-200 rounded-xl p-1 bg-slate-100 font-sans text-xs gap-1">
                      <button
                        type="button"
                        onClick={() => { setAbonoMode('unico'); setAbonoPayments([]); }}
                        className={`flex-1 py-1.5 rounded-lg font-bold transition-all cursor-pointer ${abonoMode === 'unico' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500 hover:text-slate-800'}`}
                      >
                        💵 Pago Único
                      </button>
                      <button
                        type="button"
                        onClick={() => { setAbonoMode('mixto'); }}
                        className={`flex-1 py-1.5 rounded-lg font-bold transition-all cursor-pointer ${abonoMode === 'mixto' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500 hover:text-slate-800'}`}
                      >
                        🔀 Pago Mixto / Combinado
                      </button>
                    </div>

                    {/* MONTO PRINCIPAL A ABONAR */}
                    <div>
                      <label className="text-[10.5px] text-slate-600 block mb-1 font-bold uppercase tracking-wide font-mono">
                        Monto Total a Abonar ($ USD):
                      </label>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 font-mono font-black text-emerald-600 text-xs">$</span>
                        <input
                          type="number"
                          step="0.01"
                          value={abonoAmount}
                          onChange={(e) => setAbonoAmount(e.target.value)}
                          placeholder="0.00"
                          className="w-full bg-white border border-slate-300 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/20 rounded-xl pl-7 pr-24 py-2.5 text-xs font-black font-mono text-emerald-700 focus:outline-none shadow-2xs"
                          autoFocus
                        />
                        {totalAbono > 0 && (
                          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-mono text-slate-500 font-bold bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200">
                            = {formatBs(totalAbono * tasaDia)} VES
                          </span>
                        )}
                      </div>
                    </div>

                    {/* VISTA 1: PAGO ÚNICO (UN SOLO MÉTODO DE PAGO) */}
                    {abonoMode === 'unico' && (
                      <div className="space-y-2.5 bg-white border border-slate-200 p-3.5 rounded-xl shadow-2xs">
                        <div>
                          <label className="text-[10.5px] text-slate-600 block mb-1 font-bold uppercase tracking-wide font-mono">
                            Forma de Pago:
                          </label>
                          <select
                            value={abonoMethod}
                            onChange={(e) => setAbonoMethod(e.target.value as import('../types').MetodoPagoAbono)}
                            className="w-full bg-slate-50 border border-slate-300 rounded-xl p-2 text-xs font-sans text-slate-800 font-bold focus:bg-white focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/20 focus:outline-none cursor-pointer"
                          >
                            <option value="Efectivo$">💵 Efectivo en Dólares ($ USD)</option>
                            <option value="EfectivoBs">🇻🇪 Efectivo en Bolívares (Bs VES)</option>
                            <option value="TarjetaBs">💳 Tarjeta de Débito / Crédito (Bs)</option>
                            <option value="PagoMovil">📱 Pago Móvil (Bs)</option>
                            <option value="Biopago">👆 Biopago (Bs)</option>
                            <option value="Binance">₿ Binance / USDT</option>
                            <option value="PayPal">🅿️ PayPal</option>
                            <option value="Zelle">💸 Zelle</option>
                          </select>
                        </div>

                        {/* Mostrar equivalencia en Bs si es un método en Bolívares */}
                        {!isUsdMethod(abonoMethod) && (
                          <div className="bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-lg flex justify-between items-center text-xs font-mono">
                            <span className="font-sans text-[10px] font-bold uppercase text-emerald-800">Cobrar en Bolívares:</span>
                            <span className="font-black text-emerald-700 text-xs">{formatBs(totalAbono * tasaDia)} VES</span>
                          </div>
                        )}

                        {/* Número de Referencia (si aplica) */}
                        {abonoMethod !== 'Efectivo$' && abonoMethod !== 'EfectivoBs' && (
                          <div>
                            <label className="text-[10.5px] text-slate-600 block mb-1 font-bold uppercase tracking-wide font-mono">
                              Nº de Referencia / Transacción:
                            </label>
                            <input
                              type="text"
                              value={abonoRef}
                              onChange={(e) => setAbonoRef(e.target.value)}
                              placeholder="Ej: 123456"
                              className="w-full bg-slate-50 border border-slate-300 rounded-xl p-2 text-xs font-mono focus:bg-white focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/20 focus:outline-none"
                            />
                          </div>
                        )}
                      </div>
                    )}

                    {/* VISTA 2: PAGO MIXTO / COMBINADO (MÚLTIPLES LÍNEAS DE PAGO) */}
                    {abonoMode === 'mixto' && (
                      <div className="space-y-3 bg-white border border-slate-200 p-3.5 rounded-xl shadow-2xs">

                        {/* RESUMEN DE SALDO RESTANTE EN TIEMPO REAL */}
                        <div className={`p-2.5 rounded-xl border text-xs font-sans flex justify-between items-center ${restanteUsd <= 0.01 ? 'bg-emerald-50 border-emerald-200 text-emerald-800 font-bold' : 'bg-amber-50 border-amber-200 text-amber-900 font-bold'}`}>
                          <span>Falta por Cubrir:</span>
                          <div className="text-right font-mono font-black">
                            <span className="text-xs block">${restanteUsd.toFixed(2)} USD</span>
                            <span className="text-[10px] block opacity-80">{formatBs(restanteVes)} VES</span>
                          </div>
                        </div>

                        {/* TABLA DE LÍNEAS DE PAGO INGRESADAS */}
                        {abonoPayments.length > 0 && (
                          <div className="border border-slate-200 rounded-xl divide-y divide-slate-200 bg-slate-50/50 overflow-hidden">
                            {abonoPayments.map((p, i) => (
                              <div key={i} className="p-2 flex justify-between items-center text-xs font-mono">
                                <div>
                                  <span className="font-bold text-slate-800 block">{p.metodo_pago}</span>
                                  {p.referencia && <span className="text-[9px] text-slate-400 block font-sans">Ref: {p.referencia}</span>}
                                </div>
                                <div className="flex items-center gap-2">
                                  {p.monto_usd > 0 && <span className="text-emerald-700 font-bold">${p.monto_usd.toFixed(2)}</span>}
                                  {p.monto_ves > 0 && <span className="text-blue-700 font-bold">{formatBs(p.monto_ves)}</span>}
                                  <button onClick={() => setAbonoPayments(prev => prev.filter((_, j) => j !== i))} className="text-red-400 hover:text-red-600 text-xs p-1 cursor-pointer">✕</button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        {/* FORMULARIO PARA AGREGAR NUEVA LÍNEA EN PAGO MIXTO */}
                        {restanteUsd > 0.01 && (
                          <div className="border border-dashed border-slate-300 rounded-xl p-2.5 space-y-2 bg-slate-50/50">
                            <span className="text-[10px] font-sans font-bold uppercase tracking-wider text-slate-600 block">
                              ➕ Agregar pago desglosado:
                            </span>

                            <div className="grid grid-cols-2 gap-2">
                              <select
                                value={abonoMethod}
                                onChange={(e) => setAbonoMethod(e.target.value as import('../types').MetodoPagoAbono)}
                                className="bg-white border border-slate-300 rounded-lg p-1.5 text-xs font-sans text-slate-800 font-bold focus:outline-none"
                              >
                                <option value="Efectivo$">💵 Efectivo $ USD</option>
                                <option value="EfectivoBs">🇻🇪 Efectivo Bs VES</option>
                                <option value="TarjetaBs">💳 Tarjeta Bs</option>
                                <option value="PagoMovil">📱 Pago Móvil</option>
                                <option value="Biopago">👆 Biopago</option>
                                <option value="Binance">₿ Binance / USDT</option>
                                <option value="PayPal">🅿️ PayPal</option>
                                <option value="Zelle">💸 Zelle</option>
                              </select>

                              <input
                                type="number"
                                step="0.01"
                                value={abonoLineAmount}
                                onChange={(e) => setAbonoLineAmount(e.target.value)}
                                placeholder={isUsdMethod(abonoMethod) ? `Monto en $ (máx $${restanteUsd.toFixed(2)})` : `Monto en Bs (máx Bs ${restanteVes.toFixed(2)})`}
                                className="bg-white border border-slate-300 rounded-lg p-1.5 text-xs font-bold font-mono text-emerald-700 focus:outline-none"
                              />
                            </div>

                            <div className="flex gap-2">
                              {abonoMethod !== 'Efectivo$' && abonoMethod !== 'EfectivoBs' && (
                                <input
                                  type="text"
                                  value={abonoRef}
                                  onChange={(e) => setAbonoRef(e.target.value)}
                                  placeholder="Nº Referencia (Opcional)"
                                  className="flex-1 bg-white border border-slate-300 rounded-lg p-1.5 text-xs font-mono focus:outline-none"
                                />
                              )}
                              <button
                                type="button"
                                onClick={handleAddPaymentLine}
                                className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-bold font-sans ml-auto cursor-pointer"
                              >
                                + Añadir Pago
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* OBSERVACIÓN OPCIONAL */}
                    <div>
                      <label className="text-[10.5px] text-slate-600 block mb-1 font-bold uppercase tracking-wide font-mono">
                        Observación / Nota (Opcional):
                      </label>
                      <input
                        type="text"
                        value={abonoObservacion}
                        onChange={(e) => setAbonoObservacion(e.target.value)}
                        placeholder="Ej: Pago parcial correspondiente a factura FAC-0045"
                        className="w-full bg-white border border-slate-300 rounded-xl p-2 text-xs font-sans focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/20 focus:outline-none shadow-2xs"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="bg-slate-50 px-6 py-3.5 border-t border-slate-200 flex justify-end gap-2.5">
                <button
                  onClick={() => setShowCajaAbonoModal(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold font-sans transition-all active:scale-95 cursor-pointer"
                >
                  Cancelar
                </button>
                {abonoClient && (
                  <button
                    onClick={handleSaveCajaAbono}
                    className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold font-sans tracking-wider transition-all active:scale-95 shadow-sm cursor-pointer"
                  >
                    Registrar Abono
                  </button>
                )}
              </div>

            </div>
          </div>
        );
      })()}

      {/* GENERATED TICKET MODAL */}
      {showTicketModal && printedTicketData && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fade-in font-mono text-slate-800">
          <div className="bg-slate-900 border border-slate-750 rounded-2xl overflow-hidden w-full max-w-md shadow-2xl p-5 space-y-4">

            {/* Currency Selector Toggle */}
            <div className="bg-slate-950 p-2 rounded-xl border border-slate-800 flex items-center justify-between">
              <span className="text-[10px] font-sans font-bold uppercase tracking-wider text-slate-400">
                Moneda Ticket:
              </span>
              <div className="flex bg-slate-900 p-0.5 rounded-lg border border-slate-700">
                <button
                  type="button"
                  onClick={() => setTicketCurrency('USD')}
                  className={`px-3 py-1 text-[11px] font-extrabold font-sans rounded-md transition-all ${ticketCurrency === 'USD'
                      ? 'bg-emerald-600 text-white shadow'
                      : 'text-slate-400 hover:text-white'
                    }`}
                >
                  💵 $ (USD)
                </button>
                <button
                  type="button"
                  onClick={() => setTicketCurrency('VES')}
                  className={`px-3 py-1 text-[11px] font-extrabold font-sans rounded-md transition-all ${ticketCurrency === 'VES'
                      ? 'bg-blue-600 text-white shadow'
                      : 'text-slate-400 hover:text-white'
                    }`}
                >
                  🇻🇪 Bs (VES)
                </button>
              </div>
            </div>

            {/* Receipt Preview Body - 100% WYSIWYG replica of printed thermal ticket receipt */}
            {(() => {
              const isVES = ticketCurrency === 'VES';
              const tasaVenta = (printedTicketData.totalUSD > 0 && printedTicketData.totalVES > 0)
                ? (printedTicketData.totalVES / printedTicketData.totalUSD)
                : (companyConfig?.tasa_oficial_bcv || 1);

              let grossTaxable = 0;
              let grossExempt = 0;
              (printedTicketData.items || []).forEach((item: any) => {
                const isExempt = item.product?.exento_impuesto === true || item.exento_impuesto === true || (item.product?.porcentaje_impuesto !== undefined && item.product?.porcentaje_impuesto === 0);
                const rawQty = parseFloat(item.qty || '0');
                const priceNumUSD = item.priceUSD ? item.priceUSD : (item.precioUSD ? item.precioUSD : 0);
                const totalNumUSD = item.totalUSD ? item.totalUSD : (priceNumUSD * rawQty);
                if (isExempt) {
                  grossExempt += totalNumUSD;
                } else {
                  grossTaxable += totalNumUSD;
                }
              });

              const rawSubtotalUSD = printedTicketData.subtotal ?? printedTicketData.totalUSD ?? (grossTaxable + grossExempt);
              const discountValUSD = Number(printedTicketData.descuento || 0);
              const discountFactor = rawSubtotalUSD > 0 ? (1 - (discountValUSD / rawSubtotalUSD)) : 1;

              const netTaxableUSD = grossTaxable * discountFactor;
              const netExemptUSD = grossExempt * discountFactor;

              const baseImponibleUSD = netTaxableUSD > 0 ? netTaxableUSD / 1.16 : 0;
              const ivaCalculadoUSD = netTaxableUSD > 0 ? netTaxableUSD - baseImponibleUSD : 0;

              const totalUSD = printedTicketData.totalUSD ?? (rawSubtotalUSD - discountValUSD);
              const totalVES = printedTicketData.totalVES ?? (totalUSD * tasaVenta);

              const clientName = printedTicketData.client?.nombre || printedTicketData.cliente_nombre || 'PUBLICO GENERAL';
              const clientRif = printedTicketData.client?.cedula_rif || printedTicketData.cliente_cedula || 'V-00000000';
              const cashierName = typeof currentUser === 'string' ? currentUser : (currentUser?.nombre || currentUser?.usuario || 'CAJERO');
              const sellerName = selectedSeller || printedTicketData.vendedor || cashierName;
              const fechaStr = printedTicketData.fecha || `${new Date().toLocaleDateString()} ${new Date().toLocaleTimeString()}`;
              const nroFiscal = printedTicketData.nro_fiscal || printedTicketData.factura_nro || 'FE-00000001';
              const nroControl = printedTicketData.nro_control || ('00-' + (printedTicketData.nro_fiscal || printedTicketData.factura_nro || '00000001').replace(/\D/g, '').padStart(8, '0'));
              const serialFiscal = printedTicketData.serial_fiscal || 'PAFE-SENIAT-ONLINE';
              const qrData = encodeURIComponent(`SENIAT|${companyConfig?.rif || 'J-41133263-1'}|${nroFiscal}|${nroControl}|${(totalVES || 0).toFixed(2)}`);
              const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=110x110&data=${qrData}`;

              return (
                <div id="pos-ticket-receipt-card" className="max-h-[65vh] overflow-y-auto bg-white p-5 rounded-xl font-mono text-[10px] space-y-2.5 shadow-inner text-black border border-slate-200">

                  {/* Commerce info */}
                  <div className="text-center font-bold">
                    <h4 className="font-extrabold text-[12px] uppercase tracking-wide leading-tight">{companyConfig?.nombre_comercio || 'COMERCIO'}</h4>
                    <p className="text-[9.5px]">RIF: {companyConfig?.rif || '---'}</p>
                    <p className="text-[9px] font-normal leading-tight">{companyConfig?.direccion || '---'}</p>
                    <p className="text-[9px] font-normal">Telf: {companyConfig?.telefono || '---'}</p>
                  </div>

                  <div className="border-t border-dashed border-black my-1"></div>

                  {/* Document / Fiscal Header */}
                  {printedTicketData.tipo_documento === 'NOTA_ENTREGA' ? (
                    <div className="text-center my-1">
                      <div className="font-bold text-[11px] bg-slate-100 text-slate-800 py-0.5 rounded tracking-wider">
                        NOTA DE ENTREGA / CONTROL INTERNO
                      </div>
                      <div className="text-[8px] text-slate-500 mt-0.5 font-sans">(DOCUMENTO NO FISCAL - USO ADMINISTRATIVO)</div>
                    </div>
                  ) : (
                    <div className="my-1">
                      <div className="text-center font-bold text-[11px] bg-emerald-50 text-emerald-950 border border-emerald-200 py-0.5 rounded tracking-wider mb-1">
                        {printedTicketData.factura_afectada ? 'NOTA DE CRÉDITO FISCAL' : 'FACTURA FISCAL'}
                      </div>
                      <div className="font-bold">FACTURA N°: {nroFiscal}</div>
                      <div className="font-bold">N° DE CONTROL: {nroControl}</div>
                      {serialFiscal && (
                        <div>SERIAL FISCAL: {serialFiscal}</div>
                      )}
                      {printedTicketData.factura_afectada && (
                        <div className="bg-amber-50 p-1 border border-dashed border-amber-400 my-1 text-[8.5px] text-amber-900">
                          <b>DOC. AFECTADO:</b> {printedTicketData.factura_afectada}
                        </div>
                      )}
                      <div className="text-[7.5px] text-center text-slate-500 my-0.5 font-sans tracking-wide">
                        PROVIDENCIA SENIAT SNAT/2026/00093
                      </div>
                    </div>
                  )}

                  {/* POS Metadata */}
                  <div className="space-y-0.5 text-[9.5px]">
                    <div>CORRELATIVO POS: {printedTicketData?.factura_nro || 'FAC-000000'}</div>
                    <div>FECHA: {fechaStr}</div>
                    <div>CAJERO: {cashierName.toUpperCase()}</div>
                    <div>VENDEDOR: {sellerName.toUpperCase()}</div>
                    <div>CLIENTE: {clientName.toUpperCase()}</div>
                    <div>ID/RIF: {clientRif}</div>
                  </div>

                  <div className="border-t border-dashed border-black my-1"></div>

                  {/* Header Items */}
                  <div className="flex font-bold justify-between text-slate-700 text-[9px] uppercase">
                    <span>DESCRIPCIÓN / CANT x PRECIO</span>
                    <span>TOTAL</span>
                  </div>
                  <div className="border-t border-dashed border-slate-300 my-0.5"></div>

                  {/* Items List - Two-line High Clarity Format */}
                  <div className="space-y-1.5 py-0.5">
                    {printedTicketData.items.map((item: any, itemIdx: number) => {
                      const isBulk = item.product?.a_granel || item.a_granel;
                      const rawQty = parseFloat(item.qty || '0');
                      const qtyDisplay = (isBulk || (rawQty % 1 !== 0))
                        ? (rawQty % 1 === 0 ? rawQty.toString() : rawQty.toFixed(3))
                        : Math.round(rawQty).toString();
                      const isExempt = item.product?.exento_impuesto === true || item.exento_impuesto === true || (item.product?.porcentaje_impuesto !== undefined && item.product?.porcentaje_impuesto === 0);
                      const taxLabel = isExempt ? ' (E)' : ' (G)';

                      const priceNumUSD = item.priceUSD ? item.priceUSD : (item.precioUSD ? item.precioUSD : 0);
                      const totalNumUSD = item.totalUSD ? item.totalUSD : (priceNumUSD * rawQty);

                      const priceDisplay = isVES
                        ? formatBs(priceNumUSD * tasaVenta)
                        : `$${priceNumUSD.toFixed(2)}`;
                      const totalDisplay = isVES
                        ? formatBs(totalNumUSD * tasaVenta)
                        : `$${totalNumUSD.toFixed(2)}`;

                      const isCombo = !!(item.product?.es_combo || item.es_combo);
                      const comboItems = (item.product?.receta_items && item.product.receta_items.length > 0)
                        ? item.product.receta_items
                        : getComboItems(item.product);

                      return (
                        <div key={item.product?.id || item.productCode || item.code || itemIdx} className="border-b border-dashed border-slate-200 pb-1 last:border-none last:pb-0">
                          <div className="font-bold text-slate-900 break-words text-[10px] leading-tight uppercase flex items-center flex-wrap gap-1">
                            <span>{item.product?.description || item.description}</span>
                            <span className={isExempt ? "text-amber-800 font-extrabold text-[9px]" : "text-slate-800 font-bold text-[9px]"}>
                              {taxLabel}
                            </span>
                            {isCombo && (
                              <span className="bg-purple-100 text-purple-900 border border-purple-300 font-extrabold text-[8px] px-1 py-0.2 rounded font-sans shadow-2xs">
                                🎁 COMBO
                              </span>
                            )}
                          </div>
                          <div className="flex justify-between items-center text-[9.5px] mt-0.5 pl-1 text-slate-800">
                            <span>
                              <span className="font-bold">{qtyDisplay}</span> x {priceDisplay}
                            </span>
                            <span className="font-bold font-mono">
                              {totalDisplay}
                            </span>
                          </div>
                          {isCombo && (
                            <div className="mt-0.5 pl-2 text-[8.5px] text-purple-900 font-sans bg-purple-50/70 rounded p-1 border border-purple-200/70 space-y-0.5">
                              <span className="font-extrabold text-purple-700 block text-[8px] uppercase">↳ Incluye en este combo:</span>
                              {comboItems.length > 0 ? (
                                comboItems.map((ing: any, iIdx: number) => {
                                  const totalIng = (ing.cantidad || 1) * Math.abs(rawQty);
                                  return (
                                    <div key={iIdx} className="text-slate-700 font-medium">
                                      • <strong className="text-purple-950 font-bold">{totalIng}x</strong> {ing.descripcion}
                                    </div>
                                  );
                                })
                              ) : (
                                <div className="text-purple-800 italic">
                                  {getComboSummary(item.product) || 'Receta de componentes'}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="border-t border-dashed border-black my-1"></div>

                  {/* Totals Summary - SENIAT Breakdown */}
                  {isVES ? (
                    <div className="text-right space-y-0.5 text-[9.5px]">
                      <div className="flex justify-between">
                        <span>SUBTOTAL VES:</span>
                        <span>{formatBs(rawSubtotalUSD * tasaVenta)}</span>
                      </div>
                      {discountValUSD > 0 && (
                        <div className="flex justify-between text-red-600">
                          <span>DESCUENTO:</span>
                          <span>-{formatBs(discountValUSD * tasaVenta)}</span>
                        </div>
                      )}
                      {grossTaxable > 0 && (
                        <>
                          <div className="flex justify-between">
                            <span>BASE IMPONIBLE (G 16%):</span>
                            <span>{formatBs(baseImponibleUSD * tasaVenta)}</span>
                          </div>
                          <div className="flex justify-between">
                            <span>IVA (16%):</span>
                            <span>{formatBs(ivaCalculadoUSD * tasaVenta)}</span>
                          </div>
                        </>
                      )}
                      {netExemptUSD > 0 && (
                        <div className="flex justify-between">
                          <span>MONTO EXENTO (E):</span>
                          <span>{formatBs(netExemptUSD * tasaVenta)}</span>
                        </div>
                      )}
                      <div className="flex justify-between font-extrabold text-[12px] border-t-2 border-black pt-1 mt-1 text-black">
                        <span>TOTAL VES:</span>
                        <span>{formatBs(totalVES || (rawSubtotalUSD * tasaVenta))}</span>
                      </div>
                      <div className="flex justify-between text-slate-600 font-normal border-t border-dashed border-slate-300 pt-0.5 mt-0.5 text-[9px]">
                        <span>REF TOTAL USD:</span>
                        <span>${totalUSD.toFixed(2)} (Tasa: {formatBs(tasaVenta)})</span>
                      </div>
                    </div>
                  ) : (
                    <div className="text-right space-y-0.5 text-[9.5px]">
                      <div className="flex justify-between">
                        <span>SUBTOTAL USD:</span>
                        <span>${rawSubtotalUSD.toFixed(2)}</span>
                      </div>
                      {discountValUSD > 0 && (
                        <div className="flex justify-between text-red-600">
                          <span>DESCUENTO:</span>
                          <span>-${discountValUSD.toFixed(2)}</span>
                        </div>
                      )}
                      {grossTaxable > 0 && (
                        <>
                          <div className="flex justify-between">
                            <span>BASE IMPONIBLE (G 16%):</span>
                            <span>${baseImponibleUSD.toFixed(2)}</span>
                          </div>
                          <div className="flex justify-between">
                            <span>IVA (16%):</span>
                            <span>${ivaCalculadoUSD.toFixed(2)}</span>
                          </div>
                        </>
                      )}
                      {netExemptUSD > 0 && (
                        <div className="flex justify-between">
                          <span>MONTO EXENTO (E):</span>
                          <span>${netExemptUSD.toFixed(2)}</span>
                        </div>
                      )}
                      <div className="flex justify-between font-extrabold text-[12px] border-t-2 border-black pt-1 mt-1 text-black">
                        <span>TOTAL USD:</span>
                        <span>${totalUSD.toFixed(2)}</span>
                      </div>
                      <div className="flex justify-between font-bold text-slate-800 border-t border-dashed border-slate-300 pt-0.5 mt-0.5 text-[10px]">
                        <span>TOTAL VES:</span>
                        <span>{formatBs(totalVES || 0)}</span>
                      </div>
                    </div>
                  )}

                  <div className="border-t border-dashed border-black my-1"></div>

                  {/* Payments & Change */}
                  <div className="space-y-0.5 text-[9.5px]">
                    <span className="font-bold block">MEDIOS DE PAGO LIQUIDADOS:</span>
                    {(printedTicketData.pagos || []).map((p: any, idx: number) => {
                      const bankStr = p.bancoEmisor || p.banco ? ` (${p.bancoEmisor || p.banco})` : '';
                      const refStr = p.reference || p.referencia ? ` Ref:${p.reference || p.referencia}` : '';
                      const amountStr = (p.metodo.endsWith('$') || p.metodo.includes('Credito'))
                        ? `$${p.monto.toFixed(2)}`
                        : formatBs(p.montoVES || p.monto);
                      return (
                        <div key={idx} className="flex justify-between">
                          <span>{p.metodo}{bankStr}{refStr}:</span>
                          <span>{amountStr}</span>
                        </div>
                      );
                    })}

                    {printedTicketData.vueltoVES > 0 && (
                      <div className="flex justify-between font-bold border-t border-dashed border-black pt-1 mt-1 text-[10px]">
                        <span>CAMBIO ENTREGADO VES:</span>
                        <span>{formatBs(printedTicketData.vueltoVES)}</span>
                      </div>
                    )}
                  </div>

                  <div className="border-t border-dashed border-black my-1"></div>

                  {/* Footer & QR Code */}
                  <div className="text-center text-[8.5px] italic leading-tight text-slate-600 mt-1">
                    {companyConfig?.mensaje_pie_ticket || '¡Gracias por su compra!'}
                  </div>

                  <div className="text-center my-1.5">
                    <img
                      src={qrUrl}
                      alt="QR Fiscal"
                      className="w-20 h-20 mx-auto block border border-slate-200 p-0.5 bg-white rounded shadow-xs"
                      onError={(e: any) => { e.currentTarget.style.display = 'none'; }}
                    />
                    <div className="text-[7px] text-slate-500 font-bold mt-1 tracking-wider">
                      VERIFICACIÓN FISCAL DIGITAL
                    </div>
                  </div>

                  <div className="text-center text-[7px] text-slate-500 tracking-tight font-sans">
                    WINTERPOS - SISTEMA FACTURACIÓN HOMOLOGADO (PROVIDENCIA SNAT/2026/00093)
                  </div>
                </div>
              );
            })()}

            {/* WhatsApp Ticket Share Bar */}
            <div className="bg-slate-950/90 border border-emerald-700/50 rounded-xl p-2.5 space-y-2 shadow-lg">
              <div className="flex items-center justify-between text-[11px] font-sans font-semibold text-emerald-400">
                <span className="flex items-center gap-1.5">
                  <Smartphone className="w-3.5 h-3.5 text-emerald-400" />
                  Enviar Foto de Ticket por WhatsApp:
                </span>
                <span className="text-[10px] text-slate-400 font-normal">
                  (Comprobante Homologado)
                </span>
              </div>
              <div className="flex gap-2">
                <input
                  type="tel"
                  placeholder="Teléfono / WhatsApp (ej: 04121234567)"
                  value={whatsappTicketPhone}
                  onChange={(e) => setWhatsappTicketPhone(e.target.value)}
                  className="flex-1 bg-slate-900 border border-slate-700 focus:border-emerald-500 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 font-mono outline-none"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!whatsappTicketPhone.trim()) {
                      showAlert('Por favor ingrese el número telefónico o WhatsApp del cliente.', 'Número Requerido', 'warning');
                      return;
                    }
                    setIsSendingTicketWhatsApp(true);
                    try {
                      const res = await sendTicketWhatsAppWithImage({
                        ticketData: printedTicketData,
                        targetPhone: whatsappTicketPhone,
                        companyConfig,
                        ticketCurrency,
                        elementId: 'pos-ticket-receipt-card'
                      });
                      showAlert(res.message, res.openedWeb ? 'WhatsApp Abierto' : 'Ticket Enviado', res.openedWeb ? 'info' : 'success');
                    } catch (err: any) {
                      showAlert(err.message || 'Error al enviar por WhatsApp.', 'Error WhatsApp', 'error');
                    } finally {
                      setIsSendingTicketWhatsApp(false);
                    }
                  }}
                  disabled={isSendingTicketWhatsApp}
                  className="bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white px-3.5 py-2 rounded-lg font-bold font-sans text-xs tracking-wider transition-all flex items-center justify-center gap-1.5 shadow disabled:opacity-50 shrink-0"
                  title="Captura la foto del ticket fiscal y la envía con el resumen vía WhatsApp"
                >
                  {isSendingTicketWhatsApp ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Enviando...</span>
                    </>
                  ) : (
                    <>
                      <Send className="w-3.5 h-3.5" />
                      <span>Enviar WhatsApp</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              <button
                onClick={() => printTicketReceipt(printedTicketData, companyConfig, currentUser, selectedSeller, ticketCurrency)}
                className="w-full bg-sky-600 hover:bg-sky-500 text-white py-3 rounded-lg font-bold font-sans text-xs tracking-wider transition-all flex items-center justify-center gap-1.5 shadow active:scale-95"
                title="Abrir diálogo de impresión para enviar a la impresora de ticket o elegir otra"
              >
                <Printer className="w-4 h-4" />
                IMPRIMIR TICKET ({ticketCurrency === 'VES' ? 'Bs' : '$'})
              </button>
              <button
                onClick={() => { setShowTicketModal(false); setPrintedTicketData(null); }}
                className="w-full bg-emerald-600 hover:bg-emerald-500 text-white py-3 rounded-lg font-bold font-sans text-xs tracking-wider transition-all flex items-center justify-center gap-1.5 shadow active:scale-95"
              >
                <CheckCircle2 className="w-4 h-4" />
                ACEPTAR Y CONTINUAR
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: CIERRE DE CAJA - Ultra-Modern High Visibility Styled with Focus Trap */}
      {showCierreModal && (
        <div
          onKeyDown={(e) => {
            if (e.key === 'Tab') {
              const container = e.currentTarget;
              const focusable = Array.from(
                container.querySelectorAll<HTMLElement>(
                  'input:not([disabled]):not([tabindex="-1"]), button:not([disabled]):not([tabindex="-1"])'
                )
              );
              if (focusable.length === 0) return;
              const first = focusable[0];
              const last = focusable[focusable.length - 1];

              if (e.shiftKey) {
                if (document.activeElement === first || !container.contains(document.activeElement)) {
                  e.preventDefault();
                  last.focus();
                }
              } else {
                if (document.activeElement === last || !container.contains(document.activeElement)) {
                  e.preventDefault();
                  first.focus();
                }
              }
            } else if (e.key === 'Escape' && !cierreResult) {
              e.preventDefault();
              setShowCierreModal(false);
              setCierreResult(null);
            }
          }}
          className="fixed inset-0 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4 z-50 font-sans text-slate-800 animate-fade-in"
        >
          <div className={`bg-white border border-slate-200/90 rounded-2xl overflow-hidden shadow-[0_25px_50px_-12px_rgba(0,0,0,0.3)] transition-all max-h-[96vh] flex flex-col ${cierreResult ? 'max-w-4xl w-full' : 'max-w-[480px] w-full'}`}>

            {/* Top Accent Gradient Line */}
            <div className="h-1.5 w-full bg-gradient-to-r from-rose-500 via-red-500 to-amber-500 flex-shrink-0" />

            {!cierreResult ? (
              <div className="p-5 sm:p-6 space-y-4">

                {/* HEADER SECTION */}
                <div className="text-center space-y-2">
                  <div className="inline-flex p-3 bg-gradient-to-br from-rose-50 to-red-100 border border-rose-200 rounded-2xl shadow-inner text-rose-600">
                    <Lock className="w-7 h-7 animate-pulse" />
                  </div>
                  <div>
                    <h3 className="text-base sm:text-lg font-black tracking-wide text-slate-900 uppercase">
                      Conciliación y Cierre de Caja
                    </h3>
                    <p className="text-xs text-slate-500 font-medium mt-0.5">
                      Ingrese el saldo físico real disponible en gaveta para auditar el arqueo final
                    </p>
                  </div>

                  {/* Station & Cashier Info Pills */}
                  <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1 text-[11px] font-semibold text-slate-600">
                    <span className="bg-slate-100 border border-slate-250 px-2.5 py-0.5 rounded-full flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-rose-500 inline-block animate-ping" />
                      Estación: <strong className="text-slate-800">{localStorage.getItem('pos_terminal_name') || 'CAJA_01'}</strong>
                    </span>
                    <span className="bg-slate-100 border border-slate-250 px-2.5 py-0.5 rounded-full flex items-center gap-1">
                      Cajero: <strong className="text-slate-800">{currentUser?.nombre || 'Operador'}</strong>
                    </span>
                    {tasaDia > 0 && (
                      <span className="bg-blue-50 border border-blue-200 text-blue-800 px-2.5 py-0.5 rounded-full flex items-center gap-1">
                        Tasa: <strong>{formatBs(tasaDia)}</strong>
                      </span>
                    )}
                  </div>
                </div>

                {/* FORM CONTROLS */}
                <form onSubmit={handleSaveCierre} className="space-y-3.5">

                  {/* 1. DÓLARES USD INPUT CARD */}
                  <div className="bg-gradient-to-br from-emerald-50/70 via-emerald-50/30 to-white border-2 border-emerald-300 hover:border-emerald-500 focus-within:border-emerald-600 focus-within:ring-4 focus-within:ring-emerald-500/25 focus-within:shadow-md rounded-xl p-3.5 transition-all shadow-sm">
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-xs font-black text-emerald-950 flex items-center gap-1.5 uppercase tracking-wide">
                        <DollarSign className="w-4 h-4 text-emerald-600" />
                        Efectivo en Caja Real ($ USD)
                      </label>
                      <span className="text-[10px] font-extrabold bg-emerald-100/90 text-emerald-800 px-2 py-0.5 rounded-md border border-emerald-200/80">
                        Billetes Enteros
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <div className="bg-emerald-600 text-white font-black font-mono text-xl px-3.5 py-2 rounded-lg flex items-center justify-center shadow-sm select-none">
                        $
                      </div>
                      <div className="relative flex-1">
                        <input
                          autoFocus
                          type="text"
                          inputMode="numeric"
                          placeholder="0"
                          value={cierreRealUsd ? parseInt(cierreRealUsd.replace(/\D/g, '') || '0', 10).toLocaleString('es-VE') : ''}
                          onChange={(e) => {
                            const digits = e.target.value.replace(/\D/g, '');
                            setCierreRealUsd(digits);
                          }}
                          className="w-full bg-white border-2 border-emerald-200 rounded-lg px-3 py-2 text-3xl sm:text-4xl font-black font-mono text-emerald-950 text-right tracking-tight focus:outline-none focus:border-emerald-600 focus:ring-4 focus:ring-emerald-400/40 focus:bg-emerald-50/20 shadow-inner transition-all"
                        />
                        {cierreRealUsd !== '' && cierreRealUsd !== '0' && (
                          <button
                            type="button"
                            tabIndex={-1}
                            onClick={() => setCierreRealUsd('')}
                            className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-rose-500 p-1 rounded transition-colors"
                            title="Limpiar monto en $"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                      <span className="text-xs font-black font-mono text-emerald-800 bg-emerald-100/80 px-2 py-2.5 rounded-lg border border-emerald-200 select-none">
                        USD
                      </span>
                    </div>
                  </div>

                  {/* 2. BOLÍVARES VES INPUT CARD */}
                  <div className="bg-gradient-to-br from-indigo-50/70 via-indigo-50/30 to-white border-2 border-indigo-300 hover:border-indigo-500 focus-within:border-indigo-600 focus-within:ring-4 focus-within:ring-indigo-500/25 focus-within:shadow-md rounded-xl p-3.5 transition-all shadow-sm">
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-xs font-black text-indigo-950 flex items-center gap-1.5 uppercase tracking-wide">
                        <Coins className="w-4 h-4 text-indigo-600" />
                        Efectivo en Caja Real (Bs VES)
                      </label>
                      <span className="text-[10px] font-extrabold bg-indigo-100/90 text-indigo-800 px-2 py-0.5 rounded-md border border-indigo-200/80">
                        Billetes Enteros
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <div className="bg-indigo-600 text-white font-black font-mono text-base px-3 py-2 rounded-lg flex items-center justify-center shadow-sm select-none">
                        Bs
                      </div>
                      <div className="relative flex-1">
                        <input
                          type="text"
                          inputMode="numeric"
                          placeholder="0"
                          value={cierreRealVes ? parseInt(cierreRealVes.replace(/\D/g, '') || '0', 10).toLocaleString('es-VE') : ''}
                          onChange={(e) => {
                            const digits = e.target.value.replace(/\D/g, '');
                            setCierreRealVes(digits);
                          }}
                          className="w-full bg-white border-2 border-indigo-200 rounded-lg px-3 py-2 text-3xl sm:text-4xl font-black font-mono text-indigo-950 text-right tracking-tight focus:outline-none focus:border-indigo-600 focus:ring-4 focus:ring-indigo-400/40 focus:bg-indigo-50/20 shadow-inner transition-all"
                        />
                        {cierreRealVes !== '' && cierreRealVes !== '0' && (
                          <button
                            type="button"
                            tabIndex={-1}
                            onClick={() => setCierreRealVes('')}
                            className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-rose-500 p-1 rounded transition-colors"
                            title="Limpiar monto en Bs"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                      <span className="text-xs font-black font-mono text-indigo-800 bg-indigo-100/80 px-2 py-2.5 rounded-lg border border-indigo-200 select-none">
                        VES
                      </span>
                    </div>
                  </div>

                  {/* 3. EURO EUR INPUT CARD (SOLO SI HUBO OPERACIONES EN EUROS EN EL TURNO) */}
                  {hasEurInShift && (
                    <div className="bg-gradient-to-br from-purple-50/70 via-purple-50/30 to-white border-2 border-purple-300 hover:border-purple-500 focus-within:border-purple-600 focus-within:ring-4 focus-within:ring-purple-500/25 focus-within:shadow-md rounded-xl p-3.5 transition-all shadow-sm">
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="text-xs font-black text-purple-950 flex items-center gap-1.5 uppercase tracking-wide">
                          <Coins className="w-4 h-4 text-purple-600" />
                          Efectivo en Caja Real (€ EUR)
                        </label>
                        <span className="text-[10px] font-extrabold bg-purple-100/90 text-purple-800 px-2 py-0.5 rounded-md border border-purple-200/80">
                          Billetes Enteros
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <div className="bg-purple-600 text-white font-black font-mono text-xl px-3.5 py-2 rounded-lg flex items-center justify-center shadow-sm select-none">
                          €
                        </div>
                        <div className="relative flex-1">
                          <input
                            type="text"
                            inputMode="numeric"
                            placeholder="0"
                            value={cierreRealEur ? parseInt(cierreRealEur.replace(/\D/g, '') || '0', 10).toLocaleString('es-VE') : ''}
                            onChange={(e) => {
                              const digits = e.target.value.replace(/\D/g, '');
                              setCierreRealEur(digits);
                            }}
                            className="w-full bg-white border-2 border-purple-200 rounded-lg px-3 py-2 text-3xl sm:text-4xl font-black font-mono text-purple-950 text-right tracking-tight focus:outline-none focus:border-purple-600 focus:ring-4 focus:ring-purple-400/40 focus:bg-purple-50/20 shadow-inner transition-all"
                          />
                          {cierreRealEur !== '' && cierreRealEur !== '0' && (
                            <button
                              type="button"
                              tabIndex={-1}
                              onClick={() => setCierreRealEur('')}
                              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-rose-500 p-1 rounded transition-colors"
                              title="Limpiar monto en €"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                        <span className="text-xs font-black font-mono text-purple-800 bg-purple-100/80 px-2 py-2.5 rounded-lg border border-purple-200 select-none">
                          EUR
                        </span>
                      </div>
                    </div>
                  )}

                  {/* 4. RESUMEN EN VIVO DE FONDO FÍSICO DECLARADO */}
                  <div className="bg-slate-50 border border-slate-250 rounded-xl p-2.5 flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <Calculator className="w-4 h-4 text-slate-500" />
                      <span className="text-slate-600 font-bold">Total Físico Declarado:</span>
                    </div>
                    <div className="text-right font-mono font-black text-sm">
                      <span className="text-slate-900">
                        ${parseInt(cierreRealUsd.replace(/\D/g, '') || '0', 10).toLocaleString('es-VE')} USD
                      </span>
                      <span className="text-slate-400 mx-1.5">+</span>
                      <span className="text-indigo-700">
                        Bs {parseInt(cierreRealVes.replace(/\D/g, '') || '0', 10).toLocaleString('es-VE')} VES
                      </span>
                      {hasEurInShift && (
                        <>
                          <span className="text-slate-400 mx-1.5">+</span>
                          <span className="text-purple-700">
                            € {parseInt(cierreRealEur.replace(/\D/g, '') || '0', 10).toLocaleString('es-VE')} EUR
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* 5. BOTONES DE ACCIÓN CON FOCO DE ALTO CONTRASTE */}
                  <div className="space-y-2 pt-1">
                    <button
                      type="submit"
                      className="w-full bg-gradient-to-r from-red-600 to-rose-700 hover:from-red-700 hover:to-rose-800 focus:from-red-700 focus:to-rose-900 text-white py-3.5 rounded-xl font-black font-sans text-xs sm:text-sm tracking-wider transition-all shadow-lg shadow-red-500/25 flex items-center justify-center gap-2 active:scale-[0.99] cursor-pointer focus:outline-none focus:ring-4 focus:ring-rose-400 focus:ring-offset-2 focus:scale-[1.02] border-2 border-transparent focus:border-white"
                    >
                      <Lock className="w-5 h-5 text-rose-200" />
                      EJECUTAR CIERRE FINAL (Enter)
                    </button>

                    <button
                      type="button"
                      onClick={() => { setShowCierreModal(false); setCierreResult(null); }}
                      className="w-full bg-slate-100 hover:bg-slate-200 focus:bg-slate-200 text-slate-600 focus:text-slate-900 border-2 border-slate-300 focus:border-slate-800 py-2 rounded-xl font-bold font-sans text-xs tracking-wider transition-all flex items-center justify-center gap-2 cursor-pointer focus:outline-none focus:ring-4 focus:ring-slate-400 focus:ring-offset-2 focus:scale-[1.02]"
                    >
                      <X className="w-4 h-4" />
                      CANCELAR Y VOLVER AL POS (Esc)
                    </button>
                  </div>
                </form>
              </div>
            ) : (
              <div className="flex flex-col max-h-[94vh] h-full">
                {/* STICKY TOP HEADER */}
                <div className="flex justify-between items-center border-b border-slate-200 px-5 py-3 bg-white flex-shrink-0">
                  <div className="flex items-center gap-2">
                    <div className="p-1.5 bg-rose-100 text-rose-600 rounded-lg">
                      <Lock className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-base font-black text-slate-900 tracking-wide font-sans uppercase">
                        Auditoría y Cierre de Caja
                      </h3>
                      <p className="text-[11px] text-slate-500 font-medium">
                        Resumen final de arqueo, ventas y reconciliación de fondos
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (cierreResult) {
                          printCierreTicketReport(cierreResult, shiftSales, companyConfig, currentUser);
                        }
                      }}
                      className="text-slate-700 hover:text-slate-950 bg-slate-100 hover:bg-slate-200 border border-slate-300 px-3 py-1.5 rounded-lg font-sans text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-xs"
                      title="Imprimir comprobante físico de cierre de caja (ticket o formato normal)"
                    >
                      <Printer className="w-4 h-4 text-slate-700" />
                      <span>Imprimir Ticket Cierre</span>
                    </button>
                    <button
                      onClick={() => { setShowCierreModal(false); setCierreResult(null); }}
                      className="text-slate-400 hover:text-slate-700 bg-slate-100 hover:bg-slate-200 px-3 py-1.5 rounded-lg font-sans text-xs font-bold transition-all flex items-center gap-1 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                      Cerrar [ESC]
                    </button>
                  </div>
                </div>

                {/* SCROLLABLE BODY CONTAINING ARQUEO CARD */}
                <div className="overflow-y-auto flex-1 p-4 sm:p-5 space-y-4 scrollbar-thin max-h-[calc(94vh-160px)]">
                  <div id="cierre-arqueo-card" className="space-y-4 w-full bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-sm">

                    {/* BLUE HEADER TICKET STYLE */}
                    <div className="bg-gradient-to-r from-slate-900 to-slate-800 text-white px-5 py-3 flex items-center justify-between rounded-xl shadow-sm">
                      <div className="flex items-center gap-2.5">
                        <FileText className="w-5 h-5 text-blue-400" />
                        <div>
                          <h3 className="text-sm sm:text-base font-black font-sans uppercase tracking-wider">
                            Comprobante de Cierre de Caja
                          </h3>
                          <span className="text-[11px] text-slate-300 font-mono">
                            Estación: <strong>{localStorage.getItem('pos_terminal_name') || 'CAJA_01'}</strong> • Cajero: <strong>{currentUser?.nombre || currentUser?.usuario}</strong> • Tickets: <strong>{cierreResult.totalTickets ?? (Array.isArray(shiftSales) ? shiftSales.filter(s => !s.factura_nro?.startsWith('DEV-')).length : 0)}</strong>
                          </span>
                        </div>
                      </div>
                      <div className="text-right text-[11px] font-mono leading-tight space-y-0.5">
                        <div className="text-emerald-400">
                          Apertura: <strong>{cierreResult.fechaApertura || 'N/A'}</strong>
                        </div>
                        <div className="text-slate-300">
                          Cierre: <strong>{cierreResult.fechaCierre || formatReportDateTime(new Date())}</strong>
                        </div>
                      </div>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 md:grid-cols-2 gap-5 shadow-inner">

                      {/* Left Column: Cash Drawer Arqueo */}
                      <div className="space-y-3.5">
                        <div className="bg-slate-50 border border-slate-200 p-2.5 rounded-lg flex justify-between items-center">
                          <div>
                            <span className="text-slate-500 font-sans block text-[10px] font-extrabold uppercase">Operador Responsable</span>
                            <strong className="text-slate-900 text-xs sm:text-sm font-black uppercase">
                              {(currentUser?.usuario || '').toUpperCase()} - {currentUser?.nombre || ''}
                            </strong>
                          </div>
                          <span className="bg-blue-100 text-blue-800 text-[10px] font-black px-2 py-0.5 rounded-md border border-blue-200">
                            {localStorage.getItem('pos_terminal_name') || 'CAJA_01'}
                          </span>
                        </div>

                        <div className="space-y-2 border-t border-slate-200 pt-2.5 font-mono text-xs sm:text-sm">
                          <div className="flex justify-between items-center py-1 border-b border-dashed border-slate-150">
                            <span className="text-slate-600 font-semibold font-sans">Apertura de Caja :</span>
                            <span className="font-black text-slate-900 text-sm sm:text-base">
                              $ {cierreResult.aperturaUsd.toFixed(2)} <span className="text-slate-400 font-normal">/</span> {formatBs(cierreResult.aperturaVes)}
                            </span>
                          </div>

                          {/* Ventas en Efectivo ($) */}
                          <div className="flex justify-between items-center py-0.5">
                            <span className="text-slate-600 font-semibold font-sans">Ventas en Efectivo ($) :</span>
                            <span className="font-black text-emerald-700 text-sm sm:text-base">$ {cierreResult.ventasEfectivoUsd.toFixed(2)}</span>
                          </div>

                          {((cierreResult.ventasEfectivoVes ?? 0) > 0 || !hideZeroLines) && (
                            <div className="flex justify-between items-center py-0.5">
                              <span className="text-slate-600 font-semibold font-sans">Ventas en Efectivo (Bs) :</span>
                              <span className="font-black text-indigo-700 text-sm sm:text-base">{formatBs(cierreResult.ventasEfectivoVes)}</span>
                            </div>
                          )}

                          {((cierreResult.abonosEfectivoUsd ?? 0) > 0 || !hideZeroLines) && (
                            <div className="flex justify-between items-center py-0.5 text-emerald-700">
                              <span className="font-semibold font-sans">Abono Clientes (Efectivo $) :</span>
                              <span className="font-black text-sm sm:text-base">$ {cierreResult.abonosEfectivoUsd!.toFixed(2)}</span>
                            </div>
                          )}

                          {((cierreResult.abonosEfectivoBsVes ?? 0) > 0 || !hideZeroLines) && (
                            <div className="flex justify-between items-center py-0.5 text-emerald-700">
                              <span className="font-semibold font-sans">Abono Clientes (Efectivo Bs) :</span>
                              <span className="font-black text-sm sm:text-base">{formatBs(cierreResult.abonosEfectivoBsVes)}</span>
                            </div>
                          )}

                          {((cierreResult.abonosBiopagoVes ?? 0) > 0 || !hideZeroLines) && (
                            <div className="flex justify-between items-center py-0.5 text-sky-700">
                              <span className="font-semibold font-sans">Abono Clientes (Biopago) :</span>
                              <span className="font-black text-sm sm:text-base">{formatBs(cierreResult.abonosBiopagoVes)}</span>
                            </div>
                          )}

                          {((cierreResult.abonosPuntoVes ?? 0) > 0 || !hideZeroLines) && (
                            <div className="flex justify-between items-center py-0.5 text-indigo-700">
                              <span className="font-semibold font-sans">Abono Clientes (Punto / Tarjeta) :</span>
                              <span className="font-black text-sm sm:text-base">{formatBs(cierreResult.abonosPuntoVes)}</span>
                            </div>
                          )}

                          {((cierreResult.abonosPagoMovilVes ?? 0) > 0 || !hideZeroLines) && (
                            <div className="flex justify-between items-center py-0.5 text-blue-700">
                              <span className="font-semibold font-sans">Abono Clientes (Pago Móvil) :</span>
                              <span className="font-black text-sm sm:text-base">{formatBs(cierreResult.abonosPagoMovilVes)}</span>
                            </div>
                          )}

                          {((cierreResult.abonosZelleUsd ?? 0) > 0 || !hideZeroLines) && (
                            <div className="flex justify-between items-center py-0.5 text-purple-700">
                              <span className="font-semibold font-sans">Abono Clientes (Zelle $) :</span>
                              <span className="font-black text-sm sm:text-base">$ {cierreResult.abonosZelleUsd!.toFixed(2)}</span>
                            </div>
                          )}

                          {((cierreResult.abonosBinanceUsd ?? 0) > 0 || !hideZeroLines) && (
                            <div className="flex justify-between items-center py-0.5 text-amber-700">
                              <span className="font-semibold font-sans">Abono Clientes (Binance $) :</span>
                              <span className="font-black text-sm sm:text-base">$ {cierreResult.abonosBinanceUsd!.toFixed(2)}</span>
                            </div>
                          )}

                          {((cierreResult.abonosPayPalUsd ?? 0) > 0 || !hideZeroLines) && (
                            <div className="flex justify-between items-center py-0.5 text-sky-600">
                              <span className="font-semibold font-sans">Abono Clientes (PayPal $) :</span>
                              <span className="font-black text-sm sm:text-base">$ {cierreResult.abonosPayPalUsd!.toFixed(2)}</span>
                            </div>
                          )}

                          {(cierreResult.entradaEfectivoUsd > 0 || !hideZeroLines) && (
                            <div className="flex justify-between items-center py-0.5 text-emerald-700">
                              <span className="font-semibold font-sans">Entrada Efectivo ($) :</span>
                              <span className="font-black text-sm sm:text-base">$ {cierreResult.entradaEfectivoUsd.toFixed(2)}</span>
                            </div>
                          )}

                          {((cierreResult.entradaEfectivoVes ?? 0) > 0 || !hideZeroLines) && (
                            <div className="flex justify-between items-center py-0.5 text-emerald-700">
                              <span className="font-semibold font-sans">Entrada Efectivo (Bs) :</span>
                              <span className="font-black text-sm sm:text-base">{formatBs(cierreResult.entradaEfectivoVes ?? 0)}</span>
                            </div>
                          )}

                          {/* Divisas Compradas (€ EUR) - Only shown if there were EUR operations in shift */}
                          {hasEurInShift && (cierreResult.cambioDivisasEur || 0) > 0 && (
                            <div className="flex justify-between items-center py-0.5 text-indigo-700">
                              <span className="font-semibold font-sans">Divisas Compradas (€) :</span>
                              <span className="font-black text-sm sm:text-base">+ € {(cierreResult.cambioDivisasEur || 0).toFixed(2)}</span>
                            </div>
                          )}

                          {(cierreResult.salidaEfectivoUsd > 0 || !hideZeroLines) && (
                            <div className="flex justify-between items-center py-0.5 text-rose-600">
                              <span className="font-semibold font-sans">Salida Efectivo ($) :</span>
                              <span className="font-black text-sm sm:text-base">- $ {cierreResult.salidaEfectivoUsd.toFixed(2)}</span>
                            </div>
                          )}

                          {((cierreResult.salidaEfectivoVes ?? 0) > 0 || !hideZeroLines) && (
                            <div className="flex justify-between items-center py-0.5 text-rose-600">
                              <span className="font-semibold font-sans">Salida Efectivo (Bs) :</span>
                              <span className="font-black text-sm sm:text-base">- {formatBs(cierreResult.salidaEfectivoVes ?? 0)}</span>
                            </div>
                          )}

                          {(cierreResult.devolucionEfectivoUsd > 0 || !hideZeroLines) && (
                            <div className="flex justify-between items-center py-0.5 text-rose-600">
                              <span className="font-semibold font-sans">Devolución Efectivo ($) :</span>
                              <span className="font-black text-sm sm:text-base">- $ {cierreResult.devolucionEfectivoUsd.toFixed(2)}</span>
                            </div>
                          )}

                          {((cierreResult.devolucionEfectivoVes ?? 0) > 0 || !hideZeroLines) && (
                            <div className="flex justify-between items-center py-0.5 text-rose-600">
                              <span className="font-semibold font-sans">Devolución Efectivo (Bs) :</span>
                              <span className="font-black text-sm sm:text-base">- {formatBs(cierreResult.devolucionEfectivoVes ?? 0)}</span>
                            </div>
                          )}

                          {((cierreResult.vueltosEntregadosUsd ?? 0) > 0 || !hideZeroLines) && (
                            <div className="flex justify-between items-center py-0.5 text-amber-700">
                              <span className="font-semibold font-sans">Vuelto Entregado ($) :</span>
                              <span className="font-black text-sm sm:text-base">- $ {(cierreResult.vueltosEntregadosUsd ?? 0).toFixed(2)}</span>
                            </div>
                          )}

                          {((cierreResult.vueltosEntregadosVes ?? 0) > 0 || !hideZeroLines) && (
                            <div className="flex justify-between items-center py-0.5 text-amber-700">
                              <span className="font-semibold font-sans">Vuelto Entregado (Bs) :</span>
                              <span className="font-black text-sm sm:text-base">- {formatBs(cierreResult.vueltosEntregadosVes ?? 0)}</span>
                            </div>
                          )}
                        </div>

                        {/* Dinero en Caja Expected Card */}
                        <div className="bg-gradient-to-br from-blue-50 to-indigo-50 border-2 border-blue-200 rounded-xl p-3.5 space-y-1 shadow-sm">
                          <div className="flex justify-between items-center">
                            <span className="font-sans uppercase text-xs font-black text-blue-900 tracking-wide">
                              Dinero en Caja (Esperado) :
                            </span>
                            <span className="text-2xl sm:text-3xl text-blue-700 font-mono font-black tracking-tight">
                              $ {cierreResult.dineroEnCajaExpected.toFixed(2)}
                            </span>
                          </div>
                          <div className="text-[10px] text-blue-600/80 italic font-mono font-medium uppercase tracking-tight text-right">
                            {formatNumberToWordsUSD(cierreResult.dineroEnCajaExpected)}
                          </div>
                        </div>
                      </div>

                      {/* Right Column: Sales Performance & Payment breakdown */}
                      <div className="space-y-3.5 border-t md:border-t-0 md:border-l border-slate-200 md:pl-5">
                        <div className="space-y-2 font-mono text-xs sm:text-sm">
                          <div className="flex justify-between items-center py-0.5">
                            <span className="font-sans font-semibold text-slate-600">Ventas Totales :</span>
                            <span className="font-black text-slate-900 text-sm sm:text-base">$ {cierreResult.ventasTotalesUsd.toFixed(2)}</span>
                          </div>
                          {(cierreResult.descuentosUsd > 0 || !hideZeroLines) && (
                            <div className="flex justify-between items-center py-0.5 text-amber-700">
                              <span className="font-sans font-semibold">Descuentos :</span>
                              <span className="font-black text-sm sm:text-base">$ {cierreResult.descuentosUsd.toFixed(2)}</span>
                            </div>
                          )}
                          <div className="flex justify-between items-center font-bold text-slate-900 border-b border-dashed border-slate-200 pb-1.5">
                            <span className="font-sans text-xs font-black text-slate-500 uppercase">Venta Bruta :</span>
                            <span className="font-black text-slate-900 text-sm sm:text-base">$ {cierreResult.ventaBrutaUsd.toFixed(2)}</span>
                          </div>
                        </div>

                        <div className="space-y-1.5 pt-1 font-mono text-xs sm:text-sm">
                          {(cierreResult.pagosEfectivoUsd > 0 || !hideZeroLines) && (
                            <div className="flex justify-between items-center py-0.5">
                              <span className="font-sans font-semibold text-slate-600">Efectivo $ :</span>
                              <span className="font-black text-emerald-700 text-sm sm:text-base">$ {(cierreResult.pagosEfectivoUsd && !isNaN(cierreResult.pagosEfectivoUsd) ? cierreResult.pagosEfectivoUsd : 0).toFixed(2)}</span>
                            </div>
                          )}

                          {(cierreResult.pagosEfectivoBsVes > 0 || !hideZeroLines) && (
                            <div className="flex justify-between items-center py-0.5">
                              <span className="font-sans font-semibold text-slate-600">Efectivo Bs :</span>
                              <span className="font-black text-indigo-700 text-sm sm:text-base">Bs {(cierreResult.pagosEfectivoBsVes && !isNaN(cierreResult.pagosEfectivoBsVes) ? cierreResult.pagosEfectivoBsVes : 0).toFixed(2)}</span>
                            </div>
                          )}

                          {(cierreResult.pagosBiopagoVes > 0 || !hideZeroLines) && (
                            <div className="flex justify-between items-center py-0.5">
                              <span className="font-sans font-semibold text-slate-600">Biopago :</span>
                              <span className="font-black text-sky-700 text-sm sm:text-base">Bs {(cierreResult.pagosBiopagoVes && !isNaN(cierreResult.pagosBiopagoVes) ? cierreResult.pagosBiopagoVes : 0).toFixed(2)}</span>
                            </div>
                          )}

                          {(cierreResult.pagosPuntoVes > 0 || !hideZeroLines) && (
                            <div className="flex justify-between items-center py-0.5">
                              <span className="font-sans font-semibold text-slate-600">Punto / Tarjetas (Bs) :</span>
                              <span className="font-black text-indigo-700 text-sm sm:text-base">Bs {(cierreResult.pagosPuntoVes && !isNaN(cierreResult.pagosPuntoVes) ? cierreResult.pagosPuntoVes : 0).toFixed(2)}</span>
                            </div>
                          )}

                          {((cierreResult.pagosTarjetaUsd || 0) > 0 || !hideZeroLines) && (
                            <div className="flex justify-between items-center py-0.5">
                              <span className="font-sans font-semibold text-slate-600">Tarjeta ($ USD) :</span>
                              <span className="font-black text-sky-700 text-sm sm:text-base">$ {(cierreResult.pagosTarjetaUsd && !isNaN(cierreResult.pagosTarjetaUsd) ? cierreResult.pagosTarjetaUsd : 0).toFixed(2)}</span>
                            </div>
                          )}

                          {((cierreResult.pagosPagoMovilVes || 0) > 0 || !hideZeroLines) && (
                            <div className="flex justify-between items-center py-0.5">
                              <span className="font-sans font-semibold text-slate-600">Pago Móvil :</span>
                              <span className="font-black text-blue-700 text-sm sm:text-base">Bs {(cierreResult.pagosPagoMovilVes && !isNaN(cierreResult.pagosPagoMovilVes) ? cierreResult.pagosPagoMovilVes : 0).toFixed(2)}</span>
                            </div>
                          )}

                          {((cierreResult.pagosTransferenciaVes || 0) > 0 || !hideZeroLines) && (
                            <div className="flex justify-between items-center py-0.5">
                              <span className="font-sans font-semibold text-slate-600">Transferencia :</span>
                              <span className="font-black text-purple-700 text-sm sm:text-base">Bs {(cierreResult.pagosTransferenciaVes && !isNaN(cierreResult.pagosTransferenciaVes) ? cierreResult.pagosTransferenciaVes : 0).toFixed(2)}</span>
                            </div>
                          )}

                          {(cierreResult.pagosCreditoUsd > 0 || !hideZeroLines) && (
                            <div className="flex justify-between items-center py-0.5">
                              <span className="font-sans font-semibold text-slate-600">A Crédito :</span>
                              <span className="font-black text-slate-800 text-sm sm:text-base">$ {(cierreResult.pagosCreditoUsd && !isNaN(cierreResult.pagosCreditoUsd) ? cierreResult.pagosCreditoUsd : 0).toFixed(2)}</span>
                            </div>
                          )}

                          {((cierreResult.pagosCasheaUsd || 0) > 0 || !hideZeroLines) && (
                            <div className="flex justify-between items-center py-0.5">
                              <span className="font-sans font-bold text-amber-800 flex items-center gap-1">
                                <span className="w-2 h-2 rounded-full bg-amber-500 inline-block"></span>
                                Cashea Financiado ($) :
                              </span>
                              <span className="font-black text-amber-700 text-sm sm:text-base">$ {(cierreResult.pagosCasheaUsd && !isNaN(cierreResult.pagosCasheaUsd) ? cierreResult.pagosCasheaUsd : 0).toFixed(2)}</span>
                            </div>
                          )}

                          {(cierreResult.devolucionVentasUsd > 0 || !hideZeroLines) && (
                            <div className="flex justify-between items-center py-0.5 text-rose-600 font-bold">
                              <span className="font-sans">Devolución Ventas ($) :</span>
                              <span className="font-black text-sm sm:text-base">- $ {(cierreResult.devolucionVentasUsd && !isNaN(cierreResult.devolucionVentasUsd) ? cierreResult.devolucionVentasUsd : 0).toFixed(2)}</span>
                            </div>
                          )}

                          {((cierreResult.devolucionVentasVes || 0) > 0 || !hideZeroLines) && (
                            <div className="flex justify-between items-center py-0.5 text-rose-600 font-bold">
                              <span className="font-sans">Devolución Ventas (Bs) :</span>
                              <span className="font-black text-sm sm:text-base">- Bs {(cierreResult.devolucionVentasVes && !isNaN(cierreResult.devolucionVentasVes) ? cierreResult.devolucionVentasVes : 0).toFixed(2)}</span>
                            </div>
                          )}
                        </div>

                        {/* Venta Total Footer Card */}
                        <div className="bg-slate-100 border border-slate-300 rounded-xl p-3 space-y-1">
                          <div className="flex justify-between items-center">
                            <span className="font-sans uppercase text-xs font-black text-slate-700">Venta Total :</span>
                            <span className="text-2xl sm:text-3xl text-slate-900 font-mono font-black">
                              $ {(cierreResult.ventaTotalUsd && !isNaN(cierreResult.ventaTotalUsd) ? cierreResult.ventaTotalUsd : 0).toFixed(2)}
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-500 italic font-mono font-medium uppercase tracking-tight text-right">
                            {formatNumberToWordsUSD(cierreResult.ventaTotalUsd && !isNaN(cierreResult.ventaTotalUsd) ? cierreResult.ventaTotalUsd : 0)}
                          </div>
                        </div>

                        {/* PROFITABILITY BREAKDOWN */}
                        {(() => {
                          const subtotalNeto = cierreResult.subtotalNetoUsd ?? cierreResult.ventaTotalUsd ?? 0;
                          const costoTotal = cierreResult.costoTotalUsd ?? 0;
                          const utilidadBrutaProductos = subtotalNeto - costoTotal;
                          const comisionVes = cierreResult.ventaEfectivoComisionVes ?? 0;
                          const comisionUsd = cierreResult.ventaEfectivoComisionUsd ?? (tasaDia > 0 ? comisionVes / tasaDia : 0);
                          const utilidadNetaTotalCierre = utilidadBrutaProductos + comisionUsd;

                          return (
                            <div className="font-sans space-y-2 text-xs text-slate-700 bg-emerald-50/70 p-3 rounded-xl border border-emerald-200 mt-2 select-text">
                              <div className="font-black text-[11px] text-emerald-900 uppercase border-b border-emerald-200 pb-1 font-sans flex justify-between">
                                <span>Cálculo de Utilidad del Cierre</span>
                              </div>
                              <div className="flex justify-between font-mono">
                                <span className="font-sans text-slate-600 font-semibold">Ventas Netas (sin IVA):</span>
                                <span className="font-black text-slate-900 text-sm">$ {subtotalNeto.toFixed(2)}</span>
                              </div>
                              <div className="flex justify-between font-mono">
                                <span className="font-sans text-slate-600 font-semibold">Costo de Mercancía:</span>
                                <span className="font-black text-rose-600 text-sm">- $ {costoTotal.toFixed(2)}</span>
                              </div>
                              <div className="flex justify-between font-mono border-t border-emerald-200 pt-1 font-bold text-emerald-900">
                                <span className="font-sans">Utilidad Bruta por Productos:</span>
                                <span className="font-black text-sm">$ {utilidadBrutaProductos.toFixed(2)}</span>
                              </div>
                              {comisionVes > 0 && (
                                <div className="flex justify-between font-mono text-emerald-950 font-black bg-emerald-100/80 p-2 rounded-lg border border-emerald-300">
                                  <span className="font-sans">+ Comisiones Venta Efectivo:</span>
                                  <span>+ Bs {comisionVes.toFixed(2)} (+${comisionUsd.toFixed(2)})</span>
                                </div>
                              )}
                              <div className="flex justify-between items-center font-mono border-t-2 border-emerald-500 pt-1.5 mt-1 font-black text-emerald-950 bg-emerald-200/80 p-2.5 rounded-lg shadow-sm">
                                <span className="font-sans uppercase text-xs">UTILIDAD NETA TOTAL:</span>
                                <span className="text-xl sm:text-2xl font-black text-emerald-800">$ {utilidadNetaTotalCierre.toFixed(2)}</span>
                              </div>
                            </div>
                          );
                        })()}
                      </div>

                    </div>

                    {/* Arqueo Audit differences table */}
                    {(() => {
                      const expectedEur = cierreResult.cambioDivisasEur || 0;
                      const realEurVal = hasEurInShift || expectedEur > 0 ? (parseFloat(cierreRealEur) || 0) : 0;
                      const diffUsd = parseFloat(cierreRealUsd) - cierreResult.dineroEnCajaExpected;
                      const diffVes = parseFloat(cierreRealVes) - cierreResult.expectedVes;
                      const diffEur = realEurVal - expectedEur;
                      const showEur = hasEurInShift && (expectedEur > 0 || realEurVal > 0);

                      const hasLoss = diffUsd < -0.01 || diffVes < -0.01 || (showEur && diffEur < -0.01);
                      const hasGain = diffUsd > 0.01 || diffVes > 0.01 || (showEur && diffEur > 0.01);

                      let boxBgClass = 'bg-slate-50 border-slate-200';
                      let titleClass = 'text-slate-900 border-slate-200';

                      if (hasLoss) {
                        boxBgClass = 'bg-rose-50/70 border-rose-300 ring-2 ring-rose-500/10';
                        titleClass = 'text-rose-950 border-rose-200';
                      } else if (hasGain) {
                        boxBgClass = 'bg-emerald-50/70 border-emerald-300';
                        titleClass = 'text-emerald-950 border-emerald-200';
                      }

                      return (
                        <div className={`${boxBgClass} p-4 border rounded-xl space-y-3 font-sans shadow-sm transition-all`}>
                          <div className={`font-black text-center border-b pb-2 uppercase text-xs sm:text-sm tracking-wider ${titleClass}`}>
                            RECONCILIACIÓN DE EFECTIVO ENTREGADO (ARQUEO FÍSICO)
                          </div>

                          <div className="grid grid-cols-3 gap-3 text-slate-500 font-extrabold text-[11px] uppercase tracking-wide border-b border-slate-200/80 pb-1">
                            <span>Efectivo</span>
                            <span className="text-right">Gaveta Esperado</span>
                            <span className="text-right">Físico Recibido</span>
                          </div>

                          <div className="grid grid-cols-3 gap-3 font-mono font-black text-sm sm:text-base py-1">
                            <span className="text-emerald-800 font-sans font-bold flex items-center gap-1">
                              <DollarSign className="w-4 h-4 text-emerald-600" /> Dólares USD:
                            </span>
                            <span className="text-right text-slate-800">${cierreResult.dineroEnCajaExpected.toFixed(2)}</span>
                            <span className="text-right text-emerald-700 bg-emerald-100/70 px-2 py-0.5 rounded-md border border-emerald-200">
                              ${parseFloat(cierreRealUsd || '0').toFixed(2)}
                            </span>
                          </div>

                          <div className="grid grid-cols-3 gap-3 font-mono font-black text-sm sm:text-base py-1 border-t border-slate-200/60">
                            <span className="text-indigo-800 font-sans font-bold flex items-center gap-1">
                              <Coins className="w-4 h-4 text-indigo-600" /> Bolívares Bs:
                            </span>
                            <span className="text-right text-slate-800">Bs {cierreResult.expectedVes.toFixed(2)}</span>
                            <span className="text-right text-indigo-700 bg-indigo-100/70 px-2 py-0.5 rounded-md border border-indigo-200">
                              Bs {parseFloat(cierreRealVes || '0').toFixed(2)}
                            </span>
                          </div>

                          {showEur && (
                            <div className="grid grid-cols-3 gap-3 font-mono font-black text-sm sm:text-base py-1 border-t border-slate-200/60">
                              <span className="text-purple-800 font-sans font-bold flex items-center gap-1">
                                <Coins className="w-4 h-4 text-purple-600" /> Euros EUR:
                              </span>
                              <span className="text-right text-slate-800">€{expectedEur.toFixed(2)}</span>
                              <span className="text-right text-purple-700 bg-purple-100/70 px-2 py-0.5 rounded-md border border-purple-200">
                                €{realEurVal.toFixed(2)}
                              </span>
                            </div>
                          )}

                          {/* DIFFERENCE CARDS */}
                          <div className="pt-2 border-t-2 border-slate-200/80">
                            <span className="text-[11px] font-black uppercase text-slate-600 block mb-1.5">
                              Diferencias Auditadas en Gaveta:
                            </span>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs sm:text-sm font-mono font-black">
                              <div className={`p-2.5 rounded-lg border flex items-center justify-between ${diffUsd === 0 ? 'bg-slate-100 border-slate-200 text-slate-800' : diffUsd > 0 ? 'bg-emerald-100 border-emerald-300 text-emerald-900' : 'bg-rose-100 border-rose-300 text-rose-950'}`}>
                                <span className="font-sans font-bold text-xs">Diferencia USD:</span>
                                <span className="text-base sm:text-lg">
                                  {diffUsd >= 0 ? '+' : ''}${diffUsd.toFixed(2)}
                                </span>
                              </div>

                              <div className={`p-2.5 rounded-lg border flex items-center justify-between ${diffVes === 0 ? 'bg-slate-100 border-slate-200 text-slate-800' : diffVes > 0 ? 'bg-emerald-100 border-emerald-300 text-emerald-900' : 'bg-rose-100 border-rose-300 text-rose-950'}`}>
                                <span className="font-sans font-bold text-xs">Diferencia Bs:</span>
                                <span className="text-base sm:text-lg">
                                  {diffVes >= 0 ? '+' : ''}Bs {diffVes.toFixed(2)}
                                </span>
                              </div>

                              {showEur && (
                                <div className={`sm:col-span-2 p-2.5 rounded-lg border flex items-center justify-between ${diffEur === 0 ? 'bg-slate-100 border-slate-200 text-slate-800' : diffEur > 0 ? 'bg-emerald-100 border-emerald-300 text-emerald-900' : 'bg-rose-100 border-rose-300 text-rose-950'}`}>
                                  <span className="font-sans font-bold text-xs">Diferencia EUR:</span>
                                  <span className="text-base sm:text-lg">
                                    {diffEur >= 0 ? '+' : ''}€ {diffEur.toFixed(2)}
                                  </span>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                </div>

                {/* STICKY BOTTOM ACTION FOOTER (ALWAYS VISIBLE AT 100% ZOOM) */}
                <div className="bg-slate-50 border-t border-slate-200 px-5 py-3.5 space-y-2.5 flex-shrink-0 shadow-lg">
                  <div className="bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-lg text-[11px] text-amber-900 font-sans font-medium flex items-center gap-2">
                    <span className="text-base">⚠️</span>
                    <span>Al confirmar, se guardará el arqueo inmutable en el historial y se cerrará su sesión automáticamente.</span>
                  </div>

                  <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
                    <div className="flex items-center gap-3 w-full sm:w-auto">
                      {waCierreStatus.enabled && (
                        <label className="flex items-center gap-2 bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-2 text-xs cursor-pointer select-none hover:bg-indigo-100 transition-all font-sans font-bold text-indigo-950">
                          <input
                            type="checkbox"
                            checked={sendToWhatsApp}
                            onChange={(e) => setSendToWhatsApp(e.target.checked)}
                            disabled={isSendingWa}
                            className="w-4 h-4 text-indigo-600 rounded border-slate-300"
                          />
                          <span>Enviar a WhatsApp</span>
                        </label>
                      )}

                      <label className="flex items-center gap-2 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 text-xs cursor-pointer select-none hover:bg-emerald-100 transition-all font-sans font-bold text-emerald-950">
                        <input
                          type="checkbox"
                          checked={hideZeroLines}
                          onChange={(e) => setHideZeroLines(e.target.checked)}
                          className="w-4 h-4 text-emerald-600 rounded border-slate-300"
                        />
                        <span>Solo con data (Ocultar ceros)</span>
                      </label>

                      <label className="flex items-center gap-2 bg-amber-50 border border-amber-300/80 rounded-lg px-3 py-2 text-xs cursor-pointer select-none hover:bg-amber-100 transition-all font-sans font-bold text-amber-950 shadow-xs" title="Imprime un comprobante físico detallado de las transacciones y arqueo de caja">
                        <input
                          type="checkbox"
                          checked={printCierreTicket}
                          onChange={(e) => setPrintCierreTicket(e.target.checked)}
                          className="w-4 h-4 text-amber-600 rounded border-slate-300"
                        />
                        <span className="flex items-center gap-1.5">
                          <Printer className="w-3.5 h-3.5 text-amber-700" />
                          <span>Imprimir Cierre (POS / Ticket)</span>
                        </span>
                      </label>
                    </div>

                    <button
                      onClick={handleConfirmCierre}
                      disabled={isSendingWa}
                      className="w-full sm:w-auto sm:min-w-[320px] bg-gradient-to-r from-blue-600 via-blue-700 to-indigo-800 hover:from-blue-700 hover:to-indigo-900 active:scale-[0.99] disabled:bg-slate-300 text-white py-3 px-6 rounded-xl font-sans text-xs sm:text-sm font-black uppercase tracking-wider transition-all shadow-lg shadow-blue-500/25 flex items-center justify-center gap-2 cursor-pointer"
                    >
                      {isSendingWa ? (
                        <>
                          <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white" />
                          <span>PROCESANDO Y ENVIANDO...</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-5 h-5 text-blue-200" />
                          <span>CONFIRMAR REGISTRO Y REINICIAR TERMINAL</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL: MANUAL CASH MOVEMENT - Professional Enterprise POS */}
      {showMovementsModal && (
        <div className="fixed inset-0 bg-slate-955/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 z-50 font-mono text-slate-800 animate-fade-in">
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden w-full max-w-md shadow-2xl flex flex-col font-sans">

            {/* Header */}
            <div className="bg-slate-900 border-b border-slate-800 px-6 py-4 flex justify-between items-center text-white">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-blue-500/20 rounded-xl border border-blue-400/30">
                  <Ticket className="w-5 h-5 text-blue-400" />
                </div>
                <div>
                  <h3 className="text-sm font-black uppercase tracking-wider font-mono">
                    Movimiento Manual de Caja
                  </h3>
                  <p className="text-[11px] text-slate-300 font-medium">
                    Registro de ingresos y egresos de efectivo
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowMovementsModal(false)}
                className="text-white/70 hover:text-white text-lg font-bold transition-colors cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveCajaMovement} className="p-5 sm:p-6 space-y-4 bg-slate-50/40">
              <div>
                <label className="text-[11px] text-slate-600 block mb-1.5 font-bold uppercase tracking-wide font-mono">
                  Tipo de Movimiento
                </label>
                <select
                  value={movType}
                  onChange={(e) => setMovType(e.target.value as any)}
                  className="w-full bg-white border border-slate-300 focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 rounded-xl p-2.5 text-xs text-slate-900 outline-none font-bold transition-all cursor-pointer shadow-2xs"
                >
                  <option value="Entrada">🟢 Entrada (Aporte de Efectivo, Cambio inicial...)</option>
                  <option value="Salida">🔴 Salida (Retiro de Efectivo, Pago a proveedores...)</option>
                </select>
              </div>

              <div>
                <label className="text-[11px] text-slate-600 block mb-1.5 font-bold uppercase tracking-wide font-mono">
                  Descripción / Concepto <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ej: Pago de flete a camión, reposición de caja chica..."
                  value={movDesc}
                  onChange={(e) => setMovDesc(e.target.value)}
                  className="w-full bg-white border border-slate-300 focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 rounded-xl p-2.5 text-xs text-slate-900 outline-none transition-all placeholder:text-slate-400 font-medium shadow-2xs"
                  autoFocus
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10.5px] text-slate-600 block mb-1 font-bold uppercase tracking-wide font-mono">
                    Monto ($ USD)
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 font-mono font-black text-emerald-600 text-xs">$</span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="0.00"
                      value={movUsd}
                      onChange={(e) => setMovUsd(e.target.value)}
                      className="w-full bg-white border border-slate-300 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/20 rounded-xl pl-7 pr-3 py-2 text-xs text-emerald-700 font-black font-mono focus:outline-none shadow-2xs"
                    />
                  </div>
                </div>
                <div>
                  <label className="text-[10.5px] text-slate-600 block mb-1 font-bold uppercase tracking-wide font-mono">
                    Monto (Bs VES)
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 font-mono font-black text-purple-600 text-xs">Bs</span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="0.00"
                      value={movVes}
                      onChange={(e) => setMovVes(e.target.value)}
                      className="w-full bg-white border border-slate-300 focus:border-purple-600 focus:ring-2 focus:ring-purple-500/20 rounded-xl pl-8 pr-3 py-2 text-xs text-purple-700 font-black font-mono focus:outline-none shadow-2xs"
                    />
                  </div>
                </div>
              </div>

              <div className="flex gap-2.5 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowMovementsModal(false)}
                  className="w-1/3 bg-slate-100 hover:bg-slate-200 text-slate-700 py-2.5 rounded-xl font-bold font-sans text-xs transition-all cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="w-2/3 bg-blue-600 hover:bg-blue-700 text-white py-2.5 rounded-xl font-bold font-sans text-xs uppercase tracking-wider transition-all shadow-sm active:scale-95 cursor-pointer"
                >
                  Registrar Movimiento
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: TICKETS EN ESPERA */}
      {showOnHoldModal && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 z-50 font-mono text-slate-800 animate-fade-in">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden w-full max-w-lg shadow-2xl p-6 space-y-4">
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <h3 className="text-sm font-extrabold text-slate-800 flex items-center gap-2">
                <Clock className="w-4 h-4 text-amber-500" />
                TICKETS EN ESPERA (VENTAS SUSPENDIDAS)
              </h3>
              <button onClick={() => setShowOnHoldModal(false)} className="text-slate-400 hover:text-slate-705">✕</button>
            </div>

            <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
              {ticketsOnHold.length === 0 ? (
                <div className="text-center py-8 text-slate-400 font-sans italic">
                  No hay tickets en espera registrados.
                </div>
              ) : (
                ticketsOnHold.map(h => (
                  <div key={h.id} className="border border-slate-250 p-3 rounded-lg flex justify-between items-center bg-slate-55 hover:bg-slate-100 transition-colors shadow-sm">
                    <div className="space-y-1 font-sans text-xs">
                      <div className="font-extrabold text-slate-800 uppercase">{h.tag}</div>
                      <div className="text-[10px] text-slate-500">Fecha: {h.fecha}</div>
                      <div className="text-[10px] text-slate-600 font-mono">
                        Artículos: <span className="font-bold text-slate-800">{h.items.reduce((acc: number, item: any) => acc + item.qty, 0)}</span> | Total: <span className="font-bold text-emerald-600">${(h.items.reduce((acc: number, item: any) => acc + item.totalUSD, 0) * (1 - h.discount / 100)).toFixed(2)} USD</span>
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button
                        onClick={() => handleRetrieveHold(h)}
                        className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-3 py-1.5 rounded text-[10px] uppercase shadow-sm transition-all"
                      >
                        Recuperar
                      </button>
                      <button
                        onClick={() => handleRemoveHold(h.id)}
                        className="bg-red-50 hover:bg-red-100 text-red-600 font-bold p-1.5 rounded border border-red-200 transition-all"
                        title="Eliminar ticket"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="flex justify-end border-t border-slate-200 pt-3">
              <button
                onClick={() => setShowOnHoldModal(false)}
                className="bg-slate-100 border border-slate-250 text-slate-650 px-4 py-2 rounded text-xs hover:bg-slate-200 transition-all font-sans"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: ENTRADA RÁPIDA (INVENTARIO) - Professional Enterprise POS */}
      {showEntradaRapidaModal && (
        <div className="fixed inset-0 bg-slate-955/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 z-50 font-mono text-slate-800 animate-fade-in">
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden w-full max-w-md shadow-2xl flex flex-col font-sans">

            {/* Header */}
            <div className="bg-slate-900 border-b border-slate-800 px-6 py-4 flex justify-between items-center text-white">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-sky-500/20 rounded-xl border border-sky-400/30">
                  <Plus className="w-5 h-5 text-sky-400" />
                </div>
                <div>
                  <h3 className="text-sm font-black uppercase tracking-wider font-mono">
                    Entrada Rápida de Inventario
                  </h3>
                  <p className="text-[11px] text-slate-300 font-medium">
                    Reabastecimiento express directo a caja
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowEntradaRapidaModal(false)}
                className="text-white/70 hover:text-white text-lg font-bold transition-colors cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="p-5 sm:p-6 space-y-4 bg-slate-50/40">
              <div>
                <label className="text-[11px] text-slate-600 block mb-1.5 font-bold uppercase tracking-wide font-mono">
                  Código de Barras o Clave
                </label>
                <div className="relative">
                  <input
                    type="text"
                    required
                    placeholder="Escriba código o pase el lector..."
                    value={entradaBarcode}
                    onChange={(e) => setEntradaBarcode(e.target.value)}
                    className="w-full bg-white border border-slate-300 focus:border-sky-600 focus:ring-2 focus:ring-sky-500/20 rounded-xl pl-3 pr-9 py-2.5 text-xs text-slate-900 font-medium focus:outline-none transition-all placeholder:text-slate-400 shadow-2xs"
                    autoFocus
                  />
                  <span className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none text-slate-400">
                    <Search className="w-4 h-4" />
                  </span>

                  {/* Autocomplete Dropdown */}
                  {showEntradaDropdown && filteredSearchProducts.length > 0 && (
                    <div className="absolute left-0 right-0 top-11 bg-white border border-slate-200 rounded-xl max-h-48 overflow-y-auto z-50 shadow-xl divide-y divide-slate-100 font-sans">
                      {filteredSearchProducts.map(p => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            setMatchedProduct(p);
                            setEntradaBarcode(p.barcode);
                          }}
                          className="w-full text-left p-2.5 text-[11px] font-sans hover:bg-sky-50 text-slate-800 transition-all flex items-center justify-between cursor-pointer"
                        >
                          <div className="min-w-0 pr-2">
                            <span className="font-mono text-slate-500 font-bold mr-1.5 block text-[10px]">{p.barcode}</span>
                            <span className="font-semibold block truncate text-slate-900">{p.description}</span>
                          </div>
                          <span className="text-slate-500 text-[10px] font-mono font-bold bg-slate-100 px-2 py-0.5 rounded flex-shrink-0">
                            Stock: {formatStockVal(p.stock_actual, p.a_granel)}{!p.a_granel ? ' uds' : ''}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* PRODUCT INFORMATION DISPLAY AREA */}
              <div className="bg-white p-3.5 rounded-xl border border-slate-200 min-h-[76px] flex flex-col justify-center text-xs shadow-2xs">
                {entradaBarcode.trim() === "" ? (
                  <div className="text-center text-slate-400 font-sans italic text-[11px]">
                    Ingrese el código del producto o búsquelo arriba para seleccionarlo.
                  </div>
                ) : matchedProduct ? (
                  <div className="space-y-1.5 font-sans">
                    <div className="font-black text-slate-900 uppercase text-xs leading-snug">{matchedProduct.description}</div>
                    <div className="flex items-center gap-2 text-[10px] text-slate-500 font-mono">
                      <span>Cat: <strong className="text-slate-700">{matchedProduct.category || 'GENERAL'}</strong></span>
                      <span>|</span>
                      <span>Ref: <strong className="text-slate-700">${matchedProduct.precio_detalle_usd.toFixed(2)}</strong></span>
                    </div>
                    <div className="text-[11px] font-bold text-slate-700 flex justify-between border-t border-slate-100 pt-1.5 mt-1 font-sans">
                      <span>Existencia Actual:</span>
                      <span className="font-mono text-sky-700 font-black bg-sky-50 px-2 py-0.5 rounded border border-sky-200">
                        {formatStockVal(matchedProduct.stock_actual, matchedProduct.a_granel)}{!matchedProduct.a_granel ? ' uds' : ''}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="text-center text-rose-600 font-bold font-sans flex items-center justify-center gap-1.5 py-1 text-xs">
                    <AlertCircle className="w-4 h-4 flex-shrink-0" />
                    <span>El código ingresado no existe en el catálogo.</span>
                  </div>
                )}
              </div>

              {/* QUANTITY INPUT */}
              <div>
                <label className="text-[11px] text-slate-600 block mb-1.5 font-bold uppercase tracking-wide font-mono">
                  Cantidad a Ingresar al Stock:
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    step={matchedProduct?.a_granel ? "0.001" : "1"}
                    min={matchedProduct?.a_granel ? "0.001" : "1"}
                    required
                    placeholder={matchedProduct?.a_granel ? "0.000" : "1"}
                    value={entradaQty}
                    onChange={(e) => setEntradaQty(e.target.value)}
                    disabled={!matchedProduct}
                    className="w-full bg-white border border-slate-300 focus:border-sky-600 focus:ring-2 focus:ring-sky-500/20 rounded-xl p-2.5 text-sm font-black font-mono text-center text-slate-900 focus:outline-none disabled:opacity-40 disabled:cursor-not-allowed shadow-2xs"
                  />
                  <span className="text-xs font-mono font-bold text-slate-500 bg-slate-100 px-3 py-2.5 rounded-xl border border-slate-200">
                    {matchedProduct?.a_granel ? 'KG' : 'UDS'}
                  </span>
                </div>
              </div>

              {/* ACTION BUTTONS */}
              <div className="flex gap-2.5 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowEntradaRapidaModal(false)}
                  className="w-1/3 bg-slate-100 hover:bg-slate-200 text-slate-700 py-2.5 rounded-xl font-bold font-sans text-xs transition-all cursor-pointer"
                >
                  Regresar
                </button>
                <button
                  type="button"
                  onClick={handleExecuteEntradaRapida}
                  disabled={!matchedProduct || !entradaQty || parseFloat(entradaQty) <= 0}
                  className="w-2/3 bg-sky-600 hover:bg-sky-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white py-2.5 rounded-xl font-bold font-sans text-xs uppercase tracking-wider transition-all shadow-sm active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Agregar al Stock</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: DEVOLUCIÓN DE PRODUCTOS (TICKET) */}
      {showDevolucionModal && (
        <div className="fixed inset-0 bg-slate-955/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 z-50 font-mono text-slate-800 animate-fade-in">
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden w-full max-w-6xl shadow-2xl flex flex-col max-h-[92vh]">

            <div className="bg-gradient-to-r from-rose-50 via-pink-50 to-slate-50 border-b border-rose-100 px-6 py-4 flex justify-between items-center">
              <span className="text-xs font-black text-rose-700 tracking-widest uppercase flex items-center gap-2">
                <RotateCcw className="w-4 h-4 text-rose-600" />
                MÓDULO DE DEVOLUCIONES DE INVENTARIO Y CAJA
              </span>
              <button
                onClick={() => {
                  setShowDevolucionModal(false);
                  setDevSelectedSale(null);
                  setDevSearchTerm('');
                }}
                className="text-slate-400 hover:text-slate-700 font-sans text-xs font-bold transition-colors cursor-pointer"
              >
                ✕ Cerrar [ESC]
              </button>
            </div>

            <div className="flex-grow overflow-hidden flex flex-col md:flex-row min-h-[520px]">

              {/* Left Column: Search & Find Ticket */}
              <div className="w-full md:w-[320px] lg:w-[360px] flex-shrink-0 border-r border-slate-200 p-5 flex flex-col space-y-4 bg-white">
                <div>
                  <label className="text-[10px] text-slate-500 block mb-1.5 font-sans font-bold uppercase">Buscar Ticket Vendido</label>
                  <input
                    type="text"
                    placeholder="N° Factura, Nombre Cliente, Cédula..."
                    value={devSearchTerm}
                    onChange={(e) => setDevSearchTerm(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-300 rounded p-2.5 text-xs focus:bg-white focus:ring-2 focus:ring-rose-500 focus:border-transparent focus:outline-none"
                    autoFocus
                  />
                </div>

                {/* Date filter selector for Administrators or authorized users */}
                {canViewAllSales && (
                  <div>
                    <div className="flex justify-between items-center mb-1">
                      <label className="text-[10px] text-slate-500 block font-sans font-bold uppercase flex items-center gap-1">
                        <Calendar className="w-3 h-3 text-rose-600" />
                        Filtrar por Fecha (Histórico Completo)
                      </label>
                      {devDateFilter && (
                        <button
                          type="button"
                          onClick={() => setDevDateFilter('')}
                          className="text-[9px] text-slate-400 hover:text-rose-600 font-bold uppercase underline font-mono"
                        >
                          Ver Todo
                        </button>
                      )}
                    </div>
                    <input
                      type="date"
                      value={devDateFilter}
                      onChange={(e) => setDevDateFilter(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-300 rounded p-2 text-xs text-slate-800 font-mono focus:bg-white focus:ring-2 focus:ring-rose-500 focus:outline-none"
                    />
                  </div>
                )}

                <div className="flex-grow overflow-y-auto space-y-2 pr-1 max-h-[360px]">
                  <div className="flex justify-between items-center border-b pb-1">
                    <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block font-mono">
                      {canViewAllSales ? (devDateFilter ? `Facturas del ${devDateFilter}` : 'Todas las Facturas') : 'Facturas Turno Actual'}
                    </span>
                    <span className="text-[9px] text-slate-400 font-mono">Total: {filteredDevSales.length}</span>
                  </div>

                  {filteredDevSales.length === 0 ? (
                    <div className="text-center py-8 text-slate-400 text-[10px] font-sans">
                      {canViewAllSales ? 'No se encontraron facturas para los filtros seleccionados.' : 'No se encontraron facturas en el turno de caja abierto actual.'}
                    </div>
                  ) : (
                    filteredDevSales.map(sale => {
                      const salesList = allSalesList.length > 0 ? allSalesList : shiftSales;
                      const returnInfo = getSaleReturnInfo(sale, salesList);
                      const isSelected = devSelectedSale?.factura_nro === sale.factura_nro;
                      const isClosedCaja = sale.caja_estatus
                        ? sale.caja_estatus === 'Cerrada'
                        : !shiftSales.some(s => s.id === sale.id || s.factura_nro === sale.factura_nro);

                      let bgBorderClass = 'bg-white border-slate-200 hover:bg-slate-50 text-slate-800';
                      if (isSelected) {
                        bgBorderClass = 'bg-rose-50 border-rose-400 text-rose-950 shadow-md ring-2 ring-rose-400';
                      } else if (returnInfo.isFullyReturned) {
                        bgBorderClass = 'bg-rose-100/90 border-rose-500 text-rose-950 font-bold shadow-xs';
                      } else if (returnInfo.isPartiallyReturned) {
                        bgBorderClass = 'bg-amber-50 border-amber-400 text-amber-950 font-bold shadow-xs';
                      } else if (isClosedCaja) {
                        bgBorderClass = 'bg-indigo-50/60 border-indigo-200 hover:bg-indigo-100/60 text-slate-800';
                      }

                      return (
                        <button
                          key={sale.id || sale.factura_nro}
                          onClick={() => handleSelectDevSale(sale)}
                          className={`w-full text-left p-3 rounded-lg border transition-all flex flex-col gap-1.5 ${bgBorderClass}`}
                        >
                          <div className="flex justify-between font-mono font-bold text-[10px] items-center">
                            <div>
                              <span className="block">{sale.factura_nro}</span>
                              {sale.usuario && (
                                <span className="text-[8px] text-sky-700 font-sans font-bold block uppercase mt-0.5">
                                  Emitida por: <strong className="text-slate-800 font-extrabold">{sale.usuario}</strong>
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1">
                              {returnInfo.isFullyReturned && (
                                <span className="bg-red-600 text-white text-[8px] px-1.5 py-0.5 rounded font-black tracking-wider uppercase">
                                  🔴 DEVOLUCIÓN TOTAL
                                </span>
                              )}
                              {returnInfo.isPartiallyReturned && (
                                <span className="bg-amber-500 text-white text-[8px] px-1.5 py-0.5 rounded font-black tracking-wider uppercase">
                                  ⚠️ DEV. PARCIAL
                                </span>
                              )}
                              {isClosedCaja && !returnInfo.isFullyReturned && (
                                <span className="bg-indigo-900 text-indigo-100 text-[8px] px-1.5 py-0.5 rounded font-black tracking-wider uppercase flex items-center gap-0.5 border border-indigo-700">
                                  <Lock className="w-2.5 h-2.5 text-indigo-300" />
                                  CAJA CERRADA
                                </span>
                              )}
                              <span className="font-mono text-xs font-black text-slate-800 ml-1">${sale.totalUSD.toFixed(2)}</span>
                            </div>
                          </div>
                          <div className="text-[9px] uppercase font-sans text-slate-500 flex justify-between border-t border-slate-200/60 pt-1">
                            <span className="truncate max-w-[130px]">{sale.client.nombre}</span>
                            <span>{sale.fecha}</span>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Right Column: Return Items and Refund Details */}
              <div className="w-full md:flex-1 min-w-0 p-5 lg:p-6 flex flex-col justify-between bg-slate-50 overflow-y-auto">
                {devSelectedSale ? (() => {
                  const salesList = allSalesList.length > 0 ? allSalesList : shiftSales;
                  const selectedReturnInfo = getSaleReturnInfo(devSelectedSale, salesList);
                  const isSelectedSaleClosedCaja = devSelectedSale.caja_estatus
                    ? devSelectedSale.caja_estatus === 'Cerrada'
                    : !shiftSales.some(s => s.id === devSelectedSale.id || s.factura_nro === devSelectedSale.factura_nro);

                  return (
                    <div className="space-y-4 flex-grow flex flex-col justify-between">
                      <div className="space-y-4">
                        {/* BANNER DE ADVERTENCIA SEGÚN ESTADO DE DEVOLUCIÓN */}
                        {selectedReturnInfo.isFullyReturned && (
                          <div className="bg-red-600 text-white p-3.5 rounded-xl font-sans text-xs flex items-center gap-3 shadow-md border border-red-700">
                            <XCircle className="w-5 h-5 flex-shrink-0" />
                            <div>
                              <strong className="block text-sm uppercase">⛔ Factura Totalmente Devuelta</strong>
                              <span className="text-[11px] opacity-90 block">Esta factura ya fue devuelta en su totalidad (100% de productos reembolsados). No se permite registrar devoluciones adicionales.</span>
                            </div>
                          </div>
                        )}

                        {selectedReturnInfo.isPartiallyReturned && !selectedReturnInfo.isFullyReturned && (
                          <div className="bg-amber-50 border border-amber-300 text-amber-900 p-3 rounded-xl font-sans text-xs flex items-center gap-2.5 shadow-sm">
                            <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0" />
                            <div>
                              <strong className="block uppercase text-amber-950">⚠️ Factura con Devolución Parcial</strong>
                              <span className="text-[11px] text-amber-800 block">Esta factura registra productos devueltos previamente. Solo podrá devolver la cantidad faltante de cada producto.</span>
                            </div>
                          </div>
                        )}

                        {isSelectedSaleClosedCaja && !selectedReturnInfo.isFullyReturned && (
                          <div className="bg-indigo-900 text-white p-3 rounded-xl font-sans text-xs flex items-center gap-3 shadow-md border border-indigo-700">
                            <Lock className="w-4 h-4 text-indigo-300 flex-shrink-0" />
                            <div>
                              <strong className="block text-xs uppercase text-indigo-200">🔒 Devolución de Caja Cerrada (Aprobado por Administrador)</strong>
                              <span className="text-[11px] text-indigo-100 opacity-90 block">Esta factura pertenece a un turno de caja cerrado. El reembolso reingresará el producto al inventario actual y se registrará como un Egreso Administrativo Especial.</span>
                            </div>
                          </div>
                        )}

                        {/* Ticket header info banner */}
                        <div className="bg-white border border-slate-200 p-3.5 rounded-xl flex justify-between items-center text-xs font-sans shadow-xs">
                          <div>
                            <span className="text-[9px] text-slate-400 block uppercase font-bold">Cliente</span>
                            <strong className="text-slate-900 block uppercase text-sm font-black">{devSelectedSale.client.nombre} ({devSelectedSale.client.cedula_rif})</strong>
                            {devSelectedSale.usuario && (
                              <span className="text-[10px] text-sky-700 font-mono font-bold block mt-0.5">
                                Emitida por: <strong className="text-slate-800">{devSelectedSale.usuario}</strong>
                              </span>
                            )}
                          </div>
                          <div className="text-right">
                            <span className="text-[9px] text-slate-400 block uppercase font-bold">Total Original</span>
                            <strong className="text-slate-900 block font-mono text-base font-black">${devSelectedSale.totalUSD.toFixed(2)}</strong>
                          </div>
                        </div>

                        {/* Método de Pago Original */}
                        <div className="bg-slate-100/80 border border-slate-200 px-3.5 py-2.5 rounded-xl text-[10px] font-sans flex flex-col gap-1.5 shadow-xs">
                          <span className="text-[9px] text-slate-500 font-bold uppercase tracking-wider block">Forma de Pago Original:</span>
                          <div className="flex flex-wrap gap-2.5 font-semibold text-slate-700">
                            {devSelectedSale.pagos?.map((p, pIdx) => {
                              let label: string = p.metodo;
                              if (p.metodo === 'Efectivo$') label = 'Efectivo $';
                              else if (p.metodo === 'EfectivoBs') label = 'Efectivo Bs';
                              else if (p.metodo === 'TarjetaBs') label = 'Tarjeta Bs';
                              else if (p.metodo === 'PagoMovil') label = 'Pago Móvil Bs';
                              else if (p.metodo === 'Biopago') label = 'Biopago Bs';
                              else if (p.metodo === 'CreditoCliente') label = 'Crédito';

                              const currency = p.metodo.includes('$') || p.metodo === 'CreditoCliente' ? '$' : 'Bs';
                              const formattedMonto = currency === '$' ? `$${p.monto.toFixed(2)}` : `Bs ${p.monto.toFixed(2)}`;

                              return (
                                <div key={pIdx} className="bg-white border border-slate-200 px-2.5 py-1 rounded-lg shadow-2xs text-[9.5px] flex items-center gap-1.5">
                                  <span className="text-[8.5px] text-sky-700 font-bold uppercase">{label}:</span>
                                  <span className="font-mono font-bold text-slate-900">{formattedMonto}</span>
                                  {p.reference && <span className="text-[8px] text-slate-400 font-mono">Ref: {p.reference}</span>}
                                </div>
                              );
                            })}
                          </div>
                          {/* Display vuelto (change) if any */}
                          {((devSelectedSale.vueltoUSD || 0) > 0 || (devSelectedSale.vueltoVES || 0) > 0) && (
                            <div className="text-[8.5px] text-slate-500 italic mt-0.5 flex gap-2.5 font-mono border-t border-slate-200/60 pt-1">
                              <span>Vuelto entregado:</span>
                              {(devSelectedSale.vueltoUSD || 0) > 0 && <span className="font-bold text-slate-700">${(devSelectedSale.vueltoUSD || 0).toFixed(2)} USD</span>}
                              {(devSelectedSale.vueltoVES || 0) > 0 && <span className="font-bold text-slate-700">Bs {(devSelectedSale.vueltoVES || 0).toFixed(2)} VES</span>}
                            </div>
                          )}
                        </div>

                        <div className="flex justify-between items-center border-b border-slate-200 pb-1.5">
                          <span className="text-[10px] font-extrabold text-slate-600 uppercase tracking-wider block font-mono">Modificar Cantidades a Devolver</span>
                          <button
                            type="button"
                            onClick={handleSelectAllForDev}
                            disabled={selectedReturnInfo.isFullyReturned}
                            className="text-[9.5px] text-rose-700 hover:text-white font-bold font-sans bg-rose-50 hover:bg-rose-600 border border-rose-200 hover:border-transparent disabled:opacity-40 disabled:hover:bg-rose-50 disabled:hover:text-rose-700 px-3 py-1 rounded-lg transition-all flex items-center gap-1.5 shadow-xs cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            {selectedReturnInfo.isPartiallyReturned ? 'Devolver Faltantes' : 'Devolver Factura Completa'}
                          </button>
                        </div>

                        {/* Items list to return */}
                        <div className="space-y-2.5 max-h-[260px] overflow-y-auto pr-1">
                          {devItems.map((item, idx) => {
                            const isItemFullyReturned = item.remainingQty <= 0;

                            if (isItemFullyReturned) {
                              return (
                                <div key={idx} className="bg-slate-100 border border-slate-200 p-3 rounded-xl flex items-center justify-between text-xs gap-4 opacity-75">
                                  <div className="flex-grow min-w-0">
                                    <span className="font-bold text-slate-500 uppercase block truncate line-through">{item.product.description}</span>
                                    <span className="text-[10px] text-rose-700 font-mono font-bold">✓ Totalmente Devuelto ({item.prevReturnedQty} de {item.qty})</span>
                                  </div>
                                  <span className="bg-rose-100 text-rose-800 border border-rose-200 px-2 py-0.5 rounded text-[9px] font-bold font-mono uppercase">
                                    DEVUELTO
                                  </span>
                                </div>
                              );
                            }

                            return (
                              <div key={idx} className="bg-white border border-slate-200 p-3.5 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between text-xs gap-3 sm:gap-4 shadow-sm hover:border-slate-300 transition-all">
                                <div className="flex-grow min-w-0 pr-2">
                                  <span className="font-bold text-slate-900 uppercase block text-[11.5px] leading-snug">{item.product.description}</span>
                                  <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-500 font-mono mt-1.5">
                                    <span className="bg-slate-100 border border-slate-200/80 px-1.5 py-0.5 rounded text-slate-700 font-bold">Precio: ${item.priceUSD.toFixed(2)}</span>
                                    <span className="text-slate-500">Original: <strong className="text-slate-800">{item.qty}</strong></span>
                                    {item.prevReturnedQty > 0 && (
                                      <span className="text-amber-900 font-bold bg-amber-100 border border-amber-200 px-1.5 py-0.5 rounded">
                                        Ya devueltos: {item.prevReturnedQty}
                                      </span>
                                    )}
                                    <span className="text-emerald-900 font-bold bg-emerald-100 border border-emerald-200 px-2 py-0.5 rounded shadow-2xs">
                                      Disponibles: {item.remainingQty}
                                    </span>
                                  </div>
                                </div>

                                <div className="flex items-center gap-3 flex-shrink-0 self-end sm:self-center">
                                  <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 shadow-2xs">
                                    <span className="text-[8.5px] font-bold text-slate-400 uppercase font-sans">Destino:</span>
                                    <select
                                      value={item.inventoryDest || 'disponible'}
                                      onChange={(e) => handleUpdateDevDest(idx, e.target.value as any)}
                                      className="text-[9.5px] font-bold font-sans bg-transparent focus:outline-none cursor-pointer text-slate-800"
                                    >
                                      <option value="disponible">🟢 Stock Vendible</option>
                                      <option value="merma">🔴 Defectuoso / Merma</option>
                                    </select>
                                  </div>

                                  <div className="flex items-center gap-1.5">
                                    <label className="text-[9.5px] text-slate-500 uppercase block font-sans font-bold">Devolver:</label>
                                    <div className="flex items-center border border-slate-300 rounded-lg overflow-hidden bg-white shadow-2xs">
                                      <button
                                        type="button"
                                        onClick={() => handleUpdateDevQty(idx, item.returnQty - (item.product.a_granel ? 0.1 : 1))}
                                        disabled={selectedReturnInfo.isFullyReturned}
                                        className="bg-slate-100 hover:bg-slate-200 px-3 py-1 text-slate-700 font-black disabled:opacity-40 transition-colors"
                                      >
                                        -
                                      </button>
                                      <input
                                        type="number"
                                        min="0"
                                        max={item.remainingQty}
                                        step={item.product.a_granel ? "0.001" : "1"}
                                        value={item.returnQty === 0 ? '' : item.returnQty}
                                        placeholder="0"
                                        disabled={selectedReturnInfo.isFullyReturned}
                                        onChange={(e) => handleUpdateDevQty(idx, item.product.a_granel ? parseFloat(e.target.value) || 0 : parseInt(e.target.value) || 0)}
                                        className="w-14 text-center font-black font-mono text-xs focus:outline-none disabled:bg-slate-100 disabled:text-slate-400 py-1"
                                      />
                                      <button
                                        type="button"
                                        onClick={() => handleUpdateDevQty(idx, item.returnQty + (item.product.a_granel ? 0.1 : 1))}
                                        disabled={selectedReturnInfo.isFullyReturned}
                                        className="bg-slate-100 hover:bg-slate-200 px-3 py-1 text-slate-700 font-black disabled:opacity-40 transition-colors"
                                      >
                                        +
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {/* SECCIÓN DE PRODUCTOS DE CANJE / REEMPLAZO */}
                        <div className="border-t border-slate-200 pt-3 space-y-2">
                          <div className="flex justify-between items-center">
                            <span className="text-[9px] font-extrabold text-slate-700 uppercase tracking-wider block font-sans">
                              🔄 Productos de Canje / Reemplazo (Opcional)
                            </span>
                            {devExchangeItems.length > 0 && (
                              <span className="text-[9px] font-mono text-purple-700 font-bold bg-purple-50 border border-purple-200 px-2 py-0.5 rounded">
                                {devExchangeItems.length} producto(s) a entregar
                              </span>
                            )}
                          </div>

                          {/* Search Bar for Exchange Products */}
                          <div className="relative">
                            <input
                              type="text"
                              placeholder="🔍 Buscar producto nuevo a entregar al cliente..."
                              value={devExchangeSearch}
                              onChange={(e) => setDevExchangeSearch(e.target.value)}
                              className="w-full bg-white border border-slate-300 rounded p-2 text-xs text-slate-800 focus:outline-none font-sans shadow-xs"
                            />

                            {/* Search dropdown */}
                            {devExchangeSearch.trim() !== '' && (
                              <div className="absolute top-full left-0 right-0 z-20 bg-white border border-slate-200 rounded-lg shadow-xl max-h-48 overflow-y-auto mt-1 divide-y divide-slate-100">
                                {products
                                  .filter(p => (p.description || '').toLowerCase().includes(devExchangeSearch.toLowerCase()) || (p.barcode || '').toLowerCase().includes(devExchangeSearch.toLowerCase()))
                                  .sort((a, b) => {
                                    const aStock = (parseFloat(a.stock_actual as any) || 0) > 0 ? 1 : 0;
                                    const bStock = (parseFloat(b.stock_actual as any) || 0) > 0 ? 1 : 0;
                                    if (aStock !== bStock) return bStock - aStock;
                                    return (a.description || '').localeCompare(b.description || '', 'es', { sensitivity: 'base' });
                                  })
                                  .slice(0, 8)
                                  .map(p => (
                                    <button
                                      key={p.id}
                                      type="button"
                                      onClick={() => handleAddExchangeProduct(p)}
                                      className="w-full text-left px-3 py-2 hover:bg-slate-50 flex justify-between items-center text-xs font-sans"
                                    >
                                      <div>
                                        <strong className="text-slate-800 block text-[11px] uppercase">{p.description}</strong>
                                        <span className="text-[9px] text-slate-400 font-mono">Cod: {p.barcode} | Stock: {p.stock_actual}</span>
                                      </div>
                                      <span className="font-mono font-extrabold text-emerald-700 text-xs">${p.precio_detalle_usd.toFixed(2)}</span>
                                    </button>
                                  ))}
                              </div>
                            )}
                          </div>

                          {/* Exchange items list table */}
                          {devExchangeItems.length > 0 && (
                            <div className="space-y-1.5 max-h-[140px] overflow-y-auto pr-1">
                              {devExchangeItems.map((ex, exIdx) => (
                                <div key={exIdx} className="bg-purple-50/50 border border-purple-200/80 p-2 rounded-lg flex items-center justify-between text-xs font-sans">
                                  <div className="min-w-0 flex-grow">
                                    <span className="font-bold text-slate-800 uppercase block text-[10.5px] truncate">{ex.product.description}</span>
                                    <span className="text-[9.5px] text-slate-500 font-mono">${ex.priceUSD.toFixed(2)} USD c/u</span>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <div className="flex items-center border border-purple-200 rounded bg-white overflow-hidden">
                                      <button
                                        type="button"
                                        onClick={() => handleUpdateExchangeQty(exIdx, ex.qty - 1)}
                                        className="px-2 py-0.5 text-slate-600 font-bold bg-slate-100 hover:bg-slate-200"
                                      >-</button>
                                      <span className="px-2 font-mono font-bold text-xs">{ex.qty}</span>
                                      <button
                                        type="button"
                                        onClick={() => handleUpdateExchangeQty(exIdx, ex.qty + 1)}
                                        className="px-2 py-0.5 text-slate-600 font-bold bg-slate-100 hover:bg-slate-200"
                                      >+</button>
                                    </div>
                                    <span className="font-mono font-extrabold text-purple-900 text-xs min-w-[50px] text-right">
                                      ${(ex.qty * ex.priceUSD).toFixed(2)}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveExchangeItem(exIdx)}
                                      className="text-rose-500 hover:text-rose-700 p-1"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Refund Summary and Action Form */}
                        <div className="border-t border-slate-200 pt-3 space-y-3">
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 bg-slate-100 p-3 rounded-lg border border-slate-200 font-mono text-xs shadow-xs">
                            <div className="text-center md:text-left">
                              <span className="text-[9px] text-slate-500 uppercase block font-sans font-bold">Devolución (A Favor)</span>
                              <strong className="text-emerald-700 text-sm font-black">${devRefundTotal.toFixed(2)} USD</strong>
                              <span className="text-[10px] text-emerald-800/80 font-bold block mt-0.5">
                                Bs. {(devRefundTotal * tasaDia).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </span>
                            </div>
                            <div className="text-center md:text-left border-y md:border-y-0 md:border-x border-slate-250 py-1 md:py-0 md:px-3">
                              <span className="text-[9px] text-slate-500 uppercase block font-sans font-bold">Canje (Nuevos)</span>
                              <strong className="text-purple-700 text-sm font-black">${devExchangeTotal.toFixed(2)} USD</strong>
                              <span className="text-[10px] text-purple-800/80 font-bold block mt-0.5">
                                Bs. {(devExchangeTotal * tasaDia).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </span>
                            </div>
                            <div className="text-center md:text-right">
                              <span className="text-[9px] text-slate-500 uppercase block font-sans font-bold">
                                {devNetBalance > 0 ? 'Reembolso al Cliente' : devNetBalance < 0 ? 'Diferencia a Cobrar' : 'Mano a Mano'}
                              </span>
                              <strong className={`text-base font-black ${devNetBalance > 0 ? 'text-emerald-600' : devNetBalance < 0 ? 'text-rose-600' : 'text-slate-700'}`}>
                                ${Math.abs(devNetBalance).toFixed(2)} USD
                              </strong>
                              <span className={`text-xs font-black block mt-0.5 ${devNetBalance > 0 ? 'text-emerald-700' : devNetBalance < 0 ? 'text-rose-700' : 'text-slate-600'}`}>
                                Bs. {Math.abs(devNetBalance * tasaDia).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </span>
                            </div>
                          </div>

                          {/* AUXILIAR DE VUELTO / REEMBOLSO MIXTO ($ FÍSICO + BS) */}
                          {devNetBalance > 0 && (() => {
                            const effectivePhysicalUsd = Math.max(0, Math.min(devNetBalance, devPhysicalUsdToReturn));
                            const effectiveBsDifference = Math.max(0, devNetBalance - effectivePhysicalUsd) * tasaDia;
                            const roundedFloorUsd = Math.floor(devNetBalance);

                            return (
                              <div className="bg-gradient-to-br from-emerald-50/90 via-teal-50/50 to-sky-50/70 border border-emerald-300 rounded-xl p-3 shadow-xs space-y-2.5">
                                {/* Header del auxiliar */}
                                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-200/80 pb-1.5">
                                  <div className="flex items-center gap-2">
                                    <span className="text-base leading-none">🧮</span>
                                    <div>
                                      <strong className="text-[11px] uppercase font-sans text-emerald-950 font-black tracking-wide block">
                                        Auxiliar de Reembolso / Vuelto al Cliente
                                      </strong>
                                      <span className="text-[9.5px] text-emerald-800 font-sans block">
                                        Si entrega billetes en $ físico, identifique al instante la diferencia exacta en Bolívares
                                      </span>
                                    </div>
                                  </div>
                                  <div className="bg-white border border-emerald-300 text-emerald-900 px-2 py-0.5 rounded-lg text-[9.5px] font-mono font-bold shadow-2xs">
                                    Tasa del día: <strong className="text-emerald-700">Bs. {tasaDia.toFixed(2)}</strong>
                                  </div>
                                </div>

                                {/* Grid interactivo */}
                                <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center">
                                  {/* Columna izquierda: Input de $ en físico y botones rápidos */}
                                  <div className="md:col-span-6 bg-white border border-emerald-200 rounded-lg p-2.5 shadow-2xs space-y-2">
                                    <div className="flex justify-between items-center">
                                      <label className="text-[9.5px] font-bold text-slate-700 uppercase font-sans flex items-center gap-1">
                                        <span>💵 Billete ($ Físico) a entregar:</span>
                                      </label>
                                      <span className="text-[9px] font-mono text-slate-400">Máx: ${devNetBalance.toFixed(2)}</span>
                                    </div>

                                    <div className="flex items-center gap-2 bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1 focus-within:border-emerald-500 focus-within:bg-white transition-all">
                                      <span className="text-emerald-700 font-bold font-mono text-base">$</span>
                                      <input
                                        type="number"
                                        min="0"
                                        max={devNetBalance}
                                        step="any"
                                        value={devPhysicalUsdToReturn === 0 ? '' : devPhysicalUsdToReturn}
                                        placeholder="0.00"
                                        onChange={(e) => {
                                          const raw = e.target.value === '' ? 0 : parseFloat(e.target.value) || 0;
                                          const val = Math.max(0, Math.min(devNetBalance, raw));
                                          setDevPhysicalUsdToReturn(val);
                                          if (val > 0 && val < devNetBalance) {
                                            setDevRefundCurrency('MIXTO');
                                          } else if (val === 0) {
                                            setDevRefundCurrency('VES');
                                          } else if (val >= devNetBalance) {
                                            setDevRefundCurrency('USD');
                                          }
                                        }}
                                        className="w-full font-mono font-black text-sm text-slate-900 focus:outline-none bg-transparent"
                                      />
                                    </div>

                                    {/* Botones rápidos de denominaciones */}
                                    <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-slate-150">
                                      <span className="text-[8.5px] text-slate-400 font-sans uppercase font-bold mr-1">Rápido:</span>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setDevPhysicalUsdToReturn(0);
                                          setDevRefundCurrency('VES');
                                        }}
                                        className={`text-[9px] font-bold px-2 py-0.5 rounded cursor-pointer transition-all ${effectivePhysicalUsd === 0
                                            ? 'bg-slate-800 text-white shadow-xs'
                                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                                          }`}
                                      >
                                        $0 (Todo en Bs)
                                      </button>

                                      {/* Si tiene parte entera (ej: $1.30 -> botón $1), ofrecer billete exacto */}
                                      {roundedFloorUsd > 0 && roundedFloorUsd < devNetBalance && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setDevPhysicalUsdToReturn(roundedFloorUsd);
                                            setDevRefundCurrency('MIXTO');
                                          }}
                                          className={`text-[9px] font-bold px-2 py-0.5 rounded cursor-pointer transition-all ${effectivePhysicalUsd === roundedFloorUsd
                                              ? 'bg-emerald-700 text-white shadow-xs'
                                              : 'bg-emerald-100 text-emerald-800 border border-emerald-300 hover:bg-emerald-200'
                                            }`}
                                        >
                                          ${roundedFloorUsd} Físico
                                        </button>
                                      )}

                                      {[1, 2, 5, 10, 20, 50, 100]
                                        .filter(bill => bill < devNetBalance && bill !== roundedFloorUsd)
                                        .map(bill => (
                                          <button
                                            key={bill}
                                            type="button"
                                            onClick={() => {
                                              setDevPhysicalUsdToReturn(bill);
                                              setDevRefundCurrency('MIXTO');
                                            }}
                                            className={`text-[9px] font-bold px-2 py-0.5 rounded cursor-pointer transition-all ${effectivePhysicalUsd === bill
                                                ? 'bg-emerald-700 text-white shadow-xs'
                                                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                                              }`}
                                          >
                                            ${bill}
                                          </button>
                                        ))}

                                      <button
                                        type="button"
                                        onClick={() => {
                                          setDevPhysicalUsdToReturn(devNetBalance);
                                          setDevRefundCurrency('USD');
                                        }}
                                        className={`text-[9px] font-bold px-2 py-0.5 rounded cursor-pointer transition-all ${effectivePhysicalUsd >= devNetBalance
                                            ? 'bg-slate-800 text-white shadow-xs'
                                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                                          }`}
                                      >
                                        Todo en $ (${devNetBalance.toFixed(2)})
                                      </button>
                                    </div>
                                  </div>

                                  {/* Columna derecha: Indicador dinámico de vuelto y diferencia en Bs */}
                                  <div className="md:col-span-6 bg-white border-2 border-emerald-400 rounded-lg p-3 shadow-xs flex flex-col justify-between">
                                    <div className="flex justify-between items-start">
                                      <div>
                                        <span className="text-[9px] font-bold text-slate-500 uppercase font-sans block">
                                          Diferencia / Vuelto a entregar en Bs:
                                        </span>
                                        <span className="text-[10px] font-mono text-emerald-700 font-extrabold block">
                                          ${(devNetBalance - effectivePhysicalUsd).toFixed(2)} USD restante
                                        </span>
                                      </div>
                                      <span className="text-[8.5px] font-mono text-slate-500 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                                        @ {tasaDia.toFixed(2)} Bs/$
                                      </span>
                                    </div>

                                    <div className="my-1.5">
                                      <div className="text-xl sm:text-2xl font-black font-mono text-emerald-700 leading-tight">
                                        Bs. {effectiveBsDifference.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                      </div>
                                    </div>

                                    <div className="text-[9.5px] font-sans text-slate-700 bg-emerald-50/60 p-1.5 rounded border border-emerald-200/80 leading-snug">
                                      💡 <strong className="text-emerald-950">Entregar al cliente:</strong>{' '}
                                      {effectivePhysicalUsd > 0 ? (
                                        <>
                                          <strong className="text-emerald-800 font-mono font-bold">${effectivePhysicalUsd.toFixed(2)} USD</strong> en billete físico
                                          {effectiveBsDifference > 0.001 ? (
                                            <> + <strong className="text-emerald-800 font-mono font-bold">Bs. {effectiveBsDifference.toFixed(2)} VES</strong> (Efectivo Bs o Pago Móvil)</>
                                          ) : ' (Reembolso completo en $)'}
                                        </>
                                      ) : (
                                        <>
                                          <strong className="text-emerald-800 font-mono font-bold">Bs. {(devNetBalance * tasaDia).toFixed(2)} VES</strong> completos (Efectivo Bs o Pago Móvil)
                                        </>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            );
                          })()}

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div>
                              <label className="text-[10px] text-slate-500 block mb-1 font-sans font-bold">Concepto / Motivo de Devolución o Canje</label>
                              <input
                                type="text"
                                required
                                disabled={selectedReturnInfo.isFullyReturned}
                                placeholder={selectedReturnInfo.isFullyReturned ? 'Factura devuelta en su totalidad' : 'ej. Producto defectuoso, cambio por otro modelo...'}
                                value={devMotivo}
                                onChange={(e) => setDevMotivo(e.target.value)}
                                className="w-full bg-white border border-slate-300 rounded p-2 text-xs text-slate-800 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
                              />
                            </div>

                            {devNetBalance < 0 ? (
                              <div>
                                <label className="text-[10px] text-slate-500 block mb-1 font-sans font-bold">
                                  Cobrar Diferencia al Cliente vía (Monto: ${Math.abs(devNetBalance).toFixed(2)} / Bs. {Math.abs(devNetBalance * tasaDia).toFixed(2)})
                                </label>
                                <select
                                  value={devExchangeDiffMethod}
                                  onChange={(e) => setDevExchangeDiffMethod(e.target.value as any)}
                                  className="w-full bg-white border border-slate-300 rounded p-2 text-xs text-slate-800 focus:outline-none font-sans font-bold"
                                >
                                  <option value="Efectivo$">Efectivo ($ USD)</option>
                                  <option value="EfectivoBs">Efectivo (Bs VES)</option>
                                  <option value="PagoMovil">Pago Móvil (Bs VES)</option>
                                  <option value="TarjetaBs">Tarjeta / Punto (Bs VES)</option>
                                  <option value="Biopago">Biopago (Bs VES)</option>
                                  <option value="CreditoCliente">Cargar a Deuda de Crédito</option>
                                </select>
                              </div>
                            ) : (
                              <div>
                                <label className="text-[10px] text-slate-500 block mb-1 font-sans font-bold">Moneda de Reembolso</label>
                                <select
                                  value={devRefundCurrency}
                                  disabled={selectedReturnInfo.isFullyReturned}
                                  onChange={(e) => {
                                    const val = e.target.value as 'USD' | 'VES' | 'MIXTO';
                                    setDevRefundCurrency(val);
                                    if (val === 'USD') {
                                      setDevPhysicalUsdToReturn(devNetBalance);
                                    } else if (val === 'VES') {
                                      setDevPhysicalUsdToReturn(0);
                                    } else if (val === 'MIXTO') {
                                      setDevPhysicalUsdToReturn(Math.floor(devNetBalance) || 1);
                                    }
                                  }}
                                  className="w-full bg-white border border-slate-355 rounded p-2 text-xs text-slate-800 focus:outline-none font-sans font-bold disabled:bg-slate-100 disabled:text-slate-400"
                                >
                                  <option value="USD">Dólares ($ USD completos)</option>
                                  <option value="VES">Bolívares (Bs VES completos)</option>
                                  <option value="MIXTO">Mixto ($ en Físico + Resto en Bs)</option>
                                </select>
                              </div>
                            )}
                          </div>

                          <button
                            onClick={handleProcessDevolucion}
                            disabled={selectedReturnInfo.isFullyReturned || devRefundTotal === 0 || !devMotivo.trim()}
                            className="w-full bg-rose-600 hover:bg-rose-700 disabled:bg-slate-300 disabled:text-slate-500 text-white py-3.5 rounded-lg font-bold font-sans text-xs tracking-wider transition-all shadow-md flex items-center justify-center gap-1.5"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            {selectedReturnInfo.isFullyReturned
                              ? 'FACTURA TOTALMENTE DEVUELTA'
                              : devExchangeItems.length > 0
                                ? 'PROCESAR CANJE Y ACTUALIZAR INVENTARIO / CAJA'
                                : 'PROCESAR DEVOLUCIÓN Y REEMBOLSAR EFECTIVO'}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })() : (
                  <div className="flex-grow flex flex-col items-center justify-center text-slate-400 text-[11px] font-sans gap-2">
                    <RotateCcw className="w-8 h-8 text-slate-300" />
                    <span>Seleccione un ticket vendido a la izquierda para iniciar la devolución.</span>
                  </div>
                )}
              </div>

            </div>
          </div>
        </div>
      )}

      {/* CUSTOM CONFIRM MODAL FOR DEVOLUCION */}
      {showDevConfirmModal && (
        <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4 z-[99] font-mono text-slate-800">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden w-full max-w-sm shadow-2xl flex flex-col transform transition-all animate-scale-in">
            <div className="bg-rose-50 border-b border-rose-100 px-5 py-4 flex items-center gap-2">
              <RotateCcw className="w-5 h-5 text-rose-600 animate-spin-reverse" />
              <span className="text-xs font-bold text-rose-800 tracking-wider uppercase font-sans">Confirmar Reembolso</span>
            </div>

            <div className="p-5 space-y-4">
              <p className="text-xs text-slate-700 leading-relaxed font-sans">
                ¿Está seguro de procesar la devolución de{' '}
                <strong className="text-rose-700 font-mono font-black">
                  {devRefundCurrency === 'USD'
                    ? `$${devNetBalance.toFixed(2)} USD`
                    : devRefundCurrency === 'VES'
                      ? `Bs ${(devNetBalance * tasaDia).toFixed(2)} VES`
                      : `$${Math.min(devNetBalance, devPhysicalUsdToReturn).toFixed(2)} USD (Físico) + Bs ${((devNetBalance - Math.min(devNetBalance, devPhysicalUsdToReturn)) * tasaDia).toFixed(2)} VES`}
                </strong>{' '}
                y reintegrar el dinero al cliente?
              </p>

              <div className="bg-slate-55 border border-slate-200 rounded-lg p-3 text-[10px] space-y-1 text-slate-600">
                <div className="flex justify-between">
                  <span>Factura de origen:</span>
                  <strong className="font-mono text-slate-800">{devSelectedSale?.factura_nro}</strong>
                </div>
                <div className="flex justify-between">
                  <span>Motivo:</span>
                  <span className="italic text-slate-700 truncate max-w-[180px] font-sans">{devMotivo}</span>
                </div>
                <div className="flex justify-between">
                  <span>Reembolso en:</span>
                  <strong className="text-slate-850 uppercase font-sans">
                    {devRefundCurrency === 'USD'
                      ? 'Dólares ($)'
                      : devRefundCurrency === 'VES'
                        ? 'Bolívares (Bs)'
                        : `Mixto ($${Math.min(devNetBalance, devPhysicalUsdToReturn).toFixed(2)} + Bs)`}
                  </strong>
                </div>
              </div>
            </div>

            <div className="bg-slate-50 px-5 py-3.5 border-t border-slate-150 flex gap-2 justify-end">
              <button
                type="button"
                onClick={() => setShowDevConfirmModal(false)}
                className="bg-slate-200 hover:bg-slate-300 text-slate-700 px-4 py-2 rounded text-xs font-sans font-bold transition-all"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={executeDevolucionProcess}
                className="bg-rose-600 hover:bg-rose-700 text-white px-4 py-2 rounded text-xs font-sans font-bold transition-all shadow-md animate-pulse"
              >
                Confirmar Registro
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast Alert overlay */}
      {toast && (
        toast.type === 'error' ? (
          <div className="fixed inset-0 flex items-center justify-center z-[110] pointer-events-none animate-fade-in font-mono">
            <div className="bg-red-50 border-2 border-red-300 text-red-900 px-8 py-6 rounded-2xl shadow-2xl flex flex-col items-center gap-3 max-w-sm text-center ring-8 ring-red-500/10 pointer-events-auto">
              <AlertCircle className="w-12 h-12 text-red-600 animate-bounce" />
              <div className="space-y-1">
                <span className="block text-xs font-black text-red-650 uppercase font-sans tracking-wide">Error en Operación</span>
                <span className="block text-sm font-extrabold font-sans leading-snug">{toast.text}</span>
              </div>
            </div>
          </div>
        ) : (
          <div className="fixed bottom-6 right-6 z-[100] animate-fade-in font-mono">
            <div className={`flex items-center gap-3 px-5 py-4 rounded-xl border shadow-2xl text-xs font-bold font-sans ${toast.type === 'success' ? 'bg-emerald-50 border-emerald-250 text-emerald-800 ring-4 ring-emerald-500/10' :
                'bg-sky-50 border-sky-250 text-sky-850 ring-4 ring-sky-500/10'
              }`}>
              <CheckCircle2 className="w-5 h-5 text-emerald-600 animate-bounce" />
              <span>{toast.text}</span>
            </div>
          </div>
        )
      )}

      {/* MODAL RÁPIDO: REGISTRAR NUEVO CLIENTE DESDE POS */}
      {showQuickClientModal && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 z-[90] animate-fade-in font-mono text-slate-800">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden w-full max-w-md shadow-2xl p-6 space-y-4">
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <h3 className="text-sm font-extrabold text-slate-800 flex items-center gap-2">
                <Plus className="w-4 h-4 text-emerald-600 bg-emerald-50 rounded-full p-0.5" />
                REGISTRAR NUEVO CLIENTE
              </h3>
              <button
                type="button"
                onClick={() => setShowQuickClientModal(false)}
                className="text-slate-400 hover:text-slate-700 font-sans font-bold text-sm"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateQuickClient} className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-xs text-slate-500 block mb-1 font-sans">Cédula / RIF <span className="text-red-500">*</span></label>
                  <input
                    type="text"
                    required
                    placeholder="Ej: V-12345678"
                    value={quickDoc}
                    onChange={(e) => {
                      let val = e.target.value;
                      if (!val || val.trim() === '') {
                        setQuickDoc('V-');
                      } else if (!val.startsWith('V-') && !val.startsWith('J-') && !val.startsWith('E-') && !val.startsWith('G-') && !val.startsWith('P-')) {
                        setQuickDoc('V-' + val.replace(/^[^\d]+/, ''));
                      } else {
                        setQuickDoc(val);
                      }
                    }}
                    className="w-full bg-slate-50 border border-slate-350 rounded p-2.5 text-xs text-slate-800 focus:bg-white focus:border-slate-500 focus:outline-none font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-500 block mb-1 font-sans">Teléfono</label>
                  <input
                    type="text"
                    placeholder="Ej: 0414-1234567"
                    value={quickPhone}
                    onChange={(e) => setQuickPhone(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-350 rounded p-2.5 text-xs text-slate-800 focus:bg-white focus:border-slate-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs text-slate-500 block mb-1 font-sans">Nombre o Razón Social <span className="text-red-500">*</span></label>
                <input
                  type="text"
                  required
                  placeholder="Nombre completo..."
                  value={quickName}
                  onChange={(e) => setQuickName(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-350 rounded p-2.5 text-xs text-slate-800 focus:bg-white focus:border-slate-500 focus:outline-none font-sans"
                />
              </div>

              <div>
                <label className="text-xs text-slate-500 block mb-1 font-sans">Dirección de Domicilio</label>
                <input
                  type="text"
                  placeholder="Ciudad, calle, local..."
                  value={quickAddress}
                  onChange={(e) => setQuickAddress(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-350 rounded p-2.5 text-xs text-slate-800 focus:bg-white focus:border-slate-500 focus:outline-none font-sans"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-xs text-slate-500 block mb-1 font-sans">Límite de Crédito ($ USD)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={quickCreditLimit}
                    onChange={(e) => setQuickCreditLimit(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-350 rounded p-2.5 text-xs text-slate-800 focus:bg-white focus:border-slate-500 focus:outline-none font-mono text-center"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-500 block mb-1 font-sans">Descuento Pre-aprobado (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    disabled={quickPrecioCosto}
                    value={quickDiscount}
                    onChange={(e) => setQuickDiscount(e.target.value)}
                    className={`w-full bg-slate-50 border border-slate-350 rounded p-2.5 text-xs text-slate-800 focus:bg-white focus:border-slate-500 focus:outline-none font-mono text-center ${quickPrecioCosto ? 'opacity-50 cursor-not-allowed bg-slate-100' : ''}`}
                  />
                </div>
              </div>

              {/* Precio Costo Toggle */}
              <div className="flex items-center gap-3 bg-amber-50 border border-amber-200 rounded-lg p-3">
                <label className="relative inline-flex items-center cursor-pointer">
                  <input
                    type="checkbox"
                    checked={quickPrecioCosto}
                    onChange={(e) => {
                      setQuickPrecioCosto(e.target.checked);
                      if (e.target.checked) {
                        setQuickDiscount('0');
                      }
                    }}
                    className="sr-only peer"
                  />
                  <div className="w-9 h-5 bg-slate-300 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-amber-500"></div>
                </label>
                <div>
                  <span className="text-xs font-bold text-amber-800 font-sans">Cobrar a Precio Costo</span>
                  <p className="text-[10px] text-amber-600 font-sans">Si se activa, todos los productos que compre este cliente se facturarán al precio de costo del inventario.</p>
                </div>
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowQuickClientModal(false)}
                  className="w-1/3 bg-slate-100 border border-slate-250 text-slate-655 py-2.5 rounded font-sans text-xs hover:bg-slate-200 transition-all font-bold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="w-2/3 bg-emerald-600 hover:bg-emerald-700 text-white py-2.5 rounded font-bold font-sans text-xs tracking-wider transition-all shadow"
                >
                  REGISTRAR CLIENTE
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL CAMBIO DE DIVISAS Y VENTA DE EFECTIVO */}
      <CambioDivisasModal
        isOpen={showCambioDivisasModal}
        onClose={() => setShowCambioDivisasModal(false)}
        tasaDia={tasaDia}
        bcvRateUSD={tasaDia}
        currentUser={currentUser}
        companyConfig={companyConfig}
        onProcessOperation={handleProcessDivisaOperation}
      />

      {/* MODAL: ZOOM / VISTA PREVIA EN GRANDE DEL PRODUCTO */}
      {zoomedProduct && (
        <div
          onClick={() => setZoomedProduct(null)}
          className="fixed inset-0 bg-slate-950/85 backdrop-blur-md z-[100] flex items-center justify-center p-4 animate-fade-in cursor-zoom-out"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-2xl max-w-lg w-full flex flex-col cursor-default transform transition-all animate-scale-in"
          >
            {/* Modal Header */}
            <div className="bg-gradient-to-r from-slate-900 via-slate-850 to-slate-900 text-white px-5 py-3.5 flex justify-between items-center border-b border-slate-700">
              <div className="min-w-0 flex-1 pr-3">
                <span className="text-[10px] text-blue-300 font-mono font-bold block">{zoomedProduct.barcode || 'SIN CÓDIGO'}</span>
                <h3 className="text-sm font-black uppercase truncate text-white">{zoomedProduct.description}</h3>
              </div>
              <button
                onClick={() => setZoomedProduct(null)}
                className="w-8 h-8 rounded-full bg-slate-800 hover:bg-rose-600 text-white flex items-center justify-center transition-colors text-sm font-bold flex-shrink-0"
                title="Cerrar vista previa (Esc)"
              >
                ✕
              </button>
            </div>

            {/* Large Image Canvas */}
            <div className="p-6 bg-slate-100/70 flex items-center justify-center min-h-[320px] max-h-[60vh] overflow-hidden relative">
              {zoomedProduct.imagen_url ? (
                <img
                  key={`zoom-img-${zoomedProduct.id}-${zoomedProduct.imagen_url}`}
                  src={formatImageUrl(zoomedProduct.imagen_url)}
                  alt={zoomedProduct.description}
                  className="max-h-[50vh] max-w-full object-contain rounded-xl shadow-lg bg-white p-2 border border-slate-200"
                />
              ) : (
                <div className="text-center text-slate-400 p-8">
                  <ImageIcon className="w-16 h-16 mx-auto mb-2 text-slate-300" />
                  <span className="text-sm font-bold">Sin Imagen</span>
                </div>
              )}
            </div>

            {/* Footer with Price Details (Detal, Mayor, Bulto) & Stock */}
            <div className="bg-slate-50 border-t border-slate-200 p-4 font-sans">
              <div className={`grid grid-cols-1 ${zoomedProduct.precio_bulto_usd && zoomedProduct.precio_bulto_usd > 0 ? 'sm:grid-cols-4' : 'sm:grid-cols-3'} gap-2.5`}>
                {/* 1. PRECIO DETALLE */}
                <div className="bg-white border border-emerald-200 rounded-xl p-2.5 shadow-2xs">
                  <span className="text-[9.5px] text-emerald-800 uppercase font-extrabold flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                    Precio Detal (P1)
                  </span>
                  <div className="mt-1">
                    <span className="text-lg font-black text-emerald-600 font-mono block leading-tight">
                      ${zoomedProduct.precio_detalle_usd.toFixed(2)}
                    </span>
                    <span className="text-[10.5px] font-bold text-slate-600 font-mono">
                      {formatBs(zoomedProduct.precio_detalle_usd * tasaDia)}
                    </span>
                  </div>
                </div>

                {/* 2. PRECIO AL MAYOR */}
                <div className="bg-white border border-blue-200 rounded-xl p-2.5 shadow-2xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[9.5px] text-blue-800 uppercase font-extrabold flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-blue-500"></span>
                      Precio Mayor (P2)
                    </span>
                    <span className="text-[8.5px] font-extrabold bg-blue-50 text-blue-700 border border-blue-200 px-1 py-0.2 rounded font-mono">
                      ≥ {zoomedProduct.cantidad_mayorista || 12} {zoomedProduct.a_granel ? 'kg' : 'uds'}
                    </span>
                  </div>
                  <div className="mt-1">
                    <span className="text-lg font-black text-blue-700 font-mono block leading-tight">
                      ${zoomedProduct.precio_mayor_usd.toFixed(2)}
                    </span>
                    <span className="text-[10.5px] font-bold text-slate-600 font-mono">
                      {formatBs(zoomedProduct.precio_mayor_usd * tasaDia)}
                    </span>
                  </div>
                </div>

                {/* 3. PRECIO BULTO */}
                {zoomedProduct.precio_bulto_usd && zoomedProduct.precio_bulto_usd > 0 ? (
                  <div className="bg-white border border-amber-300 rounded-xl p-2.5 shadow-2xs">
                    <div className="flex items-center justify-between">
                      <span className="text-[9.5px] text-amber-900 uppercase font-extrabold flex items-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                        Precio Bulto (P3)
                      </span>
                      <span className="text-[8.5px] font-extrabold bg-amber-50 text-amber-800 border border-amber-300 px-1 py-0.2 rounded font-mono">
                        ≥ {zoomedProduct.cant_bulto || 1} uds
                      </span>
                    </div>
                    <div className="mt-1">
                      <span className="text-lg font-black text-amber-900 font-mono block leading-tight">
                        ${zoomedProduct.precio_bulto_usd.toFixed(2)}
                      </span>
                      <span className="text-[10.5px] font-bold text-slate-600 font-mono">
                        {formatBs(zoomedProduct.precio_bulto_usd * tasaDia)}
                      </span>
                    </div>
                  </div>
                ) : null}

                {/* 4. STOCK ACTUAL */}
                <div className="bg-white border border-slate-200 rounded-xl p-2.5 shadow-2xs flex flex-col justify-between">
                  <span className="text-[9.5px] text-slate-500 uppercase font-bold">Stock Disponible</span>
                  <div className="mt-1">
                    <span className={`text-sm font-mono font-black px-2 py-0.5 rounded-lg border inline-block ${zoomedProduct.stock_actual <= zoomedProduct.stock_minimo
                        ? 'bg-rose-50 border-rose-200 text-rose-700 animate-pulse'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      }`}>
                      {formatStockVal(zoomedProduct.stock_actual, zoomedProduct.a_granel)}{!zoomedProduct.a_granel ? ' uds' : ''}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* FLOATING CONTEXT MENU (RIGHT-CLICK ON PRODUCT PREVIEW OR IMAGE) */}
      {contextMenu && (
        <div
          className="fixed z-50 bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden w-64 text-slate-800 text-xs font-sans animate-in fade-in zoom-in duration-100"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="p-3 bg-slate-900 text-white flex items-center gap-2 border-b border-slate-800">
            <div className="p-2 bg-slate-800 rounded-lg text-blue-400">
              <Package className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <span className="text-[9px] text-blue-300 font-mono font-bold block truncate">{contextMenu.product.barcode || 'S/C'}</span>
              <span className="text-[11px] font-black text-white block uppercase truncate leading-tight">{contextMenu.product.description}</span>
              <span className="text-[9px] text-emerald-400 font-mono block mt-0.5">
                Stock: {formatStockVal(contextMenu.product.stock_actual, contextMenu.product.a_granel)}{!contextMenu.product.a_granel ? ' uds' : ''}
              </span>
            </div>
          </div>

          <div className="p-1.5 space-y-1 font-bold">

            {/* 1. Modificar Ficha Técnica (Solo con permiso de editar inventario) */}
            {canEditInventory && (
              <button
                type="button"
                onClick={() => {
                  const prod = contextMenu.product;
                  setContextMenu(null);
                  if (onOpenFullProductEditor) {
                    onOpenFullProductEditor(prod);
                  } else {
                    setEditingProduct(prod);
                  }
                }}
                className="w-full text-left px-2.5 py-1.5 hover:bg-slate-100 hover:text-slate-900 rounded-lg flex items-center gap-2 transition-colors cursor-pointer"
              >
                <Edit className="w-3.5 h-3.5 text-slate-600 flex-shrink-0" />
                <span>Modificar Ficha Técnica</span>
              </button>
            )}

            {/* 2. Cambiar Presentación (disponible para todos los roles si tiene Mayor/Bulto) */}
            {getProductPresentations(contextMenu.product).length > 1 && saleItems.some(i => i.product.id === contextMenu.product.id) && (
              <button
                type="button"
                onClick={() => {
                  const prod = contextMenu.product;
                  setContextMenu(null);
                  setPresentationModal({ product: prod, mode: 'replace', packCount: 1 });
                }}
                className="w-full text-left px-2.5 py-1.5 hover:bg-sky-50 hover:text-sky-900 text-sky-700 rounded-lg flex items-center gap-2 transition-colors cursor-pointer"
              >
                <Package className="w-3.5 h-3.5 text-sky-600 flex-shrink-0" />
                <span>Cambiar Presentación</span>
              </button>
            )}

            {/* 3. Ver Imagen Ampliada (disponible para todos los roles) */}
            <button
              type="button"
              onClick={() => {
                const prod = contextMenu.product;
                setContextMenu(null);
                setZoomedProduct(prod);
              }}
              className="w-full text-left px-2.5 py-1.5 hover:bg-emerald-50 hover:text-emerald-900 rounded-lg flex items-center gap-2 transition-colors text-emerald-700 cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0" />
              <span>Ver Imagen y Precios</span>
            </button>

            {/* 4. Gestión de Imágenes (Solo con permiso de editar inventario) */}
            {canEditInventory && (
              <>
                <div className="border-t border-slate-100 my-1"></div>

                <button
                  type="button"
                  onClick={() => {
                    const prod = contextMenu.product;
                    setContextMenu(null);
                    setImageManagerProduct(prod);
                  }}
                  className="w-full text-left px-2.5 py-1.5 hover:bg-blue-50 hover:text-blue-900 rounded-lg flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <ImageIcon className="w-3.5 h-3.5 text-blue-600 flex-shrink-0" />
                  <span>Gestionar Foto y Propuestas</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const prod = contextMenu.product;
                    setContextMenu(null);
                    handleGenerateAiImageForProduct(prod);
                  }}
                  className="w-full text-left px-2.5 py-1.5 hover:bg-indigo-50 hover:text-indigo-900 rounded-lg flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5 text-amber-500 flex-shrink-0" />
                  <span>Generar Foto con IA</span>
                </button>
              </>
            )}

            {/* 5. Eliminar Producto (Solo con permiso de eliminar inventario) */}
            {canDeleteInventory && (
              <>
                <div className="border-t border-slate-100 my-1"></div>
                <button
                  type="button"
                  disabled={contextMenu.product.stock_actual > 0}
                  onClick={async () => {
                    const prod = contextMenu.product;
                    setContextMenu(null);
                    if (prod.stock_actual > 0) return;
                    const ok = await showConfirm(`¿Eliminar permanentemente "${prod.description}"?`, 'Confirmar Eliminación', { confirmLabel: 'Eliminar', isDanger: true });
                    if (ok && onDeleteProduct) {
                      await onDeleteProduct(prod.id);
                      showAlert('🗑️ Producto eliminado del sistema.', 'Producto Eliminado', 'info');
                    }
                  }}
                  className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center gap-2 transition-colors ${contextMenu.product.stock_actual > 0
                      ? 'opacity-40 cursor-not-allowed text-slate-400'
                      : 'hover:bg-rose-50 text-rose-600 hover:text-rose-700 cursor-pointer'
                    }`}
                  title={contextMenu.product.stock_actual > 0 ? "Solo se puede eliminar con existencia 0" : "Eliminar producto"}
                >
                  <Minus className="w-3.5 h-3.5 text-rose-600 flex-shrink-0" />
                  <span>Eliminar Producto</span>
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* VISOR EN GRANDE Y PROPUESTAS DE FOTO (GESTIONAR FOTO) */}
      {imageManagerProduct && (
        <ModalGestionFotoProducto
          product={imageManagerProduct}
          getApiUrl={getApiUrl}
          onClose={() => setImageManagerProduct(null)}
          onApplyImage={async (updatedProd) => {
            setSaleItems(prev => prev.map(i => i.product.id === updatedProd.id ? { ...i, product: { ...i.product, ...updatedProd } } : i));
            setZoomedProduct(prev => prev && prev.id === updatedProd.id ? { ...prev, ...updatedProd } : prev);
            setImageManagerProduct(updatedProd);
            if (onUpdateProduct) await onUpdateProduct(updatedProd);
          }}
        />
      )}

      {/* MODAL: MODIFICAR FICHA DE PRODUCTO - 2 Column Responsive Grid matching Inventario */}
      {editingProduct && (
        <div className="fixed inset-0 bg-slate-955/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 z-50 animate-fade-in font-sans text-slate-800">
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden w-full max-w-[1380px] shadow-2xl transition-all duration-300 max-h-[94vh] flex flex-col">

            {/* Header */}
            <div className="flex justify-between items-center border-b border-slate-200 px-6 py-3.5 bg-slate-50 flex-shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="p-1.5 bg-slate-200 text-slate-700 rounded-lg">
                  <Edit className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900 tracking-wide flex items-center gap-2">
                    MODIFICAR FICHA DE PRODUCTO
                    <span className="bg-indigo-100 text-indigo-800 text-[10px] font-black px-2 py-0.5 rounded-full font-mono">ID: {editingProduct.id}</span>
                  </h3>
                  <p className="text-[11px] text-slate-500 font-medium">
                    Actualice los precios, códigos de barras, empaques y características del artículo.
                  </p>
                </div>
              </div>

              {/* Botón Cerrar */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setEditingProduct(null)}
                  className="text-slate-400 hover:text-red-600 p-1.5 hover:bg-red-50 rounded-lg transition-all"
                  title="Cerrar ventana (Esc)"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Form Body - 2 Columns Grid (4 Cols Izq / 8 Cols Der para máxima prioridad al Auxiliar) */}
            <form onSubmit={handleUpdateProductSubmit} className="p-4 overflow-y-auto space-y-3 flex-1">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">

                {/* === COLUMNA IZQUIERDA: CÓDIGO, DATOS GENERALES, IMAGEN Y CONTROL DE STOCK (4 Cols) === */}
                <div className="lg:col-span-4 space-y-2.5">

                  {/* Bloque Identificación & Código de Barras */}
                  <div className="bg-slate-50/70 border border-slate-200 rounded-xl p-2.5 space-y-2">
                    <div>
                      <label className="text-[11px] font-bold text-slate-700 block mb-0.5">
                        Código / Clave del Producto <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={15}
                        value={editClave}
                        onChange={(e) => {
                          const val = e.target.value.slice(0, 15);
                          setEditClave(val);
                          setEditBarcode(val);
                        }}
                        onBlur={() => {
                          setEditClave(prev => prev.toUpperCase());
                          setEditBarcode(prev => prev.toUpperCase());
                        }}
                        className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1 text-xs text-slate-900 focus:border-blue-600 focus:outline-none uppercase font-bold shadow-2xs font-mono tracking-wider"
                      />
                    </div>

                    {/* Visor Dinámico de Código de Barras */}
                    <div>
                      <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 mb-1 flex items-center gap-1">
                        <QrCode className="w-3.5 h-3.5 text-indigo-600" />
                        <span>Vista Previa del Código de Barras (Escaneable)</span>
                      </div>
                      <BarcodeVisualizer
                        value={editBarcode || editClave}
                        description={editDesc}
                        compact={true}
                      />
                    </div>
                  </div>

                  {/* Bloque Datos del Artículo */}
                  <div className="bg-slate-50/70 border border-slate-200 rounded-xl p-2.5 space-y-2">
                    <div>
                      <label className="text-[11px] font-bold text-slate-700 block mb-0.5">
                        Descripción del Artículo <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        value={editDesc}
                        onChange={(e) => setEditDesc(e.target.value)}
                        onBlur={() => setEditDesc(prev => prev.toUpperCase())}
                        className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1 text-xs text-slate-900 focus:border-blue-600 focus:outline-none font-bold uppercase shadow-2xs"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[10.5px] font-bold text-slate-700 block mb-0.5">Categoría</label>
                        <div className="flex gap-1">
                          <select
                            value={editCat}
                            onChange={(e) => setEditCat(e.target.value)}
                            className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1 text-xs text-slate-800 focus:border-blue-600 focus:outline-none font-medium shadow-2xs"
                          >
                            {allCategories.map(cat => (
                              <option key={cat} value={cat}>{cat}</option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => setShowQuickAddCatModal(true)}
                            className="bg-blue-600 hover:bg-blue-700 text-white px-2 py-1 rounded-lg text-xs font-bold transition-all flex items-center justify-center shadow-2xs cursor-pointer"
                            title="Agregar nueva categoría"
                          >
                            +
                          </button>
                        </div>
                      </div>

                      <div>
                        <label className="text-[10.5px] font-bold text-slate-700 block mb-0.5">Impuesto IVA</label>
                        <div className="flex items-center gap-1 bg-white border border-slate-300 rounded-lg px-1.5 py-1 text-xs select-none shadow-2xs h-[30px]">
                          <label className="flex items-center gap-0.5 cursor-pointer font-bold text-slate-700 text-xs shrink-0">
                            <input
                              type="checkbox"
                              checked={editTaxActive}
                              onChange={(e) => setEditTaxActive(e.target.checked)}
                              className="rounded border-slate-300 text-blue-600 focus:ring-blue-600 w-3.5 h-3.5 cursor-pointer"
                            />
                            <span>Sí</span>
                          </label>
                          <input
                            type="text"
                            placeholder="IVA"
                            disabled={!editTaxActive}
                            value={editTaxName}
                            onChange={(e) => setEditTaxName(e.target.value)}
                            onBlur={() => setEditTaxName(prev => prev.toUpperCase())}
                            className="w-8 text-center bg-slate-50 border border-slate-200 rounded px-0.5 py-0.5 text-[10px] font-bold text-slate-800 uppercase disabled:opacity-40"
                          />
                          <span className="font-bold text-slate-400 text-[10px] shrink-0">%</span>
                          <input
                            type="number"
                            min="0"
                            max="100"
                            disabled={!editTaxActive}
                            value={editTaxPct}
                            onChange={(e) => setEditTaxPct(e.target.value)}
                            className="w-12 text-center bg-slate-50 border border-slate-200 rounded px-1 py-0.5 font-bold font-mono text-[11px] text-slate-900 disabled:opacity-40 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[10.5px] font-bold text-slate-700 block mb-0.5">Forma de Venta</label>
                        <select
                          value={editAGranel ? 'granel' : 'unidad'}
                          onChange={(e) => setEditAGranel(e.target.value === 'granel')}
                          className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1 text-xs text-slate-800 focus:border-blue-600 focus:outline-none font-medium shadow-2xs"
                        >
                          <option value="unidad">Por Unidad</option>
                          <option value="granel">A Granel (Kg)</option>
                        </select>
                      </div>

                      <div>
                        <label className="text-[10.5px] font-bold text-slate-700 block mb-0.5">Vencimiento (Opcional)</label>
                        <input
                          type="date"
                          min={new Date().toISOString().split('T')[0]}
                          value={editVencimiento}
                          onChange={(e) => setEditVencimiento(e.target.value)}
                          className="w-full bg-white border border-slate-300 rounded-lg px-2 py-0.5 text-xs text-slate-800 focus:border-blue-600 focus:outline-none font-mono shadow-2xs"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Bloque Imagen del Producto */}
                  <div className="bg-slate-50/70 border border-slate-200 rounded-xl p-2 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-[10.5px] font-bold text-slate-700 uppercase flex items-center gap-1">
                        <ImageIcon className="w-3.5 h-3.5 text-blue-600" />
                        <span>Imagen del Producto (Opcional)</span>
                      </label>
                      {editImageUrl && (
                        <button
                          type="button"
                          onClick={() => setEditImageUrl('')}
                          className="text-[9.5px] text-red-600 hover:text-red-800 font-bold underline cursor-pointer"
                        >
                          Quitar
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <div className="w-10 h-10 rounded-lg bg-white border border-slate-300 flex items-center justify-center flex-shrink-0 overflow-hidden relative shadow-2xs">
                        <div className="text-center p-0.5">
                          <ImageIcon className="w-3.5 h-3.5 text-slate-300 mx-auto" />
                          <span className="text-[6.5px] text-slate-400 font-bold block">Sin Foto</span>
                        </div>
                        {editImageUrl && (
                          <img
                            key={`edit-prod-img-${editImageUrl}`}
                            src={editImageUrl}
                            alt="Preview"
                            className="w-full h-full object-cover absolute inset-0 bg-white"
                            onLoad={(e) => { (e.currentTarget as HTMLElement).style.display = 'block'; }}
                            onError={(e) => { (e.currentTarget as HTMLElement).style.display = 'none'; }}
                          />
                        )}
                      </div>

                      <div className="flex-1 space-y-1">
                        <div className="relative flex items-center">
                          <LinkIcon className="w-3 h-3 text-slate-400 absolute left-2" />
                          <input
                            type="text"
                            placeholder="URL de imagen (https://...)"
                            value={editImageUrl}
                            onChange={(e) => setEditImageUrl(e.target.value)}
                            className="w-full bg-white border border-slate-300 rounded-lg pl-6 pr-2 py-0.5 text-[10px] text-slate-800 focus:outline-none focus:border-blue-500 shadow-2xs"
                          />
                        </div>

                        <div className="flex items-center gap-1.5">
                          <label className="bg-slate-200 hover:bg-slate-300 text-slate-700 text-[9.5px] font-bold py-0.5 px-2 rounded-md cursor-pointer flex items-center gap-1 transition-all active:scale-95">
                            <UploadCloud className="w-3 h-3 text-slate-600" />
                            <span>{isUploadingManualImage ? 'Subiendo...' : 'Subir'}</span>
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) handleUploadImageFile(file);
                              }}
                            />
                          </label>

                          <button
                            type="button"
                            disabled={isGeneratingAiImage || !editDesc.trim()}
                            onClick={async () => {
                              if (!editDesc.trim()) {
                                showAlert('Escriba una descripción primero para que la IA sepa qué imagen generar.', 'Descripción Requerida', 'warning');
                                return;
                              }
                              setIsGeneratingAiImage(true);
                              try {
                                const res = await fetch(getApiUrl('/ai/generate-product-image'), {
                                  method: 'POST',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify({ description: editDesc, category: editCat, barcode: editBarcode, saveLocal: true })
                                });
                                const data = await res.json();
                                if (data.success && data.imageUrl) {
                                  setEditImageUrl(data.imageUrl);
                                  showToast('✨ Imagen generada con IA para este producto.', 'success');
                                } else {
                                  showAlert('No se pudo generar la imagen para este producto.', 'Error IA', 'warning');
                                }
                              } catch (err: any) {
                                showAlert(`Error: ${err.message}`, 'Error IA', 'warning');
                              } finally {
                                setIsGeneratingAiImage(false);
                              }
                            }}
                            className="bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 disabled:opacity-50 text-white text-[9.5px] font-bold py-0.5 px-2 rounded-md flex items-center gap-1 shadow-xs transition-all active:scale-95 cursor-pointer"
                            title="Generar imagen automáticamente basada en la descripción"
                          >
                            <Sparkles className="w-3 h-3 text-amber-300" />
                            <span>{isGeneratingAiImage ? 'Generando...' : 'Generar IA'}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Bloque Control de Inventario y Empaque */}
                  <div className="bg-slate-50/70 border border-slate-200 rounded-xl p-2.5 space-y-1.5">
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-600">
                      Control de Inventario y Empaque
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {/* Stock Mínimo */}
                      <div className="bg-white border border-slate-200 rounded-lg p-1.5 shadow-2xs">
                        <label className="text-[9.5px] font-bold text-slate-700 block mb-0.5 whitespace-nowrap">Stock Mínimo</label>
                        <input
                          type="number"
                          min="0"
                          value={editMinStock}
                          onChange={(e) => setEditMinStock(e.target.value)}
                          className="w-full bg-slate-50 border border-slate-300 rounded px-1.5 py-1 text-xs text-slate-900 focus:outline-none font-mono text-center font-bold"
                        />
                      </div>

                      {/* Cant. Mayorista */}
                      <div className="bg-white border border-slate-200 rounded-lg p-1.5 shadow-2xs">
                        <label className="text-[9.5px] font-bold text-slate-700 block mb-0.5 whitespace-nowrap">Cant. Mayor</label>
                        <input
                          type="number"
                          min="1"
                          value={editWholesaleQty}
                          onChange={(e) => setEditWholesaleQty(e.target.value)}
                          className="w-full bg-slate-50 border border-slate-300 rounded px-1.5 py-1 text-xs text-slate-900 focus:outline-none font-mono text-center font-bold"
                        />
                      </div>

                      {/* Cant. por Bulto */}
                      <div className="bg-white border border-amber-200 rounded-lg p-1.5 shadow-2xs">
                        <label className="text-[9.5px] font-bold text-amber-900 block mb-0.5 whitespace-nowrap">Unids / Bulto</label>
                        <input
                          type="number"
                          min="0"
                          placeholder="0"
                          value={editCantBulto}
                          onChange={(e) => setEditCantBulto(e.target.value)}
                          className="w-full bg-white border border-amber-300 rounded px-1.5 py-1 text-xs text-slate-900 focus:outline-none font-mono text-center font-bold"
                        />
                      </div>
                    </div>
                  </div>

                </div>

                {/* === COLUMNA DERECHA: PRECIOS Y AUXILIAR (8 Cols - Prioridad Máxima 66.7%) === */}
                <div className="lg:col-span-8 space-y-2.5 flex flex-col">

                  {/* AUXILIAR DE CÁLCULO DE PRECIOS */}
                  <div className="flex-shrink-0">
                    <AuxiliarCalculoPrecios
                      storageKey={editingProduct ? `pos_aux_draft_prod_${editingProduct.id}` : 'pos_aux_draft_cajapos'}
                      initialCost={editCost}
                      initialDetail={editDetail}
                      initialMayor={editMayor}
                      initialBulto={editBulto}
                      cantBulto={parseInt(editCantBulto) || 1}
                      tasaBCV={tasaDia}
                      tasaFallback={tasaDia}
                      taxActive={editTaxActive}
                      taxPct={parseFloat(editTaxPct) || 16}
                      onApplyPrices={({ cost, detail, mayor, bulto }) => {
                        setEditCost(cost);
                        setEditDetail(detail);
                        setEditMayor(mayor);
                        setEditBulto(bulto);
                      }}
                    />
                  </div>

                  {/* ESTRATEGIA DE PRECIOS ($ USD - 4 COLUMNAS ESPACIOSAS) */}
                  <div className="bg-slate-50/80 border border-slate-200 rounded-xl p-2.5 space-y-1.5 shadow-2xs">
                    <div className="flex items-center justify-between text-[10px] font-extrabold uppercase tracking-wider text-slate-600">
                      <span>Estrategia de Precios ($ USD)</span>
                      <span className="text-[9px] text-slate-400 font-normal">Jerarquía: Costo &lt; Bulto &lt; Mayor &lt; Detalle</span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      {/* Costo */}
                      <div className="bg-white border border-yellow-200 rounded-lg p-2 shadow-2xs">
                        <label className="text-[10.5px] font-extrabold text-amber-900 block mb-0.5 whitespace-nowrap">Precio Costo ($)</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder="0.00"
                          value={editCost}
                          onChange={(e) => setEditCost(e.target.value)}
                          className="w-full bg-slate-50 border border-slate-300 rounded px-2 py-1 text-sm text-yellow-800 font-mono font-bold focus:bg-white focus:outline-none"
                        />
                        <span className="text-[11px] text-slate-600 block mt-1 font-mono truncate font-bold">
                          Costo base del producto
                        </span>
                      </div>

                      {/* Detalle */}
                      <div className="bg-white border border-emerald-200 rounded-lg p-2 shadow-2xs space-y-1">
                        <label className="text-[10.5px] font-extrabold text-emerald-900 block mb-0.5 whitespace-nowrap truncate">Venta Detalle ($)</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder="0.00"
                          value={editDetail}
                          onChange={(e) => setEditDetail(e.target.value)}
                          className="w-full bg-slate-50 border border-emerald-300 rounded px-2 py-1 text-sm text-emerald-700 font-mono font-black focus:bg-white focus:outline-none"
                        />
                        <span className="text-[11px] text-emerald-800 block mt-1 font-mono truncate font-bold">
                          {editTaxActive
                            ? `Base: $${((parseFloat(editDetail) || 0) / (1 + (parseFloat(editTaxPct) || 16) / 100)).toFixed(2)} + IVA`
                            : 'Exento de IVA'}
                        </span>
                      </div>

                      {/* Mayor */}
                      <div className="bg-white border border-purple-200 rounded-lg p-2 shadow-2xs space-y-1">
                        <label className="text-[10.5px] font-extrabold text-purple-900 block mb-0.5 whitespace-nowrap truncate">Precio Mayor ($)</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder="0.00"
                          value={editMayor}
                          onChange={(e) => setEditMayor(e.target.value)}
                          className="w-full bg-slate-50 border border-purple-300 rounded px-2 py-1 text-sm text-purple-800 font-mono font-bold focus:bg-white focus:outline-none"
                        />
                        <span className="text-[11px] text-purple-800 block mt-1 font-mono truncate font-bold">
                          {editTaxActive
                            ? `Base: $${((parseFloat(editMayor) || 0) / (1 + (parseFloat(editTaxPct) || 16) / 100)).toFixed(2)} + IVA`
                            : 'Exento de IVA'}
                        </span>
                      </div>

                      {/* Bulto */}
                      {(() => {
                        const bNum = parseFloat(editBulto) || 0;
                        const cNum = parseFloat(editCost) || 0;
                        const mNum = parseFloat(editMayor) || 0;
                        const dNum = parseFloat(editDetail) || 0;
                        const cantB = parseInt(editCantBulto) || 0;

                        // Si cantBulto es 0 o bulto es 0, no está en uso y no debe marcar error
                        const isBultoActive = cantB > 0 && bNum > 0;
                        const isBelowCost = isBultoActive && cNum > 0 && bNum < cNum;
                        const isAboveMayor = isBultoActive && mNum > 0 && bNum > mNum;
                        const isAboveDetail = isBultoActive && dNum > 0 && bNum > dNum;
                        const hasError = isBelowCost || isAboveMayor || isAboveDetail;

                        return (
                          <div className={`rounded-lg p-2 shadow-2xs space-y-1 transition-all ${
                            hasError
                              ? 'bg-red-50/70 border-2 border-red-400 ring-2 ring-red-100'
                              : 'bg-white border border-amber-200'
                          }`}>
                            <label className={`text-[10.5px] font-extrabold block mb-0.5 whitespace-nowrap truncate ${hasError ? 'text-red-950' : 'text-amber-950'}`}>
                              Bulto / Caja ($)
                            </label>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              placeholder="0.00"
                              value={editBulto}
                              onChange={(e) => setEditBulto(e.target.value)}
                              className={`w-full rounded px-2 py-1 text-sm font-mono font-black focus:bg-white focus:outline-none transition-all ${
                                hasError
                                  ? 'bg-red-50 border-2 border-red-400 text-red-900 focus:border-red-600'
                                  : 'bg-slate-50 border border-amber-300 text-amber-950 focus:border-amber-500'
                              }`}
                            />
                            {hasError ? (
                              <span className="text-[10px] text-red-600 block mt-1 font-mono truncate font-extrabold animate-pulse">
                                {isBelowCost ? `⚠️ Menor al Costo ($${cNum.toFixed(2)})` :
                                 isAboveMayor ? `⚠️ Mayor que P. Mayor ($${mNum.toFixed(2)})` :
                                 `⚠️ Mayor que P. Detalle ($${dNum.toFixed(2)})`}
                              </span>
                            ) : (
                              <span className="text-[11px] text-amber-900 block mt-1 font-mono truncate font-bold">
                                {cantB === 0
                                  ? 'No se usa (Unids / Bulto: 0)'
                                  : editTaxActive && bNum > 0
                                  ? `Base: $${(bNum / (1 + (parseFloat(editTaxPct) || 16) / 100)).toFixed(2)} + IVA`
                                  : 'Opcional'}
                              </span>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  </div>

                </div>

              </div>

              {/* FOOTER ACTIONS */}
              <div className="border-t border-slate-200 pt-2 flex flex-col sm:flex-row justify-between items-center gap-2">
                <span className="text-[10px] text-slate-400">
                  * Cambios en precios y empaque se actualizarán inmediatamente en la base de datos.
                </span>
                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={() => setEditingProduct(null)}
                    className="flex-1 sm:flex-none px-4 py-1.5 bg-slate-100 border border-slate-300 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-all cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="flex-1 sm:flex-none px-5 py-1.5 bg-slate-900 hover:bg-slate-950 text-white rounded-xl text-xs font-black shadow-md transition-all active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5 text-emerald-400" />
                    <span>GUARDAR CAMBIOS</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* QUICK ADD CATEGORY MODAL */}
      {showQuickAddCatModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[60] flex items-center justify-center p-4 font-sans">
          <div className="bg-white rounded-2xl max-w-xs w-full p-5 shadow-2xl space-y-3">
            <h4 className="font-bold text-slate-800 text-xs uppercase">Agregar Nueva Categoría</h4>
            <input
              type="text"
              placeholder="Nombre de la Categoría..."
              value={newCatInputName}
              onChange={(e) => setNewCatInputName(e.target.value)}
              onBlur={() => setNewCatInputName(prev => prev.toUpperCase())}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-bold uppercase"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowQuickAddCatModal(false)}
                className="px-3 py-1.5 text-xs text-slate-500 font-bold"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  if (newCatInputName.trim()) {
                    const cat = newCatInputName.trim().toUpperCase();
                    setCustomCategories(prev => [...prev, cat]);
                    setEditCat(cat);
                    setNewCatInputName('');
                    setShowQuickAddCatModal(false);
                  }
                }}
                className="px-4 py-1.5 bg-blue-600 text-white text-xs font-bold rounded-xl"
              >
                Agregar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL ASISTENTE DE COBRO CASHEA */}
      <ModalCobroCashea
        isOpen={showCasheaModal}
        onClose={() => setShowCasheaModal(false)}
        totalUSD={totalUSD}
        tasaBCV={tasaDia}
        clienteActual={selectedClient}
        cartItems={saleItems}
        onConfirmCasheaSale={handleConfirmCasheaSale}
      />

      {/* MODAL CONCILIACIÓN PAGO MÓVIL BANCO DE VENEZUELA */}
      <ModalConciliacionPagoMovil
        isOpen={showConciliacionModal}
        onClose={() => setShowConciliacionModal(false)}
        clienteActual={selectedClient}
        defaultMontoVES={
          pagoMovilVESVal > 0
            ? pagoMovilVESVal
            : (remainingUSD > 0
                ? Math.round(getRemainingUSDForMethod('pagoMovilVES') * tasaDia * 100) / 100
                : (totalVES > 0 ? totalVES : undefined))
        }
        defaultReferencia={refPagoMovil || undefined}
        onReferenceVerified={(ref, amtVES) => {
          setRefPagoMovil(ref);
          setPayPagoMovilVES(amtVES.toFixed(2));
          if (!bankPagoMovil) setBankPagoMovil('Banco de Venezuela');
          showToast('✅ Pago Móvil verificado en BDV y aplicado al cobro.', 'success');
          if (!showCheckoutModal) {
            setShowCheckoutModal(true);
          }
        }}
      />

      {/* SMART CASCADE UNPACK CONFIRMATION MODAL (PILAR #1 & ACID) */}
      {smartUnpackModal && smartUnpackModal.isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/80 backdrop-blur-xs animate-in fade-in duration-200 font-sans">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden">
            <div className="bg-gradient-to-r from-amber-600 to-amber-700 text-white p-5 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="p-3 bg-white/20 rounded-2xl backdrop-blur-md">
                  <PackageCheck className="w-7 h-7 text-white" />
                </div>
                <div>
                  <h3 className="text-base font-black uppercase font-mono tracking-wide">
                    ⚠️ Confirmación de Desempaque Requerida
                  </h3>
                  <p className="text-xs text-amber-100">
                    {smartUnpackModal.isComboChild ? `Componente del Combo: ${smartUnpackModal.comboDescription}` : 'Venta Directa de Producto'}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setSmartUnpackModal(null)}
                className="p-2 text-amber-100 hover:text-white bg-amber-800/40 rounded-xl"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="bg-amber-50 border border-amber-200 p-4 rounded-2xl text-xs text-slate-800 space-y-2">
                <p className="font-bold text-amber-900">
                  El producto al detal <strong className="text-slate-900">"{smartUnpackModal.detalDescription}"</strong> no tiene stock suficiente al detal (0 Uds).
                </p>
                <p>
                  Sin embargo, hay <strong className="text-amber-800 font-mono font-bold">{smartUnpackModal.bultoStock} Bultos</strong> disponibles de <strong className="text-slate-900">"{smartUnpackModal.bultoDescription}"</strong> (Factor: {smartUnpackModal.factorConversion} Uds/Bulto).
                </p>
              </div>

              <p className="text-xs font-semibold text-slate-700 text-center">
                ¿Desea desempacar 1 Bulto ahora (+{smartUnpackModal.factorConversion} Uds) para abastecer el inventario y continuar la venta?
              </p>

              <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 text-[11px] text-slate-500 font-mono">
                🔒 Transacción Atómica Postgres (BEGIN ... COMMIT con locking SELECT FOR UPDATE y prorrateo exacto de costos en Kardex).
              </div>
            </div>

            <div className="bg-slate-50 border-t border-slate-200 p-4 flex items-center justify-end gap-2">
              <button
                onClick={() => setSmartUnpackModal(null)}
                disabled={isUnpackingSmartBulto}
                className="px-4 py-2 text-xs font-bold text-slate-600 bg-slate-200 hover:bg-slate-300 rounded-xl transition-all cursor-pointer"
              >
                Cancelar Venta
              </button>
              <button
                onClick={handleConfirmSmartUnpack}
                disabled={isUnpackingSmartBulto}
                className="px-5 py-2 text-xs font-black uppercase text-white bg-amber-600 hover:bg-amber-700 rounded-xl shadow-md transition-all flex items-center gap-1.5 cursor-pointer"
              >
                {isUnpackingSmartBulto ? <RefreshCw className="w-4 h-4 animate-spin" /> : <PackageCheck className="w-4 h-4" />}
                Sí, Desempacar 1 Bulto (+{smartUnpackModal.factorConversion} Uds)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SELECTOR VISUAL RÁPIDO DE PRESENTACIÓN (UNIDAD / MAYOR-MEDIO / BULTO-CARTÓN) */}
      {presentationModal && (() => {
        const prod = presentationModal.product;
        const options = getProductPresentations(prod);
        const existingInCart = presentationModal.mode === 'add'
          ? (saleItems.find(i => i.product.id === prod.id)?.qty || 0)
          : 0;
        const remainingStock = Math.max(0, (prod.stock_actual || 0) - existingInCart);
        const packCount = Math.max(1, presentationModal.packCount || 1);

        return (
          <div
            className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs z-[9995] flex items-center justify-center p-4 animate-in fade-in duration-150"
            onClick={() => { setPresentationModal(null); focusSearchInput(); }}
          >
            <div
              className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl overflow-hidden animate-in zoom-in-95 duration-150"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-indigo-950 px-5 py-3.5 text-white flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-mono font-bold bg-sky-500/20 text-sky-300 border border-sky-400/30 px-2 py-0.5 rounded uppercase">
                      {prod.barcode}
                    </span>
                    <span className="text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 px-2 py-0.5 rounded">
                      Stock disp.: {formatStockVal(remainingStock, prod.a_granel)} uds
                    </span>
                  </div>
                  <h3 className="text-base sm:text-lg font-black uppercase tracking-tight truncate mt-1">
                    {prod.description}
                  </h3>
                  <p className="text-[11px] text-slate-300 font-sans">
                    Seleccione con clic, flechas <strong className="text-white font-mono">[←][→]</strong> + <strong className="text-white font-mono">[Enter]</strong> o tecla <strong className="text-white font-mono">[1]</strong>, <strong className="text-white font-mono">[2]</strong>{options.length >= 3 ? <> o <strong className="text-white font-mono">[3]</strong></> : ''}
                  </p>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  {/* Multiplicador rápido de cantidad de paquetes */}
                  <div className="bg-white/10 border border-white/20 rounded-xl px-2.5 py-1.5 flex items-center gap-1.5">
                    <span className="text-[10px] font-bold uppercase text-slate-300">Cant.:</span>
                    <button
                      type="button"
                      onClick={() => setPresentationModal(prev => prev ? { ...prev, packCount: Math.max(1, prev.packCount - 1) } : null)}
                      className="w-6 h-6 rounded-lg bg-white/15 hover:bg-white/25 text-white font-black flex items-center justify-center cursor-pointer"
                    >
                      -
                    </button>
                    <input
                      type="number"
                      data-presentation-qty-input="true"
                      min={1}
                      value={packCount}
                      onChange={(e) => {
                        const v = Math.max(1, parseInt(e.target.value) || 1);
                        setPresentationModal(prev => prev ? { ...prev, packCount: v } : null);
                      }}
                      className="w-11 bg-white text-slate-900 rounded-lg text-center font-mono font-black text-sm py-0.5 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                    />
                    <button
                      type="button"
                      onClick={() => setPresentationModal(prev => prev ? { ...prev, packCount: prev.packCount + 1 } : null)}
                      className="w-6 h-6 rounded-lg bg-white/15 hover:bg-white/25 text-white font-black flex items-center justify-center cursor-pointer"
                    >
                      +
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => { setPresentationModal(null); focusSearchInput(); }}
                    className="p-1.5 rounded-xl bg-white/10 hover:bg-rose-500/80 text-white transition-all cursor-pointer"
                    title="Cerrar (Esc)"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {/* Tarjetas Visuales de Presentaciones */}
              <div className={`p-5 grid grid-cols-1 ${options.length === 2 ? 'sm:grid-cols-2' : 'sm:grid-cols-3'} gap-4 bg-slate-50`}>
                {options.map((opt, idx) => {
                  const totalUnits = opt.unitsPerPack * packCount;
                  const totalUsd = opt.packPriceUSD * packCount;
                  const totalVes = totalUsd * tasaDia;
                  const hasEnoughStock = totalUnits <= remainingStock;
                  const isSelectedCard = idx === Math.min(options.length - 1, Math.max(0, presentationModal.selectedIndex ?? 0));

                  const accentStyles = opt.accent === 'emerald'
                    ? {
                        border: 'border-emerald-300 hover:border-emerald-500 hover:ring-emerald-200',
                        selectedRing: 'border-emerald-500 ring-4 ring-emerald-300/70 shadow-xl -translate-y-0.5 bg-emerald-50/20',
                        badge: 'bg-emerald-600 text-white',
                        unitTag: 'bg-emerald-100 text-emerald-800 border-emerald-200',
                        price: 'text-emerald-700',
                        btn: 'bg-emerald-600 group-hover:bg-emerald-700'
                      }
                    : opt.accent === 'blue'
                    ? {
                        border: 'border-blue-300 hover:border-blue-500 hover:ring-blue-200',
                        selectedRing: 'border-blue-500 ring-4 ring-blue-300/70 shadow-xl -translate-y-0.5 bg-blue-50/20',
                        badge: 'bg-blue-600 text-white',
                        unitTag: 'bg-blue-100 text-blue-800 border-blue-200',
                        price: 'text-blue-700',
                        btn: 'bg-blue-600 group-hover:bg-blue-700'
                      }
                    : {
                        border: 'border-amber-300 hover:border-amber-500 hover:ring-amber-200',
                        selectedRing: 'border-amber-500 ring-4 ring-amber-300/70 shadow-xl -translate-y-0.5 bg-amber-50/20',
                        badge: 'bg-amber-600 text-white',
                        unitTag: 'bg-amber-100 text-amber-900 border-amber-200',
                        price: 'text-amber-700',
                        btn: 'bg-amber-600 group-hover:bg-amber-700'
                      };

                  return (
                    <button
                      key={opt.tier}
                      type="button"
                      disabled={!hasEnoughStock}
                      onMouseEnter={() => setPresentationModal(prev => prev ? { ...prev, selectedIndex: idx } : null)}
                      onClick={() => handleSelectPresentationOption(opt.unitsPerPack, opt.label)}
                      className={`group relative bg-white rounded-2xl border-2 p-3.5 flex flex-col justify-between text-left transition-all duration-150 shadow-sm ${
                        hasEnoughStock
                          ? `${isSelectedCard ? accentStyles.selectedRing : accentStyles.border} hover:shadow-xl hover:ring-4 hover:-translate-y-0.5 active:scale-[0.98] cursor-pointer`
                          : 'border-slate-200 opacity-55 cursor-not-allowed grayscale'
                      }`}
                    >
                      {/* Top badges: Shortcut + Units */}
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <span className={`px-2 py-0.5 rounded-lg text-xs font-mono font-black shadow-xs ${accentStyles.badge}`}>
                          Tecla [{opt.shortcut}]
                        </span>
                        <span className={`px-2 py-0.5 rounded-lg text-[11px] font-mono font-extrabold border ${accentStyles.unitTag}`}>
                          {totalUnits} {totalUnits === 1 ? 'ud' : 'uds'}
                        </span>
                      </div>

                      {/* Imagen propia de la presentación */}
                      <div className="w-full h-36 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-center overflow-hidden p-2 mb-3">
                        {opt.imageUrl ? (
                          <img
                            src={formatImageUrl(opt.imageUrl)}
                            alt={opt.label}
                            className="w-full h-full object-contain group-hover:scale-105 transition-transform duration-200"
                          />
                        ) : (
                          <div className="flex flex-col items-center justify-center text-slate-300 gap-1">
                            <Package className="w-12 h-12" />
                            <span className="text-[10px] font-sans font-bold uppercase text-slate-400">Sin foto</span>
                          </div>
                        )}
                      </div>

                      {/* Info y Precios */}
                      <div className="space-y-1">
                        <div className="text-sm font-black text-slate-900 uppercase leading-tight truncate">
                          {packCount > 1 ? `${packCount}× ` : ''}{opt.label}
                        </div>
                        <div className="flex items-baseline justify-between gap-1 pt-1">
                          <span className={`text-2xl font-black font-mono leading-none ${accentStyles.price}`}>
                            ${totalUsd.toFixed(2)}
                          </span>
                          <span className="text-[11px] font-mono font-bold text-slate-500">
                            {formatBs(totalVes)}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">
                          ${opt.unitPriceUSD.toFixed(2)} c/u {opt.unitsPerPack > 1 ? `· ${opt.unitsPerPack} uds/paq` : ''}
                        </div>
                      </div>

                      {/* Footer action indicator */}
                      <div className={`mt-3 w-full py-1.5 rounded-xl text-center text-xs font-black uppercase tracking-wide text-white transition-colors ${
                        hasEnoughStock ? accentStyles.btn : 'bg-rose-500'
                      }`}>
                        {hasEnoughStock
                          ? `${presentationModal.mode === 'replace' ? 'Cambiar a esta' : 'Agregar al carrito'}${isSelectedCard ? ' (Enter)' : ''}`
                          : `Stock insuficiente (${formatStockVal(remainingStock, prod.a_granel)} disp.)`}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Footer tip */}
              <div className="bg-white border-t border-slate-200 px-5 py-2.5 flex items-center justify-between text-[11px] text-slate-500 font-sans">
                <span>💡 El inventario descuenta automáticamente las unidades exactas de la presentación elegida.</span>
                <button
                  type="button"
                  onClick={() => { setPresentationModal(null); focusSearchInput(); }}
                  className="text-slate-600 hover:text-slate-900 font-bold cursor-pointer"
                >
                  Cancelar (Esc)
                </button>
              </div>
            </div>
          </div>
        );
      })()}

    </div>
  );
}
