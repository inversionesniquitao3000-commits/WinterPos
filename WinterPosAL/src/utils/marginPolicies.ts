import type { CategoryMarginPolicy, MarginExceptionRule } from '../types';

export interface MarginRangeSpec {
  min: number;
  sug: number;
  max: number;
}

export interface ResolvedMarginSuggestion {
  source: 'exception' | 'category' | 'general_fallback';
  sourceLabel: string;
  matchedKeyword?: string;
  detalle: MarginRangeSpec;
  mayor: MarginRangeSpec;
  bulto: MarginRangeSpec;
  criterio: string;
}

export type MarginHealthStatus = 'low' | 'ok' | 'high' | 'none';

export function normalizeMarginKey(val?: string | null): string {
  return String(val || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

export function resolveSuggestedMargin(
  category: string,
  description: string,
  policies: CategoryMarginPolicy[],
  exceptions: MarginExceptionRule[]
): ResolvedMarginSuggestion | null {
  const normCat = normalizeMarginKey(category);
  const normDesc = normalizeMarginKey(description);

  // 1. Evaluar primero Excepciones activas por marca / palabra clave
  if (normDesc && Array.isArray(exceptions) && exceptions.length > 0) {
    for (const exc of exceptions) {
      if (exc.activo === false) continue;

      // Validar categorías aplicables si fueron especificadas
      const rawCats = String(exc.categorias_aplicables || '').trim();
      if (rawCats) {
        const allowedCats = rawCats
          .split(/[,;|]+/)
          .map((c) => normalizeMarginKey(c))
          .filter(Boolean);
        if (allowedCats.length > 0 && normCat && !allowedCats.includes(normCat)) {
          continue;
        }
      }

      const keywords = String(exc.palabras_clave || '')
        .split(/[,;|]+/)
        .map((k) => normalizeMarginKey(k))
        .filter((k) => k.length >= 2);

      const matchedKw = keywords.find((kw) => normDesc.includes(kw));
      if (matchedKw) {
        return {
          source: 'exception',
          sourceLabel: exc.nombre || 'Excepción de Margen',
          matchedKeyword: matchedKw,
          detalle: {
            min: Number(exc.detalle_min || 0),
            sug: Number(exc.detalle_sugerido || 0),
            max: Number(exc.detalle_max || 0)
          },
          mayor: {
            min: Number(exc.mayor_min || 0),
            sug: Number(exc.mayor_sugerido || 0),
            max: Number(exc.mayor_max || 0)
          },
          bulto: {
            min: Number(exc.bulto_min || 0),
            sug: Number(exc.bulto_sugerido || 0),
            max: Number(exc.bulto_max || 0)
          },
          criterio: exc.criterio_observaciones || ''
        };
      }
    }
  }

  // 2. Evaluar Política de la Categoría exacta
  if (Array.isArray(policies) && policies.length > 0) {
    const activePolicies = policies.filter((p) => p.activo !== false);
    const exact = normCat
      ? activePolicies.find((p) => normalizeMarginKey(p.categoria) === normCat)
      : undefined;

    if (exact) {
      return {
        source: 'category',
        sourceLabel: exact.categoria,
        detalle: {
          min: Number(exact.detalle_min || 0),
          sug: Number(exact.detalle_sugerido || 0),
          max: Number(exact.detalle_max || 0)
        },
        mayor: {
          min: Number(exact.mayor_min || 0),
          sug: Number(exact.mayor_sugerido || 0),
          max: Number(exact.mayor_max || 0)
        },
        bulto: {
          min: Number(exact.bulto_min || 0),
          sug: Number(exact.bulto_sugerido || 0),
          max: Number(exact.bulto_max || 0)
        },
        criterio: exact.criterio_observaciones || ''
      };
    }

    // 3. Fallback a categoría 'GENERAL' si está configurada
    const general = activePolicies.find((p) => normalizeMarginKey(p.categoria) === 'GENERAL');
    if (general) {
      return {
        source: 'general_fallback',
        sourceLabel: `${general.categoria} (Base)`,
        detalle: {
          min: Number(general.detalle_min || 0),
          sug: Number(general.detalle_sugerido || 0),
          max: Number(general.detalle_max || 0)
        },
        mayor: {
          min: Number(general.mayor_min || 0),
          sug: Number(general.mayor_sugerido || 0),
          max: Number(general.mayor_max || 0)
        },
        bulto: {
          min: Number(general.bulto_min || 0),
          sug: Number(general.bulto_sugerido || 0),
          max: Number(general.bulto_max || 0)
        },
        criterio: general.criterio_observaciones || ''
      };
    }
  }

  return null;
}

export function evaluateMarginHealth(currentPct: number, range?: MarginRangeSpec | null): MarginHealthStatus {
  if (!range || isNaN(currentPct) || currentPct <= 0) return 'none';
  if (currentPct < range.min - 0.05) return 'low';
  if (currentPct > range.max + 0.05) return 'high';
  return 'ok';
}

/**
 * Calcula el margen real sobre costo base (descontando IVA cuando el producto es gravado)
 */
export function computeProductRealMarginPct(
  costUsd: number,
  pvpUsd: number,
  exento: boolean,
  taxPct: number = 16
): number {
  if (!costUsd || costUsd <= 0 || !pvpUsd || pvpUsd <= 0) return 0;
  const taxM = !exento && taxPct > 0 ? 1 + taxPct / 100 : 1;
  const basePvp = pvpUsd / taxM;
  return Math.round(((basePvp - costUsd) / costUsd) * 1000) / 10;
}
