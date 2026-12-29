import { useState, type FormEvent } from "react";
import { supabase } from "../supabaseClient";
import { friendlyError } from "../authErrors";
import { Btn, Field, Sheet } from "../ui";

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * Change-email sheet. We never write the address: updateUser({ email }) makes
 * GoTrue mail a link to the new one, and the old one works until it is clicked.
 */
export default function ChangeEmailEditor({
  currentEmail,
  onClose,
}: {
  currentEmail: string;
  onClose: () => void;
}) {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<string | null>(null);

  async function send(target: string) {
    setBusy(true);
    setError(null);
    try {
      const { error: authError } = await supabase.auth.updateUser({ email: target });
      if (authError) {
        setError(friendlyError(authError.message, (authError as { code?: string }).code));
        return;
      }
      setPending(target);
    } finally {
      setBusy(false);
    }
  }

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    const target = email.trim();
    if (!EMAIL_RE.test(target)) {
      setError("Please enter a valid email address.");
      return;
    }
    if (target.toLowerCase() === currentEmail.toLowerCase()) {
      setError("That’s already your email address.");
      return;
    }
    await send(target);
  }

  const errorLine = error && (
    <p className="cx-error" role="alert">
      {error}
    </p>
  );

  if (pending) {
    return (
      <Sheet
        open
        onClose={onClose}
        title="Check your new email"
        sub={`We sent a link to ${pending}. Tap it to finish. Until then, ${currentEmail} still works.`}
      >
        {errorLine}
        <Btn block busy={busy} onClick={() => void send(pending)}>
          {busy ? "Sending…" : "Send it again"}
        </Btn>
        <Btn variant="quiet" block onClick={onClose}>
          Done
        </Btn>
      </Sheet>
    );
  }

  return (
    <Sheet open onClose={onClose} title="Change your email" sub={`Now: ${currentEmail}`}>
      <form onSubmit={submit} noValidate>
        <Field
          label="New email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          data-autofocus
          required
          hint="We’ll send a link to the new address. Your current email keeps working until you tap it."
        />
        {errorLine}
        <Btn type="submit" block busy={busy}>
          {busy ? "Sending…" : "Send the link"}
        </Btn>
        <Btn variant="quiet" block onClick={onClose}>
          Cancel
        </Btn>
      </form>
    </Sheet>
  );
}
