import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Sheet } from "../src/ui/Sheet.tsx";

// jsdom has no modal dialogs.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) { this.open = false; };
});
afterEach(cleanup);

describe("a sheet opened from another sheet", () => {
  const nested = () => {
    const outer = vi.fn(), inner = vi.fn();
    render(<Sheet label="Generated options" onClose={outer}><Sheet label="Generated choices" onClose={inner}><p>Choices</p></Sheet></Sheet>);
    return { outer, inner, dialog: (name: string) => screen.getByRole("dialog", { name }) };
  };

  it("closes alone on Escape, and leaves the sheet under it open", () => {
    const { outer, inner, dialog } = nested();
    // The browser sends cancel to the top dialog only, and it does not bubble there. React passes it up its own tree.
    fireEvent(dialog("Generated choices"), new Event("cancel", { cancelable: true }));
    expect(inner).toHaveBeenCalledOnce();
    expect(outer).not.toHaveBeenCalled();
    fireEvent(dialog("Generated options"), new Event("cancel", { cancelable: true }));
    expect(outer).toHaveBeenCalledOnce();
    expect(inner).toHaveBeenCalledOnce();
  });

  it("closes alone on a tap outside it", () => {
    const { outer, inner, dialog } = nested();
    fireEvent.click(dialog("Generated choices"));
    expect(inner).toHaveBeenCalledOnce();
    expect(outer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Choices"));
    expect(inner).toHaveBeenCalledOnce();
  });
});
