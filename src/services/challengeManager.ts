import { Capacitor, registerPlugin } from '@capacitor/core';

interface WebViewChallengePluginInterface {
  open(options: { url: string; title?: string }): Promise<{
    completed: boolean;
    cookies?: string;
    userAgent?: string;
  }>;
}

const WebViewChallenge = registerPlugin<WebViewChallengePluginInterface>('WebViewChallenge');

export interface DomainSession {
  cookies: string;
  userAgent?: string;
  updatedAt: number;
}

export interface ChallengeRequest {
  id: string;
  url: string;
  domain: string;
  siteName: string;
  resolve: (completed: boolean) => void;
}

const SESSION_STORAGE_KEY = 'reader_domain_sessions_v1';

export class ChallengeRequiredError extends Error {
  public readonly url: string;
  public readonly domain: string;
  public readonly siteName: string;

  constructor(url: string, siteName?: string) {
    let domain = url;
    try {
      domain = new URL(url).hostname;
    } catch {}
    super(`El sitio ${siteName || domain} solicita verificación humana (CAPTCHA / Cloudflare).`);
    this.name = 'ChallengeRequiredError';
    this.url = url;
    this.domain = domain;
    this.siteName = siteName || domain;
  }
}

class ChallengeManagerService {
  private sessions: Record<string, DomainSession> = {};
  private activeRequest: ChallengeRequest | null = null;
  private listeners: Set<(req: ChallengeRequest | null) => void> = new Set();
  private inFlightPromise: Promise<boolean> | null = null;

  constructor() {
    this.loadSessions();
  }

  private loadSessions() {
    try {
      const raw = localStorage.getItem(SESSION_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          this.sessions = parsed;
        }
      }
    } catch {}
  }

  private saveSessions() {
    try {
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(this.sessions));
    } catch {}
  }

  private extractHostname(url: string): string {
    try {
      return new URL(url).hostname.replace(/^www\./, '');
    } catch {
      return url;
    }
  }

  public getDomainSession(url: string): DomainSession | null {
    const host = this.extractHostname(url);
    const session = this.sessions[host];
    if (!session) return null;
    // Expire sessions older than 12 hours
    if (Date.now() - session.updatedAt > 12 * 60 * 60 * 1000) {
      delete this.sessions[host];
      this.saveSessions();
      return null;
    }
    return session;
  }

  public setDomainSession(url: string, cookies: string, userAgent?: string) {
    const host = this.extractHostname(url);
    this.sessions[host] = {
      cookies,
      userAgent,
      updatedAt: Date.now(),
    };
    this.saveSessions();
  }

  public clearDomainSession(url: string) {
    const host = this.extractHostname(url);
    delete this.sessions[host];
    this.saveSessions();
  }

  public isChallengeResponse(body: string, status?: number): boolean {
    if (!body) return status === 403 || status === 503;
    const lower = body.toLowerCase();
    const hasChallengeMarker =
      lower.includes('_cf_chl_opt') ||
      lower.includes('/cdn-cgi/challenge-platform/') ||
      lower.includes('cf-browser-verification') ||
      lower.includes('attention required! | cloudflare') ||
      lower.includes('just a moment...') ||
      lower.includes('enable javascript and cookies to continue') ||
      lower.includes('ddos-guard') ||
      (lower.includes('turnstile') && lower.includes('cloudflare'));

    if (hasChallengeMarker) return true;
    if ((status === 403 || status === 503) && (lower.includes('cloudflare') || lower.includes('captcha') || lower.includes('hcaptcha'))) {
      return true;
    }
    return false;
  }

  public subscribe(listener: (req: ChallengeRequest | null) => void): () => void {
    this.listeners.add(listener);
    listener(this.activeRequest);
    return () => this.listeners.delete(listener);
  }

  private notify() {
    this.listeners.forEach(l => {
      try {
        l(this.activeRequest);
      } catch {}
    });
  }

  public resolveActiveChallenge(completed: boolean) {
    if (this.activeRequest) {
      const req = this.activeRequest;
      this.activeRequest = null;
      this.notify();
      req.resolve(completed);
    }
  }

  /**
   * Opens the visible verification window (native Android WebView Dialog or Web modal)
   * so the user can manually solve any Cloudflare / CAPTCHA gate.
   */
  public async requestUserChallenge(url: string, siteName?: string): Promise<boolean> {
    if (this.inFlightPromise) {
      return this.inFlightPromise;
    }

    const domain = this.extractHostname(url);
    const label = siteName || domain;

    this.inFlightPromise = (async () => {
      if (Capacitor.isNativePlatform()) {
        try {
          const result = await WebViewChallenge.open({
            url,
            title: `Verificación • ${label}`,
          });
          if (result && result.completed) {
            this.setDomainSession(url, result.cookies || '', result.userAgent);
            return true;
          }
          return false;
        } catch (err) {
          console.warn('[ChallengeManager] Native WebView failed, falling back to UI modal:', err);
        }
      }

      // Web fallback or if native plugin is unavailable: show React modal
      return new Promise<boolean>(resolve => {
        this.activeRequest = {
          id: `${domain}_${Date.now()}`,
          url,
          domain,
          siteName: label,
          resolve,
        };
        this.notify();
      });
    })();

    try {
      return await this.inFlightPromise;
    } finally {
      this.inFlightPromise = null;
    }
  }
}

export const challengeManager = new ChallengeManagerService();
