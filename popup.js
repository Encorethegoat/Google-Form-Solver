const PROVIDER_META = {
  free_cloud: {
    label: "ASHFIRE FREE AI",
    model: "openai",
    info: "<b>AshFire Free AI:</b> Solves forms & quizzes silently in the background with <b>zero API key</b> and <b>zero new tabs</b>."
  },
  chrome_nano: {
    label: "CHROME BUILT-IN AI",
    model: "gemini-nano",
    info: "<b>Chrome Built-in AI:</b> Runs locally inside Chrome (Gemini Nano) — no API key, works offline once downloaded."
  },
  offline_profile: {
    label: "OFFLINE PROFILE",
    model: "offline",
    info: "<b>Offline Profile:</b> Instantly fills personal fields from your Profile tab with zero network calls."
  },
  groq: {
    label: "GROQ API",
    model: "llama-3.3-70b-versatile",
    url: "https://api.groq.com/openai/v1/chat/completions"
  },
  gemini: {
    label: "GEMINI API",
    model: "gemini-3.8-flash",
    url: ""
  },
  openai: {
    label: "OPENAI API",
    model: "gpt-4o-mini",
    url: "https://api.openai.com/v1/chat/completions"
  },
  openrouter: {
    label: "OPENROUTER API",
    model: "google/gemini-3.5-flash-lite",
    url: "https://openrouter.ai/api/v1/chat/completions"
  },
  anthropic: {
    label: "CLAUDE API",
    model: "claude-3-5-haiku-latest",
    url: "https://api.anthropic.com/v1/messages"
  },
  custom: {
    label: "CUSTOM API",
    model: "llama3.2",
    url: "http://localhost:11434/v1/chat/completions"
  }
};

const NO_KEY_PROVIDERS = new Set(["free_cloud", "chrome_nano", "offline_profile"]);

const themeToggle = document.getElementById("themeToggle");
const tabBtns = Array.from(document.querySelectorAll(".tab-btn"));
const panels = {
  solve: document.getElementById("tab-solve"),
  engine: document.getElementById("tab-engine"),
  profile: document.getElementById("tab-profile")
};

const activeEngineLabel = document.getElementById("activeEngineLabel");
const goEngineBtn = document.getElementById("goEngineBtn");
const scanDot = document.getElementById("scanDot");
const scanLabel = document.getElementById("scanLabel");
const rescanBtn = document.getElementById("rescanBtn");
const solveBtn = document.getElementById("solveBtn");
const copyBtn = document.getElementById("copyBtn");
const quickFillBtn = document.getElementById("quickFillBtn");

const providerEl = document.getElementById("provider");
const freeModeInfo = document.getElementById("freeModeInfo");
const apiSection = document.getElementById("apiSection");
const customUrlWrap = document.getElementById("customUrlWrap");
const customUrlEl = document.getElementById("customUrl");
const apiKeyEl = document.getElementById("apiKey");
const toggleKeyBtn = document.getElementById("toggleKey");
const modelEl = document.getElementById("model");
const saveEngineBtn = document.getElementById("saveEngineBtn");

const pName = document.getElementById("pName");
const pPhone = document.getElementById("pPhone");
const pEmail = document.getElementById("pEmail");
const pRoll = document.getElementById("pRoll");
const pBranch = document.getElementById("pBranch");
const pCollege = document.getElementById("pCollege");
const pExtra = document.getElementById("pExtra");
const saveProfileBtn = document.getElementById("saveProfileBtn");

const statusBox = document.getElementById("statusBox");
const statusTag = document.getElementById("statusTag");
const statusMsg = document.getElementById("statusMsg");

function setStatus(msg, type = "ready") {
  statusMsg.textContent = msg;
  statusBox.className = `console mono ${type}`;
  if (type === "success") statusTag.textContent = "DONE";
  else if (type === "error") statusTag.textContent = "ERR";
  else if (type === "loading") statusTag.textContent = "RUN";
  else statusTag.textContent = "READY";
}

function switchTab(name) {
  tabBtns.forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  Object.entries(panels).forEach(([k, el]) => el.classList.toggle("active", k === name));
}

tabBtns.forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));
goEngineBtn.addEventListener("click", () => switchTab("engine"));

function applyTheme(theme) {
  const t = theme === "light" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", t);
  themeToggle.textContent = t === "dark" ? "LIGHT" : "DARK";
}

themeToggle.addEventListener("click", () => {
  const cur = document.documentElement.getAttribute("data-theme") || "dark";
  const next = cur === "dark" ? "light" : "dark";
  applyTheme(next);
  chrome.storage.local.set({ theme: next });
});

function buildContextString() {
  const lines = [];
  if (pName.value.trim()) lines.push(`Name: ${pName.value.trim()}`);
  if (pEmail.value.trim()) lines.push(`Email: ${pEmail.value.trim()}`);
  if (pPhone.value.trim()) lines.push(`Phone: ${pPhone.value.trim()}`);
  if (pRoll.value.trim()) lines.push(`PRN / Roll: ${pRoll.value.trim()}`);
  if (pBranch.value.trim()) lines.push(`Branch / Division: ${pBranch.value.trim()}`);
  if (pCollege.value.trim()) lines.push(`College: ${pCollege.value.trim()}`);
  if (pExtra.value.trim()) lines.push(pExtra.value.trim());
  return lines.join("\n");
}

