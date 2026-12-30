import { useRef, useState } from "react";
import { Search, SearchX, X } from "lucide-react";
import { Dialog, DialogPopup, DialogTitle } from "~/components/ui/dialog";
import { cn } from "~/lib/utils";
import { iconCatalog, searchIcons } from "./sidebarIconCatalog";

const icons = new Map(iconCatalog.map((entry) => [entry.name, entry]));
const sections = Array.from(new Set(iconCatalog.map((item) => item.group)));

export function SidebarIcon({ name }: { name: string }) {
  const Icon = icons.get(name)?.icon;
  return Icon ? (
    <Icon
      aria-hidden="true"
      strokeWidth={1.8}
      data-sidebar-icon={name}
      className="size-[15px] shrink-0 opacity-85"
    />
  ) : null;
}

export function SidebarIconPicker({
  current,
  onPick,
  onClose,
}: {
  current: string | undefined;
  onPick: (name: string | undefined) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [section, setSection] = useState("");
  const [preview, setPreview] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const searching = query.trim().length > 0;
  const results = searching
    ? searchIcons(query)
    : section
      ? iconCatalog.filter((item) => item.group === section)
      : iconCatalog;
  const highlighted = preview && results.find((item) => item.name === preview);
  const active = highlighted || (searching ? results[0] : current && icons.get(current));
  function filter(text: string, group = "") {
    setQuery(text);
    setSection(group);
    setPreview(undefined);
    if (list.current) list.current.scrollTop = 0;
  }
  function focusAt(index: number) {
    const buttons = list.current?.querySelectorAll<HTMLButtonElement>("button[data-icon-name]");
    if (!buttons?.length) return;
    buttons[Math.max(0, Math.min(index, buttons.length - 1))]?.focus();
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="max-w-[27rem] overflow-hidden" initialFocus={input}>
        <div className="px-4 pt-3 pb-2">
          <DialogTitle className="flex items-center gap-2 text-sm font-medium">
            Choose icon
            <span className="text-xs font-normal text-muted-foreground">{iconCatalog.length}</span>
          </DialogTitle>
          <div className="mt-3 flex h-9 items-center gap-2 rounded-xl border bg-background/50 px-3 text-muted-foreground focus-within:border-ring">
            <Search className="size-4 shrink-0" aria-hidden="true" />
            <input
              ref={input}
              value={query}
              aria-label="Search icons"
              maxLength={80}
              placeholder="Search finance, Linux, homework…"
              className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
              onChange={(e) => filter(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  focusAt(0);
                }
                if (e.key === "Enter" && searching && results[0]) {
                  e.preventDefault();
                  onPick(results[0].name);
                }
              }}
            />
            {query && (
              <button
                type="button"
                aria-label="Clear search"
                className="hover:text-foreground"
                onClick={() => {
                  filter("");
                  input.current?.focus();
                }}
              >
                <X className="size-4" />
              </button>
            )}
          </div>
          {!searching && (
            <div className="mt-2 flex flex-wrap gap-1" aria-label="Icon categories">
              {["", ...sections].map((group) => (
                <button
                  key={group}
                  type="button"
                  aria-pressed={group === section}
                  className="rounded-lg px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted aria-pressed:bg-accent aria-pressed:text-accent-foreground"
                  onClick={() => filter("", group)}
                >
                  {group || "All"}
                </button>
              ))}
            </div>
          )}
        </div>
        <div
          ref={list}
          className="mx-2 h-[min(18rem,40dvh)] min-h-14 overflow-y-auto overscroll-contain px-1 pb-1"
          onMouseLeave={() => setPreview(undefined)}
        >
          {results.length ? (
            <div className="grid grid-cols-[repeat(auto-fit,minmax(2.35rem,1fr))] gap-0.5">
              {results.map(({ name, label, icon: Icon }, i) => (
                <button
                  key={name}
                  type="button"
                  data-icon-name={name}
                  aria-label={label}
                  title={label}
                  aria-pressed={current === name}
                  onFocus={() => setPreview(name)}
                  onMouseEnter={() => setPreview(name)}
                  onClick={() => onPick(name)}
                  onKeyDown={(e) => {
                    const columns = Math.max(
                      1,
                      Math.round(
                        e.currentTarget.parentElement!.clientWidth /
                          (e.currentTarget.offsetWidth + 2),
                      ),
                    );
                    const delta = (
                      {
                        ArrowLeft: -1,
                        ArrowRight: 1,
                        ArrowUp: -columns,
                        ArrowDown: columns,
                      } as Record<string, number>
                    )[e.key];
                    if (delta === undefined) return;
                    e.preventDefault();
                    if (i + delta < 0 && e.key === "ArrowUp") input.current?.focus();
                    else focusAt(i + delta);
                  }}
                  className={cn(
                    "group flex h-10 items-center justify-center rounded-xl text-foreground/80 transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    current === name &&
                      "bg-primary/10 text-primary ring-1 ring-inset ring-primary/40",
                  )}
                >
                  <Icon
                    className="size-[19px] motion-safe:transition-transform motion-safe:group-hover:scale-110"
                    strokeWidth={1.7}
                  />
                </button>
              ))}
            </div>
          ) : (
            <div
              role="status"
              className="flex h-full flex-col items-center justify-center gap-2 text-sm text-muted-foreground"
            >
              <SearchX className="size-6" />
              No matching icons
              <button
                type="button"
                className="text-xs text-foreground underline"
                onClick={() => {
                  filter("");
                  input.current?.focus();
                }}
              >
                Show all icons
              </button>
            </div>
          )}
        </div>
        <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-t px-4 text-xs text-muted-foreground">
          <span className="flex min-w-0 items-center gap-2">
            {active ? (
              <>
                <SidebarIcon name={active.name} />
                <span className="truncate">{active.label}</span>
              </>
            ) : searching ? (
              "Try another topic"
            ) : (
              "Select an icon"
            )}
          </span>
          {current && (
            <button
              type="button"
              onClick={() => onPick(undefined)}
              className="shrink-0 rounded-lg px-2 py-1 hover:bg-muted hover:text-foreground"
            >
              Remove icon
            </button>
          )}
        </div>
      </DialogPopup>
    </Dialog>
  );
}
