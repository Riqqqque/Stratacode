import { page } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";
import "~/index.css";
import { render } from "../../../test/render";
import { SpendingView, spendingAmount } from "./OpenRouterMeter";
import { PlanList } from "./SidebarPlanUsage";

const checkedAt = "2026-12-10T12:05:00Z";

it("presents USD amounts accurately for zero, negative and small values", () => {
  expect(spendingAmount(0)).toBe("$0.00");
  expect(spendingAmount(0.0021)).toBe("$0.0021");
  expect(spendingAmount(0.000002)).toBe("< $0.0001");
  expect(spendingAmount(-12.49)).toBe("-$12.49");
});

it("keeps credit, spending across apps and a key cap separate in the sidebar and popover", async () => {
  await page.viewport(1024, 760);
  const refresh = vi.fn();
  await using screen = await render(
    <div style={{ width: 206 }} className="dark bg-sidebar p-2">
      <PlanList
        plans={[]}
        needsAccess={false}
        failed={false}
        now={Date.parse(checkedAt)}
        showUsed={false}
        open={() => {}}
        spending={
          <SpendingView
            title="OpenRouter"
            refresh={refresh}
            busy={false}
            spending={{
              checkedAt,
              balance: 32.75,
              accountSpent: 17.25,
              keySpent: 16.53,
              today: 0.0342,
              week: 1.28,
              month: 12.44,
              keyRemaining: 3.09,
            }}
          />
        }
      />
    </div>,
  );
  const button = screen.container.querySelector<HTMLButtonElement>(
    '[data-testid="openrouter-meter"]',
  )!;
  expect(button.textContent).toContain("$32.75 left");
  expect(button.textContent).toContain("$0.0342");
  expect(button.scrollWidth).toBeLessThanOrEqual(button.clientWidth);
  await page.getByTestId("openrouter-meter").click();
  const popup = page.getByTestId("openrouter-spending");
  await expect.element(popup).toBeVisible();
  for (const value of [
    "Account balance",
    "$32.75",
    "$17.25",
    "$16.53",
    "$1.28",
    "$12.44",
    "$3.09",
    "UTC",
  ]) {
    expect(popup.element().textContent).toContain(value);
  }
  await page.getByRole("button", { name: "Refresh spending" }).click();
  expect(refresh).toHaveBeenCalledTimes(1);
});

it("never presents a key allowance as the account balance", async () => {
  await using screen = await render(
    <SpendingView
      title="OpenRouter"
      refresh={() => {}}
      busy={false}
      spending={{ checkedAt, keySpent: 3.44, keyRemaining: 76.12 }}
    />,
  );
  expect(screen.container.textContent).toContain("$3.44");
  expect(screen.container.textContent).not.toContain("$76.12");
  expect(screen.container.textContent).not.toContain("left");
  await page.getByTestId("openrouter-meter").click();
  const popup = page.getByTestId("openrouter-spending");
  await expect.element(popup).toBeVisible();
  expect(popup.element().textContent).toContain("Account balance unavailable for this key.");
});
