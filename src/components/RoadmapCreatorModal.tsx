import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, BookOpen, Layers, Paperclip, Rocket, ShieldAlert, X } from 'lucide-react';
import type { ByokKeys, RoadmapPlanMode } from '../shared/types';
import { uploadAndExtractFile } from '../lib/apiClient';

interface RoadmapCreatorModalProps {
  open: boolean;
  byok: ByokKeys;
  onClose: () => void;
  onContinue: (payload: {
    topic: string;
    planMode: RoadmapPlanMode;
    attachmentText?: string;
    attachmentName?: string;
  }) => void;
}

const TOPIC_SUGGESTIONS = [
  'Build an AI Workspace Agent with MCP',
  'Real-Time Weather Dashboard with React',
  'Neural Networks & PyTorch from Scratch',
];

export function RoadmapCreatorModal({ open, byok, onClose, onContinue }: RoadmapCreatorModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [topic, setTopic] = useState('');
  const [planMode, setPlanMode] = useState<RoadmapPlanMode>('course_x_project');
  const [attachmentName, setAttachmentName] = useState<string | undefined>();
  const [attachmentText, setAttachmentText] = useState<string | undefined>();
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setUploadError(null);
    try {
      const extracted = await uploadAndExtractFile(file, byok);
      setAttachmentName(extracted.fileName);
      setAttachmentText(extracted.extractedText);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Upload blocked or unreadable.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!topic.trim() && !attachmentText) return;
    onContinue({
      topic: topic.trim() || `Project from ${attachmentName || 'attached brief'}`,
      planMode,
      attachmentText,
      attachmentName,
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="nw-create-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-xl rounded-2xl border border-[var(--nw-hairline-strong)] bg-[var(--nw-canvas-bg)] text-[var(--nw-editorial-ink)] p-6 sm:p-7 space-y-5 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <span className="inline-flex px-2.5 py-0.5 rounded-md border border-[var(--nw-hairline-strong)] text-[11px] font-medium text-[var(--nw-editorial-muted)]">
              Track Architect
            </span>
            <h2 id="nw-create-title" className="font-display text-2xl font-semibold pt-1">
              Create your own project or roadmap
            </h2>
            <p className="text-xs text-[var(--nw-editorial-muted)]">
              Choose a build format and describe what you want to learn or ship.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Create dialog"
            className="p-2 rounded-lg text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)] hover:bg-[var(--nw-card-matte)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {[
            {
              id: 'single_project' as const,
              title: 'Side Project',
              desc: '1 focused build sprint',
              icon: Rocket,
            },
            {
              id: 'course_x_project' as const,
              title: 'Course × Project',
              desc: 'Study + hands-on builds',
              icon: BookOpen,
            },
            {
              id: 'multi_project' as const,
              title: 'Multi-Project',
              desc: '2–3 progressive apps',
              icon: Layers,
            },
          ].map((item) => {
            const Icon = item.icon;
            const active = planMode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`mode-${item.id}`}
                onClick={() => setPlanMode(item.id)}
                className={`rounded-xl p-3.5 text-left border transition-colors space-y-1 ${
                  active
                    ? 'bg-[var(--nw-card-matte)] border-[var(--nw-editorial-ink)] text-[var(--nw-editorial-ink)]'
                    : 'bg-transparent border-[var(--nw-hairline)] text-[var(--nw-editorial-muted)] hover:border-[var(--nw-hairline-strong)] hover:text-[var(--nw-editorial-ink)]'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <Icon className={`w-3.5 h-3.5 ${active ? 'text-[var(--nw-accent)]' : 'text-[var(--nw-editorial-muted)]'}`} />
                  {item.title}
                </div>
                <p className="text-[11px] leading-snug opacity-85">{item.desc}</p>
              </button>
            );
          })}
        </div>

        <div className="rounded-xl p-3.5 space-y-2.5 nw-matte-box">
          <textarea
            rows={3}
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            data-testid="roadmap-topic-input"
            placeholder="What do you want to learn or build? (e.g. Build a real-time RAG document assistant with React + TypeScript)"
            className="w-full bg-transparent text-sm text-[var(--nw-editorial-ink)] placeholder:text-[var(--nw-editorial-muted)] focus:outline-none resize-none"
          />

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--nw-hairline)]">
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.md"
              onChange={(e) => void handleFileChange(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg nw-outline-btn text-xs font-medium"
            >
              <Paperclip className="w-3.5 h-3.5 text-[var(--nw-accent)]" />
              {uploading ? 'Reading…' : attachmentName ? attachmentName : 'Attach syllabus / file'}
            </button>
          </div>
        </div>

        {uploadError && (
          <div
            className="rounded-lg px-3.5 py-2.5 text-xs flex items-center gap-2 border border-rose-500/40 bg-rose-950/35 text-rose-200"
          >
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>{uploadError}</span>
          </div>
        )}

        <div className="space-y-1.5">
          {TOPIC_SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setTopic(s)}
              className="w-full px-3.5 py-2 rounded-lg nw-outline-btn text-left text-xs font-medium flex items-center justify-between gap-2"
            >
              <span>{s}</span>
              <ArrowUpRight className="w-3.5 h-3.5 text-[var(--nw-editorial-muted)] shrink-0" />
            </button>
          ))}
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-1 border-t border-[var(--nw-hairline)]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-xs font-medium text-[var(--nw-editorial-muted)] hover:text-[var(--nw-editorial-ink)]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!topic.trim() && !attachmentText}
            data-testid="nw-create-continue"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--nw-pill-active-bg)] text-[var(--nw-pill-active-ink)] text-xs font-semibold hover:opacity-90 disabled:opacity-40"
          >
            Continue
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </form>
    </div>
  );
}
