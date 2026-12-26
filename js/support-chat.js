document.addEventListener("DOMContentLoaded", () => {
  const launcher = document.getElementById("moviex-support-launcher");
  const panel = document.getElementById("moviex-support-panel");
  const close = document.getElementById("moviex-support-close");
  const form = document.getElementById("moviex-support-form");
  const input = document.getElementById("moviex-support-input");
  const messages = document.getElementById("moviex-support-messages");
  if (!launcher || !panel || !close || !form || !input || !messages) return;

  const setOpen = (open) => {
    panel.hidden = !open;
    launcher.setAttribute("aria-expanded", String(open));
  };
  launcher.addEventListener("click", () => setOpen(panel.hidden));
  close.addEventListener("click", () => setOpen(false));

  const addMessage = (text, kind) => {
    const item = document.createElement("div");
    item.className = `moviex-support-message ${kind}`;
    item.textContent = text;
    messages.append(item);
    messages.scrollTop = messages.scrollHeight;
  };

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const question = input.value.trim();
    if (!question) return;
    addMessage(question, "user");
    input.value = "";
    try {
      let turnstileToken = "";
      if (typeof window.getMovieXTurnstileToken === "function") {
        turnstileToken = await window.getMovieXTurnstileToken("support-chat");
      }
      const response = await fetch("/api/support/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: question, turnstileToken })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "A segéd nem érhető el.");
      addMessage(data.answer, "bot");
    } catch (error) {
      addMessage(error.message, "bot");
    }
  });
});
