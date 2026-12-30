// Chromium serializes this entire function into the main frame's isolated world.
export function interact(origin, request) {
  if (location.origin !== origin || !/^https?:$/.test(location.protocol)) return { revoke: true };
  const { action, selector, text, key, delta, thread } = request;
  const controls =
    'a[href],button,input,textarea,select,summary,[role="button"],[role="link"],[role="menuitem"],[role="tab"],[role="checkbox"],[role="switch"],[role="option"],[role="combobox"],[contenteditable]:not([contenteditable="false"]),[onclick]';
  const protectedName =
    /pass(?:word|code|phrase|wd)|secret|token|otp|one.?time|private.?key|api.?key|security.?code|auth.?code|verification.?code|recovery|seed.?phrase|credit.?card|card.?number|cvv|cvc|\bcc-|\bpin\b/i;
  const hidden =
    'script,style,noscript,template,iframe,object,embed,svg,[hidden],[inert],[aria-hidden="true"]';
  const named = (node) =>
    ["type", "name", "autocomplete", "id", "placeholder", "aria-label", "title"]
      .map((attr) => node.getAttribute(attr)?.slice(0, 240))
      .join(" ");
  function sensitive(node) {
    if (
      node.matches("input") &&
      ![
        "search",
        "text",
        "email",
        "tel",
        "url",
        "number",
        "button",
        "submit",
        "radio",
        "checkbox",
      ].includes(node.type)
    )
      return true;
    if (protectedName.test(named(node))) return true;
    if (
      node.labels &&
      Array.from(node.labels).some((label) => protectedName.test(label.innerText?.slice(0, 240)))
    )
      return true;
    if (
      node.closest('form:has(input[type="password"]),form:has(input[autocomplete="one-time-code"])')
    )
      return true;
    return false;
  }

  function visible(node) {
    if (!(node instanceof HTMLElement) || !node.isConnected || node.closest(hidden)) return false;
    if (!node.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const box = node.getBoundingClientRect();
    return box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth;
  }

  const safeText = (value, limit) => {
    const trimmed = (value ?? "").trim().replace(/\s+/g, " ").slice(0, limit);
    if (protectedName.test(trimmed)) return "";
    return trimmed.replace(/[a-zA-Z0-9_-]{28,}|\b(?:\d[ -]?){13,19}\b/g, "[redacted]");
  };

  if (action === "snapshot") {
    const prefix =
      "e" + crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8, "0") + "-";
    const elements = [];
    const refs = new Map();
    globalThis.stratacodeSnapshot = { refs, thread };
    const lines = [];
    let remaining = 8000;
    let visited = 0;
    const walker = document.createTreeWalker(
      document.body ?? document.documentElement,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      {
        acceptNode: (node) => {
          if (node.nodeType === Node.ELEMENT_NODE && node.matches(hidden))
            return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        },
      },
    );
    while (visited++ < 20000 && walker.nextNode()) {
      const node = walker.currentNode;
      if (node.nodeType === Node.TEXT_NODE) {
        if (!remaining || !node.data.trim()) continue;
        const parent = node.parentElement;
        if (
          parent?.closest("textarea,select,input,option,[contenteditable],pre,code") ||
          !visible(parent)
        )
          continue;
        if (protectedName.test(named(parent))) continue;
        const line = safeText(node.data, Math.min(remaining, 600));
        if (line) {
          lines.push(line);
          remaining -= line.length;
        }
      } else if (
        elements.length < 80 &&
        node.matches(controls) &&
        visible(node) &&
        !node.matches(":disabled,[aria-disabled=true]") &&
        !sensitive(node)
      ) {
        const ref = prefix + (elements.length + 1);
        const kind =
          node.getAttribute("role") ?? (node.matches("input") ? node.type : node.localName);
        const label =
          node.getAttribute("aria-label") ||
          node.getAttribute("placeholder") ||
          node.labels?.[0]?.innerText ||
          (!node.isContentEditable && node.matches("button,a") ? node.innerText : "");
        const options =
          node instanceof HTMLSelectElement
            ? Array.from(node.options)
                .slice(0, 30)
                .map((option) => safeText(option.label, 60))
            : undefined;
        elements.push({
          selector: ref,
          kind: safeText(kind, 32),
          label: safeText(label, 100),
          options,
        });
        refs.set(ref, node);
      }
    }
    return {
      text: lines.join("\n"),
      elements,
      scrollY: Math.round(scrollY),
      viewportHeight: innerHeight,
    };
  }

  if (action === "scroll") {
    if (!Number.isSafeInteger(delta) || !delta || Math.abs(delta) > 10000)
      return { error: "Invalid scroll distance." };
    window.scrollBy({ top: delta, behavior: "instant" });
    return { scrollY: Math.round(scrollY) };
  }

  const snapshot = globalThis.stratacodeSnapshot;
  const node = action === "press" ? document.activeElement : snapshot?.refs.get(selector);
  if (
    snapshot?.thread !== thread ||
    !visible(node) ||
    !node.matches(controls) ||
    sensitive(node) ||
    node.matches(":disabled,[aria-disabled=true]")
  ) {
    return { error: "Control unavailable or protected. Snapshot this tab again." };
  }
  if (action === "click") {
    const link = node.closest("a[href]");
    if (link && !/^https?:$/.test(link.protocol)) return { error: "Only web links are supported." };
    node.focus({ preventScroll: true });
    node.click();
    return { clicked: true };
  }
  if (action === "select" && node instanceof HTMLSelectElement) {
    const matches = Array.from(node.options).filter(
      (option) => !option.matches(":disabled") && (option.value === text || option.label === text),
    );
    if (matches.length !== 1) return { error: "Choose one unique enabled option." };
    node.selectedIndex = matches[0].index;
    node.dispatchEvent(new Event("input", { bubbles: true }));
    node.dispatchEvent(new Event("change", { bubbles: true }));
    return { selected: true };
  }
  if (action === "fill" || action === "type") {
    if (node.isContentEditable && typeof text === "string" && text.length <= 8000) {
      node.focus();
      const selection = window.getSelection();
      if (
        !selection ||
        !node.contains(selection.anchorNode) ||
        !node.contains(selection.focusNode)
      ) {
        return { error: "Unable to focus this editor." };
      }
      if (action === "fill") selection.selectAllChildren(node);
      if (!document.execCommand("insertText", false, text))
        return { error: "Editor rejected input." };
      return { filled: true };
    }
    if (
      typeof text !== "string" ||
      text.length > 8000 ||
      node.readOnly ||
      !node.matches(
        'textarea,input:not([type]),input:is([type="text"],[type="search"],[type="url"],[type="email"],[type="number"],[type="tel"])',
      )
    ) {
      return { error: "Choose an editable text field and supply up to 8,000 characters." };
    }
    node.focus({ preventScroll: true });
    const proto =
      node instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    const start = node.selectionStart ?? node.value.length;
    const end = node.selectionEnd ?? start;
    const value =
      action === "fill" ? text : node.value.slice(0, start) + text + node.value.slice(end);
    Object.getOwnPropertyDescriptor(proto, "value").set.call(node, value);
    if (action === "type" && node.selectionStart !== null)
      node.setSelectionRange(start + text.length, start + text.length);
    node.dispatchEvent(
      new InputEvent("input", { bubbles: true, inputType: "insertReplacementText" }),
    );
    node.dispatchEvent(new Event("change", { bubbles: true }));
    return { filled: true };
  }
  if (action === "press" && ["Enter", "Escape", "Space", "ArrowUp", "ArrowDown"].includes(key)) {
    const options = {
      key: key === "Space" ? " " : key,
      code: key,
      bubbles: true,
      cancelable: true,
    };
    const allowed = node.dispatchEvent(new KeyboardEvent("keydown", options));
    if (allowed && key === "Enter" && node instanceof HTMLInputElement && node.form) {
      node.form.requestSubmit();
    }
    node.dispatchEvent(new KeyboardEvent("keyup", options));
    return { dispatched: key };
  }
  return { error: "Unsupported action." };
}
