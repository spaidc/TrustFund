import React, { useEffect } from "react";
import { AlertTriangle, CheckCircle2, Info, ShieldAlert, X } from "lucide-react";

export type ConfirmTone = "emerald" | "amber" | "rose" | "indigo";

export interface ConfirmDetailItem {
  label: string;
  value: string;
}

export interface ConfirmDialogConfig {
  title: string;
  description: string;
  details?: ConfirmDetailItem[];
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: ConfirmTone;
  onConfirm: () => void | Promise<void>;
}

interface ConfirmActionModalProps {
  config: ConfirmDialogConfig | null;
  busy?: boolean;
  onClose: () => void;
}

const TONE_STYLES: Record<
  ConfirmTone,
  {
    iconBg: string;
    iconColor: string;
    buttonBg: string;
    Icon: React.FC<{ className?: string }>;
  }
> = {
  emerald: {
    iconBg: "bg-emerald-50 border-emerald-200",
    iconColor: "text-emerald-600",
    buttonBg: "bg-emerald-600 hover:bg-emerald-700",
    Icon: CheckCircle2,
  },
  indigo: {
    iconBg: "bg-indigo-50 border-indigo-200",
    iconColor: "text-indigo-600",
    buttonBg: "bg-indigo-600 hover:bg-indigo-700",
    Icon: Info,
  },
  amber: {
    iconBg: "bg-amber-50 border-amber-200",
    iconColor: "text-amber-600",
    buttonBg: "bg-amber-600 hover:bg-amber-700",
    Icon: AlertTriangle,
  },
  rose: {
    iconBg: "bg-rose-50 border-rose-200",
    iconColor: "text-rose-600",
    buttonBg: "bg-rose-600 hover:bg-rose-700",
    Icon: ShieldAlert,
  },
};

export const ConfirmActionModal: React.FC<ConfirmActionModalProps> = ({
  config,
  busy = false,
  onClose,
}) => {
  useEffect(() => {
    if (!config) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [config, busy, onClose]);

  if (!config) return null;

  const tone = config.tone ?? "emerald";
  const style = TONE_STYLES[tone];
  const Icon = style.Icon;

  const handleConfirm = async () => {
    const fn = config.onConfirm;
    onClose();
    await fn();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${style.iconBg}`}
            >
              <Icon className={`h-5 w-5 ${style.iconColor}`} />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">{config.title}</h3>
              <p className="mt-1 text-xs text-slate-600 leading-relaxed">{config.description}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Cancel"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {config.details && config.details.length > 0 && (
          <div className="rounded-xl border border-slate-200/80 bg-slate-50 px-3.5 py-2.5 space-y-1.5 text-xs">
            {config.details.map((item, idx) => (
              <div key={idx} className="flex items-start justify-between gap-3">
                <span className="text-slate-500 shrink-0">{item.label}</span>
                <span className="font-semibold text-slate-900 text-right break-all">
                  {item.value}
                </span>
              </div>
            ))}
          </div>
        )}

        <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
          >
            {config.cancelLabel || "Cancel"}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleConfirm}
            className={`rounded-xl px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer ${style.buttonBg}`}
          >
            {busy ? "Processing..." : config.confirmLabel || "Confirm"}
          </button>
        </div>
      </div>
    </div>
  );
};
