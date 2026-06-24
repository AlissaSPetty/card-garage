import { type Theme } from "./theme";

interface Props {
  theme: Theme;
  setTheme: (t: Theme) => void;
}

export default function ThemeToggle({ theme, setTheme }: Props) {
  return (
    <button
      type="button"
      className="theme-toggle secondary"
      onClick={() => setTheme(theme === "light" ? "dark" : "light")}
      aria-label={theme === "light" ? "Switch to dark mode" : "Switch to light mode"}
    >
      {theme === "light" ? "Dark mode" : "Light mode"}
    </button>
  );
}
