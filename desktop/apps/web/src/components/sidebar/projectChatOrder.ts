import * as Schema from "effect/Schema";

export const projectChatOrderKey = "stratacode:sidebar:project-chat-order";
export const ProjectChatOrders = Schema.Array(
  Schema.Struct({
    project: Schema.String,
    pinned: Schema.Array(Schema.String),
    order: Schema.Array(Schema.String),
  }),
);
export type ChatOrders = typeof ProjectChatOrders.Type;
type ChatOrder = ChatOrders[number];
export type DropSide = "before" | "after";

export function insertionIndex(from: number, target: number, side: DropSide) {
  if (from < 0 || target < 0 || from === target) return from;
  return target + Number(side === "after") - Number(from < target);
}

export function orderFolderChats<T>(
  items: T[],
  saved: ChatOrder | undefined,
  key: (item: T) => string,
) {
  if (!saved) return items;
  const pins = new Map(saved.pinned.map((id, index) => [id, index]));
  const ranks = new Map(saved.order.map((id, index) => [id, index]));
  // New chats keep normal activity order above manually arranged chats, below pins.
  const rank = (id: string) =>
    pins.has(id) ? pins.get(id)! - pins.size - 1 : (ranks.get(id) ?? -1);
  return items.toSorted((a, b) => rank(key(a)) - rank(key(b)));
}

export function setFolderPin(
  orders: ChatOrders,
  project: string,
  id: string,
  pinned: boolean,
): ChatOrders {
  const current = orders.find((entry) => entry.project === project);
  const rest = (current?.pinned ?? []).filter((key) => key !== id);
  return [
    ...orders.filter((entry) => entry.project !== project),
    { project, pinned: pinned ? [id, ...rest] : rest, order: current?.order ?? [] },
  ];
}

export function moveFolderChat(
  orders: ChatOrders,
  project: string,
  keys: readonly string[],
  source: string,
  target: string,
  side: DropSide,
): ChatOrders {
  const current = orders.find((entry) => entry.project === project);
  const pins = new Set(current?.pinned);
  if (pins.has(source) !== pins.has(target)) return orders;
  const from = keys.indexOf(source);
  const to = insertionIndex(from, keys.indexOf(target), side);
  if (from === to) return orders;
  const next = keys.toSpliced(from, 1).toSpliced(to, 0, source);
  // Keep hidden or offline rows at their saved positions.
  const merge = (saved: readonly string[], visible: readonly string[]) => {
    const known = new Set(visible);
    let index = 0;
    return [
      ...saved.map((key) => (known.has(key) ? visible[index++]! : key)),
      ...visible.slice(index),
    ];
  };
  const pinned = pins.has(source)
    ? merge(
        [...pins],
        next.filter((id) => pins.has(id)),
      )
    : [...pins];
  const order = pins.has(source)
    ? current!.order
    : merge(
        current?.order ?? [],
        next.filter((id) => !pins.has(id)),
      );
  return [...orders.filter((entry) => entry.project !== project), { project, pinned, order }];
}
