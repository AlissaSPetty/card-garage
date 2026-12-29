import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SiteFooter from "./SiteFooter";

const h = vi.hoisted(() => ({ native: false, openFeedback: vi.fn() }));
vi.mock("./nativePlatform", () => ({ isNativeApp: () => h.native }));
vi.mock("./feedback", () => ({ openFeedback: h.openFeedback }));

const show = () => render(<SiteFooter />, { wrapper: MemoryRouter });

describe("SiteFooter", () => {
  beforeEach(() => void (h.native = false));

  it("links around the site and says who owns it", () => {
    show();
    expect(screen.getByRole("link", { name: "Deals on eBay" })).toHaveAttribute("href", "/deals");
    expect(screen.getByRole("link", { name: "Terms of Service" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Privacy Policy" })).toBeInTheDocument();
    expect(screen.getByText(`© ${new Date().getFullYear()} Card Garage, Pettyfolk LLC. All rights reserved.`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    expect(h.openFeedback).toHaveBeenCalled();
  });

  it("is only the small print in the iOS app", () => {
    h.native = true;
    show();
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.getByText(/Pettyfolk LLC/)).toBeInTheDocument();
  });
});
