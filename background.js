const GEMINI_FALLBACK_CHAIN = [
  "gemini-3.8-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-4-hydrogen"
];

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function isRetryableError(status, message = "") {
  const msg = String(message).toLowerCase();
  return (
    status === 503 ||
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 504 ||
    msg.includes("high demand") ||
    msg.includes("overloaded") ||
    msg.includes("unavailable") ||
    msg.includes("try again") ||
    msg.includes("resource_exhausted")
  );
}

function extractJsonArray(rawText) {
  if (!rawText) throw new Error("Empty response from AI.");
  let cleaned = rawText.trim();

  // Extract fenced JSON block if present
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    cleaned = fenceMatch[1].trim();
  }

  try {
    const parsed = JSON.parse(cleaned);
    if (Array.isArray(parsed)) return parsed;
    if (parsed && Array.isArray(parsed.answers)) return parsed.answers;
  } catch (_) {}

  const start = cleaned.indexOf("[");
  const end = cleaned.lastIndexOf("]");
  if (start !== -1 && end !== -1 && end > start) {
    return JSON.parse(cleaned.slice(start, end + 1));
  }

  throw new Error("AI did not return a valid JSON array. Try again.");
}

function waitForTabComplete(tabId, timeoutMs = 20000) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    }, timeoutMs);

    function listener(updatedId, info) {
      if (updatedId === tabId && info.status === "complete") {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    }

    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId, (tab) => {
      if (tab && tab.status === "complete") {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    });
  });
}

async function callWebBridge(provider, prompt) {
  const isChatGPT = provider === "chatgpt_web";
  const urlPattern = isChatGPT ? "https://chatgpt.com/*" : "https://gemini.google.com/*";
  const targetUrl = isChatGPT ? "https://chatgpt.com/" : "https://gemini.google.com/app";
  const label = isChatGPT ? "ChatGPT Web (Free)" : "Gemini Web (Free)";

  const existingTabs = await chrome.tabs.query({ url: urlPattern });
  let aiTab = existingTabs[0];

  if (!aiTab) {
    aiTab = await chrome.tabs.create({ url: targetUrl, active: false });
    await waitForTabComplete(aiTab.id);
    await sleep(2000);
  } else if (aiTab.status !== "complete") {
    await waitForTabComplete(aiTab.id);
  }

  await chrome.scripting.executeScript({
    target: { tabId: aiTab.id },
    files: ["web_bridge.js"]
  });

  const results = await chrome.scripting.executeScript({
    target: { tabId: aiTab.id },
    func: (site, text) => window.__quickFormWebBridge(site, text),
    args: [provider, prompt]
  });

  const res = results?.[0]?.result;
  if (!res?.ok) {
    throw new Error(res?.error || `Failed to get response from ${label}.`);
  }

  return { rawText: res.rawText, usedModel: label };
}

async function callSingleGeminiModel(apiKey, modelName, prompt) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    modelName
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        responseMimeType: "application/json",
        temperature: 0.2
      }
    })
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Gemini HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }

  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
  if (!text) {
    const err = new Error("Empty response from Gemini.");
    err.status = 500;
    throw err;
  }
  return text;
}

async function callGeminiWithFallback(apiKey, preferredModel, prompt) {
  const primary = (preferredModel || "gemini-3.8-flash").trim().replace(/^models\//i, "");
  const modelsToTry = [
    primary,
    ...GEMINI_FALLBACK_CHAIN.filter((m) => m !== primary)
  ];

  let lastError = null;

  for (const modelName of modelsToTry) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const text = await callSingleGeminiModel(apiKey, modelName, prompt);
        return { rawText: text, usedModel: modelName };
      } catch (err) {
        lastError = err;
        if (err.status === 400 || err.status === 401 || err.status === 403) {
          const msg = (err.message || "").toLowerCase();
          if (msg.includes("api key") || msg.includes("permission")) {
            throw err;
          }
        }
        if (isRetryableError(err.status, err.message)) {
          if (attempt === 0) {
            await sleep(900);
            continue;
          }
          break;
        }
        if (err.status === 404 || (err.message || "").toLowerCase().includes("no longer available")) {
          break;
        }
        throw err;
      }
    }
  }

  throw lastError || new Error("All Gemini models are currently busy. Switch to Free Web Bridge!");
}

