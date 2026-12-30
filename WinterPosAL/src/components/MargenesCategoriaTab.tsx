import { useState, useMemo } from 'react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  Percent,
  Plus,
  Save,
  Trash2,
  Sparkles,
  FileText,
  AlertTriangle,
  CheckCircle2,
  ShieldAlert,
  Search,
  Edit3,
  Zap,
  RefreshCw,
  Loader2,
  X
} from 'lucide-react';
import type { CategoryMarginPolicy, MarginExceptionRule, Product, CompanyConfig } from '../types';
import { getApiBaseUrl } from '../utils';
import { useDialog } from '../hooks/useDialog';
import {
  normalizeMarginKey,
  resolveSuggestedMargin,
  computeProductRealMarginPct
} from '../utils/marginPolicies';

interface MargenesCategoriaTabProps {
  policies: CategoryMarginPolicy[];
  exceptions: MarginExceptionRule[];
  catalogCategories: string[];
  products: Product[];
  companyConfig?: CompanyConfig;
  isAdmin: boolean;
  onPoliciesUpdated: (policies: CategoryMarginPolicy[], exceptions: MarginExceptionRule[]) => void;
  onEditProduct?: (product: Product) => void;
}

const EMPTY_POLICY: Omit<CategoryMarginPolicy, 'id'> = {
  categoria: '',
  detalle_min: 25,
  detalle_sugerido: 30,
  detalle_max: 40,
  mayor_min: 15,
  mayor_sugerido: 18,
  mayor_max: 25,
  bulto_min: 8,
  bulto_sugerido: 10,
  bulto_max: 15,
  criterio_observaciones: '',
  activo: true
};

const EMPTY_EXCEPTION: Omit<MarginExceptionRule, 'id'> = {
  nombre: '',
  palabras_clave: '',
  categorias_aplicables: '',
  detalle_min: 10,
  detalle_sugerido: 12,
  detalle_max: 15,
  mayor_min: 7,
  mayor_sugerido: 9,
  mayor_max: 12,
  bulto_min: 4,
  bulto_sugerido: 6,
  bulto_max: 8,
  criterio_observaciones: '',
  activo: true
};

