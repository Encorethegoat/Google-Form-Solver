(() => {
  function setNativeValue(el, value) {
    const proto =
      el.tagName === "TEXTAREA"
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;

    el.focus();
    if (setter) setter.call(el, value);
    else el.value = value;

    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.blur();
  }

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function scrapeForm() {
    const questionNodes = Array.from(document.querySelectorAll('div[role="listitem"]'));
    const questions = [];
    const nodeMap = new Map();

    questionNodes.forEach((node, idx) => {
      const heading = node.querySelector('[role="heading"]');
      if (!heading) return;

      const text = heading.innerText.replace(/\s*\*\s*$/, "").trim();
      if (!text) return;

      const radios = Array.from(node.querySelectorAll('[role="radio"]'));
      const checkboxes = Array.from(node.querySelectorAll('[role="checkbox"]'));
      const listbox = node.querySelector('[role="listbox"]');
      const textInput = node.querySelector(
        'input[type="text"], input[type="email"], input[type="tel"], input[type="number"], textarea'
      );

      if (radios.length > 0) {
        const options = radios
          .map((r) => (r.getAttribute("data-value") || r.getAttribute("aria-label") || r.innerText || "").trim())
          .filter(Boolean);
        questions.push({ index: idx, type: "radio", question: text, options });
        nodeMap.set(idx, { type: "radio", node, elements: radios });
      } else if (checkboxes.length > 0) {
        const options = checkboxes
          .map((c) => (c.getAttribute("data-answer-value") || c.getAttribute("aria-label") || c.innerText || "").trim())
          .filter(Boolean);
        questions.push({ index: idx, type: "checkbox", question: text, options });
        nodeMap.set(idx, { type: "checkbox", node, elements: checkboxes });
      } else if (listbox) {
        const options = Array.from(listbox.querySelectorAll('[role="option"]'))
          .map((o) => (o.getAttribute("data-value") || o.innerText || "").trim())
          .filter((v) => v && v.toLowerCase() !== "choose");
        questions.push({ index: idx, type: "dropdown", question: text, options });
        nodeMap.set(idx, { type: "dropdown", node, listbox });
      } else if (textInput) {
        questions.push({ index: idx, type: "text", question: text });
        nodeMap.set(idx, { type: "text", node, input: textInput });
      }
    });

    return { questions, nodeMap };
  }

  function formatQuestionsText(questions) {
    return questions
      .map((q, i) => {
        let block = `Q${i + 1}. ${q.question}`;
        if (q.options && q.options.length > 0) {
          const letters = "abcdefghijklmnopqrstuvwxyz";
          const optsText = q.options
            .map((opt, oi) => `   ${letters[oi] || "-"}) ${opt}`)
            .join("\n");
          block += `\n${optsText}`;
        } else {
          block += `\n   [Text Answer]`;
        }
        return block;
      })
      .join("\n\n");
  }

  window.__quickFormRun = async (action) => {
    const { questions, nodeMap } = scrapeForm();

    if (questions.length === 0) {
      return { ok: false, error: "No supported questions found on this page." };
    }

    if (action === "copy") {
      return {
        ok: true,
        count: questions.length,
        text: formatQuestionsText(questions)
      };
    }

    const aiRes = await new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: "SOLVE_FORM", questions }, resolve);
    });

    if (!aiRes?.ok) {
      return { ok: false, error: aiRes?.error || "AI request failed." };
    }

    let filled = 0;

    for (const item of aiRes.answers) {
      const target = nodeMap.get(item.index);
      if (!target || item.answer === undefined || item.answer === null) continue;

      if (target.type === "text") {
        setNativeValue(target.input, String(item.answer));
        filled++;
      } else if (target.type === "radio") {
        const ans = String(item.answer).trim().toLowerCase();
        const match = target.elements.find((el) => {
          const val = (el.getAttribute("data-value") || el.getAttribute("aria-label") || el.innerText || "")
            .trim()
            .toLowerCase();
          return val === ans || val.includes(ans) || ans.includes(val);
        });
        if (match) {
          if (match.getAttribute("aria-checked") !== "true") match.click();
          filled++;
        }
      } else if (target.type === "checkbox") {
        const wanted = (Array.isArray(item.answer) ? item.answer : [item.answer]).map((a) =>
          String(a).trim().toLowerCase()
        );
        let matchedAny = false;
        target.elements.forEach((el) => {
          const val = (el.getAttribute("data-answer-value") || el.getAttribute("aria-label") || el.innerText || "")
            .trim()
            .toLowerCase();
          const shouldCheck = wanted.some((w) => val === w || val.includes(w) || w.includes(val));
          const isChecked = el.getAttribute("aria-checked") === "true";
          if (shouldCheck && !isChecked) {
            el.click();
            matchedAny = true;
          } else if (shouldCheck && isChecked) {
            matchedAny = true;
          }
        });
        if (matchedAny) filled++;
      } else if (target.type === "dropdown") {
        const ans = String(item.answer).trim().toLowerCase();
        target.listbox.click();
        await sleep(250);
        const opts = Array.from(document.querySelectorAll('div[role="option"]'));
        const match = opts.find((o) => {
          const val = (o.getAttribute("data-value") || o.innerText || "").trim().toLowerCase();
          return val === ans || val.includes(ans);
        });
        if (match) {
          match.click();
          await sleep(150);
          filled++;
        }
      }
    }

    return { ok: true, filled, total: questions.length, usedModel: aiRes.usedModel };
  };
})();
