import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NewVersionBanner } from "../components/NewVersionBanner";

const page = (src: string) =>
  `<!doctype html><html><head><script type="module" crossorigin src="${src}"></script></head><body></body></html>`;

describe("NewVersionBanner", () => {
  let script: HTMLScriptElement;

  beforeEach(() => {
    script = document.createElement("script");
    script.type = "module";
    script.setAttribute("src", "/assets/index-aaa111.js");
    document.head.appendChild(script);
  });

  afterEach(() => {
    script.remove();
    vi.restoreAllMocks();
  });

  const returnToTab = async () => {
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
  };

  it("stays hidden while the server still has the build this tab is running", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(page("/assets/index-aaa111.js")));
    render(<NewVersionBanner indexUrl="/" />);

    await returnToTab();

    expect(fetchSpy).toHaveBeenCalledWith("/", { cache: "no-store" });
    expect(screen.queryByTestId("new-version-banner")).not.toBeInTheDocument();
  });

  it("offers a reload when the server has a newer build, and can be dismissed", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(page("/assets/index-bbb222.js")));
    render(<NewVersionBanner indexUrl="/" />);
    expect(screen.queryByTestId("new-version-banner")).not.toBeInTheDocument();

    await returnToTab();

    const banner = await screen.findByTestId("new-version-banner");
    expect(banner).toHaveTextContent("A new version is available.");
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByTestId("new-version-banner")).not.toBeInTheDocument();
  });
});