async function callOpenAICompatible(url, apiKey, model, prompt, extraHeaders = {}) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        ...extraHeaders
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        messages: [
          {
            role: "system",
            content: "You are an accurate quiz & form solver. Return ONLY a raw JSON array with no extra commentary."
          },
          { role: "user", content: prompt }
        ]
      })
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data?.error?.message || data?.message || `API HTTP ${res.status}`;
      if (attempt === 0 && isRetryableError(res.status, msg)) {
        await sleep(1200);
        continue;
      }
      throw new Error(msg);
    }
    return { rawText: data?.choices?.[0]?.message?.content || "", usedModel: model };
  }
}

async function callAnthropic(apiKey, model, prompt) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true"
      },
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        temperature: 0.2,
        messages: [{ role: "user", content: prompt }]
      })
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data?.error?.message || `Anthropic HTTP ${res.status}`;
      if (attempt === 0 && isRetryableError(res.status, msg)) {
        await sleep(1200);
        continue;
      }
      throw new Error(msg);
    }
    return { rawText: data?.content?.[0]?.text || "", usedModel: model };
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type !== "SOLVE_FORM") return;

  (async () => {
    try {
      const {
        provider = "chatgpt_web",
        apiKey = "",
        model = "gemini-3.8-flash",
        customUrl = "",
        context = ""
      } = await chrome.storage.local.get([
        "provider",
        "apiKey",
        "model",
        "customUrl",
        "context"
      ]);

      const prompt = `Solve all of these Google Form questions accurately.
User personal details (use these if a question asks for personal info like name, email, phone, roll/PRN, college):
${context || "None provided"}

Questions JSON:
${JSON.stringify(message.questions, null, 2)}

STRICT OUTPUT RULES:
1. Return ONLY a valid JSON array of objects inside a single JSON code block: [{"index": number, "answer": string | string[]}]
2. For "radio" or "dropdown": "answer" MUST match one of the provided options exactly.
3. For "checkbox": "answer" MUST be an array of exact strings from the provided options.
4. For "text": "answer" MUST be a concise, accurate string.
5. No explanations — ONLY the JSON array.`;

      let result;

      if (provider === "chatgpt_web" || provider === "gemini_web") {
        result = await callWebBridge(provider, prompt);
      } else {
        if (!apiKey) {
          sendResponse({ ok: false, error: "Missing API key." });
          return;
        }
        if (provider === "gemini") {
          result = await callGeminiWithFallback(apiKey, model, prompt);
        } else if (provider === "openai") {
          result = await callOpenAICompatible(
            "https://api.openai.com/v1/chat/completions",
            apiKey,
            model,
            prompt
          );
        } else if (provider === "groq") {
          result = await callOpenAICompatible(
            "https://api.groq.com/openai/v1/chat/completions",
            apiKey,
            model,
            prompt
          );
        } else if (provider === "openrouter") {
          result = await callOpenAICompatible(
            "https://openrouter.ai/api/v1/chat/completions",
            apiKey,
            model,
            prompt,
            { "HTTP-Referer": "https://docs.google.com", "X-Title": "QuickForm AI" }
          );
        } else if (provider === "anthropic") {
          result = await callAnthropic(apiKey, model, prompt);
        } else if (provider === "custom") {
          if (!customUrl) throw new Error("Custom API Endpoint URL is empty.");
          result = await callOpenAICompatible(customUrl, apiKey, model, prompt);
        } else {
          throw new Error("Unsupported provider: " + provider);
        }
      }

      const answers = extractJsonArray(result.rawText);
      sendResponse({ ok: true, answers, usedModel: result.usedModel });
    } catch (err) {
      sendResponse({ ok: false, error: err.message });
    }
  })();

  return true;
});
