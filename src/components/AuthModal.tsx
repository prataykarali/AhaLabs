import React, { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { CheckCircle2, Copy, KeyRound, LogIn, LogOut, RefreshCw, ShieldCheck, Sparkles, UserCheck, X } from 'lucide-react';

interface AuthModalProps {
  open: boolean;
  user: User | null;
  authBusy: boolean;
  authError: string | null;
  reason?: string | null;
  serverSession: { authenticated: boolean; error?: string };
  mcpToken: string;
  syncedCounts: { boards: number; scratchpads: number; courses: number; roadmaps: number };
  onSignInGoogle: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onRotateMcpToken: () => void;
  onRefreshServerSession: () => Promise<void>;
  onOpenByok?: () => void;
  onClose: () => void;
}

export function AuthModal({
  open,
  user,
  authBusy,
  authError,
  reason,
  serverSession,
  mcpToken,
  syncedCounts,
  onSignInGoogle,
  onSignOut,
  onRotateMcpToken,
  onRefreshServerSession,
  onOpenByok,
  onClose,
}: AuthModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  if (!open) return null;

  const handleCopyToken = async () => {
    try {
      await navigator.clipboard.writeText(mcpToken);
      setCopiedToken(true);
      window.setTimeout(() => setCopiedToken(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      aria-labelledby="auth-modal-title"
      className="m-auto w-[92vw] max-w-lg rounded-3xl p-0 bg-transparent text-[var(--text-ink)] backdrop:bg-black/60 backdrop:backdrop-blur-sm"
    >
      <div className="pixar-card rounded-3xl p-6 sm:p-7 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 id="auth-modal-title" className="font-display text-xl font-bold flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-[var(--accent-gold)]" />
              {user ? 'Signed-in Account' : 'Sign in to Owlet Studio'}
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              {user
                ? 'Syncs your boards, private scratchpads, courses, and roadmaps across devices.'
                : 'Sign in with Google to save and sync your boards, scratchpads, roadmaps, and courses.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Account dialog"
            className="p-2 rounded-xl hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-ink)] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {reason && !user && (
          <div
            role="status"
            className="rounded-2xl px-4 py-3 text-xs leading-relaxed"
            style={{
              backgroundColor: 'var(--alert-amber-bg)',
              border: '1px solid var(--alert-amber-border)',
              color: 'var(--alert-amber-text)',
            }}
          >
            {reason}
          </div>
        )}

        {authError && (
          <div
            role="alert"
            className="rounded-2xl px-4 py-3 text-xs leading-relaxed"
            style={{
              backgroundColor: 'var(--alert-rose-bg)',
              border: '1px solid var(--alert-rose-border)',
              color: 'var(--alert-rose-text)',
            }}
          >
            {authError}
          </div>
        )}

        {user ? (
          <div className="space-y-4">
            <div className="rounded-2xl p-4 bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center gap-3.5">
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName || 'Student avatar'}
                  referrerPolicy="no-referrer"
                  className="w-12 h-12 rounded-full border-2 border-[var(--accent-gold)] object-cover shrink-0"
                />
              ) : (
                <div className="w-12 h-12 rounded-full bg-[var(--accent-gold)] text-[#070B14] font-display font-bold text-lg flex items-center justify-center shrink-0">
                  {(user.displayName || user.email || 'S')[0]?.toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-display font-bold text-base truncate">{user.displayName || 'Verified Student'}</p>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--accent-emerald)]">
                    <UserCheck className="w-3.5 h-3.5" />
                    {user.emailVerified ? 'Verified' : 'Signed In'}
                  </span>
                </div>
                <p className="text-xs text-[var(--text-muted)] truncate">{user.email}</p>
                <p className="text-[11px] font-mono-tabular text-[var(--text-muted)] truncate">UID: {user.uid}</p>
              </div>
            </div>

            <div className="rounded-2xl p-3.5 bg-[var(--bg-input)] border border-[var(--border-subtle)] flex items-center justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <p className="text-xs font-semibold flex items-center gap-1.5">
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 ${
                      serverSession.authenticated ? 'text-[var(--accent-emerald)]' : 'text-[var(--accent-amber)]'
                    }`}
                  />
                  {serverSession.authenticated
                    ? 'Backend Firebase RS256 Session Active'
                    : serverSession.error || 'Checking backend session…'}
                </p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Cloud Sync: {syncedCounts.boards} boards · {syncedCounts.scratchpads} scratchpads · {syncedCounts.courses} courses · {syncedCounts.roadmaps} roadmaps
                </p>
              </div>
              <button
                type="button"
                onClick={() => void onRefreshServerSession()}
                className="px-2.5 py-1.5 rounded-lg space-pill-btn text-[11px] font-semibold shrink-0"
              >
                Re-verify
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="rounded-2xl p-4 bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-2">
              <p className="text-xs font-semibold text-[var(--accent-cobalt)] flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                Cloud Sync &amp; Verified Workspace
              </p>
              <ul className="text-xs text-[var(--text-muted)] space-y-1.5 list-disc pl-4">
                <li>Sync AI Whiteboard lectures and your separate student Scratchpad across devices</li>
                <li>Save guided side projects, Course × Project bundles, and study notes</li>
                <li>Bind VS Code MCP tools to your authenticated UID</li>
              </ul>
            </div>

            <button
              type="button"
              data-testid="google-signin-button"
              onClick={() => void onSignInGoogle()}
              disabled={authBusy}
              className="w-full inline-flex items-center justify-center gap-2.5 px-5 py-3 rounded-2xl bg-[var(--accent-gold)] text-[#070B14] text-sm font-bold hover:brightness-105 transition-all shadow-sm disabled:opacity-50"
            >
              <LogIn className="w-4 h-4" />
              {authBusy ? 'Connecting Google Sign-In…' : 'Continue with Google'}
            </button>
            {onOpenByok && (
              <button
                type="button"
                onClick={onOpenByok}
                className="w-full py-2 text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-ink)] underline underline-offset-4 transition-colors"
              >
                Or use your own API key
              </button>
            )}
          </div>
        )}

        <div className="rounded-2xl p-3.5 bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5 text-[var(--accent-cobalt)]" />
              Session VS Code MCP Token
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyToken()}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--accent-cobalt)] hover:underline"
              >
                <Copy className="w-3 h-3" />
                {copiedToken ? 'Copied' : 'Copy'}
              </button>
              <button
                type="button"
                onClick={onRotateMcpToken}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--text-muted)] hover:text-[var(--text-ink)]"
              >
                <RefreshCw className="w-3 h-3" />
                Rotate
              </button>
            </div>
          </div>
          <p className="text-[11px] font-mono-tabular text-[var(--text-muted)] truncate bg-[var(--bg-input)] px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)]">
            {mcpToken}
          </p>
        </div>

        <div className="flex items-center justify-between gap-3 pt-2 border-t border-[var(--border-subtle)]">
          {user ? (
            <button
              type="button"
              data-testid="signout-button"
              onClick={() => void onSignOut()}
              disabled={authBusy}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl space-pill-btn text-xs font-semibold text-[var(--accent-coral)] hover:brightness-110 transition-all"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign out
            </button>
          ) : (
            <span className="text-[11px] text-[var(--text-muted)]">Guest session stays local until you sign in.</span>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-ink)] transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </dialog>
  );
}
