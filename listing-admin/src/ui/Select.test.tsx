import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { createRef } from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Select } from "./Select";

describe("Select", () => {
  it("renders a native select with the cg-select class, appending the caller's className", () => {
    render(
      <Select aria-label="Sort" className="pagination-page-select" defaultValue="b">
        <option value="a">A</option>
        <option value="b">B</option>
      </Select>,
    );
    const el = screen.getByRole("combobox", { name: "Sort" });
    expect(el.tagName).toBe("SELECT");
    expect(el).toHaveClass("cg-select", "pagination-page-select");
    expect((el as HTMLSelectElement).value).toBe("b");
  });

  it("forwards its ref to the select element", () => {
    const ref = createRef<HTMLSelectElement>();
    render(
      <Select ref={ref} aria-label="Set">
        <option>One</option>
      </Select>,
    );
    expect(ref.current).toBeInstanceOf(HTMLSelectElement);
  });

  // The chevron + right padding live on `.cg-select`, so a raw <select> renders
  // with the browser's arrow flush against the border again.
  it("is the only <select> in src/ — no raw selects", () => {
    const srcDir = join(__dirname, "..");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) {
          walk(path);
        } else if (/\.tsx$/.test(name) && !/\.test\.tsx$/.test(name) && path !== join(__dirname, "Select.tsx")) {
          if (/<select[\s>]/.test(readFileSync(path, "utf8"))) offenders.push(relative(srcDir, path));
        }
      }
    };
    walk(srcDir);
    expect(offenders).toEqual([]);
  });
});
