(() => {
  const dialog = document.querySelector("#messages-dialog");
  const openButton = document.querySelector("#messages-open");
  const playerButtons = [...document.querySelectorAll("[data-messages-open]")];
  const badge = document.querySelector("#messages-unread");
  const status = document.querySelector("#messages-status");
  const history = document.querySelector("#messages-history");
  const conversations = document.querySelector("#messages-conversations");
  const searchResults = document.querySelector("#messages-search-results");
  const sendForm = document.querySelector("#messages-send-form");
  const olderButton = document.querySelector("#messages-older");
  let user = null;
  let peer = null;
  let messages = [];
  let hasMore = false;
  let readThrough = 0;
  let timer = null;
  let polling = false;
  let sequence = 0;
  let searchSequence = 0;
  let conversationSignature = "";
  let fullscreenExitPending = null;

  async function exitFullscreenForMessage() {
    if (!document.fullscreenElement) return true;
    if (fullscreenExitPending) return fullscreenExitPending;
    fullscreenExitPending = (async () => {
      try {
        await document.exitFullscreen();
        return true;
      } catch (error) {
        console.warn("Nem sikerült kilépni a teljes képernyőből az üzenethez:", error.message);
        showError("Az üzenethez lépj ki a teljes képernyőből.");
        return false;
      } finally {
        fullscreenExitPending = null;
      }
    })();
    return fullscreenExitPending;
  }

  function showError(message) {
    status.textContent = message;
    status.hidden = !message;
  }

  function renderHistory() {
    history.replaceChildren(...messages.map((message) => {
      const item = document.createElement("p");
      item.className = message.senderId === Number(user.id) ? "own-message" : "";
      const author = document.createElement("strong");
      author.textContent = message.senderId === Number(user.id) ? "Te" : peer.displayName;
      const content = document.createElement("span");
      content.textContent = ` · ${message.body}`;
      const time = document.createElement("small");
      time.textContent = ` · ${new Date(message.createdAt).toLocaleString("hu-HU")}`;
      item.append(author, content, time);
      return item;
    }));
    olderButton.hidden = !hasMore;
  }

  async function loadMessages(before) {
    if (!user || !peer) return;
    const requestSequence = sequence;
    const peerId = peer.id;
    const url = `/messages/${encodeURIComponent(peerId)}${before ? `?before=${encodeURIComponent(before)}` : ""}`;
    const result = await requestApi(url, { deduplicate: false });
    if (requestSequence !== sequence || !user || peer?.id !== peerId || !dialog.open) return;
    const wasEmpty = messages.length === 0;
    const previousHeight = history.scrollHeight;
    const nearBottom = history.scrollHeight - history.scrollTop - history.clientHeight < 40;
    const existing = new Map(messages.map((message) => [message.id, message]));
    const changed = result.messages.some((message) => !existing.has(message.id));
    for (const message of result.messages) existing.set(message.id, message);
    messages = [...existing.values()].sort((a, b) => a.id - b.id);
    if (before || wasEmpty) hasMore = result.hasMore;
    if (changed || wasEmpty) {
      renderHistory();
      if (before) history.scrollTop += history.scrollHeight - previousHeight;
      else if (wasEmpty || nearBottom) history.scrollTop = history.scrollHeight;
    } else {
      olderButton.hidden = !hasMore;
    }
    const newestIncoming = messages.filter((message) => message.senderId !== Number(user.id)).at(-1)?.id || 0;
    if (!before && newestIncoming > readThrough) {
      await requestApi(`/messages/${encodeURIComponent(peerId)}/read`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ through: newestIncoming })
      });
      if (requestSequence === sequence) readThrough = newestIncoming;
    }
  }

  async function selectPeer(selected) {
    if (!user) return;
    peer = selected;
    messages = [];
    hasMore = false;
    readThrough = 0;
    sequence++;
    document.querySelector("#messages-peer").textContent = selected.displayName;
    sendForm.hidden = false;
    searchResults.replaceChildren();
    showError("");
    if (!dialog.open) dialog.showModal();
    try {
      await loadMessages();
      await poll();
    } catch (error) {
      showError(`A beszélgetés betöltése nem sikerült: ${error.message}`);
    }
  }

  function renderConversations(items) {
    const unread = items.reduce((sum, item) => sum + item.unread, 0);
    badge.hidden = !unread;
    badge.textContent = unread ? String(unread) : "";
    const signature = JSON.stringify(items.map((item) => [item.peerId, item.displayName, item.unread]));
    if (signature !== conversationSignature) {
      conversationSignature = signature;
      conversations.replaceChildren(...items.map((item) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "button button-quiet";
        button.textContent = `${item.displayName}${item.unread ? ` (${item.unread} új)` : ""}`;
        button.addEventListener("click", () => void selectPeer({ id: item.peerId, displayName: item.displayName }));
        return button;
      }));
    }
    return items.find((item) => item.unread > 0);
  }

  async function poll() {
    if (!user || polling || document.hidden) return;
    const userId = user.id;
    polling = true;
    try {
      if (dialog.open && peer) await loadMessages();
      const result = await requestApi("/messages/conversations", { deduplicate: false });
      if (!user || user.id !== userId) return;
      const unread = renderConversations(result.conversations);
      if (unread && currentPlaybackId && !dialog.open) {
        const exited = await exitFullscreenForMessage();
        if (!exited || !user || dialog.open) return;
        if (document.fullscreenElement) {
          showError("Az üzenethez lépj ki a teljes képernyőből.");
          return;
        }
        await selectPeer({ id: unread.peerId, displayName: unread.displayName });
      }
    } catch (error) {
      showError(`Az üzenetek frissítése nem sikerült: ${error.message}`);
      console.error("Üzenetek frissítése sikertelen:", error);
    } finally {
      polling = false;
    }
  }

  function setUser(nextUser) {
    if (String(user?.id || "") === String(nextUser?.id || "")) {
      user = nextUser;
      return;
    }
    user = nextUser;
    peer = null;
    messages = [];
    readThrough = 0;
    sequence++;
    searchSequence++;
    clearInterval(timer);
    timer = null;
    openButton.hidden = !user;
    playerButtons.forEach((button) => { button.hidden = !user; });
    badge.hidden = true;
    badge.textContent = "";
    conversations.replaceChildren();
    conversationSignature = "";
    history.replaceChildren();
    searchResults.replaceChildren();
    document.querySelector("#messages-peer").textContent = "Válassz beszélgetést";
    sendForm.hidden = true;
    olderButton.hidden = true;
    showError("");
    if (dialog.open) dialog.close();
    if (user) {
      void poll();
      timer = setInterval(poll, 5000);
    }
  }

  function openMessages() {
    if (!user) return;
    if (!dialog.open) dialog.showModal();
    void poll();
  }
  openButton.addEventListener("click", openMessages);
  playerButtons.forEach((button) => button.addEventListener("click", openMessages));
  document.querySelector("#messages-close").addEventListener("click", () => dialog.close());
  document.querySelector("#messages-search-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const query = document.querySelector("#messages-search").value.trim();
    const currentSearch = ++searchSequence;
    try {
      const result = await requestApi(`/messages/users?q=${encodeURIComponent(query)}`, { deduplicate: false });
      if (currentSearch !== searchSequence || !user) return;
      searchResults.replaceChildren(...result.users.map((item) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "button button-quiet";
        button.textContent = item.displayName;
        button.addEventListener("click", () => void selectPeer({ id: item.id, displayName: item.displayName }));
        return button;
      }));
      if (!result.users.length) searchResults.textContent = "Nincs találat.";
      showError("");
    } catch (error) {
      if (currentSearch === searchSequence && user) showError(`A keresés nem sikerült: ${error.message}`);
    }
  });
  sendForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!user || !peer) return;
    const input = document.querySelector("#messages-input");
    const body = input.value.trim();
    if (!body) return;
    const peerId = peer.id;
    const userId = user.id;
    const submit = sendForm.querySelector("button");
    submit.disabled = true;
    let sent = false;
    showError("");
    try {
      await requestApi(`/messages/${encodeURIComponent(peerId)}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ body })
      });
      sent = true;
      if (peer?.id === peerId && user?.id === userId) {
        input.value = "";
        await loadMessages();
        await poll();
      }
    } catch (error) {
      if (user?.id === userId) {
        showError(sent
          ? `Az üzenet elküldve, de a beszélgetés frissítése nem sikerült: ${error.message}`
          : `Az üzenet küldése nem sikerült: ${error.message}`);
      }
    } finally {
      submit.disabled = false;
    }
  });
  olderButton.addEventListener("click", async () => {
    if (!messages.length) return;
    olderButton.disabled = true;
    try { await loadMessages(messages[0].id); } catch (error) {
      showError(`A korábbi üzenetek betöltése nem sikerült: ${error.message}`);
    } finally { olderButton.disabled = false; }
  });
  document.querySelector("#admin-user-rows").addEventListener("click", (event) => {
    const button = event.target.closest("[data-admin-user-message]");
    if (!button || !user || user.role !== "admin") return;
    const selected = adminUsers.find((item) => Number(item.id) === Number(button.dataset.adminUserMessage));
    if (selected) void selectPeer({ id: Number(selected.id), displayName: selected.displayName || `Felhasználó #${selected.id}` });
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) void poll(); });
  document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement) void poll(); });
  window.moviexMessages = { setUser };
  setUser(currentUser);
})();
