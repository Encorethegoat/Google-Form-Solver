const PROVIDER_DEFAULTS = {
  chatgpt_web: { model: "", url: "https://chatgpt.com/" },
  gemini_web: { model: "", url: "https://gemini.google.com/app" },
  gemini: { model: "gemini-3.8-flash", url: "" },
  openai: { model: "gpt-4o-mini", url: "https://api.openai.com/v1/chat/completions" },
  groq: { model: "llama-3.3-70b-versatile", url: "https://api.groq.com/openai/v1/chat/completions" },
  openrouter: { model: "google/gemini-3.5-flash-lite", url: "https://openrouter.ai/api/v1/chat/completions" },
  anthropic: { model: "claude-3-5-haiku-latest", url: "https://api.anthropic.com/v1/messages" },
  custom: { model: "llama3.2", url: "http://localhost:11434/v1/chat/completions" }
};

const WEB_PROVIDERS = new Set(["chatgpt_web", "gemini_web"]);

const providerEl = document.getElementById("provider");
const webBridgeInfo = document.getElementById("webBridgeInfo");
const webSiteName = document.getElementById("webSiteName");
const openWebLink = document.getElementById("openWebLink");
const apiSection = document.getElementById("apiSection");
const customUrlWrap = document.getElementById("customUrlWrap");
const customUrlEl = document.getElementById("customUrl");
const fallbackHint = document.getElementById("fallbackHint");
const apiKeyEl = document.getElementById("apiKey");
const toggleKeyBtn = document.getElementById("toggleKey");
const modelEl = document.getElementById("model");
const contextEl = document.getElementById("context");
const solveBtn = document.getElementById("solveBtn");
const copyBtn = document.getElementById("copyBtn");
const saveBtn = document.getElementById("saveBtn");
const statusEl = document.getElementById("status");

function setStatus(msg, type = "success") {
  statusEl.textContent = msg;
  statusEl.className = `show ${type}`;
}

function updateProviderUI(autoFillDefaults = false) {
  const p = providerEl.value;
  const isWeb = WEB_PROVIDERS.has(p);

  webBridgeInfo.classList.toggle("hidden", !isWeb);
  apiSection.classList.toggle("hidden", isWeb);

  if (isWeb) {
    webSiteName.textContent = p === "chatgpt_web" ? "ChatGPT" : "Gemini";
  } else {
    customUrlWrap.classList.toggle("hidden", p !== "custom");
    fallbackHint.classList.toggle("hidden", p !== "gemini");
    if (autoFillDefaults && PROVIDER_DEFAULTS[p]) {
      modelEl.value = PROVIDER_DEFAULTS[p].model;
      if (p === "custom" && !customUrlEl.value.trim()) {
        customUrlEl.value = PROVIDER_DEFAULTS[p].url;
      }
    }
  }
}

openWebLink.addEventListener("click", (e) => {
  e.preventDefault();
  const url =
    providerEl.value === "gemini_web"
      ? "https://gemini.google.com/app"
      : "https://chatgpt.com/";
  chrome.tabs.create({ url });
});

chrome.storage.local.get(
  ["provider", "apiKey", "model", "customUrl", "context"],
  (data) => {
    const prov = data.provider || "chatgpt_web";
    providerEl.value = PROVIDER_DEFAULTS[prov] ? prov : "chatgpt_web";
    if (data.apiKey) apiKeyEl.value = data.apiKey;
    modelEl.value = data.model || PROVIDER_DEFAULTS[providerEl.value].model;
    if (data.customUrl) customUrlEl.value = data.customUrl;
    if (data.context) contextEl.value = data.context;
    updateProviderUI(false);
  }
);

providerEl.addEventListener("change", () => updateProviderUI(true));

toggleKeyBtn.addEventListener("click", () => {
  apiKeyEl.type = apiKeyEl.type === "password" ? "text" : "password";
});

function saveSettings() {
  const prov = providerEl.value;
  const cleanModel = (modelEl.value || "").trim().replace(/^models\//i, "") || PROVIDER_DEFAULTS[prov].model;
  if (!WEB_PROVIDERS.has(prov)) modelEl.value = cleanModel;

  return new Promise((resolve) => {
    chrome.storage.local.set(
      {
        provider: prov,
        apiKey: apiKeyEl.value.trim(),
        model: cleanModel,
        customUrl: customUrlEl.value.trim(),
        context: contextEl.value.trim()
      },
      resolve
    );
  });
}

saveBtn.addEventListener("click", async () => {
  await saveSettings();
  setStatus("Settings saved!", "success");
});

async function getActiveFormTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.url || !tab.url.includes("docs.google.com/forms")) {
    setStatus("Open a Google Form tab first!", "error");
    return null;
  }
  return tab;
}

async function runContentAction(tabId, action) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content.js"]
  });

  const results = await chrome.scripting.executeScript({
    target: { tabId },
    func: (act) => window.__quickFormRun(act),
    args: [action]
  });

  return results?.[0]?.result;
}

copyBtn.addEventListener("click", async () => {
  try {
    const tab = await getActiveFormTab();
    if (!tab) return;

    copyBtn.disabled = true;
    setStatus("Scraping questions...", "loading");

    const res = await runContentAction(tab.id, "copy");
    if (res?.ok && res.text) {
      await navigator.clipboard.writeText(res.text);
      setStatus(`Copied ${res.count} question(s) to clipboard!`, "success");
    } else {
      setStatus(res?.error || "No questions found.", "error");
    }
  } catch (err) {
    setStatus("Copy error: " + err.message, "error");
  } finally {
    copyBtn.disabled = false;
  }
});

solveBtn.addEventListener("click", async () => {
  await saveSettings();
  const prov = providerEl.value;
  const isWeb = WEB_PROVIDERS.has(prov);

  if (!isWeb && !apiKeyEl.value.trim()) {
    setStatus("Enter your API key first (or switch to Free Web Bridge)!", "error");
    return;
  }
  if (prov === "custom" && !customUrlEl.value.trim()) {
    setStatus("Enter your Custom API Endpoint URL!", "error");
    return;
  }

  try {
    const tab = await getActiveFormTab();
    if (!tab) return;

    solveBtn.disabled = true;
    copyBtn.disabled = true;

    if (isWeb) {
      const label = prov === "chatgpt_web" ? "ChatGPT Web" : "Gemini Web";
      setStatus(`Sending questions to ${label} tab... (keep popup open or wait ~10s)`, "loading");
    } else {
      setStatus(`Asking ${prov.toUpperCase()} (${modelEl.value})...`, "loading");
    }

    const res = await runContentAction(tab.id, "solve");
    if (res?.ok) {
      const usedTag = res.usedModel ? ` via ${res.usedModel}` : "";
      setStatus(`Done! Filled ${res.filled}/${res.total}${usedTag}.`, "success");
    } else {
      setStatus(res?.error || "Failed to solve form.", "error");
    }
  } catch (err) {
    setStatus("Error: " + err.message, "error");
  } finally {
    solveBtn.disabled = false;
    copyBtn.disabled = false;
  }
});
