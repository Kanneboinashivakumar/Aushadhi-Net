// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import axe from "axe-core";
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Badge, Button, Card, ConfidenceMeter, Dialog, Field, inputCls, Notice, PageHeader, Stat, Tabs } from "./ui";

beforeAll(() => {
  // jsdom does not implement the native <dialog> modal API.
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});
afterEach(cleanup);

async function expectNoAxeViolations(container: HTMLElement) {
  // color-contrast needs real layout, which jsdom does not provide.
  const { violations } = await axe.run(container, { rules: { "color-contrast": { enabled: false } } });
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

function TabsHarness() {
  const [tab, setTab] = useState<"a" | "b" | "c">("a");
  return (
    <Tabs
      label="Views"
      value={tab}
      onChange={setTab}
      tabs={[
        { id: "a", label: "Alpha" },
        { id: "b", label: "Beta", count: 3 },
        { id: "c", label: "Gamma" },
      ]}
    />
  );
}

describe("UI kit accessibility", () => {
  it("has no axe violations for a typical page composition", async () => {
    const { container } = render(
      <main>
        <PageHeader crumb="Inventory" title="Inventory" description="Stock positions" />
        <Card title="Summary">
          <Stat label="Usable units" value="1,200" hint="Across 10 facilities" />
          <Badge tone="warn">Near expiry</Badge>
          <ConfidenceMeter score={54} reasons={["STALE_COUNT"]} />
          <Notice tone="danger">Constraint violated</Notice>
          <Field label="Quantity" htmlFor="qty" hint="Units to issue">
            <input id="qty" type="number" className={inputCls} />
          </Field>
          <Button>Save</Button>
        </Card>
        <TabsHarness />
      </main>,
    );
    await expectNoAxeViolations(container);
  });

  it("tabs follow the WAI-ARIA keyboard pattern", () => {
    render(<TabsHarness />);
    const [alpha, beta, gamma] = screen.getAllByRole("tab");
    expect(alpha).toHaveProperty("tabIndex", 0);
    expect(beta).toHaveProperty("tabIndex", -1);
    fireEvent.keyDown(alpha, { key: "ArrowRight" });
    expect(beta.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(beta);
    fireEvent.keyDown(beta, { key: "End" });
    expect(gamma.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(gamma, { key: "ArrowRight" }); // wraps around
    expect(alpha.getAttribute("aria-selected")).toBe("true");
  });

  it("dialog is labelled by its own title and closes from the close button", async () => {
    const onClose = vi.fn();
    const { container } = render(
      <>
        <Dialog open onClose={onClose} title="Receive stock">
          <p>Body</p>
        </Dialog>
        <Dialog open={false} onClose={() => {}} title="Other dialog">
          <p>Hidden</p>
        </Dialog>
      </>,
    );
    const dialog = screen.getByRole("dialog", { name: "Receive stock" });
    expect(dialog).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalled();
    await expectNoAxeViolations(container);
  });
});
