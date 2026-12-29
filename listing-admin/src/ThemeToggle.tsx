import { type Theme } from "./theme";
import { IconMoon, IconSun } from "./ui/icons";

interface Props {
  theme: Theme;
  setTheme: (t: Theme) => void;
}

/** For the pages with no header. */
export default function ThemeToggle({ theme, setTheme }: Props) {
  return (
    <button
      type="button"
      className="ac-theme"
      onClick={() => setTheme(theme === "light" ? "dark" : "light")}
      aria-label={theme === "light" ? "Switch to dark mode" : "Switch to light mode"}
    >
      {theme === "light" ? <IconMoon size={22} aria-hidden /> : <IconSun size={22} aria-hidden />}
    </button>
  );
}
