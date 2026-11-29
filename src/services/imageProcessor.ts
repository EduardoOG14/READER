import type { ImageOptimizationMode } from '../types';

const AD_OR_CREDIT_URL_PATTERNS = [
  /(?:^|[/_.-])credits?(?:[/_.-]|$)/i,
  /(?:^|[/_.-])creditos?(?:[/_.-]|$)/i,
  /(?:^|[/_.-])promo(?:tion|cional)?(?:[/_.-]|$)/i,
  /(?:^|[/_.-])recruit(?:ment|ing)?(?:[/_.-]|$)/i,
  /(?:^|[/_.-])reclutamiento(?:[/_.-]|$)/i,
  /(?:^|[/_.-])discord(?:[_.-]?banner|[_.-]?invite)?(?:[/_.-]|$)/i,
  /(?:^|[/_.-])patreon(?:[/_.-]|$)/i,
  /(?:^|[/_.-])ko-?fi(?:[/_.-]|$)/i,
  /(?:^|[/_.-])paypal(?:[/_.-]|$)/i,
  /(?:^|[/_.-])donaci[oó]n(?:es)?(?:[/_.-]|$)/i,
  /(?:^|[/_.-])donations?(?:[/_.-]|$)/i,
  /(?:^|[/_.-])sponsors?(?:[/_.-]|$)/i,
  /(?:^|[/_.-])ads?[_-]?banner(?:[/_.-]|$)/i,
  /(?:^|[/_.-])advert(?:isement)?(?:[/_.-]|$)/i,
  /(?:^|[/_.-])scan[_-]?(?:info|logo|card|page)(?:[/_.-]|$)/i,
  /(?:^|[/_.-])staff[_-]?(?:info|page|list)(?:[/_.-]|$)/i,
  /(?:^|[/_.-])end[_-]?page(?:[/_.-]|$)/i,
  /(?:^|[/_.-])join[_-]?us(?:[/_.-]|$)/i,
  /(?:^|[/_.-])unete(?:[/_.-]|$)/i,
  /(?:^|[/_.-])avisos?(?:[/_.-]|$)/i,
];

export interface ProcessedPageResult {
  skip: boolean;
  reason?: string;
  blob?: Blob;
  ext: string;
  savedBytes: number;
}

function getExtFromUrlOrMime(url: string, mime?: string): string {
  const cleanUrl = url.split('?')[0].split('#')[0].toLowerCase();
  const urlMatch = cleanUrl.match(/\.(jpg|jpeg|png|webp|avif|gif|bmp)$/i);
  if (urlMatch) {
    return urlMatch[1] === 'jpeg' ? 'jpg' : urlMatch[1];
  }
  if (mime) {
    if (mime.includes('webp')) return 'webp';
    if (mime.includes('png')) return 'png';
    if (mime.includes('avif')) return 'avif';
    if (mime.includes('gif')) return 'gif';
  }
  return 'jpg';
}

async function decodeImageDimensions(blob: Blob): Promise<{ bitmap?: ImageBitmap; width: number; height: number } | null> {
  try {
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(blob);
      return { bitmap, width: bitmap.width, height: bitmap.height };
    }
  } catch {}

  // Fallback via HTMLImageElement
  return new Promise(resolve => {
    const objUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;
      URL.revokeObjectURL(objUrl);
      resolve(width > 0 && height > 0 ? { width, height } : null);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      resolve(null);
    };
    img.src = objUrl;
  });
}

/**
 * Detects scanlation credit cards, recruitment banners, Discord/Patreon promos,
 * and broken tracking pixels so the downloaded CBZ stays clean.
 */
export function isAdOrCreditUrl(url: string): boolean {
  if (!url) return false;
  return AD_OR_CREDIT_URL_PATTERNS.some(pattern => pattern.test(url));
}

export async function isLikelyAdOrCreditPage(
  url: string,
  blob: Blob,
  pageIndex: number,
  totalPages: number,
  preDecoded?: { width: number; height: number } | null
): Promise<{ isAd: boolean; reason?: string }> {
  if (isAdOrCreditUrl(url)) {
    return { isAd: true, reason: 'URL de créditos/anuncio' };
  }

  // Corrupt or 1x1 tracking pixel
  if (blob.size < 2500) {
    return { isAd: true, reason: 'Archivo demasiado pequeño / pixel de seguimiento' };
  }

  const dims = preDecoded ?? (await decodeImageDimensions(blob));
  if (!dims || dims.width <= 0 || dims.height <= 0) {
    return { isAd: false };
  }

  const { width, height } = dims;
  const aspectRatio = width / height;

  // Horizontal ad banner (never a real manga page or spread)
  if (aspectRatio > 3.2 && height < 420) {
    return { isAd: true, reason: `Banner horizontal (${width}x${height})` };
  }

  // Edge pages (first page or last 2 pages in a multi-page chapter)
  const isEdgePage = totalPages >= 5 && (pageIndex === 0 || pageIndex >= totalPages - 2);
  if (isEdgePage) {
    if (width < 260 && height < 260) {
      return { isAd: true, reason: `Icono o insignia de grupo (${width}x${height})` };
    }
    if (aspectRatio > 2.35 && height < 580) {
      return { isAd: true, reason: `Tarjeta promocional de borde (${width}x${height})` };
    }
  }

  return { isAd: false };
}

