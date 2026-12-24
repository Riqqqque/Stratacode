"use strict";
(() => {
  const items = [];
  const panel = $("message-queue");
  const follow = $("follow").querySelector('button[type="submit"]');
  let sending = null, scheduled = false, lastRender = "";
  const paid = item => item.config && reviewAccount(item.config);
  const chatId = item => item.kind === "chat" ? item.id : item.config.chat;
  const activeProject = project => snapshot.runs.find(r => r.project === project && active(r.status));

  function waiting(item) {
    const id = chatId(item);
    if (id && threadFor(id)?.status === "working") return "Waiting for a reply";
    if (item.kind === "chat" && snapshot.chats.filter(c => c.status === "working").length >= 2)
      return "Waiting for a conversation slot";
    if (snapshot.runs.some(r => active(r.status) &&
        ((id && r.chat === id) || r.project === item.config?.project))) return "Waiting for the run to finish";
    return "";
  }

  function button(text, cls, click) {
    const b = node("button", text, "flat queue-" + cls);
    b.type = "button";
    b.onclick = click;
    return b;
  }

  function render() {
    const first = items[0];
    panel.hidden = !first;
    if (!first) {
      $("queue-items").replaceChildren();
      $("queue-details").open = false;
      lastRender = "";
      return;
    }
    const wait = waiting(first);
    const status = sending ? "Sending…" : first.failure ? "Paused" : !online ? "Reconnecting" :
      wait || (paid(first) ? linkedTeam(first.config) ? "Review linked accounts" : "Review paid request" : "Ready");
    const summary = items.length + " queued · " + status;
    if (lastRender === summary) return;
    lastRender = summary;
    $("queue-status").textContent = summary;
    if (first.failure || (!wait && paid(first))) $("queue-details").open = true;
    $("queue-items").replaceChildren(...items.map((item, i) => {
      const row = node("li"), body = node("div"), actions = node("div", null, "queue-actions");
      const chat = chatId(item), c = item.config;
      const title = chat ? (threadFor(chat)?.title || "Chat") + " #" + chat : basename(c.project);
      const route = c ? [item.kind === "update" ? "Run #" + item.id : "New run", c.provider, c.model,
        c.paid_advisor || c.advisor, c.worker_model || c.agent, c.test || "", linkedTeam(c) ? "Linked accounts" : paid(item) ? "Paid" : ""]
        : [item.model, item.effort];
      body.append(node("small", [i+1 + ". " + title, ...route].filter(Boolean).join(" · ")), node("p", item.text));
      item.attachments?.forEach((src, n) => {
        const label = "Image " + (n + 1);
        body.append(button(label, "image", () => viewPhoto(src, label)));
      });
      if (item.failure) body.append(node("span", item.failure, "queue-error"));
      if (item !== sending) {
        if (!i && !wait && (item.failure || paid(item))) {
          const review = paid(item);
          actions.append(button(review ? "Review" : "Retry", review ? "review" : "retry", () => dispatch(item, true)));
        }
        actions.append(button("Cancel", "cancel", () => {
          if (item === sending || !items.includes(item)) return;
          items.splice(items.indexOf(item), 1);
          update();
        }));
      }
      row.append(body, actions);
      return row;
    }));
  }

  function update() {
    if (items.length && view === "detail" && panel.parentNode !== $("detail")) $("follow").before(panel);
    else if (view === "chat" && panel.parentNode !== $("chat-box")) $("chat-box").prepend(panel);
    if (!items.length && panel.hidden) return;
    render();
    const first = items[0];
    if (!first || sending || scheduled || busy || !online || first.failure || paid(first) || waiting(first)) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      dispatch(items[0], false);
    });
  }

  function dispatch(item, manual) {
    if (!item || items[0] !== item || busy || sending || !online || waiting(item) ||
        document.querySelector("dialog[open]") || (!manual && (item.failure || paid(item)))) return;
    return action(async () => {
      sending = item;
      render();
      try {
        const {id, text, model, effort, attachments, config} = item;
        if (item.kind === "chat") {
          const routed = item.note && (await invoke("route_note", {id,text,hasPhotos:attachments.length>0})) !== null;
          if (!routed) await invoke("send_chat", {id,text,model,effort,confirmed:true,photos:attachments.map(src=>src.split(",")[1])});
        } else if (item.kind === "update") {
          const run = await invoke("detail", {id});
          if (active(run.status)) throw new Error("This run is still active. Retry after it finishes.");
          if (!manual && (run.status !== "complete" || JSON.stringify(run.config) !== JSON.stringify(config)))
            throw new Error("Run status or settings changed. Review before resuming.");
          if (manual && !(await confirmRun(run.config, "Update run #" + id, run))) return;
          await invoke("steer", {id,text,paidConfirmed:manual && reviewAccount(run.config)});
        } else {
          if (manual && !(await confirmRun(config, "Start queued run"))) return;
          await invoke("start", {config:{...config,confirmed:true},paidConfirmed:manual && reviewAccount(config)});
        }
        // A later display failure must never replay an accepted request.
        items.shift();
        await refresh();
      } catch (err) {
        item.failure = String(err);
      } finally {
        sending = null;
        render();
      }
    });
  }

  function clearCode(origin, text) {
    if (drafts.get("chat-" + origin)?.trim() === text) drafts.delete("chat-" + origin);
    if (view === "chat" && selected === origin && $("chat-input").value.trim() === text) {
      $("chat-input").value = "";
      $("paid-limit").value = "";
      paidCatalog.syncLimit();
      updateRequirements();
    }
  }

  async function sendCodeNow(config, origin) {
    const match = activeProject(config.project);
    if (!match) return false;
    if (!config.chat || match.chat !== config.chat)
      throw new Error("Another chat is running this project. Open that run to steer it, or Ctrl+Enter to queue a separate run.");
    if (config.task.length > 2000) throw new Error("Keep a run update within 2,000 characters, or queue a separate run.");
    const id = match.id, run = await invoke("detail", {id});
    if (!active(run.status) || run.config.chat !== config.chat || run.config.project !== config.project)
      throw new Error("The active run changed. Review the draft and send again.");
    if (!(await confirmRun(run.config, "Update run #" + id + " using its current team", run))) return true;
    if (!active((await invoke("detail", {id})).status))
      throw new Error("The run ended during review. Send again to start a new run.");
    await invoke("steer", {id,text:config.task,paidConfirmed:reviewAccount(run.config)});
    clearCode(origin, config.task);
    await refresh();
    return true;
  }

  function enqueue() {
    if (busy || !online) return;
    if (view === "detail") {
      if (!current || $("follow").hidden || !$("follow").reportValidity()) return;
      return action(async () => {
        const {id, config} = current, text = $("instruction").value;
        if (!text.trim()) throw new Error("Enter an instruction before queuing an update.");
        if (!reviewAccount(config) && !(await confirmRun(config, "Queue update for run #" + id, current))) return;
        items.push({kind:"update",id,config,text});
        if (drafts.get("steer-" + id) === text) drafts.delete("steer-" + id);
        if (view === "detail" && selected === id && $("instruction").value === text) $("instruction").value = "";
      });
    }
    if (view !== "chat" || $("chat-send").disabled || !$("chat-form").reportValidity()) return;
    if (!coding()) return action(() => submitChat(true));
    if (photoDrafts.get(selected)?.length) return error("Remove photos or switch to chat to queue them.");
    if (!$("project").reportValidity() || !$("composer").reportValidity()) return;
    return action(async () => {
      const origin = selected, config = runConfig();
      if (!reviewAccount(config) && !(await confirmRun(config, "Queue run"))) return;
      items.push({kind:"code",config,text:config.task});
      clearCode(origin, config.task);
    });
  }

  for (const send of [$("chat-send"), follow]) {
    send.oncontextmenu = event => {
      event.preventDefault();
      if (!send.disabled) enqueue();
    };
  }
  $("instruction").onkeydown = event => {
    if (event.key !== "Enter" || event.isComposing || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (event.repeat || follow.disabled) return;
    if (event.ctrlKey) enqueue();
    else $("follow").requestSubmit();
  };
  document.addEventListener("close", update, true);
  window.promptQueue = {
    enqueue, update, sendCodeNow,
    addChat: item => items.push({...item,kind:"chat"}),
    get pending() { return items.length > 0; }
  };
})();
