import React, { useRef, useState } from 'react';
import { Download, Eraser, Highlighter, PenTool, StickyNote, Trash2, Undo2 } from 'lucide-react';
import type { BoardAnnotation } from '../shared/types';
import { BOARD_HEIGHT, BOARD_WIDTH } from '../utils/whiteboardMath';

interface UserScratchpadProps {
  title: string;
  annotations: BoardAnnotation[];
  onChangeAnnotations: (next: BoardAnnotation[]) => void;
}

type ScratchTool = 'pen' | 'highlighter' | 'sticky';

const INK_COLORS = [
  { hex: '#1B253A', label: 'Ink Navy' },
  { hex: '#2563EB', label: 'Cobalt Blue' },
  { hex: '#E11D48', label: 'Coral Red' },
  { hex: '#059669', label: 'Emerald Green' },
  { hex: '#D97706', label: 'Amber Gold' },
];

export function UserScratchpad({ title, annotations, onChangeAnnotations }: UserScratchpadProps) {
  const [tool, setTool] = useState<ScratchTool>('pen');
  const [inkColor, setInkColor] = useState<string>('#2563EB');
  const [drawingStroke, setDrawingStroke] = useState<BoardAnnotation | null>(null);
  const [pendingSticky, setPendingSticky] = useState<{ x: number; y: number } | null>(null);
  const [stickyDraft, setStickyDraft] = useState('');
  const svgRef = useRef<SVGSVGElement | null>(null);

  const toCoords = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    const x = Math.round(((clientX - rect.left) / rect.width) * BOARD_WIDTH);
    const y = Math.round(((clientY - rect.top) / rect.height) * BOARD_HEIGHT);
    return {
      x: Math.max(0, Math.min(BOARD_WIDTH, x)),
      y: Math.max(0, Math.min(BOARD_HEIGHT, y)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const pt = toCoords(e.clientX, e.clientY);
    if (tool === 'sticky') {
      setPendingSticky(pt);
      setStickyDraft('');
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrawingStroke({
      id: `pad_${Date.now()}`,
      kind: tool === 'highlighter' ? 'highlighter' : 'pen',
      color: tool === 'highlighter' ? '#FFD24C' : inkColor,
      points: [pt],
    });
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!drawingStroke) return;
    const pt = toCoords(e.clientX, e.clientY);
    setDrawingStroke((prev) => (prev ? { ...prev, points: [...(prev.points ?? []), pt] } : null));
  };

  const handlePointerUp = () => {
    if (!drawingStroke) return;
    if ((drawingStroke.points?.length ?? 0) > 1) {
      onChangeAnnotations([...annotations, drawingStroke]);
    }
    setDrawingStroke(null);
  };

  const handleSaveSticky = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingSticky || !stickyDraft.trim()) {
      setPendingSticky(null);
      return;
    }
    const nextSticky: BoardAnnotation = {
      id: `sticky_${Date.now()}`,
      kind: 'sticky',
      color: '#FEF3C7',
      x: pendingSticky.x,
      y: pendingSticky.y,
      text: stickyDraft.trim().slice(0, 120),
    };
    onChangeAnnotations([...annotations, nextSticky]);
    setPendingSticky(null);
    setStickyDraft('');
  };

  const handleExportPng = () => {
    const svg = svgRef.current;
    if (!svg) return;
    const xml = new XMLSerializer().serializeToString(svg);
    const blob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = BOARD_WIDTH;
      canvas.height = BOARD_HEIGHT;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#FFFEF9';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const a = document.createElement('a');
        a.href = canvas.toDataURL('image/png');
        a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-scratchpad.png`;
        a.click();
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  return (
    <div className="space-y-3" data-testid="user-scratchpad-panel">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-bold text-[var(--accent-emerald)] mr-2">My Scratchpad</span>
          <button
            type="button"
            onClick={() => setTool('pen')}
            aria-label="Scratchpad pen tool"
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              tool === 'pen' ? 'bg-[var(--accent-gold)] text-[#070B14]' : 'hover:bg-[var(--bg-surface)] text-[var(--text-ink)]'
            }`}
          >
            <PenTool className="w-3.5 h-3.5" />
            Pen
          </button>
          <button
            type="button"
            onClick={() => setTool('highlighter')}
            aria-label="Scratchpad highlighter tool"
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              tool === 'highlighter' ? 'bg-[var(--accent-gold)] text-[#070B14]' : 'hover:bg-[var(--bg-surface)] text-[var(--text-ink)]'
            }`}
          >
            <Highlighter className="w-3.5 h-3.5" />
            Highlight
          </button>
          <button
            type="button"
            onClick={() => setTool('sticky')}
            aria-label="Scratchpad sticky note tool"
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              tool === 'sticky' ? 'bg-[var(--accent-gold)] text-[#070B14]' : 'hover:bg-[var(--bg-surface)] text-[var(--text-ink)]'
            }`}
          >
            <StickyNote className="w-3.5 h-3.5" />
            Sticky Note
          </button>
          <span className="w-px h-5 bg-[var(--border-subtle)] mx-1" aria-hidden="true" />
          {INK_COLORS.map((c) => (
            <button
              key={c.hex}
              type="button"
              onClick={() => setInkColor(c.hex)}
              aria-label={`Select ${c.label}`}
              className={`w-5 h-5 rounded-full border-2 transition-transform ${
                inkColor === c.hex ? 'scale-115 border-[var(--text-ink)]' : 'border-transparent'
              }`}
              style={{ backgroundColor: c.hex }}
            />
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={annotations.length === 0}
            onClick={() => onChangeAnnotations(annotations.slice(0, -1))}
            aria-label="Undo last scratchpad stroke"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg space-pill-btn text-xs font-semibold disabled:opacity-40"
          >
            <Undo2 className="w-3.5 h-3.5" />
            Undo
          </button>
          <button
            type="button"
            disabled={annotations.length === 0}
            onClick={() => onChangeAnnotations([])}
            aria-label="Clear my scratchpad"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg space-pill-btn text-xs font-semibold disabled:opacity-40 text-[var(--accent-coral)]"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear
          </button>
          <button
            type="button"
            onClick={handleExportPng}
            aria-label="Export scratchpad PNG"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg space-pill-btn text-xs font-semibold"
          >
            <Download className="w-3.5 h-3.5" />
            PNG
          </button>
        </div>
      </div>

      {pendingSticky && (
        <form
          onSubmit={handleSaveSticky}
          className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--accent-gold)]"
        >
          <input
            type="text"
            autoFocus
            value={stickyDraft}
            onChange={(e) => setStickyDraft(e.target.value)}
            placeholder="Write a note to pin on your scratchpad..."
            className="flex-1 px-3 py-1.5 rounded-lg space-input text-xs"
          />
          <button type="submit" className="px-3 py-1.5 rounded-lg bg-[var(--accent-gold)] text-[#070B14] text-xs font-bold">
            Pin Note
          </button>
          <button type="button" onClick={() => setPendingSticky(null)} className="px-2 py-1.5 text-xs text-[var(--text-muted)]">
            Cancel
          </button>
        </form>
      )}

      <div className="relative notebook-paper aspect-[5/3] w-full rounded-2xl overflow-hidden border border-[var(--border-subtle)] select-none">
        {annotations.length === 0 && !drawingStroke && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <p className="text-sm font-medium text-slate-400 flex items-center gap-2">
              <Eraser className="w-4 h-4" />
              Your personal workspace — sketch equations or pin notes here without touching the AI board.
            </p>
          </div>
        )}
        <svg
          ref={svgRef}
          data-testid="user-scratchpad-svg"
          viewBox={`0 0 ${BOARD_WIDTH} ${BOARD_HEIGHT}`}
          className="w-full h-full cursor-crosshair touch-none"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
        >
          {annotations.map((ann) => renderScratchpadAnnotation(ann))}
          {drawingStroke && renderScratchpadAnnotation(drawingStroke)}
        </svg>
      </div>
    </div>
  );
}

function renderScratchpadAnnotation(ann: BoardAnnotation) {
  if (ann.kind === 'sticky' && ann.x !== undefined && ann.y !== undefined) {
    return (
      <g key={ann.id}>
        <rect x={ann.x} y={ann.y} width={220} height={84} rx={12} fill="#FEF3C7" stroke="#F59E0B" strokeWidth={2} />
        <text x={ann.x + 14} y={ann.y + 32} fill="#78350F" fontSize={16} fontWeight={700}>
          {(ann.text ?? '').slice(0, 26)}
        </text>
        {(ann.text ?? '').length > 26 && (
          <text x={ann.x + 14} y={ann.y + 56} fill="#78350F" fontSize={15}>
            {(ann.text ?? '').slice(26, 54)}
          </text>
        )}
      </g>
    );
  }

  const pts = ann.points ?? [];
  if (pts.length < 2) return null;
  const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
  return (
    <path
      key={ann.id}
      d={d}
      fill="none"
      stroke={ann.color}
      strokeWidth={ann.kind === 'highlighter' ? 22 : 4}
      strokeLinecap="round"
      strokeLinejoin="round"
      opacity={ann.kind === 'highlighter' ? 0.45 : 0.94}
    />
  );
}
