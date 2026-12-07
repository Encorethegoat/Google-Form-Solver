(() => {
  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  async function waitForSelector(selectors, timeoutMs = 15000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (el && el.offsetParent !== null) return el;
      }
      await sleep(300);
    }
    return null;
  }

  function insertPromptText(el, text) {
    el.focus();
    if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        "value"
      )?.set;
      if (setter) setter.call(el, text);
      else el.value = text;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      return;
    }

    // Contenteditable (ProseMirror / Quill)
    try {
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(range);
      document.execCommand("delete", false, null);
      const inserted = document.execCommand("insertText", false, text);
      if (!inserted || !el.innerText.trim()) {
        el.innerText = text;
      }
    } catch (_) {
      el.innerText = text;
    }
    el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
  }

  function pressEnter(el) {
    el.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        code: "Enter",
        keyCode: 13,
        which: 13,
        bubbles: true,
        cancelable: true
      })
    );
  }

  async function runChatGPT(prompt) {
    const input = await waitForSelector([
      "#prompt-textarea",
      'div[contenteditable="true"][id="prompt-textarea"]',
      'textarea[name="prompt-textarea"]',
      'div[contenteditable="true"].ProseMirror'
    ]);

    if (!input) {
      return {
        ok: false,
        error: "ChatGPT input box not found. Open chatgpt.com and make sure you're logged in."
      };
    }

    const getAssistantNodes = () =>
      Array.from(document.querySelectorAll('[data-message-author-role="assistant"]'));

    const prevCount = getAssistantNodes().length;

    insertPromptText(input, prompt);
    await sleep(500);

    const sendBtn =
      document.querySelector('button[data-testid="send-button"]') ||
      document.querySelector('button[aria-label*="Send"]') ||
      document.querySelector('button[data-testid="fruitjuice-send-button"]');

    if (sendBtn && !sendBtn.disabled) {
      sendBtn.click();
    } else {
      pressEnter(input);
    }

    // Wait for new assistant response to appear & finish streaming
    const start = Date.now();
    let lastText = "";
    let stableTicks = 0;

    while (Date.now() - start < 90000) {
      await sleep(750);
      const nodes = getAssistantNodes();
      if (nodes.length <= prevCount) continue;

      const latest = nodes[nodes.length - 1];
      const stopBtn =
        document.querySelector('button[data-testid="stop-button"]') ||
        document.querySelector('button[aria-label*="Stop generating"]') ||
        document.querySelector('button[aria-label*="Stop streaming"]');

      const codeBlock = latest.querySelector("pre code");
      const currentText = (codeBlock ? codeBlock.innerText : latest.innerText || "").trim();

      if (stopBtn) {
        lastText = currentText;
        stableTicks = 0;
        continue;
      }

      if (currentText && currentText === lastText) {
        stableTicks++;
        if (stableTicks >= 2) {
          return { ok: true, rawText: currentText };
        }
      } else {
        lastText = currentText;
        stableTicks = 0;
      }
    }

    if (lastText) return { ok: true, rawText: lastText };
    return { ok: false, error: "Timed out waiting for ChatGPT response." };
  }

  async function runGeminiWeb(prompt) {
    const input = await waitForSelector([
      'div.ql-editor[contenteditable="true"]',
      'rich-textarea div[contenteditable="true"]',
      'div[role="textbox"][contenteditable="true"]'
    ]);

    if (!input) {
      return {
        ok: false,
        error: "Gemini input box not found. Open gemini.google.com and make sure you're logged in."
      };
    }

    const getResponseNodes = () => {
      let nodes = Array.from(document.querySelectorAll("model-response message-content"));
      if (nodes.length === 0) {
        nodes = Array.from(document.querySelectorAll(".model-response-text, model-response"));
      }
      return nodes;
    };

    const prevNodes = getResponseNodes();
    const prevCount = prevNodes.length;
    const prevLastText = prevCount > 0 ? prevNodes[prevCount - 1].innerText.trim() : "";

    insertPromptText(input, prompt);
    await sleep(500);

    const sendBtn =
      document.querySelector('button.send-button:not([disabled])') ||
      document.querySelector('button[aria-label*="Send"]:not([disabled])') ||
      document.querySelector('button[mattooltip*="Send"]:not([disabled])');

    if (sendBtn) {
      sendBtn.click();
    } else {
      pressEnter(input);
    }

    const start = Date.now();
    let lastText = "";
    let stableTicks = 0;

    while (Date.now() - start < 90000) {
      await sleep(800);
      const nodes = getResponseNodes();
      if (nodes.length === 0) continue;

      const latest = nodes[nodes.length - 1];
      const codeBlock = latest.querySelector("pre code");
      const currentText = (codeBlock ? codeBlock.innerText : latest.innerText || "").trim();

      if (nodes.length <= prevCount && currentText === prevLastText) {
        continue;
      }

      const stopBtn =
        document.querySelector('button[aria-label*="Stop"]') ||
        document.querySelector(".stop-icon");

      if (stopBtn && stopBtn.offsetParent !== null) {
        lastText = currentText;
        stableTicks = 0;
        continue;
      }

      if (currentText && currentText === lastText) {
        stableTicks++;
        if (stableTicks >= 3) {
          return { ok: true, rawText: currentText };
        }
      } else {
        lastText = currentText;
        stableTicks = 0;
      }
    }

    if (lastText) return { ok: true, rawText: lastText };
    return { ok: false, error: "Timed out waiting for Gemini Web response." };
  }

  window.__quickFormWebBridge = async (site, prompt) => {
    try {
      if (site === "chatgpt_web") return await runChatGPT(prompt);
      if (site === "gemini_web") return await runGeminiWeb(prompt);
      return { ok: false, error: "Unknown web bridge site: " + site };
    } catch (err) {
      return { ok: false, error: "Web Bridge error: " + err.message };
    }
  };
})();
