import { page } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";
import "~/index.css";
import { render } from "../../../test/render";
import { SidebarProvider } from "../ui/sidebar";
import { PlanList } from "./SidebarPlanUsage";

it("keeps all subscription windows reachable in narrow and short sidebars", async () => {
  await page.viewport(1120, 800);
  const plans = ["ChatGPT Pro", "Claude Max", "OpenCode Go", "Antigravity", "Muse Code"].map(
    (title, index) => ({
      key: String(index),
      title,
      checkedAt: "2026-11-01T12:00:00Z",
      windows: [
        { id: "a", label: "Session", kind: "session" as const, usedPercent: 23 + index * 7 },
        { id: "b", label: "Weekly", kind: "weekly" as const, usedPercent: 48 + index * 12 },
      ],
    }),
  );
  await using screen = await render(
    <SidebarProvider>
      <div className="dark bg-sidebar p-2" style={{ width: 208 }}>
        <PlanList
          plans={plans}
          needsAccess={false}
          failed={false}
          now={Date.parse("2026-11-01T12:00:00Z")}
          showUsed={false}
          open={() => {}}
        />
      </div>
    </SidebarProvider>,
  );
  const panel = screen.container.querySelector<HTMLElement>('[data-testid="sidebar-plans"]')!;
  expect(panel.querySelectorAll("button")).toHaveLength(plans.length);
  expect(panel.textContent).toContain("77%");
  expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth);
  expect(panel.scrollHeight).toBeGreaterThan(panel.clientHeight);
  const last = panel.querySelectorAll("button")[4]!;
  last.focus();
  await vi.waitFor(() =>
    expect(last.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      panel.getBoundingClientRect().bottom + 1,
    ),
  );
});

it("keeps forecast times on the existing row and remembers when hidden", async () => {
  const key = "stratacode:sidebar-forecasts";
  const checkedAt = "2026-11-01T12:00:00Z";
  const fixture = () =>
    render(
      <SidebarProvider>
        <div style={{ width: 208 }}>
          <PlanList
            plans={[
              {
                key: "weekly",
                title: "ChatGPT",
                checkedAt,
                windows: [
                  {
                    id: "a",
                    kind: "weekly",
                    label: "Weekly",
                    usedPercent: 75,
                    windowDurationMins: 10080,
                    resetsAt: "2026-11-05T00:00:00Z",
                  },
                ],
              },
            ]}
            needsAccess={false}
            failed={false}
            now={Date.parse(checkedAt)}
            showUsed={false}
            open={() => {}}
          />
        </div>
      </SidebarProvider>,
    );
  try {
    localStorage.removeItem(key);
    let height = 0;
    {
      await using screen = await fixture();
      const panel = screen.container.querySelector<HTMLElement>('[data-testid="sidebar-plans"]')!;
      expect(panel.textContent).toContain("25%");
      expect(panel.textContent).not.toContain("At this pace");
      expect(panel.querySelector('[aria-label*="At this pace"]')).not.toBeNull();
      height = panel.offsetHeight;
      expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth);
    }
    localStorage.setItem(key, "false");
    await using screen = await fixture();
    const panel = screen.container.querySelector<HTMLElement>('[data-testid="sidebar-plans"]')!;
    expect(panel.querySelector('[aria-label*="At this pace"]')).toBeNull();
    expect(panel.offsetHeight).toBe(height);
  } finally {
    localStorage.removeItem(key);
  }
});