function updateEngineUI(autoFillDefaults = false) {
  const p = providerEl.value;
  const meta = PROVIDER_META[p] || PROVIDER_META.free_cloud;
  const isNoKey = NO_KEY_PROVIDERS.has(p);

  freeModeInfo.classList.toggle("hidden", !isNoKey);
  apiSection.classList.toggle("hidden", isNoKey);

  if (isNoKey) {
    freeModeInfo.innerHTML = meta.info || "";
    activeEngineLabel.textContent = meta.label;
  } else {
    customUrlWrap.classList.toggle("hidden", p !== "custom");
    if (autoFillDefaults) {
      modelEl.value = meta.model;
      if (p === "custom" && !customUrlEl.value.trim()) {
        customUrlEl.value = meta.url;
      }
    }
    const m = modelEl.value.trim() || meta.model;
    activeEngineLabel.textContent = `${meta.label} • ${m}`;
  }
}

providerEl.addEventListener("change", () => updateEngineUI(true));
modelEl.addEventListener("input", () => updateEngineUI(false));

toggleKeyBtn.addEventListener("click", () => {
  apiKeyEl.type = apiKeyEl.type === "password" ? "text" : "password";
});

function saveAllSettings() {
  const prov = providerEl.value;
  const meta = PROVIDER_META[prov] || PROVIDER_META.free_cloud;
  const cleanModel = (modelEl.value || "").trim().replace(/^models\//i, "") || meta.model;
  if (!NO_KEY_PROVIDERS.has(prov)) modelEl.value = cleanModel;

  const profileObj = {
    name: pName.value.trim(),
    phone: pPhone.value.trim(),
    email: pEmail.value.trim(),
    roll: pRoll.value.trim(),
    branch: pBranch.value.trim(),
    college: pCollege.value.trim(),
    extra: pExtra.value.trim()
  };

  return new Promise((resolve) => {
    chrome.storage.local.set(
      {
        provider: prov,
        apiKey: apiKeyEl.value.trim(),
        model: cleanModel,
        customUrl: customUrlEl.value.trim(),
        profile: profileObj,
        context: buildContextString()
      },
      () => {
        updateEngineUI(false);
        resolve();
      }
    );
  });
}

saveEngineBtn.addEventListener("click", async () => {
  await saveAllSettings();
  setStatus("Engine settings saved.", "success");
  switchTab("solve");
});

saveProfileBtn.addEventListener("click", async () => {
  await saveAllSettings();
  setStatus("Profile saved.", "success");
  switchTab("solve");
});

async function getActiveWebTab(silent = false) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.url) {
    if (!silent) setStatus("No active tab found.", "error");
    return null;
  }
  const blocked = ["chrome://", "chrome-extension://", "edge://", "about:", "https://chromewebstore.google.com"];
  if (blocked.some((prefix) => tab.url.startsWith(prefix))) {
    if (!silent) setStatus("Open a real website with a form or quiz first.", "error");
    return null;
  }
  return tab;
}

async function injectAndScan(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    files: ["content.js"]
  });

  const scans = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: () => (window.__ashFireScan ? window.__ashFireScan() : { count: 0, mode: "none" })
  });

  return scans
    .filter((r) => r?.result?.count > 0)
    .sort((a, b) => b.result.count - a.result.count);
}

async function liveScanPage() {
  scanLabel.textContent = "SCANNING PAGE...";
  scanDot.style.background = "var(--yellow)";
  try {
    const tab = await getActiveWebTab(true);
    if (!tab) {
      scanLabel.textContent = "NOT A WEB FORM PAGE";
      scanDot.style.background = "var(--pink)";
      return;
    }
    const frames = await injectAndScan(tab.id);
    const total = frames.reduce((sum, f) => sum + (f.result?.count || 0), 0);
    const mode = frames[0]?.result?.mode || "universal";
    if (total > 0) {
      scanLabel.textContent = `FOUND ${total} FIELD${total === 1 ? "" : "S"} (${mode.toUpperCase()})`;
      scanDot.style.background = "var(--mint)";
    } else {
      scanLabel.textContent = "0 FIELDS DETECTED";
      scanDot.style.background = "var(--pink)";
    }
  } catch (err) {
    scanLabel.textContent = "SCAN BLOCKED ON THIS TAB";
    scanDot.style.background = "var(--pink)";
  }
}

rescanBtn.addEventListener("click", liveScanPage);

