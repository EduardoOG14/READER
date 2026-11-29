import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { challengeManager, ChallengeRequiredError } from './challengeManager';

export interface HttpFetchOptions {
  headers?: Record<string, string>;
  timeoutMs?: number;
  params?: Record<string, string>;
  promptOnChallenge?: boolean;
  siteName?: string;
}

const DEFAULT_USER_AGENT = 'READER-MangaApp/1.5.0 (https://github.com/EduardoOG14/READER)';

function buildHeaders(url: string, base: Record<string, string>, extra?: Record<string, string>): Record<string, string> {
  const session = challengeManager.getDomainSession(url);
  const headers: Record<string, string> = {
    'User-Agent': session?.userAgent || DEFAULT_USER_AGENT,
    ...base,
    ...(extra || {}),
  };
  if (session?.cookies && !headers['Cookie']) {
    headers['Cookie'] = session.cookies;
  }
  return headers;
}

async function handleChallengeAndRetry<T>(
  err: unknown,
  options: HttpFetchOptions,
  retryFn: () => Promise<T>
): Promise<T> {
  if (err instanceof ChallengeRequiredError && options.promptOnChallenge) {
    const solved = await challengeManager.requestUserChallenge(err.url, options.siteName || err.siteName);
    if (solved) {
      return retryFn();
    }
  }
  throw err;
}

/**
 * Universal JSON Fetcher that works seamlessly across Web and native Android.
 * Bypasses CORS and integrates domain session cookies + challenge detection.
 */
