import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

/** One button on a toast: "Undo". Tapping it closes the toast. */
export type ToastAction = { label: string; onClick: () => void };

type Toast = { id: number; message: string; action?: ToastAction };

const ToastContext = createContext<{
  addToast: (message: string, action?: ToastAction) => void;
} | null>(null);

/** Show a transient status toast. Must be called under a <ToastProvider>. */
export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used within a <ToastProvider>");
  return ctx;
}

const TOAST_MS = 4000;
/** Long enough to read, decide and reach the button. */
const ACTION_TOAST_MS = 8000;

/**
 * Minimal app-wide toast host. Toasts live here — above the routes — so one
 * fired right before a navigation survives the route change (e.g. the accept
 * page toasts "joined a binder" and then redirects to /collection). Fixed
 * position, auto-dismissed; not meant for anything that must be acknowledged.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const addToast = useCallback((message: string, action?: ToastAction) => {
    const id = nextId.current++;
    setToasts((prev) => [...prev, { id, message, action }]);
  }, []);
  const dismiss = useCallback(
    (id: number) => setToasts((prev) => prev.filter((t) => t.id !== id)),
    [],
  );
  const value = useMemo(() => ({ addToast }), [addToast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="cg-toaster" aria-live="polite" aria-atomic="false">
        {toasts.map((t) => (
          <ToastItem key={t.id} toast={t} onDone={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastItem({ toast, onDone }: { toast: Toast; onDone: (id: number) => void }) {
  const { id, message, action } = toast;
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const held = hovered || focused;

  // Leaving the toast starts a fresh countdown.
  useEffect(() => {
    if (held) return;
    const t = setTimeout(() => onDone(id), action ? ACTION_TOAST_MS : TOAST_MS);
    return () => clearTimeout(t);
  }, [held, id, action, onDone]);

  return (
    <div
      className={action ? "cg-toast cg-toast--action" : "cg-toast"}
      // Mouse only: a tap on a phone "enters" and never leaves.
      onPointerEnter={(e) => e.pointerType === "mouse" && setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    >
      <span>{message}</span>
      {action && (
        <button
          type="button"
          className="cx-toast-action"
          onClick={() => {
            onDone(id);
            action.onClick();
          }}
        >
          {action.label}
        </button>
      )}
    </div>
  );
}
