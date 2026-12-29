import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useCatalogRefresh } from "./useCatalogRefresh";

const names = vi.hoisted(() => [] as string[]);
vi.mock("./supabaseClient", () => ({
  supabase: {
    channel: (name: string) => {
      names.push(name);
      const ch = { on: () => ch, subscribe: () => ch };
      return ch;
    },
    removeChannel: () => {},
  },
}));

it("gives each page its own channel, since the last one is still closing", () => {
  const Page = () => (useCatalogRefresh(["x"]), null);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Page />
      <Page />
    </QueryClientProvider>,
  );
  expect(new Set(names).size).toBe(2);
});
