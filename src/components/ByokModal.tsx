import React, { useEffect, useRef, useState } from 'react';
import { Cpu, Github, KeyRound, Search, ShieldAlert, X } from 'lucide-react';
import type { ByokKeys } from '../shared/types';

interface ByokModalProps {
  open: boolean;
  reason: string | null;
  providerHighlight: 'nvidia' | 'tavily' | 'github' | null;
  keys: ByokKeys;
  onSave: (next: ByokKeys) => void;
  onClose: () => void;
}

export function ByokModal({ open, reason, providerHighlight, keys, onSave, onClose }: ByokModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [form, setForm] = useState<ByokKeys>(keys);

  useEffect(() => {
    setForm(keys);
  }, [keys, open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(form);
    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      aria-labelledby="byok-title"
      className="m-auto w-[92vw] max-w-xl rounded-3xl p-0 bg-transparent text-[var(--text-ink)] backdrop:bg-black/60 backdrop:backdrop-blur-sm"
    >
      <form onSubmit={handleSubmit} className="pixar-card rounded-3xl p-6 sm:p-7 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 id="byok-title" className="font-display text-xl font-bold flex items-center gap-2">
              <KeyRound className="w-5 h-5 text-[var(--accent-gold)]" />
              Bring Your Own Keys (NVIDIA NIM · Tavily · GitHub)
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Whiteboard lectures, Project Roadmaps, and free Crawl4AI-style Markdown web reading (Jina Reader + Adaptive DOM + Wikimedia/DuckDuckGo) all run built-in with zero keys or crawler URLs needed. Optionally add custom keys below.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close API Keys dialog"
            className="p-2 rounded-xl hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-ink)]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {reason && (
          <div
            role="alert"
            className="rounded-2xl px-4 py-3 text-xs flex items-start gap-2.5"
            style={{
              backgroundColor: 'var(--alert-amber-bg)',
              border: '1px solid var(--alert-amber-border)',
              color: 'var(--alert-amber-text)',
            }}
          >
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--alert-amber-title)' }} />
            <span>{reason}</span>
          </div>
        )}

        <div className="space-y-4">
          <div
            className={`rounded-2xl p-4 space-y-2 border ${
              providerHighlight === 'nvidia' ? 'border-[var(--accent-gold)] bg-[var(--bg-elevated)]' : 'border-[var(--border-subtle)] bg-[var(--bg-input)]'
            }`}
          >
            <label htmlFor="nvidia-api-key" className="text-xs font-bold flex items-center gap-1.5">
              <Cpu className="w-4 h-4 text-[var(--accent-cobalt)]" />
              NVIDIA NIM API Key (nvapi-...)
            </label>
            <input
              id="nvidia-api-key"
              type="password"
              value={form.nvidiaApiKey}
              onChange={(e) => setForm({ ...form, nvidiaApiKey: e.target.value })}
              placeholder="nvapi-..."
              className="w-full px-3.5 py-2.5 rounded-xl space-input text-xs font-mono-tabular"
            />
            <label htmlFor="nvidia-base-url" className="block text-[11px] text-[var(--text-muted)]">
              Base Endpoint URL (custom endpoints require administrator approval)
            </label>
            <input
              id="nvidia-base-url"
              type="url"
              value={form.nvidiaBaseUrl}
              onChange={(e) => setForm({ ...form, nvidiaBaseUrl: e.target.value })}
              placeholder="https://integrate.api.nvidia.com/v1"
              className="w-full px-3.5 py-2 rounded-xl space-input text-xs font-mono-tabular"
            />
          </div>

          <div
            className={`rounded-2xl p-4 space-y-2 border ${
              providerHighlight === 'tavily' ? 'border-[var(--accent-gold)] bg-[var(--bg-elevated)]' : 'border-[var(--border-subtle)] bg-[var(--bg-input)]'
            }`}
          >
            <label htmlFor="tavily-api-key" className="text-xs font-bold flex items-center gap-1.5">
              <Search className="w-4 h-4 text-[var(--accent-emerald)]" />
              Optional: Tavily Search Key (Scraping &amp; Study Discovery Run Free Built-In)
            </label>
            <input
              id="tavily-api-key"
              type="password"
              value={form.tavilyApiKey}
              onChange={(e) => setForm({ ...form, tavilyApiKey: e.target.value })}
              placeholder="Optional tvly-... (leave blank for built-in keyless web discovery)"
              className="w-full px-3.5 py-2.5 rounded-xl space-input text-xs font-mono-tabular"
            />
          </div>

          <div
            className={`rounded-2xl p-4 space-y-2 border ${
              providerHighlight === 'github' ? 'border-[var(--accent-gold)] bg-[var(--bg-elevated)]' : 'border-[var(--border-subtle)] bg-[var(--bg-input)]'
            }`}
          >
            <label htmlFor="github-token" className="text-xs font-bold flex items-center gap-1.5">
              <Github className="w-4 h-4 text-[var(--text-ink)]" />
              GitHub Token (Session-Only, Never Written to localStorage)
            </label>
            <input
              id="github-token"
              type="password"
              value={form.githubToken}
              onChange={(e) => setForm({ ...form, githubToken: e.target.value })}
              placeholder="ghp_... or github_pat_..."
              className="w-full px-3.5 py-2.5 rounded-xl space-input text-xs font-mono-tabular"
            />
          </div>

          <label className="flex items-center gap-2.5 text-xs text-[var(--text-muted)] cursor-pointer">
            <input
              type="checkbox"
              checked={form.rememberInBrowser}
              onChange={(e) => setForm({ ...form, rememberInBrowser: e.target.checked })}
              className="rounded accent-[var(--accent-gold)]"
            />
            Remember NVIDIA &amp; Tavily keys in browser localStorage (GitHub token stays session-only)
          </label>
        </div>

        <div className="flex items-center justify-end gap-3 pt-2 border-t border-[var(--border-subtle)]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-[var(--text-muted)] hover:bg-[var(--bg-elevated)]"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="px-5 py-2.5 rounded-xl bg-[var(--accent-gold)] text-[#070B14] text-xs font-bold hover:brightness-105"
          >
            Save Keys
          </button>
        </div>
      </form>
    </dialog>
  );
}
