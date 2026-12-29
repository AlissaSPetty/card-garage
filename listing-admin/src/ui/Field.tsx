import {
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  type TextareaHTMLAttributes,
} from "react";
import { cx } from "./cx";

type Common = {
  label: ReactNode;
  /** Adds "(optional)" after the label. */
  optional?: boolean;
  /** Muted help under the box. */
  hint?: ReactNode;
  /** Replaces the hint, is read out, and marks the box invalid. */
  error?: ReactNode;
  /** Inside the box, before the text: an icon or "$". */
  prefix?: ReactNode;
  /** Inside the box, after the text: "Show" for a password. */
  suffix?: ReactNode;
  className?: string;
};
type InputProps = Common & { multiline?: false; inputRef?: Ref<HTMLInputElement> } & Omit<
    InputHTMLAttributes<HTMLInputElement>,
    keyof Common
  >;
type AreaProps = Common & { multiline: true; inputRef?: Ref<HTMLTextAreaElement> } & Omit<
    TextareaHTMLAttributes<HTMLTextAreaElement>,
    keyof Common
  >;
export type FieldProps = InputProps | AreaProps;

/** A text box with its label, hint and error wired together. `multiline` for a textarea. */
export function Field(props: FieldProps) {
  const { label, optional, hint, error, prefix, suffix, className, id: idProp, ...rest } = props;
  const autoId = useId();
  const id = idProp ?? autoId;
  const noteId = `${id}-note`;
  const note = error ?? hint;
  const a11y = {
    id,
    "aria-invalid": error != null ? true : undefined,
    "aria-describedby": note != null ? noteId : undefined,
  };
  let control: ReactNode;
  if (rest.multiline) {
    const { multiline: _m, inputRef, ...area } = rest;
    control = <textarea rows={4} {...area} {...a11y} ref={inputRef} className="cx-input" />;
  } else {
    const { multiline: _m, inputRef, ...input } = rest;
    control = <input type="text" {...input} {...a11y} ref={inputRef} className="cx-input" />;
  }
  return (
    <div className={cx("cx-field", className)}>
      <label htmlFor={id} className="cx-field-label">
        {label}
        {optional && <span className="cx-field-opt"> (optional)</span>}
      </label>
      <div className={cx("cx-field-box", error != null && "cx-field-box--error")}>
        {prefix}
        {control}
        {suffix}
      </div>
      {note != null && (
        <p id={noteId} className={error != null ? "cx-error" : "cx-hint"} role={error != null ? "alert" : undefined}>
          {note}
        </p>
      )}
    </div>
  );
}
