if (!window.__KYVORIX_LOCAL_BROWSER_CONTROL_INSTALLED__) {
  window.__KYVORIX_LOCAL_BROWSER_CONTROL_INSTALLED__ = true;
  const visible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
  const pageInfo = () => ({ title: document.title, url: location.href });
  const reply = (requestId, payload) => window.postMessage({ source: "kyvorix-browser-extension", requestId, ...payload }, location.origin);

  const errorBuffer = [];
  const pushRuntimeError = (msg) => {
    const clean = String(msg || "").replace(/\s+/g, " ").trim().slice(0, 280);
    if (!clean) return;
    errorBuffer.push(clean);
    if (errorBuffer.length > 15) errorBuffer.shift();
  };
  window.addEventListener("error", (ev) => pushRuntimeError(ev?.message || ev?.error?.message || "Window error"));
  window.addEventListener("unhandledrejection", (ev) => pushRuntimeError(ev?.reason?.message || String(ev?.reason || "Unhandled promise rejection")));

  function buildSelector(el) {
    if (!el || el.nodeType !== 1) return "";
    if (el.id) return "#" + el.id.slice(0, 60);
    const parts = [];
    let cur = el;
    for (let depth = 0; cur && cur.nodeType === 1 && depth < 4; depth++) {
      let part = cur.tagName.toLowerCase();
      if (typeof cur.className === "string" && cur.className.trim()) {
        const cls = cur.className.trim().split(/\s+/).slice(0, 2).join(".");
        if (cls) part += "." + cls;
      }
      parts.unshift(part);
      cur = cur.parentElement;
    }
    return parts.join(" > ").slice(0, 240);
  }

  function collectComponentHints(el) {
    const hints = [];
    const testId = el.getAttribute("data-testid") || el.getAttribute("data-component");
    if (testId) hints.push(String(testId).slice(0, 60));
    try {
      let cur = el;
      for (let i = 0; cur && i < 6 && hints.length < 6; i++) {
        const fiberKey = Object.keys(cur).find((k) => k.startsWith("__reactFiber$"));
        if (fiberKey) {
          let fiber = cur[fiberKey];
          for (let j = 0; fiber && j < 10 && hints.length < 6; j++) {
            const name = fiber.type && (fiber.type.displayName || fiber.type.name);
            if (typeof name === "string" && /^[A-Z]/.test(name) && !hints.includes(name)) {
              hints.push(name.slice(0, 80));
            }
            fiber = fiber.return;
          }
        }
        cur = cur.parentElement;
      }
    } catch {}
    return hints;
  }

  function captureElementDiagnostics(el) {
    const rect = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const isPasswordOrHidden = el instanceof HTMLInputElement && ["password", "hidden"].includes(el.type);
    const rawText = isPasswordOrHidden ? "[redacted sensitive field]" : (el.innerText || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "");
    const classList = typeof el.className === "string"
      ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 20)
      : [];
    const safeHtml = isPasswordOrHidden
      ? "<" + el.tagName.toLowerCase() + ' type="sensitive" />'
      : String(el.outerHTML || "").replace(/\bvalue=("[^"]*"|'[^']*')/gi, 'value="[redacted]"').slice(0, 1800);
    return {
      url: location.href,
      title: document.title,
      selector: buildSelector(el),
      tagName: el.tagName.toLowerCase(),
      id: el.id ? String(el.id).slice(0, 80) : undefined,
      classList,
      textPreview: rawText.replace(/\s+/g, " ").trim().slice(0, 300),
      outerHtmlSnippet: safeHtml,
      computedStyles: {
        display: cs.display,
        position: cs.position,
        color: cs.color,
        backgroundColor: cs.backgroundColor,
        fontSize: cs.fontSize,
        overflow: cs.overflow,
        zIndex: cs.zIndex,
      },
      boundingBox: {
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        top: Math.round(rect.top),
        left: Math.round(rect.left),
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        overflowsViewportX: document.documentElement.scrollWidth > window.innerWidth,
      },
      componentHints: collectComponentHints(el),
      consoleErrors: errorBuffer.slice(-8),
      capturedAt: new Date().toISOString(),
    };
  }

  function startDomPicker() {
    return new Promise((resolve) => {
      if (window.__KYVORIX_PICKER_CLEANUP__) {
        try { window.__KYVORIX_PICKER_CLEANUP__(); } catch {}
      }
      const overlay = document.createElement("div");
      overlay.setAttribute("data-kyvorix-picker", "1");
      overlay.style.cssText = "position:fixed;pointer-events:none;z-index:2147483646;border:2px solid #22d3ee;background:rgba(34,211,238,0.12);border-radius:6px;transition:all 60ms ease;display:none;";
      const banner = document.createElement("div");
      banner.setAttribute("data-kyvorix-picker", "1");
      banner.style.cssText = "position:fixed;top:12px;right:12px;z-index:2147483647;background:#09111f;color:#e6f4ff;border:1px solid rgba(34,211,238,0.5);border-radius:999px;padding:8px 14px;font:600 12px/1.2 system-ui,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,0.45);pointer-events:none;";
      banner.textContent = "KYVORIX DOM Picker · Click any element to inspect & fix · Esc to cancel";
      document.documentElement.appendChild(overlay);
      document.documentElement.appendChild(banner);

      const cleanup = () => {
        window.removeEventListener("mousemove", onMove, true);
        window.removeEventListener("click", onClick, true);
        window.removeEventListener("keydown", onKey, true);
        overlay.remove();
        banner.remove();
        delete window.__KYVORIX_PICKER_CLEANUP__;
      };
      window.__KYVORIX_PICKER_CLEANUP__ = cleanup;

      const onMove = (ev) => {
        const target = ev.target;
        if (!(target instanceof Element) || target.closest("[data-kyvorix-picker]")) return;
        const r = target.getBoundingClientRect();
        overlay.style.display = "block";
        overlay.style.left = r.left + "px";
        overlay.style.top = r.top + "px";
        overlay.style.width = Math.max(4, r.width) + "px";
        overlay.style.height = Math.max(4, r.height) + "px";
      };

      const onKey = (ev) => {
        if (ev.key === "Escape") {
          ev.preventDefault();
          cleanup();
          resolve({ ok: false, action: "pick-element", message: "DOM element picker cancelled." });
        }
      };

      const onClick = (ev) => {
        const target = ev.target;
        if (!(target instanceof Element) || target.closest("[data-kyvorix-picker]")) return;
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation();
        const capture = captureElementDiagnostics(target);
        cleanup();
        chrome.runtime.sendMessage({ type: "KYVORIX_DOM_FIX_CAPTURED", capture }).catch(() => {});
        resolve({
          ok: true,
          action: "pick-element",
          ...pageInfo(),
          capture,
          message: "Element captured and sent to KYVORIX AI.",
        });
      };

      window.addEventListener("mousemove", onMove, true);
      window.addEventListener("click", onClick, true);
      window.addEventListener("keydown", onKey, true);
    });
  }

  async function runPageAction(message) {
    const { action } = message;
    if (action === "read") {
      const headings = [...document.querySelectorAll("h1,h2,h3")].filter(visible).slice(0, 20).map((el) => (el.innerText || "").trim()).filter(Boolean);
      return { ok: true, action, ...pageInfo(), headings, text: (document.body?.innerText || "").replace(/\n{3,}/g, "\n\n").trim().slice(0, 10000) };
    }
    if (action === "pick-element") {
      return await startDomPicker();
    }
    if (action === "click") {
      const needle = String(message.text || "").trim().toLocaleLowerCase();
      if (!needle || needle.length > 160) return { ok: false, message: "Enter visible link or button text." };
      const candidates = [...document.querySelectorAll("a[href],button,[role=button]")].filter((el) => visible(el) && !el.disabled && el.getAttribute("aria-disabled") !== "true");
      const label = (el) => (el.innerText || el.getAttribute("aria-label") || "").trim();
      const match = candidates.find((el) => label(el).toLocaleLowerCase() === needle) || candidates.find((el) => label(el).toLocaleLowerCase().includes(needle));
      if (!match) return { ok: false, message: "No visible link or button matched." };
      const name = label(match).slice(0, 100); match.click();
      return { ok: true, action, ...pageInfo(), message: "Clicked: " + name };
    }
    if (action === "fill") {
      const needle = String(message.label || "").trim().toLocaleLowerCase();
      const value = String(message.value || "").slice(0, 2000);
      const fields = [...document.querySelectorAll("input,textarea,[contenteditable=true]")].filter((el) => visible(el) && !el.disabled && !el.readOnly);
      const describe = (el) => {
        const label = el.id ? [...document.querySelectorAll("label[for]")].find((item) => item.htmlFor === el.id)?.innerText : "";
        return [label, el.getAttribute("aria-label"), el.getAttribute("placeholder"), el.getAttribute("name")].filter(Boolean).join(" ").toLocaleLowerCase();
      };
      const match = fields.find((el) => !(el instanceof HTMLInputElement && ["password","hidden","file","submit","button","reset","checkbox","radio"].includes(el.type)) && describe(el).includes(needle));
      if (!match || !needle) return { ok: false, message: "No matching editable field found; sensitive field types are blocked." };
      match.focus();
      if (match instanceof HTMLInputElement || match instanceof HTMLTextAreaElement) {
        const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(match), "value")?.set;
        if (setter) setter.call(match, value); else match.value = value;
      } else match.textContent = value;
      match.dispatchEvent(new Event("input", { bubbles: true }));
      match.dispatchEvent(new Event("change", { bubbles: true }));
      return { ok: true, action, ...pageInfo(), message: "Field filled. Review the page and submit manually if appropriate." };
    }
    return { ok: false, message: "Unknown browser action." };
  }

  window.addEventListener("message", async (event) => {
    if (event.source !== window || event.origin !== location.origin || !event.data || event.data.source !== "kyvorix-browser-page") return;
    if (!["connect","read","pick-element"].includes(event.data.action) || typeof event.data.requestId !== "string") return;
    if (event.data.action === "connect") {
      const result = await chrome.runtime.sendMessage({ type: "KYVORIX_REGISTER_APP_TAB" });
      if (result?.ok) {
        const { type: _type, ...response } = result;
        reply(event.data.requestId, response);
        window.postMessage({ source: "kyvorix-browser-extension", type: "KYVORIX_BROWSER_CONNECTED", title: result.title, url: result.url }, location.origin);
      } else {
        reply(event.data.requestId, result || { ok: false, message: "The extension did not respond." });
      }
      return;
    }
    const result = await chrome.runtime.sendMessage({ type: "KYVORIX_APP_REQUEST", action: event.data.action, requestId: event.data.requestId });
    reply(event.data.requestId, result || { ok: false, message: "The browser bridge did not respond." });
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message.type !== "string") return false;
    if (message.type === "KYVORIX_EXTENSION_STATUS" || message.type === "KYVORIX_DOM_FIX_CAPTURED") {
      window.postMessage({ source: "kyvorix-browser-extension", ...message }, location.origin);
      sendResponse({ ok: true }); return false;
    }
    if (message.type === "KYVORIX_TARGET_ACTION") {
      runPageAction(message).then(sendResponse).catch(() => sendResponse({ ok: false, message: "Could not complete this page action." }));
      return true;
    }
    if (typeof message.action !== "string") return false;
    if (message.action === "connect") {
      chrome.runtime.sendMessage({ type: "KYVORIX_REGISTER_APP_TAB" }).then(sendResponse).catch(() => sendResponse({ ok: false, message: "Could not connect this app tab." }));
      return true;
    }
    if (message.action === "select-target") {
      chrome.runtime.sendMessage({ type: "KYVORIX_REGISTER_TARGET_TAB" }).then(sendResponse).catch(() => sendResponse({ ok: false, message: "Could not select this website tab." }));
      return true;
    }
    runPageAction(message).then(sendResponse).catch(() => sendResponse({ ok: false, message: "Could not complete this page action." }));
    return true;
  });
}
