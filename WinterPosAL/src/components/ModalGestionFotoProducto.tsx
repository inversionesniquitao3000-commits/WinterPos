import { useState, useEffect, useCallback, useRef } from 'react';
import {
  Image as ImageIcon,
  Maximize2,
  Check,
  Eye,
  Loader2,
  ExternalLink,
  Trash2,
  Search,
  Sparkles,
  UploadCloud,
  Link as LinkIcon
} from 'lucide-react';
import { Product } from '../types';
import { formatImageUrl } from '../utils';

interface ImageCandidate {
  url: string;
  title?: string;
  source?: string;
  isAi?: boolean;
  isCurrent?: boolean;
}

type PhotoTarget = 'principal' | 'mayor' | 'bulto';

interface ModalGestionFotoProductoProps {
  product: Product;
  getApiUrl: (path: string) => string;
  onApplyImage: (updatedProd: Product) => Promise<void>;
  onClose: () => void;
}

export default function ModalGestionFotoProducto({
  product,
  getApiUrl,
  onApplyImage,
  onClose
}: ModalGestionFotoProductoProps) {
  const hasMayor = Number(product.cantidad_mayorista || 0) > 1 && Number(product.precio_mayor_usd || 0) > 0;
  const hasBulto = Number(product.cant_bulto || 0) > 1 && Number(product.precio_bulto_usd || 0) > 0;

  const [target, setTarget] = useState<PhotoTarget>('principal');

  const getApiUrlRef = useRef(getApiUrl);
  getApiUrlRef.current = getApiUrl;
  const productRef = useRef(product);
  productRef.current = product;
  const searchSeqRef = useRef(0);

  const getUrlForTarget = useCallback((p: Product, t: PhotoTarget) => {
    if (t === 'mayor') return p.imagen_mayor_url || '';
    if (t === 'bulto') return p.imagen_bulto_url || '';
    return p.imagen_url || '';
  }, []);

  const buildQueryForTarget = useCallback((p: Product, t: PhotoTarget) => {
    const base = (p.description || '').trim();
    if (t === 'mayor') {
      const label = (p.etiqueta_mayor || '').trim();
      return label ? `${base} ${label}` : `${base} paquete mayor`;
    }
    if (t === 'bulto') {
      const label = (p.etiqueta_bulto || '').trim();
      return label ? `${base} ${label}` : `${base} caja bulto`;
    }
    return base;
  }, []);

  const [currentUrl, setCurrentUrl] = useState<string>(() => getUrlForTarget(product, 'principal'));
  const [previewUrl, setPreviewUrl] = useState<string>(() => getUrlForTarget(product, 'principal'));
  const [searchQuery, setSearchQuery] = useState<string>(() => buildQueryForTarget(product, 'principal'));
  const [urlInput, setUrlInput] = useState<string>(() => getUrlForTarget(product, 'principal'));
  const [candidates, setCandidates] = useState<ImageCandidate[]>([]);
  const [isLoadingCandidates, setIsLoadingCandidates] = useState<boolean>(false);
  const [isSavingCandidate, setIsSavingCandidate] = useState<boolean>(false);
  const [isGeneratingAi, setIsGeneratingAi] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  const showStatus = useCallback((text: string, type: 'success' | 'error' | 'info' = 'success') => {
    setStatusMessage({ type, text });
  }, []);

  useEffect(() => {
    if (!statusMessage) return;
    const t = setTimeout(() => setStatusMessage(null), 4000);
    return () => clearTimeout(t);
  }, [statusMessage]);

  const fetchCandidates = useCallback(async (queryText: string, activeCurrUrl: string) => {
    const seq = ++searchSeqRef.current;
    const cleanQ = queryText.trim();
    const initial: ImageCandidate[] = [];
    if (activeCurrUrl) {
      initial.push({
        url: activeCurrUrl,
        title: 'Imagen Actual',
        source: activeCurrUrl.includes('/api/ai/') ? 'IA / Servidor' : 'Foto Actual',
        isCurrent: true
      });
    }

    if (!cleanQ) {
      setCandidates(initial);
      setIsLoadingCandidates(false);
      return;
    }

    setIsLoadingCandidates(true);
    setCandidates(initial);

    try {
      const latestProd = productRef.current;
      const res = await fetch(getApiUrlRef.current('/ai/search-candidates'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          description: cleanQ,
          category: latestProd.category || '',
          barcode: latestProd.barcode || ''
        })
      });
      const data = await res.json();
      if (seq !== searchSeqRef.current) return; // Descartar respuestas atrasadas de búsquedas anteriores
      if (data.success && Array.isArray(data.candidates)) {
        const seen = new Set<string>(initial.map(c => c.url));
        const merged: ImageCandidate[] = [...initial];
        data.candidates.forEach((cand: ImageCandidate) => {
          if (cand.url && !seen.has(cand.url)) {
            seen.add(cand.url);
            merged.push(cand);
          }
        });
        setCandidates(merged);
        setPreviewUrl(prev => prev || (merged[0]?.url || ''));
      }
    } catch (_) {
      // Silenciar fallo de red; el usuario puede usar IA o subida local
    } finally {
      if (seq === searchSeqRef.current) {
        setIsLoadingCandidates(false);
      }
    }
  }, []);

  // Cargar propuestas SOLO al abrir otro producto o cambiar de presentación (Principal/Mayor/Bulto),
  // nunca cuando el componente padre re-renderiza por sincronización en segundo plano.
  useEffect(() => {
    const p = productRef.current;
    const curr = getUrlForTarget(p, target);
    const q = buildQueryForTarget(p, target);
    setCurrentUrl(curr);
    setPreviewUrl(curr);
    setUrlInput(curr);
    setSearchQuery(q);
    fetchCandidates(q, curr);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product.id, target]);

  const buildUpdatedProduct = (newUrl: string): Product => {
    if (target === 'mayor') return { ...product, imagen_mayor_url: newUrl };
    if (target === 'bulto') return { ...product, imagen_bulto_url: newUrl };
    return { ...product, imagen_url: newUrl };
  };

  const handleSelectProposalImage = async (candUrl: string) => {
    if (!candUrl) return;
    if (candUrl === currentUrl) {
      showStatus('Esta ya es la imagen asignada actualmente.', 'info');
      return;
    }

    setIsSavingCandidate(true);
    setPreviewUrl(candUrl);

    try {
      let finalUrl = candUrl;
      if (candUrl.startsWith('http://') || candUrl.startsWith('https://')) {
        const res = await fetch(getApiUrl('/ai/save-candidate-image'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            remoteUrl: candUrl,
            description: searchQuery.trim() || product.description || 'producto'
          })
        });
        const data = await res.json();
        if (data.success && data.imageUrl) {
          finalUrl = data.imageUrl;
        }
      }

      const updatedProd = buildUpdatedProduct(finalUrl);
      await onApplyImage(updatedProd);

      setCurrentUrl(finalUrl);
      setPreviewUrl(finalUrl);
      setUrlInput(finalUrl);
      setCandidates(prev =>
        prev.map(c => ({
          ...c,
          isCurrent: c.url === candUrl || c.url === finalUrl
        }))
      );
      showStatus('✨ Imagen asignada y actualizada en el carrito al instante.', 'success');
    } catch (err: any) {
      showStatus(`Error al guardar la imagen: ${err?.message || 'Error desconocido'}`, 'error');
    } finally {
      setIsSavingCandidate(false);
    }
  };

  const handleGenerateAi = async () => {
    const desc = searchQuery.trim() || product.description.trim();
    if (!desc) {
      showStatus('Escriba una descripción para generar la imagen con IA.', 'error');
      return;
    }

    setIsGeneratingAi(true);
    try {
      const res = await fetch(getApiUrl('/ai/generate-product-image'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          description: desc,
          category: product.category || '',
          barcode: product.barcode || '',
          saveLocal: true
        })
      });
      const data = await res.json();
      if (res.ok && data.success && data.imageUrl) {
        const newCand: ImageCandidate = {
          url: data.imageUrl,
          title: `Generada con IA (${desc})`,
          source: 'IA Estudio',
          isAi: true,
          isCurrent: true
        };

        const updatedProd = buildUpdatedProduct(data.imageUrl);
        await onApplyImage(updatedProd);

        setCurrentUrl(data.imageUrl);
        setPreviewUrl(data.imageUrl);
        setUrlInput(data.imageUrl);
        setCandidates(prev => [newCand, ...prev.map(c => ({ ...c, isCurrent: false }))]);
        showStatus('✨ Nueva foto generada con IA y asignada al carrito.', 'success');
      } else {
        showStatus(data.error || 'No se pudo generar la imagen con IA.', 'error');
      }
    } catch (err: any) {
      showStatus(`Error conectando con servicio de IA: ${err?.message || 'Error'}`, 'error');
    } finally {
      setIsGeneratingAi(false);
    }
  };

  const handleUploadLocalFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = async () => {
      const base64 = reader.result as string;
      if (!base64) return;
      setIsSavingCandidate(true);
      try {
        const updatedProd = buildUpdatedProduct(base64);
        await onApplyImage(updatedProd);
        setCurrentUrl(base64);
        setPreviewUrl(base64);
        setUrlInput(base64);
        setCandidates(prev => [
          { url: base64, title: file.name, source: 'Subida Local', isCurrent: true },
          ...prev.map(c => ({ ...c, isCurrent: false }))
        ]);
        showStatus('✅ Imagen subida y actualizada en el carrito.', 'success');
      } catch (err: any) {
        showStatus(`Error al subir imagen: ${err?.message || 'Error'}`, 'error');
      } finally {
        setIsSavingCandidate(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveImage = async () => {
    setIsSavingCandidate(true);
    try {
      const updatedProd = buildUpdatedProduct('');
      await onApplyImage(updatedProd);
      setCurrentUrl('');
      setPreviewUrl('');
      setUrlInput('');
      setCandidates(prev => prev.filter(c => !c.isCurrent));
      showStatus('Foto removida del producto.', 'info');
    } finally {
      setIsSavingCandidate(false);
    }
  };

  const targetBadgeLabel =
    target === 'mayor'
      ? `Presentación Mayor (${product.etiqueta_mayor || 'Mayor'})`
      : target === 'bulto'
      ? `Presentación Bulto (${product.etiqueta_bulto || 'Bulto'})`
      : 'Foto Principal';

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 bg-slate-950/85 backdrop-blur-md z-[140] flex items-center justify-center p-3 sm:p-5 animate-in fade-in duration-150 cursor-pointer"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-5xl w-full overflow-hidden flex flex-col max-h-[92vh] font-sans text-slate-800 cursor-default"
      >
        {/* Header */}
        <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 px-5 py-3.5 flex justify-between items-center text-white select-none gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-1.5 bg-indigo-500/20 rounded-lg border border-indigo-400/30 flex-shrink-0">
              <ImageIcon className="w-5 h-5 text-indigo-300" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs font-black uppercase tracking-wider font-mono flex items-center gap-2 flex-wrap">
                <span>Visor en Grande & Propuestas de Imagen</span>
                <span className="bg-indigo-600/60 text-[9px] px-1.5 py-0.5 rounded text-indigo-200 font-sans font-bold">
                  {targetBadgeLabel}
                </span>
              </h3>
              <p className="text-[11px] text-slate-300 font-medium truncate max-w-md">
                Producto: <strong className="text-white">{product.description || 'Sin descripción'}</strong>
                {product.barcode && <span className="ml-2 font-mono text-indigo-200">({product.barcode})</span>}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            {(hasMayor || hasBulto) && (
              <div className="hidden sm:flex items-center bg-slate-800/80 rounded-lg p-0.5 border border-slate-700 text-[10px] font-bold">
                <button
                  type="button"
                  onClick={() => setTarget('principal')}
                  className={`px-2 py-1 rounded-md transition-all cursor-pointer ${
                    target === 'principal' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Principal
                </button>
                {hasMayor && (
                  <button
                    type="button"
                    onClick={() => setTarget('mayor')}
                    className={`px-2 py-1 rounded-md transition-all cursor-pointer ${
                      target === 'mayor' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Mayor
                  </button>
                )}
                {hasBulto && (
                  <button
                    type="button"
                    onClick={() => setTarget('bulto')}
                    className={`px-2 py-1 rounded-md transition-all cursor-pointer ${
                      target === 'bulto' ? 'bg-amber-600 text-white shadow-xs' : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Bulto
                  </button>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              className="text-white/70 hover:text-white text-lg font-bold p-1 rounded-lg hover:bg-white/10 transition-all cursor-pointer"
              title="Cerrar ventana (ESC)"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Inline Status Banner */}
        {statusMessage && (
          <div
            className={`px-5 py-2 text-xs font-bold flex items-center justify-between border-b ${
              statusMessage.type === 'success'
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : statusMessage.type === 'error'
                ? 'bg-rose-50 text-rose-800 border-rose-200'
                : 'bg-sky-50 text-sky-800 border-sky-200'
            }`}
          >
            <span>{statusMessage.text}</span>
            <button
              type="button"
              onClick={() => setStatusMessage(null)}
              className="opacity-60 hover:opacity-100 text-xs font-black cursor-pointer"
            >
              ✕
            </button>
          </div>
        )}

        {/* Modal Body: Split Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 flex-1 overflow-hidden divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
          {/* COLUMNA IZQUIERDA: VISTA EN GRANDE DE LA FOTO SELECCIONADA */}
          <div className="lg:col-span-5 p-4 sm:p-5 flex flex-col bg-slate-50/50 space-y-3 overflow-y-auto">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600 font-mono flex items-center gap-1.5">
                <Maximize2 className="w-3.5 h-3.5 text-indigo-600" />
                <span>Vista en Grande</span>
              </span>

              {previewUrl && previewUrl === currentUrl ? (
                <span className="bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1">
                  <Check className="w-3 h-3 text-emerald-600" />
                  <span>Imagen Actual</span>
                </span>
              ) : previewUrl ? (
                <span className="bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1 animate-pulse">
                  <Eye className="w-3 h-3 text-amber-700" />
                  <span>Previsualizando Propuesta</span>
                </span>
              ) : (
                <span className="bg-slate-200 text-slate-600 text-[10px] font-medium px-2 py-0.5 rounded-full">
                  Sin Selección
                </span>
              )}
            </div>

            {/* Big Image Display Box */}
            <div className="flex-1 min-h-[240px] sm:min-h-[280px] max-h-[340px] rounded-2xl bg-slate-900/5 border-2 border-dashed border-slate-300 flex items-center justify-center p-3 relative overflow-hidden group shadow-inner">
              {previewUrl ? (
                <img
                  key={`caja-big-preview-${previewUrl}`}
                  src={formatImageUrl(previewUrl)}
                  alt="Vista en Grande"
                  className="max-h-full max-w-full object-contain rounded-xl drop-shadow-md transition-all group-hover:scale-105 duration-200 bg-white/80"
                  onLoad={(e) => {
                    (e.currentTarget as HTMLImageElement).style.display = 'block';
                  }}
                  onError={(e) => {
                    (e.currentTarget as HTMLImageElement).style.display = 'none';
                  }}
                />
              ) : (
                <div className="text-center p-6 space-y-2">
                  <div className="w-14 h-14 rounded-2xl bg-white border border-slate-200 flex items-center justify-center mx-auto shadow-xs text-slate-300">
                    <ImageIcon className="w-8 h-8" />
                  </div>
                  <p className="text-xs font-bold text-slate-600">No hay imagen en previsualización</p>
                  <p className="text-[10px] text-slate-400 max-w-xs">
                    Elige una de las propuestas de la galería, sube una foto o genera una nueva con IA.
                  </p>
                </div>
              )}
            </div>

            {/* Main Action for previewed image */}
            <div className="space-y-2 pt-1">
              {previewUrl && previewUrl !== currentUrl ? (
                <button
                  type="button"
                  disabled={isSavingCandidate}
                  onClick={() => handleSelectProposalImage(previewUrl)}
                  className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs py-2.5 px-4 rounded-xl shadow-md hover:shadow-lg transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isSavingCandidate ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Descargando y Guardando Foto...</span>
                    </>
                  ) : (
                    <>
                      <Check className="w-4 h-4 text-emerald-200 stroke-[3]" />
                      <span>Elegir y Asignar esta Imagen al Producto</span>
                    </>
                  )}
                </button>
              ) : currentUrl ? (
                <div className="flex items-center justify-between gap-2">
                  <a
                    href={formatImageUrl(currentUrl)}
                    target="_blank"
                    rel="noreferrer"
                    className="flex-1 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-[11px] font-bold py-2 px-3 rounded-xl flex items-center justify-center gap-1.5 transition-all shadow-2xs"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-slate-500" />
                    <span>Abrir Original</span>
                  </a>
                  <button
                    type="button"
                    disabled={isSavingCandidate}
                    onClick={handleRemoveImage}
                    className="bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-[11px] font-bold py-2 px-3 rounded-xl flex items-center gap-1 transition-all cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5 text-red-600" />
                    <span>Quitar</span>
                  </button>
                </div>
              ) : null}

              {/* URL Directa rápida */}
              <div className="pt-1.5 border-t border-slate-200/80">
                <label className="text-[10px] font-bold text-slate-500 flex items-center gap-1 mb-1">
                  <LinkIcon className="w-3 h-3 text-slate-400" />
                  <span>O pegar URL directa de imagen (HTTPS):</span>
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && urlInput.trim()) {
                        handleSelectProposalImage(urlInput.trim());
                      }
                    }}
                    placeholder="https://ejemplo.com/producto.jpg"
                    className="flex-1 bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-slate-700 focus:outline-none focus:border-indigo-500"
                  />
                  <button
                    type="button"
                    disabled={isSavingCandidate || !urlInput.trim()}
                    onClick={() => handleSelectProposalImage(urlInput.trim())}
                    className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-[11px] font-bold rounded-lg transition-all cursor-pointer flex-shrink-0"
                  >
                    Aplicar URL
                  </button>
                </div>
              </div>

              <p className="text-[9.5px] text-slate-400 text-center font-medium">
                {previewUrl?.startsWith('http')
                  ? '🌐 Foto web: al seleccionarla se guardará localmente para acceso offline.'
                  : '💾 Foto guardada localmente en tu sistema.'}
              </p>
            </div>
          </div>

          {/* COLUMNA DERECHA: BANCO DE PROPUESTAS, BÚSQUEDA Y GENERADOR IA */}
          <div className="lg:col-span-7 p-4 sm:p-5 flex flex-col bg-white space-y-3 overflow-hidden">
            {/* Search Bar & AI / Upload Action Buttons */}
            <div className="space-y-2">
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') fetchCandidates(searchQuery, currentUrl);
                    }}
                    placeholder="Buscar propuestas por nombre, marca o descripción..."
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl pl-8 pr-3 py-1.5 text-xs text-slate-800 font-bold focus:bg-white focus:outline-none focus:border-indigo-500 shadow-2xs"
                  />
                </div>
                <button
                  type="button"
                  disabled={isLoadingCandidates || !searchQuery.trim()}
                  onClick={() => fetchCandidates(searchQuery, currentUrl)}
                  className="bg-slate-800 hover:bg-slate-900 disabled:opacity-50 text-white font-bold text-xs px-3 py-1.5 rounded-xl shadow-2xs flex items-center gap-1 transition-all cursor-pointer"
                >
                  {isLoadingCandidates ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                  <span>Buscar</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <button
                  type="button"
                  disabled={isGeneratingAi}
                  onClick={handleGenerateAi}
                  className="bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 hover:from-blue-700 hover:to-purple-700 disabled:opacity-50 text-white text-[11px] font-bold py-1.5 px-3 rounded-xl flex items-center gap-1.5 shadow-xs transition-all active:scale-95 cursor-pointer"
                  title="Generar una nueva fotografía con IA usando el nombre o descripción escrita"
                >
                  {isGeneratingAi ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Generando con IA...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                      <span>✨ Generar Nueva Propuesta con IA</span>
                    </>
                  )}
                </button>

                <label className="bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 text-[11px] font-bold py-1.5 px-3 rounded-xl cursor-pointer flex items-center gap-1.5 transition-all shadow-2xs">
                  <UploadCloud className="w-3.5 h-3.5 text-slate-600" />
                  <span>Subir desde PC</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleUploadLocalFile(file);
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
            </div>

            {/* Proposals Header info */}
            <div className="flex items-center justify-between border-t border-slate-100 pt-2 text-[10px] font-bold text-slate-500 font-mono">
              <span>PROPUESTAS ENCONTRADAS ({candidates.length})</span>
              <span className="font-normal text-slate-400">💡 Haz clic en una foto para verla en grande</span>
            </div>

            {/* Proposals Gallery Grid */}
            <div className="flex-1 overflow-y-auto pr-1 max-h-[380px]">
              {isLoadingCandidates ? (
                <div className="py-20 flex flex-col items-center justify-center text-slate-500 space-y-2">
                  <Loader2 className="w-8 h-8 animate-spin text-indigo-600" />
                  <span className="text-xs font-bold font-mono">Explorando catálogos web e IA...</span>
                </div>
              ) : candidates.length === 0 ? (
                <div className="py-16 text-center text-slate-400 space-y-2">
                  <ImageIcon className="w-10 h-10 mx-auto text-slate-300" />
                  <p className="text-xs font-bold text-slate-600">No se encontraron propuestas automáticas</p>
                  <p className="text-[11px] text-slate-400 max-w-sm mx-auto">
                    Presiona <strong>"Generar Nueva Propuesta con IA"</strong> o escribe otra palabra clave en el buscador arriba.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {candidates.map((cand, idx) => {
                    const isSelected = previewUrl === cand.url;
                    const isCurrent = currentUrl === cand.url;
                    return (
                      <div
                        key={`caja-cand-${idx}-${cand.url}`}
                        onClick={() => setPreviewUrl(cand.url)}
                        className={`rounded-xl p-2 cursor-pointer transition-all flex flex-col items-center text-center relative group select-none border-2 ${
                          isSelected
                            ? 'border-indigo-600 bg-indigo-50/70 ring-2 ring-indigo-400/40 shadow-md'
                            : 'border-slate-200 bg-white hover:border-indigo-300 hover:shadow-xs'
                        }`}
                      >
                        {/* Badges */}
                        <div className="absolute top-2 left-2 z-10 flex flex-col gap-0.5 items-start">
                          {isCurrent && (
                            <span className="bg-emerald-600 text-white text-[8px] font-black px-1.5 py-0.5 rounded shadow-xs">
                              ACTUAL
                            </span>
                          )}
                          {cand.isAi && (
                            <span className="bg-purple-600 text-white text-[8px] font-black px-1.5 py-0.5 rounded shadow-xs">
                              IA FOTO
                            </span>
                          )}
                        </div>

                        {/* Image Box */}
                        <div className="w-full h-28 rounded-lg bg-slate-50 border border-slate-100 flex items-center justify-center overflow-hidden mb-1.5 relative">
                          <img
                            src={formatImageUrl(cand.url)}
                            alt={cand.title || 'Propuesta'}
                            className="max-h-full max-w-full object-contain p-1 group-hover:scale-105 transition-all duration-200"
                            onError={(e) => {
                              (e.currentTarget.parentElement as HTMLElement).style.display = 'none';
                            }}
                          />
                        </div>

                        {/* Title & Source */}
                        <span className="text-[9.5px] font-bold text-slate-800 truncate w-full block" title={cand.title}>
                          {cand.title || 'Foto de producto'}
                        </span>
                        <span className="text-[8px] font-mono text-slate-400 uppercase truncate block w-full mt-0.5">
                          {cand.source || 'Web Comercial'}
                        </span>

                        {/* Quick Select Button */}
                        <button
                          type="button"
                          disabled={isSavingCandidate}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSelectProposalImage(cand.url);
                          }}
                          className={`mt-1.5 w-full text-[9px] font-bold py-1 px-1.5 rounded-md transition-all flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50 ${
                            isCurrent
                              ? 'bg-emerald-100 text-emerald-800'
                              : isSelected
                              ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-2xs'
                              : 'bg-slate-100 group-hover:bg-indigo-600 group-hover:text-white text-slate-600'
                          }`}
                        >
                          {isCurrent ? (
                            <span>✔ Asignada</span>
                          ) : isSelected ? (
                            <span>✔ Aplicar esta</span>
                          ) : (
                            <span>Ver / Elegir</span>
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="bg-slate-50 px-5 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
          <span className="text-[11px] text-slate-500 font-medium">
            💡 Puedes buscar con cualquier nombre o descripción y previsualizar todas las propuestas antes de aplicar.
          </span>
          <button
            type="button"
            onClick={onClose}
            className="bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs px-5 py-2 rounded-xl transition-all cursor-pointer shadow-xs"
          >
            Cerrar Visor
          </button>
        </div>
      </div>
    </div>
  );
}