async function encodeCanvasToJpeg(
  bitmap: ImageBitmap,
  targetW: number,
  targetH: number,
  quality: number
): Promise<Blob | null> {
  try {
    if (typeof OffscreenCanvas !== 'undefined') {
      const offscreen = new OffscreenCanvas(targetW, targetH);
      const ctx = offscreen.getContext('2d');
      if (ctx) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(bitmap, 0, 0, targetW, targetH);
        return await offscreen.convertToBlob({ type: 'image/jpeg', quality });
      }
    }
  } catch {}

  try {
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, targetW, targetH);

    return await new Promise<Blob | null>(resolve => {
      canvas.toBlob(b => resolve(b), 'image/jpeg', quality);
    });
  } catch {
    return null;
  }
}

/**
 * On-device image conversion & optimization:
 * - Converts AVIF / WebP / bloated PNG to standard optimized JPEG
 * - Optionally scales down oversized raw scans (>1440px or >2000px width)
 * - Guarantees result is never larger than original (unless converting AVIF for compatibility)
 */
export async function optimizeMangaImage(
  blob: Blob,
  originalExt: string,
  mode: ImageOptimizationMode = 'balanced',
  preDecodedBitmap?: ImageBitmap
): Promise<{ blob: Blob; ext: string; savedBytes: number }> {
  const normExt = originalExt.toLowerCase();

  // Animated GIFs should remain untouched
  if (normExt === 'gif' || blob.type === 'image/gif') {
    return { blob, ext: 'gif', savedBytes: 0 };
  }

  const mustConvertForCompat = normExt === 'avif' || blob.type === 'image/avif' || normExt === 'bmp';

  if (mode === 'original' && !mustConvertForCompat) {
    return { blob, ext: normExt, savedBytes: 0 };
  }

  let bitmap = preDecodedBitmap;
  let shouldCloseBitmap = false;

  if (!bitmap) {
    try {
      if (typeof createImageBitmap === 'function') {
        bitmap = await createImageBitmap(blob);
        shouldCloseBitmap = true;
      }
    } catch {
      return { blob, ext: normExt, savedBytes: 0 };
    }
  }

  if (!bitmap) {
    return { blob, ext: normExt, savedBytes: 0 };
  }

  try {
    const maxWidth = mode === 'high_quality' || mode === 'original' ? 2000 : 1440;
    const quality = mode === 'high_quality' || mode === 'original' ? 0.92 : 0.85;

    const scale = bitmap.width > maxWidth ? maxWidth / bitmap.width : 1;
    const targetW = Math.max(1, Math.round(bitmap.width * scale));
    const targetH = Math.max(1, Math.round(bitmap.height * scale));

    // Skip re-encoding if already a reasonably sized JPEG
    if (!mustConvertForCompat && scale === 1 && (normExt === 'jpg' || normExt === 'jpeg') && blob.size < 350 * 1024) {
      return { blob, ext: 'jpg', savedBytes: 0 };
    }

    const encoded = await encodeCanvasToJpeg(bitmap, targetW, targetH, quality);
    if (!encoded) {
      return { blob, ext: normExt, savedBytes: 0 };
    }

    if (mustConvertForCompat || encoded.size < blob.size * 0.96) {
      return {
        blob: encoded,
        ext: 'jpg',
        savedBytes: Math.max(0, blob.size - encoded.size),
      };
    }

    return { blob, ext: normExt, savedBytes: 0 };
  } finally {
    if (shouldCloseBitmap) {
      try {
        bitmap.close();
      } catch {}
    }
  }
}

/**
 * Full pipeline for a downloaded manga page:
 * 1) Filters ads/credits (if enabled)
 * 2) Converts/optimizes image on-device (if enabled)
 */
export async function processMangaPage(
  url: string,
  blob: Blob,
  pageIndex: number,
  totalPages: number,
  options: {
    filterAds: boolean;
    optimization: ImageOptimizationMode;
  }
): Promise<ProcessedPageResult> {
  const originalExt = getExtFromUrlOrMime(url, blob.type);

  if (options.filterAds && isAdOrCreditUrl(url)) {
    return { skip: true, reason: 'URL de créditos/anuncio', ext: originalExt, savedBytes: 0 };
  }

  let decoded: { bitmap?: ImageBitmap; width: number; height: number } | null = null;
  try {
    decoded = await decodeImageDimensions(blob);

    if (options.filterAds) {
      const adCheck = await isLikelyAdOrCreditPage(url, blob, pageIndex, totalPages, decoded);
      if (adCheck.isAd) {
        return { skip: true, reason: adCheck.reason, ext: originalExt, savedBytes: 0 };
      }
    }

    const optimized = await optimizeMangaImage(
      blob,
      originalExt,
      options.optimization,
      decoded?.bitmap
    );

    return {
      skip: false,
      blob: optimized.blob,
      ext: optimized.ext,
      savedBytes: optimized.savedBytes,
    };
  } finally {
    if (decoded?.bitmap) {
      try {
        decoded.bitmap.close();
      } catch {}
    }
  }
}