chrome.storage.local.get(
  ["provider", "apiKey", "model", "customUrl", "profile", "context", "theme"],
  (data) => {
    applyTheme(data.theme || "dark");
    const prov = PROVIDER_META[data.provider] ? data.provider : "free_cloud";
    providerEl.value = prov;
    if (data.apiKey) apiKeyEl.value = data.apiKey;
    modelEl.value = data.model || PROVIDER_META[prov].model;
    if (data.customUrl) customUrlEl.value = data.customUrl;

    if (data.profile) {
      pName.value = data.profile.name || "";
      pPhone.value = data.profile.phone || "";
      pEmail.value = data.profile.email || "";
      pRoll.value = data.profile.roll || "";
      pBranch.value = data.profile.branch || "";
      pCollege.value = data.profile.college || "";
      pExtra.value = data.profile.extra || "";
    } else if (data.context) {
      pExtra.value = data.context;
    }

    updateEngineUI(false);
    liveScanPage();
  }
);

async function runAcrossFrames(tabId, action, providerOverride = null) {
  const activeFrames = await injectAndScan(tabId);

  if (activeFrames.length === 0) {
    return { ok: false, error: "0 form/quiz fields detected on this page." };
  }

  if (action === "copy") {
    const blocks = [];
    let totalCount = 0;
    for (const frame of activeFrames) {
      const resArr = await chrome.scripting.executeScript({
        target: { tabId, frameIds: [frame.frameId] },
        func: () => window.__ashFireRun("copy")
      });
      const res = resArr?.[0]?.result;
      if (res?.ok && res.text) {
        blocks.push(res.text);
        totalCount += res.count || 0;
      }
    }
    return { ok: true, count: totalCount, text: blocks.join("\n\n---\n\n") };
  }

  let totalFilled = 0;
  let totalQuestions = 0;
  let usedModel = "";
  let lastError = "";

  for (const frame of activeFrames) {
    const resArr = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [frame.frameId] },
      func: (override) => window.__ashFireRun("solve", override),
      args: [providerOverride]
    });
    const res = resArr?.[0]?.result;
    if (res?.ok) {
      totalFilled += res.filled || 0;
      totalQuestions += res.total || 0;
      if (res.usedModel) usedModel = res.usedModel;
    } else if (res?.error) {
      lastError = res.error;
    }
  }

  if (totalQuestions > 0) {
    return { ok: true, filled: totalFilled, total: totalQuestions, usedModel };
  }
  return { ok: false, error: lastError || "Failed to solve form." };
}

function setBusy(busy) {
  solveBtn.disabled = busy;
  copyBtn.disabled = busy;
  quickFillBtn.disabled = busy;
}

copyBtn.addEventListener("click", async () => {
  try {
    const tab = await getActiveWebTab();
    if (!tab) return;

    setBusy(true);
    setStatus("Scraping questions & options...", "loading");

    const res = await runAcrossFrames(tab.id, "copy");
    if (res?.ok && res.text) {
      await navigator.clipboard.writeText(res.text);
      setStatus(`Copied ${res.count} question(s) to clipboard.`, "success");
    } else {
      setStatus(res?.error || "No fields found.", "error");
    }
  } catch (err) {
    setStatus("Copy error: " + err.message, "error");
  } finally {
    setBusy(false);
  }
});

quickFillBtn.addEventListener("click", async () => {
  await saveAllSettings();
  if (!buildContextString().trim()) {
    setStatus("Add your details in the PROFILE tab first.", "error");
    switchTab("profile");
    return;
  }

  try {
    const tab = await getActiveWebTab();
    if (!tab) return;

    setBusy(true);
    setStatus("Autofilling personal fields...", "loading");

    const res = await runAcrossFrames(tab.id, "solve", "offline_profile");
    if (res?.ok) {
      setStatus(`Autofilled ${res.filled}/${res.total} fields.`, "success");
    } else {
      setStatus(res?.error || "No matching profile fields found.", "error");
    }
  } catch (err) {
    setStatus("Error: " + err.message, "error");
  } finally {
    setBusy(false);
  }
});

solveBtn.addEventListener("click", async () => {
  await saveAllSettings();
  const prov = providerEl.value;
  const isNoKey = NO_KEY_PROVIDERS.has(prov);

  if (!isNoKey && !apiKeyEl.value.trim()) {
    setStatus("Enter an API key in ENGINE tab (or use Free AI).", "error");
    switchTab("engine");
    return;
  }
  if (prov === "custom" && !customUrlEl.value.trim()) {
    setStatus("Enter Custom Endpoint URL in ENGINE tab.", "error");
    switchTab("engine");
    return;
  }

  try {
    const tab = await getActiveWebTab();
    if (!tab) return;

    setBusy(true);
    const label = PROVIDER_META[prov]?.label || prov.toUpperCase();
    setStatus(`Solving via ${label}...`, "loading");

    const res = await runAcrossFrames(tab.id, "solve");
    if (res?.ok) {
      const usedTag = res.usedModel ? ` [${res.usedModel}]` : "";
      setStatus(`Filled ${res.filled}/${res.total} fields${usedTag}.`, "success");
    } else {
      setStatus(res?.error || "Failed to solve form.", "error");
    }
  } catch (err) {
    setStatus("Error: " + err.message, "error");
  } finally {
    setBusy(false);
  }
});
