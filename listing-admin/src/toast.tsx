import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from "react";

type Toast = { id: number; message: string };

const ToastContext = createContext<{ addToast: (message: string) => void } | null>(
  null,
);

/** Show a transient status toast. Must be called under a <ToastProvider>. */
export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used within a <ToastProvider>");
  return ctx;
}

const TOAST_MS = 4000;

/**
 * Minimal app-wide toast host. Toasts live here — above the routes — so one
 * fired right before a navigation survives the route change (e.g. the accept
 * page toasts "joined a binder" and then redirects to /collection). Fixed
 * position, auto-dismissed; not meant for anything that must be acknowledged.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const addToast = useCallback((message: string) => {
    const id = nextId.current++;
    setToasts((prev) => [...prev, { id, message }]);
    setTimeout(
      () => setToasts((prev) => prev.filter((t) => t.id !== id)),
      TOAST_MS,
    );
  }, []);

  return (
    <ToastContext.Provider value={{ addToast }}>
      {children}
      <div className="cg-toaster" aria-live="polite" aria-atomic="false">
        {toasts.map((t) => (
          <div key={t.id} className="cg-toast">
            {t.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
