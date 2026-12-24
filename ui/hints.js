"use strict";
(() => {
  const project = "Add a folder and create its main chat. Project chats can share source excerpts.";
  const group = "Organize chats by topic without attaching a folder.";
  const subchat = "Start a separate chat with up to eight messages from its parent.";
  const code = "Switch this draft between chat and coding in a separate project copy. Ctrl Shift C";
  const usage = "See reported ChatGPT limits, reset times and this app’s provider usage.";
  const team = "Edit the models and checks used for future coding runs in this project.";
  const mixed = "Pay OpenRouter for the first attempt on each item. Codex still plans the work.";
  const worker = "Choose a paid OpenRouter model by vendor/model ID. Workers run one at a time.";
  const senior = "Use OpenRouter credits for escalations, repairs and every independent review. You approve a USD limit for each run.";
  const catalog = "Fetch public OpenRouter model IDs. Loading the list starts no model calls.";
  const settings = "Show or hide model assignments, call limits and available paid options.";
  const hints = {
    "new-chat": "Start in Code or return to your unsent draft. Ctrl N",
    "plain-chat": "Switch to conversation without starting a coding run. Your draft stays here.",
    "new-project": project, "open-project": project, "new-group": group, "group-chat": group,
    "sidebar-order": "Sort or filter projects and chats. Default restores the original order.",
    search: "Filter projects, chats and runs",
    toggle: "Show or hide the sidebar. Ctrl B",
    settings: "Edit instructions, manage agent tools, change animations or view keyboard shortcuts.",
    "motion-choice": "Subtle animates even when Windows requests less motion. Follow Windows uses your system preference. Off removes motion.",
    "skills-open": "Create and insert saved instructions or enable skills that agents can use automatically.",
    "mcp-open": "Review connections and access. Checking tool availability may start configured servers.",
    "master-save": "Apply your instruction to future turns in every chat and project.",
    shortcuts: "Open the shortcut reference. Press ? outside a text field to open it directly.",
    "plan-link": usage, "plan-summary": usage, "mini-usage": usage,
    "system-usage": "CPU, GPU and RAM usage across this PC. A dash means a reading is pending or unavailable.",
    "usage-cpu": "CPU · Processor time in use across this PC.",
    "usage-gpu": "GPU · Activity on the busiest graphics engine across this PC.",
    "usage-ram": "RAM · Physical memory in use across this PC.",
    "refresh-plan": "Ask Codex for the latest subscription limits and available models.",
    "project-settings": "Rename this project or group. Projects also have team and instruction settings.",
    "project-notes": "Set guidance for this project’s chats and coding runs only.",
    "space-path": "Use a trusted folder. Project chats can share relevant files with the provider.",
    "space-name": "Change the name in the sidebar. The folder on disk stays the same.",
    master: "These instructions go to every chat and coding agent. Leave out secrets.",
    note: "Share project conventions and test commands with this project’s agents.",
    "chat-model": "Choose which ChatGPT model answers this chat. Coding runs use separate settings.",
    "chat-effort": "Higher reasoning effort can help with difficult questions but may take longer and use more allowance.",
    dictate: "Dictate with Windows voice typing (Win + H). Microsoft processes speech online. Review your draft before sending.",
    "chat-send": "Enter or left-click to send now. Ctrl+Enter or right-click to queue. Shift+Enter adds a new line.",
    "add-photo": "Attach up to four photos. You can also paste or drop images here.",
    branch: subchat, "start-code": code,
    "run-options": "Choose the provider, agent models, call budget and automated checks for this run.",
    contacts: "Send a direct message, link chats or review agent proposals.",
    "note-target": "Choose any other chat. Only your message is shared.",
    "note-body": "Send this text directly. No model call or prior link is needed.",
    "note-send": "Deliver now and save a receipt in this chat.",
    "work-toggle": "Inspect agent assignments, replies and the separate final review. Open branches from a project chat.",
    "work-refresh": "Refresh the selected team or Git branch view.",
    "open-computer": "Preview a window before allowing screenshots, clicks and typing.",
    "window-target": "Select a trusted window. The preview stays local until you start.",
    "computer-goal": "Describe the task or add a follow-up. Hold Esc to stop computer control.",
    project: "Git runs start at the latest commit. Other folders use a copy of selected text files.",
    advanced: settings, summary: settings,
    provider: "Choose where coding requests go. Manual providers require you to exchange prompts.",
    limit: "Default concurrency. Ask for an exact team with “use 3 agents”. Up to 12 workers.",
    test: "Diff only checks the patch. Other options also run project tests with your account permissions.",
    model: "The orchestrator plans complex work and assigns independent items to agents.",
    advisor: "The senior advisor takes difficult work, retries and repairs. A fresh independent review can use this same model after checks pass.",
    agent: "Auto lets the orchestrator choose a capable subscription model per task and consult the senior advisor. Enter a model ID to pin the worker.",
    budget: "Leave room for planning, two attempts per item, independent review, one repair and another review. Unused calls aren’t sent.",
    "new-budget": "Set a new total above the calls already used. Earlier calls still count.",
    "paid-workers": mixed, "space-mixed": mixed, "worker-model": worker, "space-worker": worker,
    "paid-advisor": senior, "space-paid-advisor": senior, "advisor-model": senior, "space-advisor-model": senior,
    "router-models": catalog, "space-models": catalog,
    "paid-limit": "Maximum authorized USD for this run. The key’s remaining allowance must fit within it.",
    "router-key": "Use a dedicated capped key with no automatic reset. It stays in memory for this session.",
    "router-refresh": "Check the key’s remaining spending limit. Your account balance may differ.",
    "router-disconnect": "Forget the key in this app. Revoke it separately on OpenRouter.",
    "router-credits": "Open OpenRouter in your browser to review credits and automatic top-ups.",
    "router-keys": "Open OpenRouter in your browser to create or manage a capped API key.",
    cancel: "Stop this run. Calls already reserved still count toward the limit.",
    reuse: "Copy the original task and settings into a draft. Later instructions stay in this run.",
    resume: "Continue from saved work under the revised call limit.",
    instruction: "Add guidance for every item. The new revision keeps the earlier requirements.",
    "schedule-nav": "Manage timed tasks, check recent results and control background runs.",
    "schedule-chat": "Use your draft to set up a one-time or repeating task.",
    "new-schedule": "Schedule a ChatGPT response or a subscription-only coding run.",
    "schedule-find": "Search task names, instructions, conversations and models.",
    "schedule-target": "Choose where results go and which project context the model receives.",
    "schedule-kind": "Coding requires a project chat with a subscription-only Codex team.",
    "schedule-prompt": "These instructions are sent each time the task runs. Include the result you expect.",
    "schedule-next": "Choose the next start date and time in the displayed time zone.",
    "schedule-cadence": "Repeat from the selected start time, or choose Once for a single run.",
    "schedule-model": "Pick the model for scheduled replies. Coding uses the project team.",
    "schedule-effort": "Set how much reasoning this model uses on each scheduled reply.",
    "schedule-test": "Tests can execute generated code without another prompt. Use only with trusted projects.",
    "schedule-enabled": "Allow automatic runs using included ChatGPT usage. Clear to keep this task paused.",
    "schedule-background": "Control Windows checks for all tasks while the app is closed and you’re signed in.",
    "schedule-background-opt": "This enables Windows checks for all scheduled tasks while you’re signed in.",
  };
  const views = {assistants:"Switch between ChatGPT Dot, Claude Duet and Grok Bot.",providers: "Check provider availability or connect a capped OpenRouter key."};
  // Use the label's control even when the pointer is over the field caption.
  function control(target) {
    const el = target?.closest?.("button, input, select, textarea, label, .status-dot, #system-usage, #system-usage [data-resource]");
    return el instanceof HTMLLabelElement ? el.control : el;
  }
  function describe(el) {
    const id = el.id.replace(/^space-(provider|limit|test|model|advisor|agent|budget)$/, "$1");
    if (id==="chat-input" && coding()) return "Enter one requirement per line, up to 48. Pin source lines with @file.rs#L5-L12. Pins share the 12 KiB context limit.";
    if (id==="chat-send" && coding()) return "Enter or left-click to send now and steer a running task in this chat. Ctrl+Enter or right-click queues a separate run. Shift+Enter adds a requirement.";
    if (el.matches("#follow button")) return "Enter or left-click to send now. Ctrl+Enter or right-click to queue an update after this run. Shift+Enter adds a new line.";
    if (id === "limit" && el.disabled) return "Manual and paid runs use one agent at a time.";
    if (hints[id]) return hints[id];
    if (el.dataset.view) return views[el.dataset.view];
    if (el.matches("#team button")) return team;
    if (el.matches(".entry.add-project")) return project;
    if (el.matches("[data-space]")) return "Expand or collapse. Right-click for actions or drag to reorder.";
    if (el.matches("[data-chat]")) return "Right-click for actions or drag to reorder. To send a message here, type Tell #"+el.dataset.chat+": your message in another chat.";
    if (el.matches(".schedule-link")) return "Open the conversation linked to this task.";
    if (el.matches(".schedule-tools button") && el.textContent === "Run now") return "Run once using your ChatGPT subscription.";
    if (el.matches("#contact-sheet select")) return "Linked chats share their titles. Each proposed note needs your approval.";
    if (el.matches(".path")) return "Select the isolated folder path to copy it.";
    const label = el.getAttribute("aria-label") || el.title || "";
    if (label.startsWith("Start subchat under ")) return subchat;
    if (label.startsWith("New chat in ")) return "Start a chat inside this project or group.";
    if (label.startsWith("Settings for ")) return "Edit the settings for this project or group.";
    if (el.matches(".icon, .status-dot, .schedule-tools button") && !/[\\/]/.test(label)) return label;
  }

  const tip = document.createElement("div");
  tip.id = "control-hint";
  tip.setAttribute("role", "tooltip");
  let owner, timer, keyboard = true;
  // Refreshes can replace a sidebar row or restore its native title.
  const watch = new MutationObserver(() => {
    if (!owner || !owner.isConnected || owner.closest("[hidden], dialog:not([open])")) return hide();
    if (owner.hasAttribute("title")) owner.removeAttribute("title");
  });
  function hide() {
    clearTimeout(timer);
    watch.disconnect();
    if (!owner) return;
    const ids = (owner.getAttribute("aria-describedby") || "").split(" ").filter(id => id && id !== tip.id);
    if (ids.length) owner.setAttribute("aria-describedby", ids.join(" "));
    else owner.removeAttribute("aria-describedby");
    owner = null;
    tip.remove();
  }
  function show(el, text) {
    if (!el.isConnected || !el.getClientRects().length || el.matches("select:open,[aria-expanded=true]:not([data-space])") || el.closest("select:open")) return hide();
    const rect = (el.closest("label") || el).getBoundingClientRect();
    tip.textContent = text;
    (el.closest("dialog") || document.body).append(tip);
    const ids = el.getAttribute("aria-describedby");
    el.setAttribute("aria-describedby", ids ? ids + " " + tip.id : tip.id);
    const {width, height} = tip.getBoundingClientRect();
    const left = rect.left + (rect.width - width) / 2;
    const top = rect.top >= height + 16 ? rect.top - height - 7 : rect.bottom + 7;
    tip.style.left = Math.round(Math.max(8, Math.min(left, innerWidth - width - 8))) + "px";
    tip.style.top = Math.round(Math.max(8, Math.min(top, innerHeight - height - 8))) + "px";
  }
  function request(el, delay) {
    if (owner === el) {
      if (tip.isConnected) clearTimeout(timer);
      return;
    }
    hide();
    if (!el) return;
    const text = describe(el);
    if (!text) return;
    owner = el;
    el.removeAttribute("title");
    el.parentElement?.closest("button[title]")?.removeAttribute("title");
    watch.observe(document.body, {subtree: true, childList: true, attributeFilter: ["title", "hidden", "open"]});
    timer = setTimeout(() => show(el, text), delay);
  }
  document.addEventListener("pointerover", e => {
    if (e.pointerType === "touch" || e.buttons) return;
    if (tip.contains(e.target)) return clearTimeout(timer);
    const el = control(e.target);
    if (el) request(el, 400);
  });
  document.addEventListener("pointerout", e => {
    if (!owner || tip.contains(e.relatedTarget) || control(e.relatedTarget) === owner) return;
    if (!e.relatedTarget || !tip.isConnected) hide();
    else {
      clearTimeout(timer);
      timer = setTimeout(hide, 160);
    }
  });
  document.addEventListener("focusin", e => { if (keyboard) request(control(e.target), 70); });
  document.addEventListener("focusout", hide);
  document.addEventListener("pointerdown", () => { keyboard = false; hide(); }, true);
  document.addEventListener("keydown", e => {
    keyboard = true;
    if (e.key === "Escape" && tip.isConnected) {
      e.preventDefault();
      e.stopPropagation();
    }
    hide();
  }, true);
  document.addEventListener("scroll", hide, true);
  document.addEventListener("close", hide, true);
  window.addEventListener("resize", hide);
  window.addEventListener("blur", hide);
})();