export default function MargenesCategoriaTab({
  policies,
  exceptions,
  catalogCategories,
  products,
  companyConfig,
  isAdmin,
  onPoliciesUpdated,
  onEditProduct
}: MargenesCategoriaTabProps) {
  const { showAlert, showConfirm } = useDialog();
  const [subView, setSubView] = useState<'categorias' | 'excepciones' | 'auditoria'>('categorias');
  const [searchTerm, setSearchTerm] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  // Editor modal / drawer for Category Policy
  const [editingPolicy, setEditingPolicy] = useState<CategoryMarginPolicy | null>(null);
  // Editor modal for Exception Rule
  const [editingException, setEditingException] = useState<MarginExceptionRule | null>(null);

  // Unconfigured catalog categories
  const unconfiguredCategories = useMemo(() => {
    const configuredSet = new Set(policies.map((p) => normalizeMarginKey(p.categoria)));
    return catalogCategories
      .map((c) => String(c || '').trim().toUpperCase())
      .filter((c) => c && !configuredSet.has(normalizeMarginKey(c)));
  }, [policies, catalogCategories]);

  // Filtered policies
  const filteredPolicies = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return policies;
    return policies.filter(
      (p) =>
        p.categoria.toLowerCase().includes(q) ||
        (p.criterio_observaciones || '').toLowerCase().includes(q)
    );
  }, [policies, searchTerm]);

  // Audit: active products whose real detail margin is below their category/exception minimum
  const outOfRangeProducts = useMemo(() => {
    if (subView !== 'auditoria') return [];
    const items: Array<{
      product: Product;
      realDetailPct: number;
      minPct: number;
      sugPct: number;
      maxPct: number;
      status: 'low' | 'high';
      sourceLabel: string;
    }> = [];

    for (const p of products) {
      if (!p || p.estado === 'Inactivo') continue;
      if (!p.precio_costo_usd || p.precio_costo_usd <= 0 || !p.precio_detalle_usd || p.precio_detalle_usd <= 0) continue;
      const suggestion = resolveSuggestedMargin(p.category || '', p.description || '', policies, exceptions);
      if (!suggestion) continue;
      const realPct = computeProductRealMarginPct(
        p.precio_costo_usd,
        p.precio_detalle_usd,
        !!p.exento_impuesto,
        p.porcentaje_impuesto ?? 16
      );
      if (realPct < suggestion.detalle.min - 0.05) {
        items.push({
          product: p,
          realDetailPct: realPct,
          minPct: suggestion.detalle.min,
          sugPct: suggestion.detalle.sug,
          maxPct: suggestion.detalle.max,
          status: 'low',
          sourceLabel: suggestion.sourceLabel
        });
      } else if (realPct > suggestion.detalle.max + 0.05) {
        items.push({
          product: p,
          realDetailPct: realPct,
          minPct: suggestion.detalle.min,
          sugPct: suggestion.detalle.sug,
          maxPct: suggestion.detalle.max,
          status: 'high',
          sourceLabel: suggestion.sourceLabel
        });
      }
    }

    // Sort low-margin risks first (lowest margin at top)
    items.sort((a, b) => {
      if (a.status !== b.status) return a.status === 'low' ? -1 : 1;
      return a.realDetailPct - b.realDetailPct;
    });
    return items;
  }, [subView, products, policies, exceptions]);

  const filteredAudit = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return outOfRangeProducts;
    return outOfRangeProducts.filter(
      (i) =>
        (i.product.description || '').toLowerCase().includes(q) ||
        (i.product.barcode || '').toLowerCase().includes(q) ||
        (i.product.category || '').toLowerCase().includes(q)
    );
  }, [outOfRangeProducts, searchTerm]);

  const lowCount = useMemo(
    () => outOfRangeProducts.filter((x) => x.status === 'low').length,
    [outOfRangeProducts]
  );

  // Actions
  const handleSeedTemplate = async (overwrite: boolean) => {
    const ok = await showConfirm(
      overwrite
        ? '¿Desea restaurar/sobrescribir las categorías estándar con la plantilla base recomendada de márgenes?\n\nEsto actualizará los porcentajes sugeridos de las categorías base y conservará las categorías personalizadas adicionales.'
        : '¿Desea cargar la Plantilla Base Recomendada de Márgenes por Categoría (17 rubros comerciales + ejemplo de excepción de alta rotación)?\n\nNo sobrescribirá las categorías que ya haya personalizado.',
      overwrite ? 'Restaurar Plantilla Base' : 'Cargar Plantilla Base Recomendada'
    );
    if (!ok) return;
    setIsBusy(true);
    try {
      const res = await fetch(`${getApiBaseUrl()}/inventory/margin-policies/seed-template`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ overwrite, includeExceptions: true })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        onPoliciesUpdated(data.policies || [], data.exceptions || []);
        showAlert(
          `✅ Plantilla cargada exitosamente (${data.addedPolicies || 0} categorías y ${data.addedExceptions || 0} excepciones agregadas/actualizadas).\n\nAhora puede ajustar cualquier porcentaje o criterio a las necesidades de su comercio.`,
          'Plantilla de Márgenes Lista',
          'success'
        );
      } else {
        showAlert(data.error || 'No se pudo cargar la plantilla base.', 'Error', 'error');
      }
    } catch (err: any) {
      showAlert(`Error de conexión: ${err.message}`, 'Error', 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPolicy || !editingPolicy.categoria.trim()) {
      showAlert('Debe indicar el nombre de la categoría.', 'Validación', 'warning');
      return;
    }
    setIsBusy(true);
    try {
      const res = await fetch(`${getApiBaseUrl()}/inventory/margin-policies`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...editingPolicy,
          categoria: editingPolicy.categoria.trim().toUpperCase()
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        onPoliciesUpdated(data.policies || [], data.exceptions || []);
        setEditingPolicy(null);
      } else {
        showAlert(data.error || 'Error guardando política de margen.', 'Error', 'error');
      }
    } catch (err: any) {
      showAlert(`Error de red: ${err.message}`, 'Error', 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const handleDeletePolicy = async (policy: CategoryMarginPolicy) => {
    const ok = await showConfirm(
      `¿Desea eliminar la política de margen para la categoría "${policy.categoria}"?`,
      'Eliminar Política de Categoría'
    );
    if (!ok) return;
    setIsBusy(true);
    try {
      const target = policy.id ?? encodeURIComponent(policy.categoria);
      const res = await fetch(`${getApiBaseUrl()}/inventory/margin-policies/${target}`, {
        method: 'DELETE'
      });
      const data = await res.json();
      if (res.ok && data.success) {
        onPoliciesUpdated(data.policies || [], data.exceptions || []);
      } else {
        showAlert(data.error || 'No se pudo eliminar la política.', 'Error', 'error');
      }
    } catch (err: any) {
      showAlert(`Error de red: ${err.message}`, 'Error', 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const handleSaveException = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingException || !editingException.nombre.trim() || !editingException.palabras_clave.trim()) {
      showAlert('Debe indicar el nombre de la excepción y al menos una palabra clave.', 'Validación', 'warning');
      return;
    }
    setIsBusy(true);
    try {
      const res = await fetch(`${getApiBaseUrl()}/inventory/margin-exceptions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editingException)
      });
      const data = await res.json();
      if (res.ok && data.success) {
        onPoliciesUpdated(data.policies || [], data.exceptions || []);
        setEditingException(null);
      } else {
        showAlert(data.error || 'Error guardando excepción.', 'Error', 'error');
      }
    } catch (err: any) {
      showAlert(`Error de red: ${err.message}`, 'Error', 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const handleDeleteException = async (exc: MarginExceptionRule) => {
    const ok = await showConfirm(
      `¿Desea eliminar la regla de excepción "${exc.nombre}"?`,
      'Eliminar Excepción de Margen'
    );
    if (!ok) return;
    setIsBusy(true);
    try {
      const res = await fetch(`${getApiBaseUrl()}/inventory/margin-exceptions/${exc.id}`, {
        method: 'DELETE'
      });
      const data = await res.json();
      if (res.ok && data.success) {
        onPoliciesUpdated(data.policies || [], data.exceptions || []);
      }
    } catch (err: any) {
      showAlert(`Error de red: ${err.message}`, 'Error', 'error');
    } finally {
      setIsBusy(false);
    }
  };

  // Export executive PDF table (multi-merchant branded using companyConfig)
  const handleExportPdf = () => {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'letter' });
    const commerceName = companyConfig?.nombre_comercio || 'MI COMERCIO';

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15);
    doc.setTextColor(22, 42, 74);
    doc.text('Tabla de % de Ganancia por Categoría', 14, 15);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(90, 100, 115);
    doc.text('Estándar parametrizado de márgenes sobre costo (Detalle, Mayor y Bulto) para decisiones de precios', 14, 21);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(30, 41, 59);
    doc.text(commerceName, 265, 15, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text(`Referencia interna · ${new Date().toLocaleDateString('es-VE')}`, 265, 20, { align: 'right' });

    const bodyRows = policies
      .filter((p) => p.activo !== false)
      .map((p) => [
        p.categoria,
        `${p.detalle_min}% – ${p.detalle_max}% (Sug. ${p.detalle_sugerido}%)`,
        `${p.mayor_min}% – ${p.mayor_max}% (Sug. ${p.mayor_sugerido}%)`,
        `${p.bulto_min}% – ${p.bulto_max}% (Sug. ${p.bulto_sugerido}%)`,
        p.criterio_observaciones || '—'
      ]);

    autoTable(doc, {
      startY: 26,
      head: [['Categoría en el sistema', 'Detalle (% Sugerido)', 'Mayor (% Sugerido)', 'Bulto (% Sugerido)', 'Criterio / Observaciones']],
      body: bodyRows,
      theme: 'grid',
      headStyles: { fillColor: [24, 54, 96], textColor: 255, fontSize: 8.5, fontStyle: 'bold' },
      bodyStyles: { fontSize: 8, textColor: [30, 41, 59], cellPadding: 2.2 },
      columnStyles: {
        0: { fontStyle: 'bold', cellWidth: 48 },
        1: { halign: 'center', cellWidth: 38 },
        2: { halign: 'center', cellWidth: 36 },
        3: { halign: 'center', cellWidth: 35 },
        4: { cellWidth: 'auto' }
      },
      alternateRowStyles: { fillColor: [246, 248, 252] }
    });

    const finalY = (doc as any).lastAutoTable?.finalY || 180;
    const activeExceptions = exceptions.filter((e) => e.activo !== false);
    const excSummary = activeExceptions
      .map((e) => `${e.nombre}: Detalle ${e.detalle_min}%–${e.detalle_max}% (Sug. ${e.detalle_sugerido}%)`)
      .join(' | ');

    doc.setFontSize(8);
    doc.setTextColor(30, 41, 59);
    doc.setFont('helvetica', 'bold');
    const footerLine = `Regla de cálculo: PVP = Costo base × (1 + % ganancia) × (1 + IVA).${excSummary ? `   |   Excepciones activas: ${excSummary}` : ''}`;
    doc.text(doc.splitTextToSize(footerLine, 250), 14, Math.min(finalY + 8, 200));

    doc.save(`Tabla_Margenes_Categoria_${new Date().toISOString().slice(0, 10)}.pdf`);
  };

  return (
    <div className="space-y-4 font-sans">
      {/* HEADER BAR */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white flex items-center justify-center shadow-sm">
            <Percent className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-black text-slate-800 uppercase tracking-wide flex items-center gap-2">
              Políticas de Márgenes Sugeridos por Categoría
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                {policies.length} categorías · {exceptions.length} excepciones
              </span>
            </h2>
            <p className="text-[11px] text-slate-500">
              Define rangos (Mín / Sugerido / Máx) para <strong>Detalle, Mayor y Bulto</strong>. Se usan automáticamente en <em>Registrar/Modificar Producto</em>, <em>Auxiliar de Precios</em> y <em>Carga por Factura</em>.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => handleSeedTemplate(false)}
              className="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all"
              title="Cargar tabla guía inicial para comercios sin sobrescribir sus ajustes propios"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-600" />
              <span>Cargar Plantilla Base</span>
            </button>
          )}
          <button
            type="button"
            disabled={policies.length === 0}
            onClick={handleExportPdf}
            className="px-3 py-1.5 bg-slate-800 hover:bg-slate-900 disabled:opacity-40 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Exportar Tabla PDF</span>
          </button>
        </div>
      </div>

      {/* SUB-TABS + SEARCH + ADD */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-100/80 border border-slate-200 rounded-xl p-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSubView('categorias')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all ${
              subView === 'categorias'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:bg-white'
            }`}
          >
            📊 Márgenes por Categoría ({policies.length})
          </button>
          <button
            type="button"
            onClick={() => setSubView('excepciones')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all flex items-center gap-1.5 ${
              subView === 'excepciones'
                ? 'bg-amber-500 text-slate-950 shadow-xs'
                : 'text-slate-600 hover:bg-white'
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            Excepciones por Marca / Palabra Clave ({exceptions.length})
          </button>
          <button
            type="button"
            onClick={() => setSubView('auditoria')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all flex items-center gap-1.5 ${
              subView === 'auditoria'
                ? 'bg-rose-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-white'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            Auditoría Fuera de Rango
          </button>
        </div>

        <div className="flex items-center gap-2 flex-1 sm:flex-initial justify-end">
          <div className="relative min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar categoría o criterio..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:border-indigo-500 outline-none"
            />
          </div>

          {isAdmin && subView === 'categorias' && (
            <button
              type="button"
              onClick={() => setEditingPolicy({ ...EMPTY_POLICY })}
              className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nueva Categoría</span>
            </button>
          )}
          {isAdmin && subView === 'excepciones' && (
            <button
              type="button"
              onClick={() => setEditingException({ ...EMPTY_EXCEPTION })}
              className="px-3.5 py-1.5 bg-amber-500 hover:bg-amber-600 text-slate-950 rounded-lg text-xs font-black flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nueva Excepción</span>
            </button>
          )}
        </div>
      </div>

      {/* UNCONFIGURED CATALOG CATEGORIES QUICK CHIPS */}
      {subView === 'categorias' && isAdmin && unconfiguredCategories.length > 0 && (
        <div className="bg-indigo-50/70 border border-indigo-200 rounded-xl px-3.5 py-2.5 flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-bold text-indigo-900">
            💡 Categorías en tu catálogo aún sin política de margen ({unconfiguredCategories.length}):
          </span>
          {unconfiguredCategories.slice(0, 12).map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setEditingPolicy({ ...EMPTY_POLICY, categoria: cat })}
              className="px-2.5 py-0.5 bg-white hover:bg-indigo-600 hover:text-white text-indigo-800 border border-indigo-300 rounded-full text-[10.5px] font-bold cursor-pointer transition-all"
              title={`Configurar márgenes sugeridos para ${cat}`}
            >
              + {cat}
            </button>
          ))}
        </div>
      )}

      {/* VIEW 1: CATEGORIES TABLE */}
      {subView === 'categorias' && (
        <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
          {filteredPolicies.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <Percent className="w-10 h-10 text-slate-300 mx-auto" />
              <div className="text-sm font-bold text-slate-700">
                {policies.length === 0
                  ? 'Aún no hay políticas de margen configuradas para este comercio.'
                  : 'No se encontraron categorías con ese criterio de búsqueda.'}
              </div>
              {policies.length === 0 && isAdmin && (
                <div className="flex items-center justify-center gap-2">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleSeedTemplate(false)}
                    className="px-4 py-2 bg-amber-400 hover:bg-amber-500 text-slate-950 font-black text-xs rounded-xl flex items-center gap-1.5 cursor-pointer shadow-sm"
                  >
                    <Sparkles className="w-4 h-4" />
                    Cargar Plantilla Base Recomendada (17 categorías)
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingPolicy({ ...EMPTY_POLICY })}
                    className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs rounded-xl cursor-pointer"
                  >
                    Crear desde cero
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-900 text-white text-[10.5px] uppercase tracking-wider">
                  <tr>
                    <th className="px-3.5 py-2.5">Categoría</th>
                    <th className="px-3 py-2.5 text-center">Detalle (Mín · Sug · Máx)</th>
                    <th className="px-3 py-2.5 text-center">Mayor (Mín · Sug · Máx)</th>
                    <th className="px-3 py-2.5 text-center">Bulto (Mín · Sug · Máx)</th>
                    <th className="px-3.5 py-2.5">Criterio / Observaciones</th>
                    {isAdmin && <th className="px-3 py-2.5 text-right">Acciones</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredPolicies.map((p) => (
                    <tr key={p.id || p.categoria} className="hover:bg-slate-50/80 transition-colors">
                      <td className="px-3.5 py-2.5 font-black text-slate-800 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className={`w-2 h-2 rounded-full ${p.activo !== false ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                          <span>{p.categoria}</span>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-center whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 bg-emerald-50 border border-emerald-200 text-emerald-900 px-2.5 py-0.5 rounded-full font-mono text-[11px]">
                          <span className="text-slate-500">{p.detalle_min}%</span>
                          <span>·</span>
                          <strong className="text-emerald-700 font-black">{p.detalle_sugerido}%</strong>
                          <span>·</span>
                          <span className="text-slate-500">{p.detalle_max}%</span>
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-center whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 bg-indigo-50 border border-indigo-200 text-indigo-900 px-2.5 py-0.5 rounded-full font-mono text-[11px]">
                          <span className="text-slate-500">{p.mayor_min}%</span>
                          <span>·</span>
                          <strong className="text-indigo-700 font-black">{p.mayor_sugerido}%</strong>
                          <span>·</span>
                          <span className="text-slate-500">{p.mayor_max}%</span>
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-center whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 bg-amber-50 border border-amber-200 text-amber-900 px-2.5 py-0.5 rounded-full font-mono text-[11px]">
                          <span className="text-slate-500">{p.bulto_min}%</span>
                          <span>·</span>
                          <strong className="text-amber-700 font-black">{p.bulto_sugerido}%</strong>
                          <span>·</span>
                          <span className="text-slate-500">{p.bulto_max}%</span>
                        </span>
                      </td>
                      <td className="px-3.5 py-2.5 text-[11px] text-slate-600 max-w-md">
                        {p.criterio_observaciones || <span className="text-slate-400 italic">Sin observaciones</span>}
                      </td>
                      {isAdmin && (
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setEditingPolicy({ ...p })}
                              className="p-1.5 text-indigo-600 hover:bg-indigo-50 rounded-lg cursor-pointer"
                              title="Editar política"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeletePolicy(p)}
                              className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                              title="Eliminar política"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* FORMULA FOOTER */}
          <div className="bg-slate-50 border-t border-slate-200 px-4 py-2.5 text-[11px] text-slate-600 flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Regla de cálculo:</strong> PVP Final = Costo Base × (1 + % Ganancia) × (1 + IVA) &nbsp;·&nbsp;
              Jerarquía recomendada: <code>Costo &lt; Bulto &lt; Mayor &lt; Detalle</code>.
            </span>
            {isAdmin && policies.length > 0 && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => handleSeedTemplate(true)}
                className="text-[10.5px] font-bold text-slate-500 hover:text-indigo-700 flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" /> Restaurar valores de plantilla
              </button>
            )}
          </div>
        </div>
      )}

      {/* VIEW 2: BRAND / KEYWORD EXCEPTIONS */}
      {subView === 'excepciones' && (
        <div className="space-y-3">
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 text-xs text-amber-950 flex items-start gap-2.5">
            <Zap className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
            <div>
              <strong>¿Cómo funcionan las Excepciones por Marca / Palabra Clave?</strong>
              <p className="text-[11px] text-amber-900 mt-0.5">
                Tienen prioridad automática sobre la categoría general. Si un producto contiene en su descripción alguna de las palabras clave configuradas (ej. <code>POLAR, HARINA PAN, MAZEITE, MALTIN</code>), el sistema sugerirá este rango especial (ej. <code>10%–15%</code>) y avisará al operador.
              </p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
            {exceptions.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 space-y-2">
                <div>No hay excepciones por marca registradas todavía.</div>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => setEditingException({ ...EMPTY_EXCEPTION })}
                    className="px-4 py-2 bg-amber-400 hover:bg-amber-500 text-slate-950 font-black rounded-xl cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-4 h-4" /> Crear Primera Excepción
                  </button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {exceptions.map((exc) => (
                  <div key={exc.id || exc.nombre} className="p-4 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50/70">
                    <div className="space-y-1 flex-1 min-w-[260px]">
                      <div className="flex items-center gap-2">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${exc.activo !== false ? 'bg-amber-100 text-amber-900' : 'bg-slate-200 text-slate-500'}`}>
                          {exc.activo !== false ? '⚡ Activa' : 'Inactiva'}
                        </span>
                        <span className="font-black text-sm text-slate-800">{exc.nombre}</span>
                      </div>
                      <div className="text-[11px] text-slate-600">
                        <strong>Palabras clave:</strong> <span className="font-mono text-indigo-700">{exc.palabras_clave}</span>
                      </div>
                      {exc.categorias_aplicables && (
                        <div className="text-[10.5px] text-slate-500">
                          <strong>Aplica en categorías:</strong> {exc.categorias_aplicables}
                        </div>
                      )}
                      {exc.criterio_observaciones && (
                        <div className="text-[11px] text-slate-500 italic">{exc.criterio_observaciones}</div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                      <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900">
                        Det: <strong>{exc.detalle_min}%–{exc.detalle_max}%</strong> (Sug. {exc.detalle_sugerido}%)
                      </span>
                      <span className="px-2.5 py-1 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-900">
                        May: <strong>{exc.mayor_sugerido}%</strong>
                      </span>
                      <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-900">
                        Bul: <strong>{exc.bulto_sugerido}%</strong>
                      </span>
                      {isAdmin && (
                        <div className="flex items-center gap-1 ml-1">
                          <button
                            type="button"
                            onClick={() => setEditingException({ ...exc })}
                            className="p-1.5 text-indigo-600 hover:bg-indigo-50 rounded-lg cursor-pointer"
                            title="Editar excepción"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteException(exc)}
                            className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                            title="Eliminar excepción"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* VIEW 3: MARGIN AUDIT */}
      {subView === 'auditoria' && (
        <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
          <div className="bg-slate-50 border-b border-slate-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-3">
              <span className="font-bold text-rose-700 flex items-center gap-1">
                <AlertTriangle className="w-4 h-4" /> Debajo del mínimo: {lowCount} productos
              </span>
              <span className="font-bold text-amber-700">
                Por encima del máximo: {outOfRangeProducts.length - lowCount} productos
              </span>
            </div>
            <span className="text-[11px] text-slate-500">
              Mostrando {Math.min(filteredAudit.length, 150)} de {filteredAudit.length} alertas
            </span>
          </div>

          {filteredAudit.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <CheckCircle2 className="w-9 h-9 text-emerald-500 mx-auto" />
              <div className="text-sm font-bold text-slate-700">
                {policies.length === 0
                  ? 'Carga o configura las políticas por categoría para auditar tu catálogo.'
                  : '¡Excelente! Todos los productos evaluados están dentro del rango sugerido de su categoría.'}
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto max-h-[55vh] overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-[10.5px] uppercase text-slate-600">
                  <tr>
                    <th className="px-3 py-2">Código / Producto</th>
                    <th className="px-3 py-2">Categoría / Regla</th>
                    <th className="px-3 py-2 text-right">Costo ($)</th>
                    <th className="px-3 py-2 text-right">PVP Det. ($)</th>
                    <th className="px-3 py-2 text-center">Margen Actual</th>
                    <th className="px-3 py-2 text-center">Rango Sugerido</th>
                    {onEditProduct && <th className="px-3 py-2 text-right">Ajustar</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredAudit.slice(0, 150).map((item) => (
                    <tr key={item.product.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2">
                        <div className="font-bold text-slate-800">{item.product.description}</div>
                        <div className="text-[10px] font-mono text-slate-400">{item.product.barcode}</div>
                      </td>
                      <td className="px-3 py-2 text-[11px] font-semibold text-slate-600">
                        {item.sourceLabel}
                      </td>
                      <td className="px-3 py-2 text-right font-mono">${item.product.precio_costo_usd.toFixed(2)}</td>
                      <td className="px-3 py-2 text-right font-mono font-bold">${item.product.precio_detalle_usd.toFixed(2)}</td>
                      <td className="px-3 py-2 text-center">
                        <span
                          className={`px-2 py-0.5 rounded-full font-mono font-black text-[11px] ${
                            item.status === 'low'
                              ? 'bg-rose-100 text-rose-800 border border-rose-200'
                              : 'bg-amber-100 text-amber-900 border border-amber-200'
                          }`}
                        >
                          {item.realDetailPct.toFixed(1)}%
                        </span>
                      </td>
                      <td className="px-3 py-2 text-center font-mono text-[11px] text-slate-600">
                        {item.minPct}% – {item.maxPct}% (Sug. {item.sugPct}%)
                      </td>
                      {onEditProduct && (
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => onEditProduct(item.product)}
                            className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[10.5px] font-bold cursor-pointer"
                          >
                            Modificar
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* MODAL: EDIT / CREATE CATEGORY POLICY */}
      {editingPolicy && (
        <div className="fixed inset-0 z-[9999] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSavePolicy}
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-2xl w-full overflow-hidden"
          >
            <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between">
              <h3 className="text-sm font-black uppercase tracking-wider flex items-center gap-2">
                <Percent className="w-4 h-4 text-amber-400" />
                {editingPolicy.id ? `Editar Márgenes: ${editingPolicy.categoria}` : 'Configurar Márgenes de Categoría'}
              </h3>
              <button type="button" onClick={() => setEditingPolicy(null)} className="text-slate-300 hover:text-white cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">Nombre de Categoría *</label>
                  <input
                    type="text"
                    list="winterpos-catalog-categories-list"
                    value={editingPolicy.categoria}
                    onChange={(e) => setEditingPolicy({ ...editingPolicy, categoria: e.target.value.toUpperCase() })}
                    placeholder="Ej. ALIMENTOS / VIVERES"
                    required
                    className="w-full px-3 py-2 text-xs font-bold uppercase bg-slate-50 border border-slate-300 rounded-xl focus:border-indigo-500 outline-none"
                  />
                  <datalist id="winterpos-catalog-categories-list">
                    {catalogCategories.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </div>
                <div className="flex items-end">
                  <label className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 w-full cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editingPolicy.activo !== false}
                      onChange={(e) => setEditingPolicy({ ...editingPolicy, activo: e.target.checked })}
                      className="accent-emerald-600"
                    />
                    <span className="text-xs font-bold text-slate-700">Política Activa</span>
                  </label>
                </div>
              </div>

              {/* 3 TIERS GRID */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {/* DETALLE */}
                <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3 space-y-2">
                  <div className="text-[11px] font-black text-emerald-900 uppercase">Precio Detalle (%)</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <div>
                      <label className="text-[9.5px] font-bold text-slate-500 block">Mín %</label>
                      <input
                        type="number"
                        step="0.5"
                        value={editingPolicy.detalle_min}
                        onChange={(e) => setEditingPolicy({ ...editingPolicy, detalle_min: parseFloat(e.target.value) || 0 })}
                        className="w-full px-1.5 py-1 text-xs font-mono font-bold bg-white border border-emerald-300 rounded-lg text-center"
                      />
                    </div>
                    <div>
                      <label className="text-[9.5px] font-black text-emerald-800 block">Sug. %</label>
                      <input
                        type="number"
                        step="0.5"
                        value={editingPolicy.detalle_sugerido}
                        onChange={(e) => setEditingPolicy({ ...editingPolicy, detalle_sugerido: parseFloat(e.target.value) || 0 })}
                        className="w-full px-1.5 py-1 text-xs font-mono font-black bg-white border-2 border-emerald-500 rounded-lg text-center text-emerald-800"
                      />
                    </div>
                    <div>
                      <label className="text-[9.5px] font-bold text-slate-500 block">Máx %</label>
                      <input
                        type="number"
                        step="0.5"
                        value={editingPolicy.detalle_max}
                        onChange={(e) => setEditingPolicy({ ...editingPolicy, detalle_max: parseFloat(e.target.value) || 0 })}
                        className="w-full px-1.5 py-1 text-xs font-mono font-bold bg-white border border-emerald-300 rounded-lg text-center"
                      />
                    </div>
                  </div>
                </div>

                {/* MAYOR */}
                <div className="bg-indigo-50/70 border border-indigo-200 rounded-xl p-3 space-y-2">
                  <div className="text-[11px] font-black text-indigo-900 uppercase">Precio Mayor (%)</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <div>
                      <label className="text-[9.5px] font-bold text-slate-500 block">Mín %</label>
                      <input
                        type="number"
                        step="0.5"
                        value={editingPolicy.mayor_min}
                        onChange={(e) => setEditingPolicy({ ...editingPolicy, mayor_min: parseFloat(e.target.value) || 0 })}
                        className="w-full px-1.5 py-1 text-xs font-mono font-bold bg-white border border-indigo-300 rounded-lg text-center"
                      />
                    </div>
                    <div>
                      <label className="text-[9.5px] font-black text-indigo-800 block">Sug. %</label>
                      <input
                        type="number"
                        step="0.5"
                        value={editingPolicy.mayor_sugerido}
                        onChange={(e) => setEditingPolicy({ ...editingPolicy, mayor_sugerido: parseFloat(e.target.value) || 0 })}
                        className="w-full px-1.5 py-1 text-xs font-mono font-black bg-white border-2 border-indigo-500 rounded-lg text-center text-indigo-800"
                      />
                    </div>
                    <div>
                      <label className="text-[9.5px] font-bold text-slate-500 block">Máx %</label>
                      <input
                        type="number"
                        step="0.5"
                        value={editingPolicy.mayor_max}
                        onChange={(e) => setEditingPolicy({ ...editingPolicy, mayor_max: parseFloat(e.target.value) || 0 })}
                        className="w-full px-1.5 py-1 text-xs font-mono font-bold bg-white border border-indigo-300 rounded-lg text-center"
                      />
                    </div>
                  </div>
                </div>

                {/* BULTO */}
                <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3 space-y-2">
                  <div className="text-[11px] font-black text-amber-900 uppercase">Precio Bulto (%)</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <div>
                      <label className="text-[9.5px] font-bold text-slate-500 block">Mín %</label>
                      <input
                        type="number"
                        step="0.5"
                        value={editingPolicy.bulto_min}
                        onChange={(e) => setEditingPolicy({ ...editingPolicy, bulto_min: parseFloat(e.target.value) || 0 })}
                        className="w-full px-1.5 py-1 text-xs font-mono font-bold bg-white border border-amber-300 rounded-lg text-center"
                      />
                    </div>
                    <div>
                      <label className="text-[9.5px] font-black text-amber-800 block">Sug. %</label>
                      <input
                        type="number"
                        step="0.5"
                        value={editingPolicy.bulto_sugerido}
                        onChange={(e) => setEditingPolicy({ ...editingPolicy, bulto_sugerido: parseFloat(e.target.value) || 0 })}
                        className="w-full px-1.5 py-1 text-xs font-mono font-black bg-white border-2 border-amber-500 rounded-lg text-center text-amber-800"
                      />
                    </div>
                    <div>
                      <label className="text-[9.5px] font-bold text-slate-500 block">Máx %</label>
                      <input
                        type="number"
                        step="0.5"
                        value={editingPolicy.bulto_max}
                        onChange={(e) => setEditingPolicy({ ...editingPolicy, bulto_max: parseFloat(e.target.value) || 0 })}
                        className="w-full px-1.5 py-1 text-xs font-mono font-bold bg-white border border-amber-300 rounded-lg text-center"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 block mb-1">
                  Criterio / Observaciones (Guía visible al crear o editar productos)
                </label>
                <textarea
                  rows={2}
                  value={editingPolicy.criterio_observaciones}
                  onChange={(e) => setEditingPolicy({ ...editingPolicy, criterio_observaciones: e.target.value })}
                  placeholder="Ej. Alta rotación (aceite, arroz, harina). Cubrir merma de cadena de frío..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl focus:border-indigo-500 outline-none"
                />
              </div>
            </div>

            <div className="bg-slate-50 border-t border-slate-200 px-5 py-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingPolicy(null)}
                className="px-4 py-2 text-xs font-bold text-slate-600 bg-white border border-slate-300 rounded-xl cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={isBusy}
                className="px-5 py-2 text-xs font-black text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-xl flex items-center gap-1.5 cursor-pointer"
              >
                {isBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                Guardar Categoría
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: EDIT / CREATE EXCEPTION RULE */}
      {editingException && (
        <div className="fixed inset-0 z-[9999] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveException}
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-2xl w-full overflow-hidden"
          >
            <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between border-b-2 border-amber-400">
              <h3 className="text-sm font-black uppercase tracking-wider flex items-center gap-2">
                <Zap className="w-4 h-4 text-amber-400" />
                {editingException.id ? 'Editar Excepción de Margen' : 'Nueva Excepción por Marca / Palabra Clave'}
              </h3>
              <button type="button" onClick={() => setEditingException(null)} className="text-slate-300 hover:text-white cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">Nombre de la Regla *</label>
                  <input
                    type="text"
                    value={editingException.nombre}
                    onChange={(e) => setEditingException({ ...editingException, nombre: e.target.value })}
                    placeholder="Ej. Productos Polar (Alta Rotación)"
                    required
                    className="w-full px-3 py-2 text-xs font-bold bg-slate-50 border border-slate-300 rounded-xl focus:border-amber-500 outline-none"
                  />
                </div>
                <div className="flex items-end">
                  <label className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 w-full cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editingException.activo !== false}
                      onChange={(e) => setEditingException({ ...editingException, activo: e.target.checked })}
                      className="accent-amber-500"
                    />
                    <span className="text-xs font-bold text-slate-700">Excepción Activa</span>
                  </label>
                </div>
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 block mb-1">
                  Palabras Clave en la Descripción (separadas por coma) *
                </label>
                <input
                  type="text"
                  value={editingException.palabras_clave}
                  onChange={(e) => setEditingException({ ...editingException, palabras_clave: e.target.value })}
                  placeholder="Ej. POLAR, HARINA PAN, MAZEITE, MALTIN, RIKESA"
                  required
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl focus:border-amber-500 outline-none"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 block mb-1">
                  Limitar a Categorías Específicas (opcional, separadas por coma — vacío = todas)
                </label>
                <input
                  type="text"
                  value={editingException.categorias_aplicables}
                  onChange={(e) => setEditingException({ ...editingException, categorias_aplicables: e.target.value })}
                  placeholder="Ej. ALIMENTOS, ALIMENTOS / VIVERES, BEBIDAS"
                  className="w-full px-3 py-2 text-xs uppercase bg-slate-50 border border-slate-300 rounded-xl focus:border-amber-500 outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3 space-y-1.5">
                  <div className="text-[11px] font-black text-emerald-900 uppercase">Detalle (%)</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <input type="number" step="0.5" title="Mín" value={editingException.detalle_min} onChange={(e) => setEditingException({ ...editingException, detalle_min: parseFloat(e.target.value) || 0 })} className="w-full px-1 py-1 text-xs font-mono text-center bg-white border border-emerald-300 rounded-lg" />
                    <input type="number" step="0.5" title="Sugerido" value={editingException.detalle_sugerido} onChange={(e) => setEditingException({ ...editingException, detalle_sugerido: parseFloat(e.target.value) || 0 })} className="w-full px-1 py-1 text-xs font-mono font-black text-center bg-white border-2 border-emerald-500 rounded-lg text-emerald-800" />
                    <input type="number" step="0.5" title="Máx" value={editingException.detalle_max} onChange={(e) => setEditingException({ ...editingException, detalle_max: parseFloat(e.target.value) || 0 })} className="w-full px-1 py-1 text-xs font-mono text-center bg-white border border-emerald-300 rounded-lg" />
                  </div>
                </div>
                <div className="bg-indigo-50/70 border border-indigo-200 rounded-xl p-3 space-y-1.5">
                  <div className="text-[11px] font-black text-indigo-900 uppercase">Mayor (%)</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <input type="number" step="0.5" title="Mín" value={editingException.mayor_min} onChange={(e) => setEditingException({ ...editingException, mayor_min: parseFloat(e.target.value) || 0 })} className="w-full px-1 py-1 text-xs font-mono text-center bg-white border border-indigo-300 rounded-lg" />
                    <input type="number" step="0.5" title="Sugerido" value={editingException.mayor_sugerido} onChange={(e) => setEditingException({ ...editingException, mayor_sugerido: parseFloat(e.target.value) || 0 })} className="w-full px-1 py-1 text-xs font-mono font-black text-center bg-white border-2 border-indigo-500 rounded-lg text-indigo-800" />
                    <input type="number" step="0.5" title="Máx" value={editingException.mayor_max} onChange={(e) => setEditingException({ ...editingException, mayor_max: parseFloat(e.target.value) || 0 })} className="w-full px-1 py-1 text-xs font-mono text-center bg-white border border-indigo-300 rounded-lg" />
                  </div>
                </div>
                <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3 space-y-1.5">
                  <div className="text-[11px] font-black text-amber-900 uppercase">Bulto (%)</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <input type="number" step="0.5" title="Mín" value={editingException.bulto_min} onChange={(e) => setEditingException({ ...editingException, bulto_min: parseFloat(e.target.value) || 0 })} className="w-full px-1 py-1 text-xs font-mono text-center bg-white border border-amber-300 rounded-lg" />
                    <input type="number" step="0.5" title="Sugerido" value={editingException.bulto_sugerido} onChange={(e) => setEditingException({ ...editingException, bulto_sugerido: parseFloat(e.target.value) || 0 })} className="w-full px-1 py-1 text-xs font-mono font-black text-center bg-white border-2 border-amber-500 rounded-lg text-amber-800" />
                    <input type="number" step="0.5" title="Máx" value={editingException.bulto_max} onChange={(e) => setEditingException({ ...editingException, bulto_max: parseFloat(e.target.value) || 0 })} className="w-full px-1 py-1 text-xs font-mono text-center bg-white border border-amber-300 rounded-lg" />
                  </div>
                </div>
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 block mb-1">Observación</label>
                <input
                  type="text"
                  value={editingException.criterio_observaciones}
                  onChange={(e) => setEditingException({ ...editingException, criterio_observaciones: e.target.value })}
                  placeholder="Ej. Excepción fija de alta rotación (10%–15%)."
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl focus:border-amber-500 outline-none"
                />
              </div>
            </div>

            <div className="bg-slate-50 border-t border-slate-200 px-5 py-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingException(null)}
                className="px-4 py-2 text-xs font-bold text-slate-600 bg-white border border-slate-300 rounded-xl cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={isBusy}
                className="px-5 py-2 text-xs font-black text-slate-950 bg-amber-400 hover:bg-amber-500 disabled:opacity-50 rounded-xl flex items-center gap-1.5 cursor-pointer"
              >
                {isBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                Guardar Excepción
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