export async function httpGetJson<T = any>(url: string, options: HttpFetchOptions = {}): Promise<T> {
  const exec = async (): Promise<T> => {
    const headers = buildHeaders(url, { Accept: 'application/json' }, options.headers);

    if (Capacitor.isNativePlatform()) {
      const res = await CapacitorHttp.get({
        url,
        headers,
        params: options.params,
        connectTimeout: options.timeoutMs || 15000,
        readTimeout: options.timeoutMs || 25000,
      });

      const bodyStr = typeof res.data === 'string' ? res.data : '';
      if (challengeManager.isChallengeResponse(bodyStr, res.status)) {
        throw new ChallengeRequiredError(url, options.siteName);
      }

      if (res.status >= 400) {
        throw new Error(`Error del servidor (${res.status}) al conectar con ${new URL(url).hostname}`);
      }

      if (typeof res.data === 'string') {
        const trimmed = res.data.trim();
        if (trimmed.startsWith('<') || trimmed.toLowerCase().startsWith('<!doctype')) {
          throw new ChallengeRequiredError(url, options.siteName);
        }
        try {
          return JSON.parse(res.data) as T;
        } catch {
          throw new Error(`El servidor respondió con contenido no reconocido (${res.status}): ${res.data.slice(0, 80)}`);
        }
      }
      return res.data as T;
    }

    // Web fallback
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs || 15000);
    try {
      const targetUrl = options.params
        ? `${url}${url.includes('?') ? '&' : '?'}${new URLSearchParams(options.params).toString()}`
        : url;
      const res = await fetch(targetUrl, { headers, signal: controller.signal });
      const text = await res.text();
      if (challengeManager.isChallengeResponse(text, res.status)) {
        throw new ChallengeRequiredError(url, options.siteName);
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${res.statusText}`);
      }
      const trimmed = text.trim();
      if (trimmed.startsWith('<') || trimmed.toLowerCase().startsWith('<!doctype')) {
        throw new ChallengeRequiredError(url, options.siteName);
      }
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new Error(`El servidor respondió con formato no reconocido: ${text.slice(0, 80)}`);
      }
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    return await exec();
  } catch (err) {
    return handleChallengeAndRetry(err, options, exec);
  }
}

/**
 * Universal Blob/Binary Fetcher for covers, manga pages, and files.
 */
export async function httpGetBlob(url: string, options: HttpFetchOptions = {}): Promise<Blob> {
  const exec = async (): Promise<Blob> => {
    const headers = buildHeaders(url, {}, options.headers);

    if (Capacitor.isNativePlatform()) {
      const res = await CapacitorHttp.get({
        url,
        headers,
        responseType: 'blob',
        connectTimeout: options.timeoutMs || 15000,
        readTimeout: options.timeoutMs || 30000,
      });

      if (res.status === 403 || res.status === 503) {
        throw new ChallengeRequiredError(url, options.siteName);
      }
      if (res.status >= 400) {
        throw new Error(`Error ${res.status} al descargar archivo.`);
      }

      const mime =
        res.headers['Content-Type'] ||
        res.headers['content-type'] ||
        (url.endsWith('.png') ? 'image/png' : url.endsWith('.webp') ? 'image/webp' : 'image/jpeg');

      if (typeof res.data === 'string') {
        const base64Clean = res.data.replace(/\s+/g, '');
        const binaryString = atob(base64Clean);
        const len = binaryString.length;
        const bytes = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
          bytes[i] = binaryString.charCodeAt(i);
        }
        return new Blob([bytes], { type: mime });
      }

      return new Blob([res.data], { type: mime });
    }

    // Web fallback
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs || 25000);
    try {
      const res = await fetch(url, { headers, signal: controller.signal });
      if (res.status === 403 || res.status === 503) {
        throw new ChallengeRequiredError(url, options.siteName);
      }
      if (!res.ok) throw new Error(`HTTP ${res.status} al descargar archivo.`);
      return await res.blob();
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    return await exec();
  } catch (err) {
    return handleChallengeAndRetry(err, options, exec);
  }
}

/**
 * Universal Text / HTML Fetcher with challenge detection & optional user verification retry.
 */
export async function httpGetText(url: string, options: HttpFetchOptions = {}): Promise<string> {
  const exec = async (): Promise<string> => {
    const headers = buildHeaders(
      url,
      { Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' },
      options.headers
    );

    if (Capacitor.isNativePlatform()) {
      const res = await CapacitorHttp.get({
        url,
        headers,
        params: options.params,
        responseType: 'text',
        connectTimeout: options.timeoutMs || 15000,
        readTimeout: options.timeoutMs || 30000,
      });

      const body = typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
      if (challengeManager.isChallengeResponse(body, res.status)) {
        throw new ChallengeRequiredError(url, options.siteName);
      }
      if (res.status >= 400) {
        throw new Error(`Error ${res.status} al descargar contenido.`);
      }
      return body;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs || 25000);
    try {
      const res = await fetch(url, { headers, signal: controller.signal });
      const text = await res.text();
      if (challengeManager.isChallengeResponse(text, res.status)) {
        throw new ChallengeRequiredError(url, options.siteName);
      }
      if (!res.ok) throw new Error(`HTTP ${res.status} al descargar contenido.`);
      return text;
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    return await exec();
  } catch (err) {
    return handleChallengeAndRetry(err, options, exec);
  }
}

/**
 * Universal Form POST Fetcher (used by WordPress Madara / AJAX chapter endpoints).
 */
export async function httpPostForm(
  url: string,
  formData: Record<string, string>,
  options: HttpFetchOptions = {}
): Promise<string> {
  const exec = async (): Promise<string> => {
    const encoded = new URLSearchParams(formData).toString();
    const headers = buildHeaders(
      url,
      {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
      },
      options.headers
    );

    if (Capacitor.isNativePlatform()) {
      const res = await CapacitorHttp.post({
        url,
        headers,
        data: encoded,
        responseType: 'text',
        connectTimeout: options.timeoutMs || 15000,
        readTimeout: options.timeoutMs || 25000,
      });

      const body = typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
      if (challengeManager.isChallengeResponse(body, res.status)) {
        throw new ChallengeRequiredError(url, options.siteName);
      }
      if (res.status >= 400) {
        throw new Error(`Error ${res.status} en petición POST.`);
      }
      return body;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs || 25000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: encoded,
        signal: controller.signal,
      });
      const text = await res.text();
      if (challengeManager.isChallengeResponse(text, res.status)) {
        throw new ChallengeRequiredError(url, options.siteName);
      }
      if (!res.ok) throw new Error(`HTTP ${res.status} en petición POST.`);
      return text;
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    return await exec();
  } catch (err) {
    return handleChallengeAndRetry(err, options, exec);
  }
}
