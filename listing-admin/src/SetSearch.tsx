import { useState } from "react";
import { Field, IconSearch } from "./ui";

/** A search field whose text lives in the URL (`?q=`) and still keeps up with fast typing. */
export function SetSearch({
  label,
  placeholder,
  value,
  onChange,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (q: string) => void;
}) {
  // Kept here too: the router can answer a beat late and drop fast typing.
  const [text, setText] = useState(value);
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    if (value.trim() !== text.trim()) setText(value);
  }
  return (
    <div className="hs-find">
      <Field
        label={<span className="cx-sr">{label}</span>}
        type="search"
        prefix={<IconSearch size={20} />}
        placeholder={placeholder}
        autoComplete="off"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          onChange(e.target.value);
        }}
      />
    </div>
  );
}
