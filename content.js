(() => {
  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function cleanText(str) {
    return (str || "").replace(/\s+/g, " ").replace(/\s*\*\s*$/, "").trim();
  }

  function humanizeName(str) {
    return cleanText(
      (str || "")
        .replace(/[_\-]+/g, " ")
        .replace(/([a-z])([A-Z])/g, "$1 $2")
    );
  }

  function isVisible(el) {
    if (!el || el.disabled || el.readOnly) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function isControlUsable(el) {
    if (!el || el.disabled) return false;
    if (isVisible(el)) return true;
    const label = getAssociatedLabelEl(el);
    return !!(label && isVisible(label));
  }

  function getAssociatedLabelEl(el) {
    if (el.id) {
      try {
        const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (lbl) return lbl;
      } catch (_) {}
    }
    return el.closest("label");
  }

  function getLabelTextWithoutInputs(labelEl) {
    if (!labelEl) return "";
    const clone = labelEl.cloneNode(true);
    clone.querySelectorAll("input, select, textarea, button, script, style").forEach((n) => n.remove());
    return cleanText(clone.innerText || clone.textContent);
  }

  function getAriaLabelledByText(el) {
    const ids = (el.getAttribute("aria-labelledby") || "").trim().split(/\s+/).filter(Boolean);
    if (ids.length === 0) return "";
    return cleanText(
      ids
        .map((id) => document.getElementById(id)?.innerText || "")
        .filter(Boolean)
        .join(" ")
    );
  }

  function findContainerQuestionText(el) {
    const container = el.closest(
      'fieldset, [role="listitem"], [role="group"], [role="radiogroup"], .form-group, .field, .question, [class*="question" i], [class*="field" i], [data-automation-id="questionItem"], tr, li'
    );
    if (!container) return "";

    const legend = container.querySelector(":scope > legend");
    if (legend && cleanText(legend.innerText)) return cleanText(legend.innerText);

    const heading = container.querySelector(
      '[role="heading"], h1, h2, h3, h4, h5, h6, [data-automation-id="questionTitle"], .question-title, .field-label, .form-label, label'
    );
    if (heading && !heading.contains(el)) {
      const txt = cleanText(heading.innerText);
      if (txt && txt.length <= 400) return txt;
    }

    let prev = el.previousElementSibling;
    while (prev) {
      if (["LABEL", "P", "SPAN", "DIV", "H1", "H2", "H3", "H4", "H5", "H6", "STRONG"].includes(prev.tagName)) {
        const txt = cleanText(prev.innerText);
        if (txt && txt.length <= 300) return txt;
      }
      prev = prev.previousElementSibling;
    }
    return "";
  }

  function getFieldLabel(el) {
    const byId = getAriaLabelledByText(el);
    if (byId) return byId;

    const aria = cleanText(el.getAttribute("aria-label"));
    if (aria) return aria;

    const assocLabel = getAssociatedLabelEl(el);
    if (assocLabel) {
      const txt = getLabelTextWithoutInputs(assocLabel);
      if (txt) return txt;
    }

    const containerTxt = findContainerQuestionText(el);
    if (containerTxt) return containerTxt;

    const placeholder = cleanText(el.getAttribute("placeholder"));
    if (placeholder) return placeholder;

    const title = cleanText(el.getAttribute("title"));
    if (title) return title;

    const nameOrId = humanizeName(el.getAttribute("name") || el.id);
    if (nameOrId) return nameOrId;

    return "Untitled Field";
  }

  function getOptionLabel(el) {
    const assocLabel = getAssociatedLabelEl(el);
    if (assocLabel) {
      const txt = getLabelTextWithoutInputs(assocLabel);
      if (txt) return txt;
    }
    const byId = getAriaLabelledByText(el);
    if (byId) return byId;

    const aria = cleanText(el.getAttribute("aria-label"));
    if (aria) return aria;

    const next = el.nextElementSibling;
    if (next && ["SPAN", "DIV", "LABEL", "P"].includes(next.tagName)) {
      const txt = cleanText(next.innerText);
      if (txt && txt.length <= 200) return txt;
    }

    return cleanText(el.value) || "Option";
  }

  function setNativeValue(el, value) {
    if (el.isContentEditable) {
      el.focus();
      el.innerText = value;
      el.dispatchEvent(new InputEvent("input", { bubbles: true, data: value }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      el.blur();
      return;
    }

    let proto = window.HTMLInputElement.prototype;
    if (el.tagName === "TEXTAREA") proto = window.HTMLTextAreaElement.prototype;
    else if (el.tagName === "SELECT") proto = window.HTMLSelectElement.prototype;

    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;

    el.focus();
    if (setter) setter.call(el, value);
    else el.value = value;

    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.blur();
  }

  function clickControl(el) {
    if (isVisible(el)) {
      el.click();
    } else {
      const label = getAssociatedLabelEl(el);
      if (label) label.click();
      else el.click();
    }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function scrapeGoogleForm() {
    const questionNodes = Array.from(document.querySelectorAll('div[role="listitem"]'));
    const questions = [];
    const nodeMap = new Map();

    questionNodes.forEach((node, idx) => {
      const heading = node.querySelector('[role="heading"]');
      if (!heading) return;

      const text = cleanText(heading.innerText);
      if (!text) return;

      const radios = Array.from(node.querySelectorAll('[role="radio"]'));
      const checkboxes = Array.from(node.querySelectorAll('[role="checkbox"]'));
      const listbox = node.querySelector('[role="listbox"]');
      const textInput = node.querySelector(
        'input[type="text"], input[type="email"], input[type="tel"], input[type="number"], input[type="date"], input[type="time"], input[type="url"], textarea'
      );

      if (radios.length > 0) {
        const options = radios
          .map((r) => cleanText(r.getAttribute("data-value") || r.getAttribute("aria-label") || r.innerText))
          .filter(Boolean);
        questions.push({ index: idx, type: "radio", question: text, options });
        nodeMap.set(idx, { engine: "google", type: "radio", elements: radios });
      } else if (checkboxes.length > 0) {
        const options = checkboxes
          .map((c) => cleanText(c.getAttribute("data-answer-value") || c.getAttribute("aria-label") || c.innerText))
          .filter(Boolean);
        questions.push({ index: idx, type: "checkbox", question: text, options });
        nodeMap.set(idx, { engine: "google", type: "checkbox", elements: checkboxes });
      } else if (listbox) {
        const options = Array.from(listbox.querySelectorAll('[role="option"]'))
          .map((o) => cleanText(o.getAttribute("data-value") || o.innerText))
          .filter((v) => v && v.toLowerCase() !== "choose");
        questions.push({ index: idx, type: "dropdown", question: text, options });
        nodeMap.set(idx, { engine: "google", type: "dropdown", listbox });
      } else if (textInput) {
        const t = textInput.type === "date" ? "date" : textInput.type === "time" ? "time" : "text";
        questions.push({ index: idx, type: t, question: text });
        nodeMap.set(idx, { engine: "google", type: "text", input: textInput });
      }
    });

    return { questions, nodeMap };
  }

  function scrapeUniversalForm() {
    const questions = [];
    const nodeMap = new Map();
    const visited = new Set();
    let idx = 0;

    function isLikelySiteSearch(el) {
      if (el.type === "search" || el.getAttribute("role") === "searchbox") return true;
      if (el.closest("nav, header, [role='search']")) {
        const hint = ((el.placeholder || "") + " " + (el.name || "") + " " + (el.getAttribute("aria-label") || "")).toLowerCase();
        if (hint.includes("search")) return true;
      }
      return false;
    }

    const allRadios = Array.from(document.querySelectorAll('input[type="radio"]')).filter(isControlUsable);
    const radioGroups = new Map();
    allRadios.forEach((r) => {
      const groupKey = r.name
        ? `name:${r.name}`
        : `parent:${Array.from(document.querySelectorAll("fieldset, [role='radiogroup'], form")).indexOf(
            r.closest("fieldset, [role='radiogroup'], form")
          )}`;
      if (!radioGroups.has(groupKey)) radioGroups.set(groupKey, []);
      radioGroups.get(groupKey).push(r);
      visited.add(r);
    });

    radioGroups.forEach((radios) => {
      if (radios.length === 0) return;
      const qLabel = findContainerQuestionText(radios[0]) || humanizeName(radios[0].name) || "Select an option";
      const options = [];
      const optionMap = [];
      radios.forEach((r) => {
        const optText = getOptionLabel(r);
        options.push(optText);
        optionMap.push({ el: r, label: optText });
      });
      questions.push({ index: idx, type: "radio", question: qLabel, options });
      nodeMap.set(idx, { engine: "universal", type: "radio", optionMap });
      idx++;
    });

    const allCheckboxes = Array.from(document.querySelectorAll('input[type="checkbox"]')).filter(isControlUsable);
    const cbGroups = new Map();
    const standaloneCbs = [];

    allCheckboxes.forEach((cb) => {
      visited.add(cb);
      const container = cb.closest("fieldset, [role='group'], .question, [class*='question' i], [data-automation-id='questionItem']");
      if (cb.name) {
        const sameName = allCheckboxes.filter((x) => x.name === cb.name);
        if (sameName.length > 1) {
          const k = `name:${cb.name}`;
          if (!cbGroups.has(k)) cbGroups.set(k, []);
          cbGroups.get(k).push(cb);
          return;
        }
      }
      if (container) {
        const siblings = allCheckboxes.filter((x) => x.closest("fieldset, [role='group'], .question, [class*='question' i], [data-automation-id='questionItem']") === container);
        if (siblings.length > 1) {
          if (!cbGroups.has(container)) cbGroups.set(container, []);
          cbGroups.get(container).push(cb);
          return;
        }
      }
      standaloneCbs.push(cb);
    });

    cbGroups.forEach((cbs) => {
      const qLabel = findContainerQuestionText(cbs[0]) || humanizeName(cbs[0].name) || "Select all that apply";
      const options = [];
      const optionMap = [];
      cbs.forEach((cb) => {
        const optText = getOptionLabel(cb);
        options.push(optText);
        optionMap.push({ el: cb, label: optText });
      });
      questions.push({ index: idx, type: "checkbox", question: qLabel, options });
      nodeMap.set(idx, { engine: "universal", type: "checkbox", optionMap });
      idx++;
    });

    standaloneCbs.forEach((cb) => {
      const label = getOptionLabel(cb) || getFieldLabel(cb);
      questions.push({ index: idx, type: "single_checkbox", question: label });
      nodeMap.set(idx, { engine: "universal", type: "single_checkbox", el: cb });
      idx++;
    });

    const selects = Array.from(document.querySelectorAll("select")).filter(isVisible);
    selects.forEach((sel) => {
      visited.add(sel);
      const qLabel = getFieldLabel(sel);
      const opts = Array.from(sel.options)
        .filter((o) => !o.disabled && cleanText(o.text) && !(o.value === "" && o.index === 0))
        .map((o) => ({ text: cleanText(o.text), value: o.value }));
      if (opts.length === 0) return;

      questions.push({
        index: idx,
        type: "dropdown",
        question: qLabel,
        options: opts.map((o) => o.text)
      });
      nodeMap.set(idx, { engine: "universal", type: "select", el: sel, opts });
      idx++;
    });

    const ariaRadioGroups = Array.from(document.querySelectorAll('[role="radiogroup"]')).filter(isVisible);
    ariaRadioGroups.forEach((group) => {
      if (group.querySelector('input[type="radio"]')) return;
      const radios = Array.from(group.querySelectorAll('[role="radio"]')).filter(isVisible);
      if (radios.length === 0) return;
      radios.forEach((r) => visited.add(r));

      const qLabel =
        getAriaLabelledByText(group) ||
        cleanText(group.getAttribute("aria-label")) ||
        findContainerQuestionText(group) ||
        "Choose an option";

      const options = radios.map((r) => cleanText(r.getAttribute("aria-label") || r.innerText)).filter(Boolean);
      if (options.length === 0) return;

      questions.push({ index: idx, type: "radio", question: qLabel, options });
      nodeMap.set(idx, { engine: "aria", type: "radio", elements: radios });
      idx++;
    });

    const textSelector = [
      'input:not([type])',
      'input[type="text"]',
      'input[type="email"]',
      'input[type="tel"]',
      'input[type="number"]',
      'input[type="url"]',
      'input[type="date"]',
      'input[type="time"]',
      'textarea'
    ].join(", ");

    const textInputs = Array.from(document.querySelectorAll(textSelector)).filter(
      (el) => !visited.has(el) && isVisible(el) && !isLikelySiteSearch(el)
    );

    textInputs.forEach((el) => {
      visited.add(el);
      const qLabel = getFieldLabel(el);
      let fieldType = "text";
      if (el.type === "date") fieldType = "date";
      else if (el.type === "time") fieldType = "time";
      else if (el.type === "number") fieldType = "number";

      questions.push({ index: idx, type: fieldType, question: qLabel });
      nodeMap.set(idx, { engine: "universal", type: "text", input: el });
      idx++;
    });

    const editables = Array.from(
      document.querySelectorAll('form [contenteditable="true"], [role="textbox"][contenteditable="true"]')
    ).filter((el) => !visited.has(el) && isVisible(el));

    editables.forEach((el) => {
      visited.add(el);
      const qLabel = getFieldLabel(el);
      questions.push({ index: idx, type: "text", question: qLabel });
      nodeMap.set(idx, { engine: "universal", type: "text", input: el });
      idx++;
    });

    return { questions, nodeMap };
  }

  function scrapeForm() {
    if (window.location.hostname === "docs.google.com" && window.location.pathname.includes("/forms")) {
      const gf = scrapeGoogleForm();
      if (gf.questions.length > 0) return gf;
    }
    return scrapeUniversalForm();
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
        } else if (q.type === "single_checkbox") {
          block += `\n   [Checkbox: Yes/No]`;
        } else {
          block += `\n   [${q.type.toUpperCase()} Answer]`;
        }
        return block;
      })
      .join("\n\n");
  }

  function fuzzyMatch(a, b) {
    const x = cleanText(String(a)).toLowerCase();
    const y = cleanText(String(b)).toLowerCase();
    return x === y || x.includes(y) || y.includes(x);
  }

  window.__ashFireScan = () => {
    const { questions } = scrapeForm();
    return { count: questions.length };
  };

  window.__ashFireRun = async (action, providerOverride = null) => {
    const { questions, nodeMap } = scrapeForm();

    if (questions.length === 0) {
      return { ok: false, error: "No supported form fields found on this page." };
    }

    if (action === "copy") {
      return {
        ok: true,
        count: questions.length,
        text: formatQuestionsText(questions)
      };
    }

    const aiRes = await new Promise((resolve) => {
      chrome.runtime.sendMessage(
        {
          type: "SOLVE_FORM",
          questions,
          providerOverride,
          pageTitle: document.title,
          pageUrl: window.location.href
        },
        resolve
      );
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
      } else if (target.type === "select") {
        const match = target.opts.find((o) => fuzzyMatch(o.text, item.answer) || fuzzyMatch(o.value, item.answer));
        if (match) {
          setNativeValue(target.el, match.value);
          filled++;
        }
      } else if (target.type === "single_checkbox") {
        const shouldCheck =
          item.answer === true ||
          String(item.answer).toLowerCase() === "true" ||
          String(item.answer).toLowerCase() === "yes";
        if (target.el.checked !== shouldCheck) {
          clickControl(target.el);
        }
        filled++;
      } else if (target.engine === "universal" && target.type === "radio") {
        const match = target.optionMap.find((o) => fuzzyMatch(o.label, item.answer) || fuzzyMatch(o.el.value, item.answer));
        if (match) {
          if (!match.el.checked) clickControl(match.el);
          filled++;
        }
      } else if (target.engine === "universal" && target.type === "checkbox") {
        const wanted = Array.isArray(item.answer) ? item.answer : [item.answer];
        let matchedAny = false;
        target.optionMap.forEach((o) => {
          const shouldCheck = wanted.some((w) => fuzzyMatch(o.label, w) || fuzzyMatch(o.el.value, w));
          if (shouldCheck && !o.el.checked) {
            clickControl(o.el);
            matchedAny = true;
          } else if (shouldCheck && o.el.checked) {
            matchedAny = true;
          }
        });
        if (matchedAny) filled++;
      } else if (target.type === "radio") {
        const match = target.elements.find((el) => {
          const val = el.getAttribute("data-value") || el.getAttribute("aria-label") || el.innerText || "";
          return fuzzyMatch(val, item.answer);
        });
        if (match) {
          if (match.getAttribute("aria-checked") !== "true") match.click();
          filled++;
        }
      } else if (target.type === "checkbox") {
        const wanted = Array.isArray(item.answer) ? item.answer : [item.answer];
        let matchedAny = false;
        target.elements.forEach((el) => {
          const val = el.getAttribute("data-answer-value") || el.getAttribute("aria-label") || el.innerText || "";
          const shouldCheck = wanted.some((w) => fuzzyMatch(val, w));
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
        target.listbox.click();
        await sleep(250);
        const opts = Array.from(document.querySelectorAll('div[role="option"]'));
        const match = opts.find((o) => {
          const val = o.getAttribute("data-value") || o.innerText || "";
          return fuzzyMatch(val, item.answer);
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
