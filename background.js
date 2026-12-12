const GEMINI_FALLBACK_CHAIN = [
  "gemini-3.8-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-4-hydrogen"
];

const FREE_CLOUD_MODELS = ["openai", "mistral", "llama"];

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

// --- FREE OPTION 1: AshFire Free Cloud AI (Pollinations — Zero API Key, Zero New Tabs) ---
async function callFreeCloudAI(prompt) {
  let lastErr = null;

  for (const model of FREE_CLOUD_MODELS) {
    try {
      const res = await fetch("https://text.pollinations.ai/openai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          messages: [
            {
              role: "system",
              content: "You are an accurate web form & quiz solver. Return ONLY a raw JSON array with no extra text."
            },
            { role: "user", content: prompt }
          ]
        })
      });

      if (!res.ok) {
        const txt = await res.text().catch(() => "");
        throw new Error(txt.slice(0, 120) || `Free AI HTTP ${res.status}`);
      }

      const data = await res.json();
      const content = data?.choices?.[0]?.message?.content || "";
      if (content) {
        // Validate it actually contains JSON before returning
        extractJsonArray(content);
        return { rawText: content, usedModel: `Free AI (${model})` };
      }
    } catch (err) {
      lastErr = err;
      await sleep(500);
    }
  }

  // Fallback to direct text POST endpoint
  try {
    const res = await fetch("https://text.pollinations.ai/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [
          { role: "system", content: "Return ONLY a valid JSON array." },
          { role: "user", content: prompt }
        ],
        model: "openai",
        private: true
      })
    });
    const text = await res.text();
    if (res.ok && text) {
      extractJsonArray(text);
      return { rawText: text, usedModel: "Free AI" };
    }
  } catch (err) {
    lastErr = err;
  }

  throw new Error("Free Cloud AI failed (" + (lastErr?.message || "busy") + "). Switch to Groq (free key) or Gemini in ENGINE tab.");
}

// --- FREE OPTION 2: Chrome Built-in AI (Local Gemini Nano Prompt API — Zero Key, Offline) ---
async function callChromeBuiltInAI(prompt) {
  let session = null;
  try {
    if (typeof LanguageModel !== "undefined" && LanguageModel.create) {
      const avail = await LanguageModel.availability();
      if (avail === "unavailable") {
        throw new Error("Chrome Built-in AI is unavailable on this browser. Enable #prompt-api-for-gemini-nano in chrome://flags or use AshFire Free AI.");
      }
      session = await LanguageModel.create({
        systemPrompt: "You solve web forms and quizzes accurately. Return ONLY a valid JSON array."
      });
    } else if (self.ai?.languageModel?.create) {
      session = await self.ai.languageModel.create({
        systemPrompt: "You solve web forms and quizzes accurately. Return ONLY a valid JSON array."
      });
    } else {
      throw new Error("Chrome Built-in AI not enabled. Enable #prompt-api-for-gemini-nano & #optimization-guide-on-device-model in chrome://flags, or use AshFire Free AI.");
    }

    const rawText = await session.prompt(prompt);
    return { rawText, usedModel: "Chrome Nano (Local)" };
  } finally {
    if (session && typeof session.destroy === "function") {
      try { session.destroy(); } catch (_) {}
    }
  }
}

// --- FREE OPTION 3: Offline Profile Autofill (Zero AI, Instant) ---
function solveOfflineProfile(questions, contextText) {
  const kv = {};
  const lines = (contextText || "").split(/\r?\n/);
  for (const line of lines) {
    const idx = line.indexOf(":");
    if (idx > 0) {
      const k = line.slice(0, idx).trim().toLowerCase();
      const v = line.slice(idx + 1).trim();
      if (k && v) kv[k] = v;
    }
  }

  const pickVal = (keys) => {
    for (const k of keys) {
      for (const [ck, cv] of Object.entries(kv)) {
        if (ck.includes(k)) return cv;
      }
    }
    return "";
  };

  const rules = [
    { val: pickVal(["email", "mail"]), kws: ["email", "e-mail", "mail", "gmail"] },
    { val: pickVal(["phone", "mobile", "contact", "whatsapp"]), kws: ["phone", "mobile", "contact", "whatsapp", "mob"] },
    { val: pickVal(["prn", "roll", "id", "enrollment"]), kws: ["prn", "roll", "enrollment", "enrolment", "registration", "student id", "seat"] },
    { val: pickVal(["college", "university", "institute", "org"]), kws: ["college", "university", "institute", "institution", "school", "organization"] },
    { val: pickVal(["branch", "department", "course", "section", "division"]), kws: ["branch", "department", "dept", "course", "section", "division", "class"] },
    { val: pickVal(["city", "address", "location"]), kws: ["city", "address", "location", "state"] },
    { val: pickVal(["name", "full name"]), kws: ["name", "full name", "student name", "candidate", "participant"] }
  ];

  const answers = [];
  for (const q of questions) {
    const ql = (q.question || "").toLowerCase();
    for (const r of rules) {
      if (r.val && r.kws.some((kw) => ql.includes(kw))) {
        answers.push({ index: q.index, answer: r.val });
        break;
      }
    }
  }
  return answers;
}

// --- API KEY PROVIDERS ---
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

  throw lastError || new Error("All Gemini models are busy. Switch to AshFire Free AI or Groq.");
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
            content: "You are an accurate web form & quiz solver. Return ONLY a raw JSON array with no extra commentary."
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
      const stored = await chrome.storage.local.get([
        "provider",
        "apiKey",
        "model",
        "customUrl",
        "context"
      ]);
      const provider = message.providerOverride || stored.provider || "free_cloud";
      const apiKey = stored.apiKey || "";
      const model = stored.model || "llama-3.3-70b-versatile";
      const customUrl = stored.customUrl || "";
      const context = stored.context || "";

      if (provider === "offline_profile") {
        if (!context.trim()) {
          sendResponse({ ok: false, error: "Add your details (e.g. Name: ..., Email: ...) in the box first." });
          return;
        }
        const answers = solveOfflineProfile(message.questions, context);
        sendResponse({ ok: true, answers, usedModel: "Offline Profile" });
        return;
      }

      const pageMeta = message.pageTitle
        ? `Page: "${message.pageTitle}" (${message.pageUrl || ""})`
        : "";

      const prompt = `Solve or accurately fill all fields in this web form.
${pageMeta}
User personal details (use these whenever a field asks for name, email, phone, roll/PRN, college, address, etc.):
${context || "None provided"}

Form Fields / Questions JSON:
${JSON.stringify(message.questions, null, 2)}

STRICT OUTPUT RULES:
1. Return ONLY a valid JSON array: [{"index": number, "answer": string | string[] | boolean}]
2. For "radio" or "dropdown": "answer" MUST match one of the provided options exactly.
3. For "checkbox": "answer" MUST be an array of exact strings from the provided options.
4. For "single_checkbox": "answer" MUST be true or false (boolean).
5. For "date": use "YYYY-MM-DD". For "time": use "HH:MM". For "number": return a numeric string.
6. For "text": return a concise, accurate string.
7. No explanations, no markdown prose — ONLY the JSON array.`;

      let result;

      if (provider === "free_cloud") {
        result = await callFreeCloudAI(prompt);
      } else if (provider === "chrome_nano") {
        result = await callChromeBuiltInAI(prompt);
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
            { "HTTP-Referer": "https://ashfire.onrender.com", "X-Title": "AshFire" }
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
