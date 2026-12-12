(function () {
  "use strict";

  if (window.__irctcAssistantLoaded) return;
  window.__irctcAssistantLoaded = true;

  let myTabId = null;
  let config = IRCTCShared.getDefaultConfig();
  let runState = IRCTCShared.getDefaultRunState();
  let loopRunning = false;
  let lastObservedPath = location.pathname;

  const progress = {
    loginFilledForSession: false,
    lastSignInClickAt: 0,
    loggedInSkippedNoted: false,
    trainSearchFilled: false,
    lastSearchClickAt: 0,
    trainSelected: false,
    passengersDone: false,
    lastReviewContinueAt: 0,
    paymentDone: false
  };

  const logs = [];
  let hudRefs = null;
  let lastHudKey = "";
  const domListeners = new Set();
  const cycleWakeResolvers = new Set();
  let observerStarted = false;
  let domNotifyFrame = 0;

  const inputValueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  const textareaValueSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  const selectValueSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;

  function norm(text) {
    return String(text || "").replace(/\s+/g, " ").trim().toUpperCase();
  }

  function isActiveForThisTab() {
    return Boolean(runState.active && myTabId !== null && runState.tabId === myTabId);
  }

  function flushDomListeners() {
    domNotifyFrame = 0;
    for (const fn of Array.from(domListeners)) {
      try {
        fn();
      } catch (_err) {}
    }
    if (location.pathname !== lastObservedPath) {
      wakeAllWaiters();
    }
  }

  function scheduleDomNotify() {
    if (domListeners.size === 0 && location.pathname === lastObservedPath) {
      return;
    }
    if (domNotifyFrame) return;
    domNotifyFrame = requestAnimationFrame(flushDomListeners);
  }

  function wakeAllWaiters() {
    if (location.pathname !== lastObservedPath) {
      lastObservedPath = location.pathname;
    }
    for (const fn of Array.from(domListeners)) {
      try {
        fn();
      } catch (_err) {}
    }
    for (const resolve of Array.from(cycleWakeResolvers)) {
      cycleWakeResolvers.delete(resolve);
      resolve();
    }
  }

  function startGlobalObserver() {
    if (observerStarted || !document.documentElement) return;
    observerStarted = true;
    const obs = new MutationObserver((mutations) => {
      let externalChange = false;
      for (let i = 0; i < mutations.length; i++) {
        const target = mutations[i].target;
        if (!target || !target.closest || !target.closest("#irctc-assistant-hud")) {
          externalChange = true;
          break;
        }
      }
      if (!externalChange) return;
      scheduleDomNotify();
    });
    obs.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["disabled", "class", "style"]
    });
    window.addEventListener("popstate", wakeAllWaiters);
    window.addEventListener("hashchange", wakeAllWaiters);
    document.addEventListener("DOMContentLoaded", () => {
      if (isActiveForThisTab()) ensureHud();
      wakeAllWaiters();
    });
  }

  function nextFrame() {
    return new Promise((resolve) => requestAnimationFrame(resolve));
  }

  async function sleep(ms) {
    if (ms <= 0) return isActiveForThisTab();
    const step = 50;
    let elapsed = 0;
    while (elapsed < ms) {
      if (!isActiveForThisTab()) return false;
      const chunk = Math.min(step, ms - elapsed);
      await new Promise((r) => setTimeout(r, chunk));
      elapsed += chunk;
    }
    return isActiveForThisTab();
  }

  async function optionalStepDelay() {
    const delayMs = Number(config.preferences?.stepDelayMs || 0);
    if (delayMs > 0) {
      return await sleep(delayMs);
    }
    return isActiveForThisTab();
  }

  function waitForCycleWake(maxMs = 300) {
    return new Promise((resolve) => {
      let done = false;
      let timer = null;
      const finish = () => {
        if (done) return;
        done = true;
        cycleWakeResolvers.delete(finish);
        if (timer) clearTimeout(timer);
        resolve();
      };
      cycleWakeResolvers.add(finish);
      timer = setTimeout(finish, maxMs);
    });
  }

  async function waitWhilePaused() {
    while (isActiveForThisTab() && runState.paused) {
      await waitForCycleWake(200);
    }
    return isActiveForThisTab();
  }

  function waitForDom(predicateFn, timeoutMs = 10000) {
    const immediate = predicateFn();
    if (immediate) return Promise.resolve(immediate);

    return new Promise((resolve) => {
      let settled = false;
      let timerId = null;
      let pollId = null;

      const cleanup = () => {
        if (settled) return;
        settled = true;
        domListeners.delete(check);
        if (timerId) clearTimeout(timerId);
        if (pollId) clearInterval(pollId);
      };

      const check = () => {
        if (!isActiveForThisTab()) {
          cleanup();
          resolve(null);
          return;
        }
        if (runState.paused) return;
        const result = predicateFn();
        if (result) {
          cleanup();
          resolve(result);
        }
      };

      domListeners.add(check);
      startGlobalObserver();
      pollId = setInterval(check, 50);
      timerId = setTimeout(() => {
        cleanup();
        resolve(null);
      }, timeoutMs);
    });
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.closest("#irctc-assistant-hud")) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
      return false;
    }
    return el.getClientRects().length > 0;
  }

  function queryVisible(selectorList, root = document) {
    const selectors = Array.isArray(selectorList) ? selectorList : [selectorList];
    for (let i = 0; i < selectors.length; i++) {
      const matches = root.querySelectorAll(selectors[i]);
      for (let j = 0; j < matches.length; j++) {
        if (isVisible(matches[j])) return matches[j];
      }
    }
    return null;
  }

  function queryAllVisible(selectorList, root = document) {
    const selectors = Array.isArray(selectorList) ? selectorList : [selectorList];
    const seen = new Set();
    const out = [];
    for (let i = 0; i < selectors.length; i++) {
      const matches = root.querySelectorAll(selectors[i]);
      for (let j = 0; j < matches.length; j++) {
        const el = matches[j];
        if (!seen.has(el) && isVisible(el)) {
          seen.add(el);
          out.push(el);
        }
      }
    }
    return out;
  }

  function findVisibleButtonByText(patterns, root = document, options = {}) {
    const { includeDisabled = false, excludePatterns = [], exactFirst = true } = options;
    const normPatterns = patterns.map(norm);
    const normExclude = excludePatterns.map(norm);
    const candidates = root.querySelectorAll(
      "button, a.btn, a[role='button'], input[type='button'], input[type='submit'], [role='button'], a.search_btn"
    );

    let partialMatch = null;
    for (let i = 0; i < candidates.length; i++) {
      const btn = candidates[i];
      if (!isVisible(btn)) continue;
      if (
        !includeDisabled &&
        (btn.disabled ||
          btn.getAttribute("aria-disabled") === "true" ||
          btn.classList.contains("disable-book"))
      ) {
        continue;
      }
      const txt = norm(btn.innerText || btn.textContent || btn.value || "");
      if (!txt) continue;
      if (normExclude.some((ex) => txt.includes(ex))) continue;
      if (normPatterns.some((p) => txt === p)) {
        return btn;
      }
      if (!partialMatch && normPatterns.some((p) => txt.includes(p))) {
        partialMatch = btn;
      }
    }
    return exactFirst ? partialMatch : partialMatch;
  }

  function setAngularInput(inputEl, value, { blurAfter = true } = {}) {
    if (!inputEl) return false;
    const strVal = String(value ?? "");
    inputEl.focus();
    const setter = inputEl instanceof HTMLTextAreaElement ? textareaValueSetter : inputValueSetter;
    if (setter) {
      setter.call(inputEl, strVal);
    } else {
      inputEl.value = strVal;
    }
    inputEl.dispatchEvent(new Event("input", { bubbles: true }));
    inputEl.dispatchEvent(new Event("change", { bubbles: true }));
    inputEl.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: strVal.slice(-1) || "a" }));
    if (blurAfter) {
      inputEl.dispatchEvent(new Event("blur", { bubbles: true }));
    }
    return true;
  }

  function setAngularSelect(selectEl, candidates) {
    if (!selectEl) return false;
    const options = Array.from(selectEl.options || []);
    const norms = candidates.map(norm).filter(Boolean);
    let matchedIdx = -1;

    for (const cand of norms) {
      matchedIdx = options.findIndex((opt) => norm(opt.value) === cand || norm(opt.textContent) === cand);
      if (matchedIdx !== -1) break;
    }
    if (matchedIdx === -1) {
      for (const cand of norms) {
        matchedIdx = options.findIndex(
          (opt) => norm(opt.textContent).includes(cand) || norm(opt.value).includes(cand)
        );
        if (matchedIdx !== -1) break;
      }
    }
    if (matchedIdx === -1) return false;

    const matched = options[matchedIdx];
    selectEl.selectedIndex = matchedIdx;
    matched.selected = true;
    if (selectValueSetter) {
      selectValueSetter.call(selectEl, matched.value);
    } else {
      selectEl.value = matched.value;
    }
    selectEl.dispatchEvent(new Event("input", { bubbles: true }));
    selectEl.dispatchEvent(new Event("change", { bubbles: true }));
    selectEl.dispatchEvent(new Event("blur", { bubbles: true }));
    return true;
  }

  function extractStationCode(query) {
    const upper = String(query || "").trim().toUpperCase();
    const dashCode = /-\s*([A-Z]{2,5})(?:\s|$|\()/.exec(upper);
    if (dashCode) return dashCode[1];
    const endCode = /\b([A-Z]{2,5})\b$/.exec(upper);
    if (endCode) return endCode[1];
    return upper;
  }

  async function fillPrimeAutocomplete(containerSelectors, queryText) {
    const query = String(queryText || "").trim();
    if (!query) return false;

    const container = queryVisible(containerSelectors);
    const input = container
      ? container.tagName === "INPUT"
        ? container
        : queryVisible(["input"], container)
      : null;

    if (!input) return false;

    const acRoot = input.closest("p-autocomplete, .p-autocomplete, .ui-autocomplete") || container;
    const itemSelectors = [
      "ul[role='listbox'] li",
      ".p-autocomplete-items li",
      ".ui-autocomplete-items li",
      ".p-autocomplete-panel li",
      ".ui-autocomplete-panel li",
      ".p-autocomplete-list-item",
      "[role='option']"
    ];

    const staleItems = new Set(queryAllVisible(itemSelectors));
    const typeText = extractStationCode(query);
    const upperQuery = query.toUpperCase();
    const upperCode = typeText.toUpperCase();

    input.click();
    input.focus();
    if (inputValueSetter) {
      inputValueSetter.call(input, "");
    } else {
      input.value = "";
    }
    input.dispatchEvent(new Event("input", { bubbles: true }));

    if (inputValueSetter) {
      inputValueSetter.call(input, typeText);
    } else {
      input.value = typeText;
    }
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: typeText.slice(-1) || "a" }));
    input.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: typeText.slice(-1) || "a" }));

    const isStationItem = (li) => {
      const t = norm(li.textContent);
      if (!t || t.startsWith("---") || t.includes("POPULAR STATION") || t.includes("RECENT")) {
        return false;
      }
      return t.includes("-");
    };

    const bestMatch = await waitForDom(() => {
      const scopedItems = acRoot ? queryAllVisible(itemSelectors, acRoot) : [];
      const rawItems = scopedItems.length > 0 ? scopedItems : queryAllVisible(itemSelectors);
      const items = rawItems.filter((li) => (!staleItems.has(li) || scopedItems.length > 0) && isStationItem(li));
      if (items.length === 0) return null;

      return (
        items.find((li) => norm(li.textContent).includes(`- ${upperCode}`)) ||
        items.find((li) => norm(li.textContent).includes(`(${upperCode})`)) ||
        items.find((li) => norm(li.textContent).includes(upperQuery)) ||
        items.find((li) => norm(li.textContent).includes(upperCode)) ||
        null
      );
    }, 4000);

    if (bestMatch) {
      bestMatch.scrollIntoView({ behavior: "instant", block: "nearest" });
      bestMatch.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      bestMatch.click();

      const confirmed = await waitForDom(() => input.value.includes("-"), 1000);
      if (!confirmed) {
        bestMatch.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true }));
        bestMatch.click();
        await waitForDom(() => input.value.includes("-"), 500);
      }
      return input.value.includes("-");
    }
    return false;
  }

  function closeDatepickerSafely(input) {
    document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape", keyCode: 27 }));
    input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape", keyCode: 27 }));
    input.blur();
    if (queryVisible([".p-datepicker", ".ui-datepicker"])) {
      // PrimeNG closes datepicker overlays on document mousedown outside the calendar without clicking any links
      document.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    }
  }

  async function fillPrimeCalendar(containerSelectors, yyyyMmDd) {
    const formatted = IRCTCShared.formatDateDDMMYYYY(yyyyMmDd);
    if (!formatted) return false;

    const container = queryVisible(containerSelectors);
    const input = container
      ? container.tagName === "INPUT"
        ? container
        : queryVisible(["input"], container)
      : null;

    if (!input) return false;

    if (!input.readOnly) {
      setAngularInput(input, formatted, { blurAfter: false });
      closeDatepickerSafely(input);
      await nextFrame();
      if (input.value === formatted) {
        return true;
      }
    }

    input.click();
    const calendarPanel = await waitForDom(() => queryVisible([".p-datepicker", ".ui-datepicker"]), 1500);
    if (calendarPanel) {
      const [, ddStr, mmStr, yyyyStr] = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(formatted) || [];
      const targetMonthIdx = Number(mmStr) - 1;
      const targetYear = Number(yyyyStr);
      const targetDay = String(Number(ddStr));
      const monthNames = [
        "JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE",
        "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER"
      ];

      for (let i = 0; i < 12; i++) {
        const titleEl = queryVisible([".p-datepicker-title", ".ui-datepicker-title"], calendarPanel);
        const titleText = norm(titleEl?.textContent || "");
        if (titleText.includes(monthNames[targetMonthIdx]) && titleText.includes(String(targetYear))) {
          break;
        }
        const nextBtn = queryVisible([".p-datepicker-next", ".ui-datepicker-next"], calendarPanel);
        if (!nextBtn) break;
        nextBtn.click();
        await nextFrame();
      }

      const cells = queryAllVisible(
        [
          ".p-datepicker-calendar td:not(.p-disabled) span",
          ".p-datepicker-calendar td:not(.p-disabled) a",
          ".ui-datepicker-calendar td:not(.ui-state-disabled) a"
        ],
        calendarPanel
      );
      const dayEl = cells.find((c) => norm(c.textContent) === targetDay);
      if (dayEl) {
        dayEl.click();
      }
    }

    closeDatepickerSafely(input);
    return true;
  }

  async function selectPrimeDropdown(containerOrSelector, candidates) {
    const container =
      containerOrSelector instanceof Element
        ? containerOrSelector
        : queryVisible(containerOrSelector);
    if (!container) return false;

    const trigger =
      queryVisible([".p-dropdown", ".ui-dropdown", "[role='combobox']"], container) || container;
    const itemSelectors = [
      ".p-dropdown-item",
      ".ui-dropdown-item",
      "p-dropdownitem li",
      "ul.p-dropdown-items li",
      "ul.ui-dropdown-items li",
      ".p-select-option",
      "li[role='option']"
    ];
    const staleItems = new Set(queryAllVisible(itemSelectors));

    trigger.click();

    const norms = candidates.map(norm).filter(Boolean);
    const matched = await waitForDom(() => {
      const items = queryAllVisible(itemSelectors).filter((el) => !staleItems.has(el));
      if (items.length === 0) return null;

      for (const cand of norms) {
        const exact = items.find((item) => norm(item.textContent) === cand);
        if (exact) return exact;
      }
      for (const cand of norms) {
        const partial = items.find((item) => norm(item.textContent).includes(cand));
        if (partial) return partial;
      }
      return null;
    }, 2000);

    if (matched) {
      matched.click();
      return true;
    }

    document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape", keyCode: 27 }));
    return false;
  }

  function setCheckboxStateSync(targetEl, desiredChecked) {
    if (!targetEl) return false;
    const input = targetEl.tagName === "INPUT" ? targetEl : targetEl.querySelector("input[type='checkbox']");
    if (!input || input.disabled) return false;

    const pChkWrap = targetEl.closest("p-checkbox, .p-checkbox, .ui-chkbox");
    const pBox = pChkWrap ? queryVisible([".p-checkbox-box", ".ui-chkbox-box"], pChkWrap) : null;

    const isCurrentlyChecked = () => {
      if (pBox && (pBox.classList.contains("p-highlight") || pBox.classList.contains("ui-state-active"))) {
        return true;
      }
      return Boolean(input.checked);
    };

    if (isCurrentlyChecked() === Boolean(desiredChecked)) return true;

    (pBox || input).click();
    if (isCurrentlyChecked() !== Boolean(desiredChecked)) {
      input.click();
    }
    return isCurrentlyChecked() === Boolean(desiredChecked);
  }

  function clickRadioByTextSync(textPatterns, root = document) {
    const norms = textPatterns.map(norm).filter(Boolean);
    const labels = root.querySelectorAll(
      "label, p-radiobutton, .p-radiobutton, .ui-radiobutton, span.col-xs-11, div.radio"
    );
    for (let i = 0; i < labels.length; i++) {
      const item = labels[i];
      if (!isVisible(item)) continue;
      const txt = norm(item.textContent);
      if (!txt) continue;
      if (norms.some((n) => txt.includes(n))) {
        const radioBox =
          queryVisible([".p-radiobutton-box", ".ui-radiobutton-box", "input[type='radio']"], item) || item;
        radioBox.click();
        return true;
      }
    }
    return false;
  }

  function ensureHud() {
    if (!document.body) return null;
    if (!isActiveForThisTab() && !hudRefs) return null;
    if (hudRefs && document.body.contains(hudRefs.root)) return hudRefs;

    const root = document.createElement("div");
    root.id = "irctc-assistant-hud";
    root.innerHTML = `
      <div class="irctc-hud-header">
        <div>
          <div class="irctc-hud-title">IRCTC Assistant · Turbo</div>
        </div>
        <div style="display:flex;align-items:center;gap:6px;">
          <span class="irctc-hud-badge">Running</span>
          <button type="button" class="irctc-hud-icon-btn irctc-hud-min" title="Minimize">_</button>
        </div>
      </div>
      <div class="irctc-hud-body">
        <div class="irctc-hud-stage">INITIALIZING</div>
        <div class="irctc-hud-message">Starting automation...</div>
        <div class="irctc-hud-logs"></div>
        <div class="irctc-hud-controls">
          <button type="button" class="irctc-hud-btn irctc-hud-pause">Pause</button>
          <button type="button" class="irctc-hud-btn danger irctc-hud-stop">Stop</button>
        </div>
      </div>
    `;

    document.body.appendChild(root);

    const refs = {
      root,
      badge: root.querySelector(".irctc-hud-badge"),
      stage: root.querySelector(".irctc-hud-stage"),
      message: root.querySelector(".irctc-hud-message"),
      logs: root.querySelector(".irctc-hud-logs"),
      pauseBtn: root.querySelector(".irctc-hud-pause"),
      stopBtn: root.querySelector(".irctc-hud-stop"),
      minBtn: root.querySelector(".irctc-hud-min")
    };

    refs.minBtn.addEventListener("click", () => {
      root.classList.toggle("minimized");
      refs.minBtn.textContent = root.classList.contains("minimized") ? "+" : "_";
    });

    refs.pauseBtn.addEventListener("click", () => {
      chrome.runtime.sendMessage({ type: "TOGGLE_PAUSE" }).catch(() => {});
    });

    refs.stopBtn.addEventListener("click", () => {
      if (runState.active) {
        chrome.runtime.sendMessage({ type: "STOP_RUN", reason: "Stopped from page HUD." }).catch(() => {});
      } else {
        root.remove();
        hudRefs = null;
      }
    });

    hudRefs = refs;
    renderHud();
    return hudRefs;
  }

  let lastRawLogText = "";

  function addLog(text) {
    if (text === lastRawLogText) return;
    lastRawLogText = text;
    const stamp = new Date().toLocaleTimeString([], { hour12: false });
    const entry = `[${stamp}] ${text}`;
    logs.push(entry);
    if (logs.length > 25) logs.shift();
    renderHud();
  }

  function renderHud(attention = false) {
    if (!hudRefs) return;
    const logSlice = logs.slice(-6);
    const hudKey = `${runState.active}|${runState.paused}|${runState.stage}|${runState.message}|${Boolean(attention)}|${logSlice.join("\n")}`;
    if (hudKey === lastHudKey) return;
    lastHudKey = hudKey;

    hudRefs.stage.textContent = runState.stage || "IDLE";
    hudRefs.message.textContent = runState.message || "";
    hudRefs.message.classList.toggle("attention", Boolean(attention));

    hudRefs.badge.className = "irctc-hud-badge";
    if (!runState.active) {
      if (runState.stage === "COMPLETED") {
        hudRefs.badge.classList.add("done");
        hudRefs.badge.textContent = "Done";
      } else {
        hudRefs.badge.classList.add("stopped");
        hudRefs.badge.textContent = "Stopped";
      }
      hudRefs.pauseBtn.style.display = "none";
      hudRefs.stopBtn.textContent = "Close";
    } else if (runState.paused) {
      hudRefs.badge.classList.add("paused");
      hudRefs.badge.textContent = "Paused";
      hudRefs.pauseBtn.style.display = "";
      hudRefs.pauseBtn.textContent = "Resume";
      hudRefs.stopBtn.textContent = "Stop";
    } else {
      hudRefs.badge.textContent = "Turbo";
      hudRefs.pauseBtn.style.display = "";
      hudRefs.pauseBtn.textContent = "Pause";
      hudRefs.stopBtn.textContent = "Stop";
    }

    hudRefs.logs.innerHTML = logSlice
      .map(() => `<div class="irctc-hud-log-line"></div>`)
      .join("");
    const lineEls = hudRefs.logs.querySelectorAll(".irctc-hud-log-line");
    logSlice.forEach((line, idx) => {
      if (lineEls[idx]) lineEls[idx].textContent = line;
    });
    hudRefs.logs.scrollTop = hudRefs.logs.scrollHeight;
  }

  function reportStatus(stage, message, extra = {}) {
    runState = {
      ...runState,
      stage,
      message,
      ...extra
    };
    addLog(message);
    renderHud(Boolean(extra.attention));
    chrome.runtime
      .sendMessage({
        type: "UPDATE_RUN_STATUS",
        stage,
        message,
        active: extra.active,
        paused: extra.paused
      })
      .catch(() => {});
  }

  function sendNotice(idSuffix, title, message) {
    chrome.runtime
      .sendMessage({
        type: "NOTIFY_USER",
        idSuffix,
        title,
        message
      })
      .catch(() => {});
  }

  function isLoggedIn() {
    const headerScope =
      document.querySelector("app-header, header, .header-fix, .h_container") || document;
    const els = headerScope.querySelectorAll("a, button, span, div");
    for (let i = 0; i < els.length; i++) {
      const el = els[i];
      if (el.closest(".p-dialog, .ui-dialog, p-dialog")) continue;
      if (!isVisible(el)) continue;
      const t = norm(el.textContent);
      if (!t || t.length > 180) continue;
      if (
        t === "LOGOUT" ||
        t === "SIGN OUT" ||
        t === "MY ACCOUNT" ||
        (/\bWELCOME\s+[A-Z0-9_]+/.test(t) && !t.includes("WELCOME TO IRCTC"))
      ) {
        return true;
      }
    }
    return false;
  }

  function findLoginModalRoot() {
    const appLogin = queryVisible(["app-login", ".login-modal"]);
    if (appLogin) return appLogin;

    const dialogs = queryAllVisible([".p-dialog", ".ui-dialog", "p-dialog"]);
    for (const dlg of dialogs) {
      if (
        dlg.querySelector("input[type='password'], [formcontrolname='userid'], input[placeholder*='User Name' i]")
      ) {
        return dlg;
      }
    }
    return null;
  }

  function isLoginModalVisible() {
    return Boolean(findLoginModalRoot());
  }

  function dismissBenignDialogs() {
    if (!document.querySelector(".p-dialog, .ui-dialog, p-dialog")) return false;
    const dialogs = queryAllVisible([".p-dialog", ".ui-dialog", "p-dialog"]);
    const errorTerms = [
      "INVALID",
      "INCORRECT",
      "WRONG",
      "CAPTCHA",
      "FAILED",
      "ERROR",
      "UNABLE",
      "NO TRAINS",
      "SOLD OUT",
      "SESSION",
      "EXPIRED",
      "NOT YET OPEN"
    ];

    for (const dlg of dialogs) {
      if (
        dlg.querySelector("input[type='password'], [formcontrolname='userid'], input[placeholder*='User Name' i]")
      ) {
        continue;
      }
      const txt = norm(dlg.textContent);
      if (!txt) continue;

      // Screenshot 1: Welcome / Alert language selection popup ("हिंदी" / "English")
      if (txt.includes("PREFERRED LANGUAGE") || txt.includes("WELCOME TO IRCTC")) {
        const engBtn = findVisibleButtonByText(["ENGLISH"], dlg);
        if (engBtn) {
          engBtn.click();
          addLog("Selected English on welcome Alert.");
          return true;
        }
      }

      if (errorTerms.some((term) => txt.includes(term))) {
        continue;
      }

      const okBtn = findVisibleButtonByText(["OK", "I AGREE", "YES", "CONFIRM", "ACCEPT"], dlg);
      if (okBtn && (config.journey.autoConfirmDialogs || txt.includes("ALERT") || txt.includes("AADHAAR"))) {
        okBtn.click();
        addLog(`Dismissed dialog: ${okBtn.textContent.trim()}`);
        return true;
      }
    }
    return false;
  }

  async function handleLoginStage() {
    if (isLoggedIn()) {
      progress.loginFilledForSession = false;
      progress.lastSignInClickAt = 0;
      return true;
    }

    let modalRoot = findLoginModalRoot();
    if (!modalRoot) {
      if (!config.login.autoOpenLogin) {
        reportStatus("WAITING_LOGIN", "Please open Login and sign in to continue.", { attention: true });
        return false;
      }

      const loginBtn =
        queryVisible(["a.loginText", "button.loginText"]) ||
        findVisibleButtonByText(["LOGIN / REGISTER", "LOGIN"]);
      if (loginBtn) {
        loginBtn.click();
        addLog("Clicked LOGIN / REGISTER.");
        modalRoot = await waitForDom(() => findLoginModalRoot(), 2500);
      }
      if (!modalRoot) return false;
    }

    if (isLoggedIn()) return true;

    const passInput = queryVisible(
      ["[formcontrolname='password']", "input[placeholder*='Password' i]", "input[type='password']"],
      modalRoot
    );
    let userInput = queryVisible(
      [
        "[formcontrolname='userid']",
        "input[placeholder*='User Name' i]",
        "input[placeholder*='User ID' i]",
        "input[name='userid']"
      ],
      modalRoot
    );
    if (!userInput) {
      userInput = queryVisible(["input[type='text']"], modalRoot);
    }

    if (userInput && passInput) {
      const needFill = !progress.loginFilledForSession || !userInput.value || !passInput.value;
      if (needFill) {
        if (config.login.userId && userInput.value !== config.login.userId) {
          setAngularInput(userInput, config.login.userId, { blurAfter: false });
        }
        if (config.login.password && passInput.value !== config.login.password) {
          setAngularInput(passInput, config.login.password, { blurAfter: false });
        }
        progress.loginFilledForSession = true;
        addLog("Filled User Name & Password.");
      }
    }

    if (userInput?.value && passInput?.value) {
      const now = Date.now();
      if (now - progress.lastSignInClickAt > 3000) {
        await nextFrame();
        const signInBtn = findVisibleButtonByText(["SIGN IN"], modalRoot);
        if (signInBtn) {
          progress.lastSignInClickAt = now;
          signInBtn.click();
          reportStatus("SIGNING_IN", "Filled credentials & clicked SIGN IN...");
        }
      }
    }

    return false;
  }

  function findBookTicketDropdown(selectors, currentTextHints) {
    const direct = queryVisible(selectors);
    if (direct) return direct;

    const dropdowns = queryAllVisible(["p-dropdown", ".p-dropdown", ".ui-dropdown"]);
    for (const dd of dropdowns) {
      const t = norm(dd.textContent);
      if (currentTextHints.some((h) => t.includes(norm(h)))) {
        return dd;
      }
    }
    return null;
  }

  function stationMatchesConfig(currentVal, configuredStation) {
    const cur = norm(currentVal);
    if (!cur.includes("-")) return false;
    const targetCode = norm(extractStationCode(configuredStation));
    return targetCode ? cur.includes(targetCode) : true;
  }

  async function handleTrainSearchStage() {
    if (IRCTCShared.areStationsSame(config.journey.from, config.journey.to)) {
      if (runState.stage !== "SAME_STATION") {
        reportStatus(
          "SAME_STATION",
          "From and To stations are the same! Update one in Settings.",
          { attention: true }
        );
      }
      return;
    }

    const originInput = await waitForDom(
      () =>
        queryVisible([
          "p-autocomplete#origin input",
          "[formcontrolname='origin'] input",
          "input[placeholder='From']",
          "input[aria-label*='From' i]"
        ]),
      10000
    );

    if (!originInput) {
      // If user was already logged in on another IRCTC sub-page (e.g., My Account), jump to Book Ticket
      if (isLoggedIn() && !location.pathname.toLowerCase().includes("/train-search")) {
        const trainsLink = queryVisible(["a[routerlink*='train-search']", "a[href*='train-search']"]) ||
          findVisibleButtonByText(["BOOK TICKET", "TRAINS"]);
        if (trainsLink) {
          trainsLink.click();
          addLog("Navigated to Train Search page.");
        } else {
          location.href = IRCTCShared.IRCTC_URL;
        }
        return;
      }
      reportStatus("TRAIN_SEARCH", "Waiting for Train Search form...");
      return;
    }

    const originSelectors = [
      "p-autocomplete#origin",
      "[formcontrolname='origin']",
      "input[placeholder='From']",
      "input[aria-label*='From' i]"
    ];
    const destSelectors = [
      "p-autocomplete#destination",
      "[formcontrolname='destination']",
      "input[placeholder='To']",
      "input[aria-label*='To' i]"
    ];
    const destInput = queryVisible(destSelectors);
    const actualDestInput = !destInput
      ? null
      : destInput.tagName === "INPUT"
        ? destInput
        : queryVisible(["input"], destInput);

    const originReady = stationMatchesConfig(originInput.value, config.journey.from);
    const destReady = stationMatchesConfig(actualDestInput?.value || "", config.journey.to);

    if (!progress.trainSearchFilled || !originReady || !destReady) {
      reportStatus("TRAIN_SEARCH", "Turbo-filling From, To, Date, Class, and Quota...");

      if (!originReady) {
        const originOk = await fillPrimeAutocomplete(originSelectors, config.journey.from);
        if (!originOk) addLog("Warning: Could not match From station.");
      }

      if (!(await optionalStepDelay())) return;

      if (!destReady) {
        const destOk = await fillPrimeAutocomplete(destSelectors, config.journey.to);
        if (!destOk) addLog("Warning: Could not match To station.");
      }

      if (!progress.trainSearchFilled) {
        if (config.journey.date) {
          await fillPrimeCalendar(
            ["p-calendar#jDate", "[formcontrolname='journeyDate']", "input[placeholder*='DD/MM/YYYY' i]"],
            config.journey.date
          );
        }

        if (config.journey.travelClass && config.journey.travelClass !== "ALL") {
          const classDd = findBookTicketDropdown(
            ["p-dropdown#journeyClass", "[formcontrolname='journeyClass']"],
            ["ALL CLASSES", "SLEEPER", "AC 3", "AC 2", "AC FIRST", "CHAIR CAR", "SECOND SITTING"]
          );
          if (classDd && !norm(classDd.textContent).includes(`(${norm(config.journey.travelClass)})`)) {
            await selectPrimeDropdown(classDd, [`(${config.journey.travelClass})`, config.journey.travelClass]);
          }
        }

        if (config.journey.quota) {
          const quotaDd = findBookTicketDropdown(
            ["p-dropdown#journeyQuota", "[formcontrolname='journeyQuota']"],
            ["GENERAL", "TATKAL", "LADIES", "LOWER BERTH", "PREMIUM TATKAL", "DISABILITY"]
          );
          if (quotaDd && !norm(quotaDd.textContent).includes(norm(config.journey.quota))) {
            await selectPrimeDropdown(quotaDd, [config.journey.quota]);
          }
        }

        progress.trainSearchFilled = true;
      }
    }

    if (
      !stationMatchesConfig(originInput.value, config.journey.from) ||
      !stationMatchesConfig(actualDestInput?.value || "", config.journey.to)
    ) {
      return;
    }

    if (!config.journey.autoSearch) {
      if (runState.stage !== "TRAIN_SEARCH" || !runState.message.includes("auto-search off")) {
        reportStatus("TRAIN_SEARCH", "Journey details filled (auto-search off).", { attention: true });
      }
      return;
    }

    const now = Date.now();
    if (now - progress.lastSearchClickAt < 2500) {
      return;
    }

    await nextFrame();
    const searchBtn =
      queryVisible(["button.search_btn"]) ||
      findVisibleButtonByText(["SEARCH TRAINS", "SEARCH"]);
    if (searchBtn) {
      progress.lastSearchClickAt = now;
      searchBtn.click();
      reportStatus("SEARCHING", "Clicked Search Trains. Loading trains...");
    } else {
      reportStatus("TRAIN_SEARCH", "Filled search details. Click Search Trains manually.", { attention: true });
    }
  }

  function findTargetTrainCard() {
    let cards = queryAllVisible(["app-train-avl-enq"]);
    if (cards.length === 0) cards = queryAllVisible([".train-avl-enq-box"]);
    if (cards.length === 0) cards = queryAllVisible([".form-group.no-pad.col-xs-12.bull-back"]);
    if (cards.length === 0) return null;

    const target = norm(config.journey.trainNumber);
    if (!target) return cards[0];

    for (let i = 0; i < cards.length; i++) {
      const card = cards[i];
      const heading = queryVisible([".train-heading"], card);
      const headingText = norm(heading ? heading.textContent : card.textContent.slice(0, 220));
      if (headingText.includes(`(${target})`) || headingText.includes(target)) {
        return card;
      }
      const fullText = norm(card.textContent);
      if (fullText.includes(`(${target})`)) {
        return card;
      }
    }
    return null;
  }

  function findClassTileAndRefreshInCard(card, classCode) {
    const code = norm(classCode);
    const parenToken = `(${code})`;
    const regex = new RegExp(`(^|[^A-Z0-9])${code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^A-Z0-9]|$)`);
    const candidates = card.querySelectorAll("strong, span, div, td, a, button");

    let matchedEl = null;
    let fallbackEl = null;
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      if (!isVisible(el) || el.closest(".train-heading")) continue;
      const anchor = el.closest("a");
      if (anchor && anchor.getAttribute("target") === "_blank") continue;
      const txt = norm(el.textContent);
      if (!txt || txt.length > 50) continue;
      if (txt.includes("AVAILABLE") || txt.includes("WL") || txt.includes("RAC")) continue;

      if (txt.includes(parenToken)) {
        matchedEl = el;
        break;
      }
      if (!fallbackEl && regex.test(txt)) {
        fallbackEl = el;
      }
    }

    const chosen = matchedEl || fallbackEl;
    if (!chosen) return { tile: null, refreshTarget: null };

    // Walk up to the smallest tile container that wraps both this class label and Refresh (if present)
    let tile = chosen.closest("div.pre-avl, td, div.white-back, .border-all, a, button") || chosen;
    let cur = tile;
    while (cur && cur.parentElement && cur.parentElement !== card) {
      if (norm(cur.textContent).includes("REFRESH")) break;
      const parentText = norm(cur.parentElement.textContent);
      if (parentText.length <= 70 && parentText.includes(code)) {
        cur = cur.parentElement;
        tile = cur;
      } else {
        break;
      }
    }

    const refreshTarget = Array.from(tile.querySelectorAll("div, span, i, a, button")).find((node) => {
      if (!isVisible(node)) return false;
      const t = norm(node.textContent);
      return t === "REFRESH" || (t.includes("REFRESH") && t.length <= 15) || node.classList.contains("fa-repeat") || node.classList.contains("fa-refresh");
    }) || null;

    return { tile, refreshTarget };
  }

  function getAvailabilityBoxes(card) {
    const candidates = queryAllVisible(
      ["div.pre-avl", "td.link", "div[class*='link']", "div.border-all", "div", "td", "li"],
      card
    );
    const matches = candidates.filter((box) => {
      const t = norm(box.textContent);
      if (!t || t.length > 60 || t.includes("REFRESH") || box.closest(".train-heading")) return false;
      const hasStatus =
        /AVAILABLE[-\s]*\d*/.test(t) ||
        /\bWL\b/.test(t) ||
        /\bRAC\b/.test(t) ||
        t.includes("CURR") ||
        t.includes("REGRET") ||
        t.includes("NOT AVAILABLE");
      const hasDate = /\b(?:MON|TUE|WED|THU|FRI|SAT|SUN)\b.*\b\d{1,2}\s+(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\b/.test(t);
      return hasStatus && (hasDate || box.matches("div.pre-avl, td.link, div[class*='link'], div.border-all"));
    });
    // Keep only tightest leaf date boxes
    return matches.filter((box) => !matches.some((other) => other !== box && box.contains(other)));
  }

  async function handleTrainListStage() {
    if (progress.trainSelected) return;

    const card = await waitForDom(() => findTargetTrainCard(), 12000);
    if (!card) {
      const anyCard = queryVisible(["app-train-avl-enq", ".train-avl-enq-box", ".form-group.no-pad.col-xs-12.bull-back"]);
      if (anyCard && config.journey.trainNumber) {
        progress.trainSelected = true;
        reportStatus(
          "TRAIN_NOT_FOUND",
          `Train "${config.journey.trainNumber}" not found on list. Select manually or stop.`,
          { attention: true }
        );
      } else {
        reportStatus("TRAIN_LIST", "Waiting for train list results...");
      }
      return;
    }

    card.scrollIntoView({ behavior: "instant", block: "center" });
    reportStatus("SELECTING_TRAIN", `Selecting ${config.journey.trainNumber || "first train"} (${config.journey.travelClass})...`);

    const prevBoxes = getAvailabilityBoxes(card);
    const prevSnap = prevBoxes.map((b) => norm(b.textContent)).join("|");

    const targetClass = config.journey.travelClass === "ALL" ? "SL" : config.journey.travelClass;
    const { tile, refreshTarget } = findClassTileAndRefreshInCard(card, targetClass);

    if (refreshTarget) {
      refreshTarget.click();
      addLog(`Clicked ${targetClass} Refresh.`);
    } else if (tile) {
      tile.click();
      addLog(`Clicked ${targetClass} tab.`);
    }

    // Wait for availability date cards to load (fallback-click tile if Refresh child didn't bubble)
    let boxes = await waitForDom(() => {
      const currentBoxes = getAvailabilityBoxes(card);
      if (currentBoxes.length === 0) return null;
      const snap = currentBoxes.map((b) => norm(b.textContent)).join("|");
      if (!prevSnap || snap !== prevSnap || findVisibleButtonByText(["BOOK NOW"], card)) {
        return currentBoxes;
      }
      return null;
    }, 1500);

    if (!boxes && tile && refreshTarget && tile !== refreshTarget) {
      tile.click();
      boxes = await waitForDom(() => {
        const currentBoxes = getAvailabilityBoxes(card);
        return currentBoxes.length > 0 ? currentBoxes : null;
      }, 6500);
    } else if (!boxes) {
      boxes = await waitForDom(() => {
        const currentBoxes = getAvailabilityBoxes(card);
        return currentBoxes.length > 0 ? currentBoxes : null;
      }, 6500);
    }

    // Select the 1st date box (required date box)
    const activeBoxes = boxes || getAvailabilityBoxes(card);
    if (activeBoxes.length > 0) {
      activeBoxes[0].click();
      addLog(`Selected 1st date box: ${activeBoxes[0].textContent.replace(/\s+/g, " ").trim()}`);
      await nextFrame();
    }

    if (!config.journey.autoSelectBook) {
      progress.trainSelected = true;
      reportStatus("TRAIN_LIST", "Date box selected. Click Book Now when ready.", { attention: true });
      return;
    }

    const bookBtn = await waitForDom(() => {
      dismissBenignDialogs();
      return findVisibleButtonByText(["BOOK NOW"], card);
    }, 8000);

    progress.trainSelected = true;
    if (bookBtn) {
      bookBtn.click();
      reportStatus("BOOKING_SELECTED", "Clicked Book Now. Loading Passenger Details...");
      await nextFrame();
      dismissBenignDialogs();
    } else {
      reportStatus(
        "BOOK_BUTTON_DISABLED",
        "Book Now is disabled or unavailable for this class/date.",
        { attention: true }
      );
    }
  }

  function getBerthCandidates(berth) {
    const map = {
      "No Preference": ["NC", "NO PREFERENCE", "NONE", ""],
      "Lower": ["LB", "LOWER"],
      "Middle": ["MB", "MIDDLE"],
      "Upper": ["UB", "UPPER"],
      "Side Lower": ["SL", "SIDE LOWER"],
      "Side Upper": ["SU", "SIDE UPPER"],
      "Window Side": ["WS", "WINDOW SIDE"],
      "Cabin": ["CB", "CABIN"],
      "Coupe": ["CP", "COUPE"]
    };
    return map[berth] || [berth];
  }

  function getGenderCandidates(gender) {
    const map = {
      "Male": ["M", "MALE"],
      "Female": ["F", "FEMALE"],
      "Transgender": ["T", "TRANSGENDER"]
    };
    return map[gender] || [gender];
  }

  function getFoodCandidates(food) {
    const map = {
      "No Preference": ["NO PREFERENCE", "SELECT", ""],
      "Veg": ["V", "VEG"],
      "Non-Veg": ["N", "NON-VEG", "NON VEG"],
      "No Food": ["D", "NO FOOD"],
      "Jain Meal": ["J", "JAIN"]
    };
    return map[food] || [food];
  }

  function getPassengerNameInputs() {
    return queryAllVisible([
      "input[formcontrolname='passengerName']",
      "input[placeholder*='Full Name' i]",
      "input[placeholder*='Passenger Name' i]"
    ]);
  }

  function getPassengerAgeInputs() {
    return queryAllVisible([
      "input[formcontrolname='passengerAge']",
      "input[placeholder='Age']",
      "input[placeholder*='Age' i]"
    ]);
  }

  function findRowContainerForNameInput(nameInput) {
    let bestRow = nameInput?.parentElement || document;
    let cur = nameInput?.parentElement;
    while (cur && cur !== document.body) {
      const nameCount = cur.querySelectorAll(
        "input[formcontrolname='passengerName'], input[placeholder*='Full Name' i], input[placeholder*='Passenger Name' i]"
      ).length;
      if (nameCount > 1) break;
      const t = norm(cur.textContent);
      if (t.includes("OTHER PREFERENCES") || t.includes("CONTACT DETAILS") || t.includes("PAYMENT MODE")) {
        break;
      }
      if (nameCount === 1) {
        bestRow = cur;
      }
      cur = cur.parentElement;
    }
    return bestRow;
  }

  function classifySelectByOptions(selectEl) {
    const fcn = norm(selectEl.getAttribute("formcontrolname"));
    if (fcn.includes("GENDER")) return "gender";
    if (fcn.includes("BERTH")) return "berth";
    if (fcn.includes("FOOD")) return "food";
    if (fcn.includes("NATIONALITY")) return "nationality";

    const optsText = Array.from(selectEl.options || [])
      .map((o) => norm(o.textContent))
      .join("|");
    if (optsText.includes("ALLOTTED") || optsText.includes("SAME COACH")) return "reservation";
    if (optsText.includes("FEMALE") || optsText.includes("TRANSGENDER")) return "gender";
    if (optsText.includes("SIDE UPPER") || optsText.includes("SIDE LOWER") || optsText.includes("NO PREFERENCE") || optsText.includes("WINDOW SIDE")) {
      return "berth";
    }
    if (optsText.includes("NON-VEG") || optsText.includes("NO FOOD")) return "food";
    if (optsText.includes("INDIA")) return "nationality";
    return "unknown";
  }

  function findAndTogglePreferenceCheckboxSync(labelKeywords, desiredState) {
    const labels = queryAllVisible(["p-checkbox", ".p-checkbox", ".ui-chkbox", "label", "span"]);
    for (let i = 0; i < labels.length; i++) {
      const lbl = labels[i];
      const txt = norm(lbl.textContent);
      if (!txt || txt.length > 160) continue;
      if (!labelKeywords.some((k) => txt.includes(norm(k)))) continue;

      let target = null;
      const pChk = lbl.closest("p-checkbox, .p-checkbox, .ui-chkbox");
      if (pChk) {
        target = pChk.querySelector("input[type='checkbox']");
      }
      if (!target) {
        const forId = lbl.getAttribute("for");
        if (forId) {
          const elById = document.getElementById(forId);
          if (elById) {
            target = elById.tagName === "INPUT" ? elById : elById.querySelector("input[type='checkbox']");
          }
        }
      }
      if (!target) {
        let cur = lbl.parentElement;
        while (cur && cur !== document.body) {
          const chks = cur.querySelectorAll("input[type='checkbox']");
          if (chks.length === 1) {
            target = chks[0];
            break;
          }
          if (chks.length > 1) break;
          cur = cur.parentElement;
        }
      }
      if (target) {
        return setCheckboxStateSync(target, desiredState);
      }
    }
    return false;
  }

  async function handlePassengerStage() {
    if (progress.passengersDone) return;

    const firstPaxName = await waitForDom(() => getPassengerNameInputs()[0] || null, 10000);
    if (!firstPaxName) {
      reportStatus("PASSENGERS", "Waiting for Passenger Details form...");
      return;
    }

    const validPassengers = config.passengers.filter((p) => p.name.trim() && String(p.age).trim());
    reportStatus("PASSENGERS", `Turbo-filling ${validPassengers.length} passenger(s) & preferences...`);

    while (getPassengerNameInputs().length < validPassengers.length) {
      if (!(await waitWhilePaused())) return;
      const beforeCount = getPassengerNameInputs().length;
      const addBtn =
        findVisibleButtonByText(["+ ADD PASSENGER", "ADD PASSENGER"]) ||
        queryAllVisible(["a, span, button"]).find((el) => norm(el.textContent).includes("ADD PASSENGER"));
      if (!addBtn) break;
      addBtn.click();
      const added = await waitForDom(() => getPassengerNameInputs().length > beforeCount, 2000);
      if (!added) break;
    }

    const nameInputs = getPassengerNameInputs();
    const ageInputs = getPassengerAgeInputs();
    const berthFollowups = [];

    for (let i = 0; i < validPassengers.length; i++) {
      const pax = validPassengers[i];
      if (nameInputs[i]) {
        setAngularInput(nameInputs[i], pax.name);
        nameInputs[i].dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape", keyCode: 27 }));
      }
      if (ageInputs[i]) {
        setAngularInput(ageInputs[i], pax.age);
      }

      if (nameInputs[i]) {
        const row = findRowContainerForNameInput(nameInputs[i]);
        const rowSelects = queryAllVisible(["select"], row);
        let berthSelect = null;

        for (const sel of rowSelects) {
          const kind = classifySelectByOptions(sel);
          if (kind === "gender") {
            setAngularSelect(sel, getGenderCandidates(pax.gender));
          } else if (kind === "nationality" && pax.nationality) {
            setAngularSelect(sel, [pax.nationality, "IN", "INDIA"]);
          } else if (kind === "food") {
            setAngularSelect(sel, getFoodCandidates(pax.food));
          } else if (kind === "berth") {
            berthSelect = sel;
          }
        }

        if (berthSelect && pax.berth) {
          const ok = setAngularSelect(berthSelect, getBerthCandidates(pax.berth));
          if (!ok) addLog(`Warning: Berth "${pax.berth}" not found in options.`);
          berthFollowups.push({ select: berthSelect, berth: pax.berth });
        }
      }
    }

    // Re-verify berth after Angular processes age/gender/nationality change events
    if (berthFollowups.length > 0) {
      await nextFrame();
      for (const item of berthFollowups) {
        const currentText = norm(item.select.options[item.select.selectedIndex]?.textContent || "");
        const expected = getBerthCandidates(item.berth).map(norm);
        if (!expected.some((cand) => cand && (currentText === cand || currentText.includes(cand)))) {
          setAngularSelect(item.select, getBerthCandidates(item.berth));
        }
      }
    }

    if (config.preferences.mobile) {
      const mobileInput = queryVisible(["input[formcontrolname='mobileNo']", "input[placeholder*='Mobile' i]"]);
      if (mobileInput && !mobileInput.readOnly && !mobileInput.disabled) {
        setAngularInput(mobileInput, config.preferences.mobile);
      }
    }

    findAndTogglePreferenceCheckboxSync(["AUTO UPGRADATION"], config.preferences.autoUpgradation);
    findAndTogglePreferenceCheckboxSync(["CONFIRM BERTHS"], config.preferences.bookOnlyIfConfirmed);

    if (config.preferences.coachId) {
      const coachInput = queryVisible([
        "input[formcontrolname='coachId']",
        "input[placeholder*='Preferred Coach' i]",
        "input[placeholder*='Coach' i]"
      ]);
      if (coachInput) setAngularInput(coachInput, config.preferences.coachId);
    }

    if (config.preferences.travelInsurance === "yes" || config.preferences.travelInsurance === "no") {
      const insContainers = queryAllVisible(["div, .form-group, app-passenger-input > div"])
        .filter((el) => {
          const t = norm(el.textContent);
          return t.includes("TRAVEL INSURANCE") && t.length < 400;
        })
        .sort((a, b) => a.textContent.length - b.textContent.length);
      const insSection = insContainers[0] || document;
      if (config.preferences.travelInsurance === "yes") {
        clickRadioByTextSync(["YES, AND I ACCEPT", "YES"], insSection);
      } else {
        clickRadioByTextSync(["NO, I DON'T WANT", "NO"], insSection);
      }
    }

    if (config.payment.mode === "bhim_upi") {
      clickRadioByTextSync(["PAY THROUGH BHIM/UPI", "BHIM/UPI"]);
    } else {
      clickRadioByTextSync(["CREDIT & DEBIT CARDS", "NET BANKING / WALLETS", "PAY THROUGH CREDIT"]);
    }

    progress.passengersDone = true;

    if (config.preferences.autoContinuePassenger) {
      await nextFrame();
      if (!(await optionalStepDelay())) return;
      const continueBtn = findVisibleButtonByText(["CONTINUE"], document, { excludePatterns: ["BACK"] });
      if (continueBtn) {
        continueBtn.click();
        reportStatus("PASSENGERS_SUBMITTED", "Clicked Continue. Loading Review Journey...");
      } else {
        reportStatus("PASSENGERS", "Filled passengers. Click Continue manually.", { attention: true });
      }
    } else {
      reportStatus("PASSENGERS", "Passenger details filled (auto-continue off).", { attention: true });
    }
  }

  async function handleReviewBookingStage() {
    const continueBtn = findVisibleButtonByText(["CONTINUE"], document, { excludePatterns: ["BACK"] });
    if (continueBtn) {
      const now = Date.now();
      if (now - progress.lastReviewContinueAt > 3000) {
        progress.lastReviewContinueAt = now;
        await nextFrame();
        if (!(await optionalStepDelay())) return;
        continueBtn.click();
        reportStatus("REVIEW_SUBMITTED", "Review Journey -> Clicked Continue to Payment...");
      }
    } else {
      reportStatus("REVIEW_BOOKING", "Waiting for Review Journey to finish loading...");
    }
  }

  function isInsideSummarySidebar(el) {
    const sidebar = el.closest(".fare-summary, .journey-summary, app-fare-summary");
    if (sidebar) return true;
    return false;
  }

  function findPaymentCategoryElement() {
    if (!config.payment.gatewayCategory) return null;
    const rawCat = norm(config.payment.gatewayCategory);
    const altCat = rawCat.replace(/\bSERVICES\b/g, "SERVICE");
    const catMatches = queryAllVisible([
      "#pay-type .bank-type",
      ".bank-type",
      ".payment-type",
      "[role='tab']",
      "li, a, div, span"
    ])
      .filter((el) => {
        if (isInsideSummarySidebar(el)) return false;
        const t = norm(el.textContent);
        if (!t || t.length > 100) return false;
        if (t === "PAY & BOOK" || t === "BACK") return false;
        return t.includes(rawCat) || t.includes(altCat);
      })
      .sort((a, b) => a.textContent.length - b.textContent.length);
    return catMatches[0] || null;
  }

  function findPaymentProviderElement() {
    if (!config.payment.gatewayProvider) return null;
    const provText = norm(config.payment.gatewayProvider);
    const matches = queryAllVisible([
      ".bank-text",
      ".payment_box",
      "p-radiobutton",
      ".p-radiobutton",
      "label",
      "div, span, button, a"
    ])
      .filter((el) => {
        if (isInsideSummarySidebar(el)) return false;
        const t = norm(el.textContent);
        if (t.length > 120) return false;
        if (t === "PAY & BOOK" || t === "BACK" || t.includes("PAYMENT METHODS")) return false;
        if (t.includes(provText)) return true;

        const img = el.querySelector("img[alt], img[title], img[src]");
        if (img) {
          const imgMeta = norm(`${img.getAttribute("alt") || ""} ${img.getAttribute("title") || ""} ${img.getAttribute("src") || ""}`);
          if (imgMeta.includes(provText)) return true;
        }
        return false;
      })
      .sort((a, b) => a.textContent.length - b.textContent.length);
    return matches[0] || null;
  }

  async function handlePaymentOptionsStage() {
    if (progress.paymentDone) return;

    const paymentReady = await waitForDom(
      () =>
        queryVisible(["#pay-type", ".bank-type", ".payment-type", ".bank-text"]) ||
        findVisibleButtonByText(["PAY & BOOK", "PAY NOW"], document, { includeDisabled: true }),
      10000
    );
    if (!paymentReady) {
      reportStatus("PAYMENT", "Waiting for Payment Methods...");
      return;
    }

    reportStatus("PAYMENT", "Selecting payment method...");

    const catEl = findPaymentCategoryElement();
    if (catEl) {
      catEl.click();
      addLog(`Selected category: ${config.payment.gatewayCategory}`);
      await nextFrame();
    }

    if (config.payment.gatewayProvider) {
      const provEl = await waitForDom(findPaymentProviderElement, 3500);
      if (provEl) {
        const radioInside = queryVisible(
          [".p-radiobutton-box", ".ui-radiobutton-box", "input[type='radio']"],
          provEl
        );
        (radioInside || provEl).click();
        addLog(`Selected provider: ${config.payment.gatewayProvider}`);
        await nextFrame();
      } else {
        addLog(`Warning: Provider "${config.payment.gatewayProvider}" not found.`);
      }
    }

    if (config.payment.upiId) {
      const upiInput = await waitForDom(
        () =>
          queryVisible([
            "input[formcontrolname*='upi' i]",
            "input[placeholder*='UPI' i]",
            "input[placeholder*='VPA' i]",
            "input[id*='upi' i]"
          ]),
        800
      );
      if (upiInput) {
        setAngularInput(upiInput, config.payment.upiId);
        addLog("Filled UPI ID.");
      }
    }

    progress.paymentDone = true;

    if (!config.payment.autoClickPay) {
      reportStatus(
        "COMPLETED",
        "Payment option selected (auto-click Pay off). Click Pay & Book when ready.",
        { active: false, paused: false, attention: true }
      );
      return;
    }

    if (!(await optionalStepDelay())) return;

    const payBtn = await waitForDom(
      () =>
        findVisibleButtonByText(["PAY & BOOK", "PAY NOW", "MAKE PAYMENT", "PROCEED TO PAY"], document, {
          excludePatterns: ["BACK", "CANCEL"]
        }),
      3500
    );

    if (payBtn) {
      payBtn.click();
      reportStatus(
        "COMPLETED",
        "Clicked Pay & Book! Complete OTP / UPI PIN authorization on the gateway.",
        { active: false, paused: false }
      );
      sendNotice(
        "payment-ready",
        "IRCTC: Pay & Book Clicked",
        "Complete OTP / UPI PIN authorization on the payment gateway."
      );
    } else {
      reportStatus(
        "PAYMENT_MANUAL",
        "Selected payment option, but Pay & Book button was not clickable.",
        { active: false, paused: false, attention: true }
      );
    }
  }

  function detectStage() {
    const path = location.pathname.toLowerCase();
    if (path.includes("/payment/bkgpaymentoptions") || path.includes("/payment/")) {
      return "PAYMENT_OPTIONS";
    }
    if (path.includes("/booking/reviewbooking")) {
      return "REVIEW_BOOKING";
    }
    if (path.includes("/booking/psgninput")) {
      return "PASSENGER_INPUT";
    }
    if (path.includes("/booking/train-list")) {
      return "TRAIN_LIST";
    }

    // DOM fallback if URL paths ever differ
    if (findVisibleButtonByText(["PAY & BOOK"], document, { includeDisabled: true })) {
      return "PAYMENT_OPTIONS";
    }
    if (getPassengerNameInputs().length > 0) {
      return "PASSENGER_INPUT";
    }
    if (queryVisible(["app-train-avl-enq", ".train-avl-enq-box"])) {
      return "TRAIN_LIST";
    }
    return "TRAIN_SEARCH";
  }

  async function waitForPageReady() {
    if (document.readyState === "loading") {
      reportStatus("LOADING_SITE", "Waiting for IRCTC website to finish loading...");
      await new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          document.removeEventListener("DOMContentLoaded", finish);
          clearTimeout(timer);
          resolve();
        };
        document.addEventListener("DOMContentLoaded", finish, { once: true });
        const timer = setTimeout(finish, 8000);
      });
    }

    // Wait for Angular app UI (alert dialog, login button, account header, or search/booking controls)
    await waitForDom(
      () =>
        queryVisible([
          ".p-dialog",
          ".ui-dialog",
          "a.loginText",
          "button.search_btn",
          "input[placeholder='From']",
          "app-train-avl-enq",
          "input[placeholder*='Full Name' i]",
          "input[formcontrolname='passengerName']"
        ]) ||
        findVisibleButtonByText(["LOGIN / REGISTER", "LOGIN", "CONTINUE", "PAY & BOOK"], document, {
          includeDisabled: true
        }),
      12000
    );

    // Brief settle pause only on fresh unauthenticated loads so IRCTC's startup Alert modal mounts
    if (!isLoggedIn()) {
      await sleep(350);
    }
  }

  async function runMainLoop() {
    if (loopRunning) return;
    loopRunning = true;
    startGlobalObserver();

    try {
      ensureHud();
      await waitForPageReady();

      while (isActiveForThisTab()) {
        if (!(await waitWhilePaused())) break;

        ensureHud();
        if (dismissBenignDialogs()) {
          await waitForCycleWake(180);
          continue;
        }

        const stage = detectStage();

        if (!isLoggedIn() && (stage === "TRAIN_SEARCH" || isLoginModalVisible())) {
          await handleLoginStage();
          await waitForCycleWake(220);
          continue;
        }

        if (isLoggedIn() && !progress.loggedInSkippedNoted) {
          progress.loggedInSkippedNoted = true;
          addLog("Already logged in — skipping login.");
        }

        if (stage === "TRAIN_SEARCH") {
          await handleTrainSearchStage();
        } else if (stage === "TRAIN_LIST") {
          await handleTrainListStage();
        } else if (stage === "PASSENGER_INPUT") {
          await handlePassengerStage();
        } else if (stage === "REVIEW_BOOKING") {
          await handleReviewBookingStage();
        } else if (stage === "PAYMENT_OPTIONS") {
          await handlePaymentOptionsStage();
        }

        await waitForCycleWake(220);
      }
    } finally {
      loopRunning = false;
      renderHud();
    }
  }

  function applyNewRunState(nextState) {
    const wasActive = isActiveForThisTab();
    const prevStartedAt = runState.startedAt;
    runState = { ...IRCTCShared.getDefaultRunState(), ...(nextState || {}) };

    if (isActiveForThisTab()) {
      if (!wasActive || (runState.startedAt && runState.startedAt !== prevStartedAt)) {
        Object.keys(progress).forEach((k) => {
          progress[k] = typeof progress[k] === "number" ? 0 : false;
        });
        logs.length = 0;
        lastRawLogText = "";
        lastHudKey = "";
      }
      startGlobalObserver();
      ensureHud();
      renderHud();
      runMainLoop();
      wakeAllWaiters();
    } else if (hudRefs) {
      renderHud();
    }
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === "RUN_STATE_UPDATED" && msg.runState) {
      applyNewRunState(msg.runState);
    } else if (msg?.type === "URL_CHANGED") {
      wakeAllWaiters();
    }
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    if (changes[IRCTCShared.STORAGE_KEYS.CONFIG]) {
      config = IRCTCShared.mergeConfig(changes[IRCTCShared.STORAGE_KEYS.CONFIG].newValue);
    }
    if (changes[IRCTCShared.STORAGE_KEYS.RUN_STATE]) {
      applyNewRunState(changes[IRCTCShared.STORAGE_KEYS.RUN_STATE].newValue);
    }
  });

  startGlobalObserver();

  (async () => {
    try {
      const ctx = await chrome.runtime.sendMessage({ type: "GET_TAB_CONTEXT" });
      if (ctx) {
        myTabId = ctx.tabId;
        config = IRCTCShared.mergeConfig(ctx.config);
        applyNewRunState(ctx.runState);
      }
    } catch (err) {
      console.warn("IRCTC Assistant context fetch failed:", err);
    }
  })();
})();
