import { useCallback, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { signInPath } from "./authRedirect";
import { Btn, Sheet } from "./ui";

/**
 * The "you need an account for this" sheet. Both buttons go to /auth and come
 * back to the page the visitor was on. `mode=signup` asks /auth to open on
 * creating an account.
 */
export function SignInSheet({
  open,
  onClose,
  title,
  children,
  onLeave,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children?: ReactNode;
  /** Runs just before going to /auth, to remember what the visitor wanted. */
  onLeave?: () => void;
}) {
  const location = useLocation();
  const next = location.pathname + location.search;
  const auth = signInPath(next);
  const leave = () => {
    onLeave?.();
    onClose();
  };
  return (
    <Sheet open={open} onClose={onClose} title={title} sub={children}>
      <Btn block to={`${auth}${auth.includes("?") ? "&" : "?"}mode=signup`} onClick={leave}>
        Create a free account
      </Btn>
      <Btn variant="quiet" block to={auth} onClick={leave}>
        I already have an account
      </Btn>
      <Btn variant="danger-quiet" block onClick={onClose}>
        Keep looking around
      </Btn>
    </Sheet>
  );
}

/**
 * For a control that only works signed in: call `open()` when a signed-out
 * visitor taps it and render `element` next to it.
 */
export function useSignInPrompt(
  title: string,
  body: ReactNode = "We’ll bring you back here after.",
): {
  open: (e?: unknown) => void;
  close: () => void;
  element: ReactNode;
} {
  const [isOpen, setOpen] = useState(false);
  const open = useCallback(() => setOpen(true), []);
  const close = useCallback(() => setOpen(false), []);
  const element = (
    <SignInSheet open={isOpen} onClose={close} title={title.replace(/\.$/, "")}>
      {body}
    </SignInSheet>
  );
  return { open, close, element };
}
