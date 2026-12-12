(() => {
  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function cleanText(str) {
    return (str || "").replace(/\s+/g, " ").replace(/\s*\*\s*$/, "").trim();
  }

  function humanizeName(str) {
    if (!str) return "";
    // Ignore random UUID / hash names like "a1b2c3d4-e5f6-..."
    if (/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(str) || /^[a-z0-9_-]{24,}$/i.test(str)) {
      return "";
    }
    return cleanText(
      str.replace(/[_\-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2")
    );
  }

  // Deep querySelectorAll that pierces open Shadow DOM roots too
  function queryAllDeep(selector, root = document) {
    const results = [];
    const seen = new Set();

    function walk(node) {
      if (!node || !node.querySelectorAll) return;
      try {
        const matches = node.querySelectorAll(selector);
        for (const el of matches) {
          if (!seen.has(el)) {
            seen.add(el);
            results.push(el);
          }
        }
      } catch (_) {}

      const all = node.querySelectorAll("*");
      for (const el of all) {
        if (el.shadowRoot) walk(el.shadowRoot);
      }
    }

    walk(root);
    return results;
  }

  function isElementVisible(el) {
    if (!el || el.disabled || el.readOnly) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const rect = el.getBoundingClientRect();
    // Allow opacity:0 inputs if they still occupy layout space (very common in React/MUI/Coursera)
    if (rect.width > 0 && rect.height > 0) return true;
    return false;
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

  function isControlUsable(el) {
    if (!el || el.disabled) return false;
    if (isElementVisible(el)) return true;
    const label = getAssociatedLabelEl(el);
    if (label && isElementVisible(label)) return true;
    // Check immediate wrapper (MUI / Coursera / AntD / Tailwind peer-sr-only radios)
    const wrap = el.closest('[class*="option" i], [class*="choice" i], [class*="radio" i], [class*="checkbox" i], li');
    if (wrap && isElementVisible(wrap)) return true;
    return false;
  }

  function getLabelTextWithoutInputs(container) {
    if (!container) return "";
    const clone = container.cloneNode(true);
    clone.querySelectorAll("input, select, textarea, button, script, style, svg").forEach((n) => n.remove());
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

    // Coursera / LMS option container
    const optContainer = el.closest('.rc-Option, [data-testid*="option" i], [class*="option" i], [class*="choice" i], li');
    if (optContainer) {
      const cml = optContainer.querySelector('[data-testid="cml-viewer"], .rc-CML');
      if (cml && cleanText(cml.innerText)) return cleanText(cml.innerText);
      const txt = getLabelTextWithoutInputs(optContainer);
      if (txt && txt.length <= 400) return txt;
    }

    const next = el.nextElementSibling;
    if (next && ["SPAN", "DIV", "LABEL", "P"].includes(next.tagName)) {
      const txt = cleanText(next.innerText);
      if (txt && txt.length <= 250) return txt;
    }

    return cleanText(el.value) || "Option";
  }

  // Extract question text from a container, excluding option labels and inputs
  function extractPromptFromBlock(block, excludeEls = []) {
    if (!block) return "";

    // 1. Coursera / LMS explicit prompt nodes
    const explicitSelectors = [
      '[data-testid="prompt"] [data-testid="cml-viewer"]',
      '[data-testid="prompt"]',
      '.rc-FormPartsQuestion__contentCell [data-testid="cml-viewer"]',
      '.rc-FormPartsQuestion__contentCell .rc-CML',
      '[role="heading"]',
      '[data-automation-id="questionTitle"]',
      '.question-title',
      '.qtext',
      '.question_text',
      'legend',
      'h1, h2, h3, h4, h5, h6'
    ];

    for (const sel of explicitSelectors) {
      const nodes = Array.from(block.querySelectorAll(sel));
      for (const n of nodes) {
        if (excludeEls.some((ex) => n.contains(ex) || ex.contains(n))) continue;
        // Skip option CMLs inside labels/options
        if (n.closest('label, .rc-Option, [role="radio"], [role="checkbox"], [role="radiogroup"]')) continue;
        const txt = cleanText(n.innerText);
        if (txt && txt.length >= 2 && txt.length <= 1200) return txt;
      }
    }

    // 2. Fallback: clone block, strip options/inputs/buttons, read remaining prompt text
    const clone = block.cloneNode(true);
    clone
      .querySelectorAll(
        'input, select, textarea, button, script, style, svg, label, [role="radiogroup"], [role="radio"], [role="checkbox"], .rc-Option, [class*="option" i], [class*="choice" i]'
      )
      .forEach((n) => n.remove());

    const raw = cleanText(clone.innerText || clone.textContent);
    if (raw && raw.length >= 2 && raw.length <= 1200) return raw;
    return "";
  }

  // Climb upward from an element/group to find its enclosing question card WITHOUT swallowing other questions
  function findEnclosingQuestionPrompt(el, groupEls = []) {
    const allGroup = groupEls.length > 0 ? groupEls : [el];

    // Check explicit question wrappers first
    const knownCard = el.closest(
      '[data-testid^="part-Submission_"], .rc-FormPartsQuestion, .rc-FormPartsMcq, .rc-FormPartsCheckbox, .que, .question, .question_holder, [data-automation-id="questionItem"], fieldset, [role="listitem"]'
    );
    if (knownCard) {
      const txt = extractPromptFromBlock(knownCard, allGroup);
      if (txt) return txt;
    }

    // Climb up to 6 ancestors looking for a container that has a heading/prompt above this group
    let cur = el.parentElement;
    for (let depth = 0; depth < 6 && cur && cur !== document.body; depth++) {
      // Stop if this ancestor contains multiple distinct radio groups (means we climbed too high)
      const radioNames = new Set(
        Array.from(cur.querySelectorAll('input[type="radio"]'))
          .map((r) => r.name)
          .filter(Boolean)
      );
      if (radioNames.size > 1) break;

      const txt = extractPromptFromBlock(cur, allGroup);
      if (txt && txt.length >= 3) return txt;
      cur = cur.parentElement;
    }

    // Check previous sibling elements of the nearest radiogroup/group
    const groupWrap = el.closest('[role="radiogroup"], [role="group"], ul, ol') || el;
    let prev = groupWrap.previousElementSibling;
    for (let i = 0; i < 3 && prev; i++) {
      const txt = cleanText(prev.innerText);
      if (txt && txt.length >= 3 && txt.length <= 800) return txt;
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

    const prompt = findEnclosingQuestionPrompt(el, [el]);
    if (prompt) return prompt;

    const placeholder = cleanText(el.getAttribute("placeholder"));
    if (placeholder) return placeholder;

    const title = cleanText(el.getAttribute("title"));
    if (title) return title;

    const nameOrId = humanizeName(el.getAttribute("name") || el.id);
    if (nameOrId) return nameOrId;

    return "Untitled Field";
  }

  // React / Vue / Angular safe value setter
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

  // Safe React click that avoids double-toggling checkboxes
  function clickChoiceControl(el, desiredChecked = true) {
    if (el.tagName === "INPUT" && (el.type === "radio" || el.type === "checkbox")) {
      if (el.checked === desiredChecked) return;

      // Prefer clicking the native input directly if it's clickable; otherwise click its label
      const label = getAssociatedLabelEl(el);
      if (isElementVisible(el)) {
        el.click();
      } else if (label) {
        label.click();
      } else {
        el.click();
      }

      // If React/custom handler didn't flip .checked on first click, try the alternate target once
      if (el.checked !== desiredChecked) {
        if (label && isElementVisible(el)) {
          label.click();
        } else {
          el.checked = desiredChecked;
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
        }
      }
      return;
    }

    // ARIA radio/checkbox div
    const isChecked = el.getAttribute("aria-checked") === "true";
    if (isChecked !== desiredChecked) {
      el.click();
    }
  }

  // ==========================================================
  // ENGINE 1: Dedicated Coursera Quiz Scraper
  // ==========================================================
  function scrapeCourseraQuiz() {
    const questionBlocks = Array.from(
      document.querySelectorAll(
        '[data-testid^="part-Submission_"], .rc-FormPartsQuestion'
      )
    );

    // Deduplicate nested matches (e.g., part-Submission_ inside .rc-FormPartsQuestion or vice versa)
    const topBlocks = questionBlocks.filter(
      (b) => !questionBlocks.some((other) => other !== b && other.contains(b))
    );

    if (topBlocks.length === 0) return { questions: [], nodeMap: new Map() };

    const questions = [];
    const nodeMap = new Map();
    let idx = 0;

    for (const block of topBlocks) {
      const radios = Array.from(block.querySelectorAll('input[type="radio"]')).filter((r) => !r.disabled);
      const checkboxes = Array.from(block.querySelectorAll('input[type="checkbox"]')).filter((c) => !c.disabled);
      const textInput = block.querySelector(
        'input[type="text"], input[type="number"], input[type="email"], textarea'
      );

      // Extract question prompt from the block (excluding option containers)
      const qText = extractPromptFromBlock(block, [...radios, ...checkboxes, ...(textInput ? [textInput] : [])]);
      if (!qText) continue;

      if (radios.length > 0) {
        const options = [];
        const optionMap = [];
        radios.forEach((r) => {
          const optText = getOptionLabel(r);
          options.push(optText);
          optionMap.push({ el: r, label: optText });
        });
        questions.push({ index: idx, type: "radio", question: qText, options });
        nodeMap.set(idx, { engine: "universal", type: "radio", optionMap });
        idx++;
      } else if (checkboxes.length > 0) {
        const options = [];
        const optionMap = [];
        checkboxes.forEach((c) => {
          const optText = getOptionLabel(c);
          options.push(optText);
          optionMap.push({ el: c, label: optText });
        });
        questions.push({ index: idx, type: "checkbox", question: qText, options });
        nodeMap.set(idx, { engine: "universal", type: "checkbox", optionMap });
        idx++;
      } else if (textInput && !textInput.disabled) {
        const t = textInput.type === "number" ? "number" : "text";
        questions.push({ index: idx, type: t, question: qText });
        nodeMap.set(idx, { engine: "universal", type: "text", input: textInput });
        idx++;
      }
    }

    return { questions, nodeMap };
  }

  // ==========================================================
  // ENGINE 2: Dedicated Google Forms Scraper
  // ==========================================================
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

  // ==========================================================
  // ENGINE 3: Universal Web Form & LMS Quiz Scraper (Shadow DOM aware)
  // ==========================================================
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

    // 1. Native Radio Groups (grouped by name or nearest radiogroup/fieldset/question block)
    const allRadios = queryAllDeep('input[type="radio"]').filter(isControlUsable);
    const radioGroups = new Map();
    const groupNodes = [];

    allRadios.forEach((r) => {
      visited.add(r);
      let key;
      if (r.name) {
        key = `name:${r.name}`;
      } else {
        const grp = r.closest('[role="radiogroup"], fieldset, .question, .que, [class*="question" i], [data-testid^="part-"]');
        if (grp) {
          let gid = groupNodes.indexOf(grp);
          if (gid === -1) {
            gid = groupNodes.length;
            groupNodes.push(grp);
          }
          key = `grp:${gid}`;
        } else {
          key = `parent:${r.parentElement?.parentElement?.tagName || "root"}`;
        }
      }
      if (!radioGroups.has(key)) radioGroups.set(key, []);
      radioGroups.get(key).push(r);
    });

    radioGroups.forEach((radios) => {
      if (radios.length === 0) return;
      const qLabel =
        findEnclosingQuestionPrompt(radios[0], radios) ||
        humanizeName(radios[0].name) ||
        "Select an option";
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

    // 2. Native Checkboxes
    const allCheckboxes = queryAllDeep('input[type="checkbox"]').filter(isControlUsable);
    const cbGroups = new Map();
    const standaloneCbs = [];

    const cbContainerSel =
      '[data-testid^="part-"], .rc-FormPartsQuestion, .que, .question, [class*="question" i], fieldset, [role="group"], [data-automation-id="questionItem"]';

    allCheckboxes.forEach((cb) => {
      visited.add(cb);
      if (cb.name) {
        const sameName = allCheckboxes.filter((x) => x.name === cb.name);
        if (sameName.length > 1) {
          const k = `name:${cb.name}`;
          if (!cbGroups.has(k)) cbGroups.set(k, []);
          cbGroups.get(k).push(cb);
          return;
        }
      }
      const container = cb.closest(cbContainerSel);
      if (container) {
        const siblings = allCheckboxes.filter((x) => x.closest(cbContainerSel) === container);
        if (siblings.length > 1) {
          if (!cbGroups.has(container)) cbGroups.set(container, []);
          cbGroups.get(container).push(cb);
          return;
        }
      }
      standaloneCbs.push(cb);
    });

    cbGroups.forEach((cbs) => {
      const qLabel =
        findEnclosingQuestionPrompt(cbs[0], cbs) ||
        humanizeName(cbs[0].name) ||
        "Select all that apply";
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

    // 3. Native <select> Dropdowns
    const selects = queryAllDeep("select").filter(isElementVisible);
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

    // 4. Custom ARIA Radio Groups (Typeform, Tally, React UI kits, MS Forms custom widgets)
    const ariaRadioGroups = queryAllDeep('[role="radiogroup"]').filter(isElementVisible);
    ariaRadioGroups.forEach((group) => {
      if (group.querySelector('input[type="radio"]')) return;
      const radios = Array.from(group.querySelectorAll('[role="radio"]')).filter(isElementVisible);
      if (radios.length === 0) return;
      radios.forEach((r) => visited.add(r));

      const qLabel =
        getAriaLabelledByText(group) ||
        cleanText(group.getAttribute("aria-label")) ||
        findEnclosingQuestionPrompt(group, radios) ||
        "Choose an option";

      const options = radios.map((r) => cleanText(r.getAttribute("aria-label") || r.innerText)).filter(Boolean);
      if (options.length === 0) return;

      questions.push({ index: idx, type: "radio", question: qLabel, options });
      nodeMap.set(idx, { engine: "aria", type: "radio", elements: radios });
      idx++;
    });

    // 5. Native Text, Email, Tel, Number, URL, Date, Time Inputs & Textareas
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

    const textInputs = queryAllDeep(textSelector).filter(
      (el) => !visited.has(el) && isElementVisible(el) && !isLikelySiteSearch(el)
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

    // 6. Contenteditable textboxes inside forms/quizzes
    const editables = queryAllDeep('form [contenteditable="true"], [role="textbox"][contenteditable="true"]').filter(
      (el) => !visited.has(el) && isElementVisible(el)
    );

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
    const host = window.location.hostname;

    if (host === "docs.google.com" && window.location.pathname.includes("/forms")) {
      const gf = scrapeGoogleForm();
      if (gf.questions.length > 0) return { ...gf, mode: "google forms" };
    }

    if (host.includes("coursera.org")) {
      const cq = scrapeCourseraQuiz();
      if (cq.questions.length > 0) return { ...cq, mode: "coursera" };
    }

    const uni = scrapeUniversalForm();
    return { ...uni, mode: host.includes("coursera.org") ? "coursera-uni" : "universal" };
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
    if (!x || !y) return false;
    return x === y || x.includes(y) || y.includes(x);
  }

  window.__ashFireScan = () => {
    const { questions, mode } = scrapeForm();
    return { count: questions.length, mode };
  };

  window.__ashFireRun = async (action, providerOverride = null) => {
    const { questions, nodeMap } = scrapeForm();

    if (questions.length === 0) {
      return { ok: false, error: "No supported form or quiz fields found on this page." };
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
        clickChoiceControl(target.el, shouldCheck);
        filled++;
      } else if (target.engine === "universal" && target.type === "radio") {
        const match = target.optionMap.find(
          (o) => fuzzyMatch(o.label, item.answer) || fuzzyMatch(o.el.value, item.answer)
        );
        if (match) {
          clickChoiceControl(match.el, true);
          filled++;
        }
      } else if (target.engine === "universal" && target.type === "checkbox") {
        const wanted = Array.isArray(item.answer) ? item.answer : [item.answer];
        let matchedAny = false;
        target.optionMap.forEach((o) => {
          const shouldCheck = wanted.some((w) => fuzzyMatch(o.label, w) || fuzzyMatch(o.el.value, w));
          if (shouldCheck) {
            clickChoiceControl(o.el, true);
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
          clickChoiceControl(match, true);
          filled++;
        }
      } else if (target.type === "checkbox") {
        const wanted = Array.isArray(item.answer) ? item.answer : [item.answer];
        let matchedAny = false;
        target.elements.forEach((el) => {
          const val = el.getAttribute("data-answer-value") || el.getAttribute("aria-label") || el.innerText || "";
          const shouldCheck = wanted.some((w) => fuzzyMatch(val, w));
          if (shouldCheck) {
            clickChoiceControl(el, true);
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
