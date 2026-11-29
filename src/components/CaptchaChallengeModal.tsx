import React, { useEffect, useState } from 'react';
import { ShieldAlert, ExternalLink, RefreshCw, X, Globe } from 'lucide-react';
import { challengeManager, type ChallengeRequest } from '../services/challengeManager';

export const CaptchaChallengeModal: React.FC = () => {
  const [request, setRequest] = useState<ChallengeRequest | null>(null);

  useEffect(() => {
    return challengeManager.subscribe(req => setRequest(req));
  }, []);

  if (!request) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-black/70 backdrop-blur-xs animate-in fade-in duration-150"
        onClick={() => challengeManager.resolveActiveChallenge(false)}
      />

      <div className="relative w-full max-w-md bg-white dark:bg-[#18191c] border border-rose-200 dark:border-zinc-700 rounded-3xl shadow-2xl p-5 z-10 text-[#4c0519] dark:text-[#f3f4f6] space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-extrabold">
                Verificación requerida
              </h3>
              <p className="text-xs text-slate-600 dark:text-zinc-400">
                {request.siteName} ({request.domain})
              </p>
            </div>
          </div>
          <button
            onClick={() => challengeManager.resolveActiveChallenge(false)}
            className="p-1.5 rounded-full hover:bg-rose-100 dark:hover:bg-zinc-800 text-rose-400 dark:text-zinc-400 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-3.5 rounded-2xl bg-amber-50/70 dark:bg-zinc-900/80 border border-amber-200/70 dark:border-zinc-800 space-y-2 text-xs leading-relaxed text-slate-700 dark:text-zinc-300">
          <p>
            El servidor remoto activó una pantalla de protección anti-bot (Cloudflare / CAPTCHA).
          </p>
          <p className="flex items-center gap-1.5 font-mono text-[11px] text-slate-500 dark:text-zinc-400 truncate">
            <Globe className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{request.url}</span>
          </p>
          <p>
            Abre la página, completa la verificación manualmente y luego pulsa{' '}
            <strong>«Ya verifiqué, reintentar»</strong>.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <a
            href={request.url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 py-2.5 px-3 rounded-xl bg-rose-50 dark:bg-zinc-800 hover:bg-rose-100 dark:hover:bg-zinc-700 text-[#4c0519] dark:text-zinc-100 font-bold text-xs flex items-center justify-center gap-1.5 border border-rose-200 dark:border-zinc-700 transition-colors"
          >
            <ExternalLink className="w-4 h-4" />
            <span>Abrir página</span>
          </a>

          <button
            onClick={() => challengeManager.resolveActiveChallenge(true)}
            className="flex-1 py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm cursor-pointer transition-colors"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Ya verifiqué, reintentar</span>
          </button>
        </div>
      </div>
    </div>
  );
};
