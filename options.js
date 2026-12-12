(function () {
  "use strict";

  const el = (id) => document.getElementById(id);

  const optionsStatusPill = el("optionsStatusPill");
  const validationNotice = el("validationNotice");
  const saveBanner = el("saveBanner");
  const footerStatusText = el("footerStatusText");

  const optSchedTime = el("optSchedTime");
  const optCountdown = el("optCountdown");
  const optClearScheduleBtn = el("optClearScheduleBtn");

  const optUserId = el("optUserId");
  const optPassword = el("optPassword");
  const togglePassVisBtn = el("togglePassVisBtn");
  const optAutoOpenLogin = el("optAutoOpenLogin");
  const optReuseOpenTab = el("optReuseOpenTab");

  const optFrom = el("optFrom");
  const optFromDropdown = el("optFromDropdown");
  const optFromToggleBtn = el("optFromToggleBtn");
  const optTo = el("optTo");
  const optToDropdown = el("optToDropdown");
  const optToToggleBtn = el("optToToggleBtn");
  const sameStationWarning = el("sameStationWarning");
  const optJourneyDate = el("optJourneyDate");
  const optQuota = el("optQuota");
  const optClass = el("optClass");
  const optTrainNumber = el("optTrainNumber");
  const optAutoSearch = el("optAutoSearch");
  const optAutoSelectBook = el("optAutoSelectBook");
  const optAutoConfirmDialogs = el("optAutoConfirmDialogs");

  const passengersContainer = el("passengersContainer");
  const addPassengerBtn = el("addPassengerBtn");

  const optMobile = el("optMobile");
  const optCoachId = el("optCoachId");
  const optInsurance = el("optInsurance");
  const optAutoUpgrade = el("optAutoUpgrade");
  const optConfirmOnly = el("optConfirmOnly");
  const optAutoContinuePassenger = el("optAutoContinuePassenger");
  const optStepDelayMs = el("optStepDelayMs");

  const optPaymentMode = el("optPaymentMode");
  const optGatewayCategory = el("optGatewayCategory");
  const optGatewayProvider = el("optGatewayProvider");
  const optUpiId = el("optUpiId");
  const optAutoClickPay = el("optAutoClickPay");

  const saveSettingsBtn = el("saveSettingsBtn");
  const saveAndRunBtn = el("saveAndRunBtn");
  const exportJsonBtn = el("exportJsonBtn");
  const importJsonBtn = el("importJsonBtn");
  const importFileInput = el("importFileInput");
  const resetDefaultsBtn = el("resetDefaultsBtn");

  let passengersState = [];

  function escapeHtml(str) {
    return String(str ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function syncPassengersFromDom() {
    const cards = passengersContainer.querySelectorAll(".passenger-card");
    const list = [];
    cards.forEach((card) => {
      list.push({
        name: card.querySelector(".pax-name").value.trim(),
        age: card.querySelector(".pax-age").value.trim(),
        gender: card.querySelector(".pax-gender").value,
        berth: card.querySelector(".pax-berth").value,
        food: card.querySelector(".pax-food").value,
        nationality: card.querySelector(".pax-nationality").value.trim() || "India"
      });
    });
    passengersState = list.length > 0 ? list : [IRCTCShared.createDefaultPassenger()];
  }

  function renderPassengers() {
    passengersContainer.innerHTML = "";
    passengersState.forEach((pax, idx) => {
      const card = document.createElement("div");
      card.className = "passenger-card";
      card.innerHTML = `
        <div class="passenger-head">
          <span>Passenger ${idx + 1}</span>
          ${
            passengersState.length > 1
              ? `<button type="button" class="btn-danger btn-sm remove-pax-btn" data-idx="${idx}">Remove</button>`
              : ""
          }
        </div>
        <div class="grid-3">
          <div class="field">
            <label>Full Name (as per ID)</label>
            <input class="pax-name" type="text" maxlength="16" placeholder="Max 16 chars" value="${escapeHtml(pax.name)}" />
          </div>
          <div class="field">
            <label>Age</label>
            <input class="pax-age" type="number" min="1" max="125" placeholder="Age" value="${escapeHtml(pax.age)}" />
          </div>
          <div class="field">
            <label>Gender</label>
            <select class="pax-gender">
              <option value="Male"${pax.gender === "Male" ? " selected" : ""}>Male</option>
              <option value="Female"${pax.gender === "Female" ? " selected" : ""}>Female</option>
              <option value="Transgender"${pax.gender === "Transgender" ? " selected" : ""}>Transgender</option>
            </select>
          </div>
        </div>
        <div class="grid-3" style="margin-top: 8px;">
          <div class="field">
            <label>Berth Preference</label>
            <select class="pax-berth">
              ${[
                "No Preference",
                "Lower",
                "Middle",
                "Upper",
                "Side Lower",
                "Side Upper",
                "Window Side",
                "Cabin",
                "Coupe"
              ]
                .map((b) => `<option value="${b}"${pax.berth === b ? " selected" : ""}>${b}</option>`)
                .join("")}
            </select>
          </div>
          <div class="field">
            <label>Food Choice (if applicable)</label>
            <select class="pax-food">
              ${["No Preference", "Veg", "Non-Veg", "No Food", "Jain Meal"]
                .map((f) => `<option value="${f}"${pax.food === f ? " selected" : ""}>${f}</option>`)
                .join("")}
            </select>
          </div>
          <div class="field">
            <label>Nationality</label>
            <input class="pax-nationality" type="text" value="${escapeHtml(pax.nationality || "India")}" />
          </div>
        </div>
      `;
      passengersContainer.appendChild(card);
    });

    passengersContainer.querySelectorAll(".remove-pax-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        syncPassengersFromDom();
        const idx = Number(btn.dataset.idx);
        passengersState.splice(idx, 1);
        renderPassengers();
      });
    });

    addPassengerBtn.disabled = passengersState.length >= 6;
  }

  function populateForm(config) {
    optSchedTime.value = config.schedule.time || "";

    optUserId.value = config.login.userId || "";
    optPassword.value = config.login.password || "";
    optAutoOpenLogin.checked = Boolean(config.login.autoOpenLogin);
    optReuseOpenTab.checked = config.login.reuseOpenTab !== false;

    optFrom.value = config.journey.from || "";
    optTo.value = config.journey.to || "";
    optJourneyDate.value = config.journey.date || IRCTCShared.getTodayLocalDateStr();
    optQuota.value = config.journey.quota || "GENERAL";
    optClass.value = config.journey.travelClass || "SL";
    optTrainNumber.value = config.journey.trainNumber || "";
    optAutoSearch.checked = Boolean(config.journey.autoSearch);
    optAutoSelectBook.checked = Boolean(config.journey.autoSelectBook);
    optAutoConfirmDialogs.checked = Boolean(config.journey.autoConfirmDialogs);

    passengersState = config.passengers.map((p) => ({ ...p }));
    renderPassengers();

    optMobile.value = config.preferences.mobile || "";
    optCoachId.value = config.preferences.coachId || "";
    optInsurance.value = config.preferences.travelInsurance || "yes";
    optAutoUpgrade.checked = Boolean(config.preferences.autoUpgradation);
    optConfirmOnly.checked = Boolean(config.preferences.bookOnlyIfConfirmed);
    optAutoContinuePassenger.checked = Boolean(config.preferences.autoContinuePassenger);
    optStepDelayMs.value = Number(config.preferences.stepDelayMs || 0);

    optPaymentMode.value = config.payment.mode || "bhim_upi";
    optGatewayCategory.value = config.payment.gatewayCategory || "";
    optGatewayProvider.value = config.payment.gatewayProvider || "";
    optUpiId.value = config.payment.upiId || "";
    optAutoClickPay.checked = Boolean(config.payment.autoClickPay);

    updateCountdownPreview();
    updateSameStationWarning();
  }

  function collectFormConfig() {
    syncPassengersFromDom();
    return IRCTCShared.mergeConfig({
      schedule: {
        enabled: Boolean(optSchedTime.value),
        time: optSchedTime.value,
        targetTimestamp: optSchedTime.value
          ? IRCTCShared.computeNextTimeTimestamp(optSchedTime.value)
          : null
      },
      login: {
        userId: optUserId.value.trim(),
        password: optPassword.value,
        autoOpenLogin: optAutoOpenLogin.checked,
        reuseOpenTab: optReuseOpenTab.checked
      },
      journey: {
        from: optFrom.value.trim().toUpperCase(),
        to: optTo.value.trim().toUpperCase(),
        date: optJourneyDate.value,
        quota: optQuota.value,
        travelClass: optClass.value,
        trainNumber: optTrainNumber.value.trim().toUpperCase(),
        autoSearch: optAutoSearch.checked,
        autoSelectBook: optAutoSelectBook.checked,
        autoConfirmDialogs: optAutoConfirmDialogs.checked
      },
      passengers: passengersState,
      preferences: {
        mobile: optMobile.value.trim(),
        coachId: optCoachId.value.trim().toUpperCase(),
        travelInsurance: optInsurance.value,
        autoUpgradation: optAutoUpgrade.checked,
        bookOnlyIfConfirmed: optConfirmOnly.checked,
        autoContinuePassenger: optAutoContinuePassenger.checked,
        stepDelayMs: Math.max(0, Math.min(1000, Number(optStepDelayMs.value) || 0))
      },
      payment: {
        mode: optPaymentMode.value,
        gatewayCategory: optGatewayCategory.value.trim(),
        gatewayProvider: optGatewayProvider.value.trim(),
        upiId: optUpiId.value.trim(),
        autoClickPay: optAutoClickPay.checked
      }
    });
  }

  function updateCountdownPreview() {
    const ts = IRCTCShared.computeNextTimeTimestamp(optSchedTime.value);

    optionsStatusPill.className = "pill";
    if (optSchedTime.value && ts && ts > Date.now()) {
      optCountdown.textContent = IRCTCShared.formatCountdown(ts - Date.now());
      optionsStatusPill.classList.add("pill-scheduled");
      optionsStatusPill.textContent = "Armed";
    } else {
      optCountdown.textContent = "--";
      optionsStatusPill.textContent = "Idle";
    }
    optClearScheduleBtn.disabled = !optSchedTime.value;
  }

  function showValidation(warnings) {
    if (warnings.length > 0) {
      validationNotice.classList.remove("hidden");
      validationNotice.innerHTML =
        `<strong>Heads up:</strong><ul>` +
        warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join("") +
        `</ul>`;
    } else {
      validationNotice.classList.add("hidden");
      validationNotice.innerHTML = "";
    }
  }

  async function saveCurrentForm() {
    const cfg = collectFormConfig();
    const warnings = IRCTCShared.validateConfig(cfg, {
      requireSchedule: false
    });

    if (cfg.schedule.enabled) {
      const ts = IRCTCShared.computeNextTimeTimestamp(cfg.schedule.time);
      if (!ts) {
        cfg.schedule.enabled = false;
        cfg.schedule.targetTimestamp = null;
      } else {
        cfg.schedule.targetTimestamp = ts;
      }
    }

    const saved = await IRCTCShared.saveConfig(cfg);
    await chrome.runtime.sendMessage({ type: "CONFIG_UPDATED" });

    showValidation(warnings);
    saveBanner.classList.remove("hidden");
    footerStatusText.textContent = `Saved at ${new Date().toLocaleTimeString()}`;
    updateCountdownPreview();
    setTimeout(() => {
      saveBanner.classList.add("hidden");
    }, 3500);
    return saved;
  }

  const POPULAR_CODES = [
    "NDLS", "CSMT", "HWH", "MAS", "SBC", "CDG", "LKO", "LJN",
    "PNBE", "PUNE", "JP", "ADI", "SC", "BSB", "CNB", "BPL", "PRYJ", "GKP"
  ];

  function updateSameStationWarning() {
    const isSame = IRCTCShared.areStationsSame(optFrom.value, optTo.value);
    sameStationWarning.classList.toggle("hidden", !isSame);
    optFrom.classList.toggle("input-warn", isSame);
    optTo.classList.toggle("input-warn", isSame);
    return isSame;
  }

  function setupStationDropdown(inputEl, dropdownEl, toggleBtn) {
    const allStations = Array.isArray(window.IRCTC_STATIONS) ? window.IRCTC_STATIONS : [];
    const popularSet = new Set(POPULAR_CODES);
    const popularStations = allStations.filter((s) => popularSet.has(s.split(" - ").pop()));
    let activeIdx = -1;
    let visibleMatches = [];

    function findMatches(query) {
      const q = String(query || "").trim().toUpperCase();
      if (!q) {
        const rest = allStations.slice(0, 60);
        const merged = [...popularStations];
        const used = new Set(merged);
        for (const s of rest) {
          if (!used.has(s)) merged.push(s);
        }
        return merged.slice(0, 80);
      }

      const exactCode = [];
      const codePrefix = [];
      const namePrefix = [];
      const other = [];

      for (let i = 0; i < allStations.length; i++) {
        const st = allStations[i];
        const dashIdx = st.lastIndexOf(" - ");
        const name = dashIdx >= 0 ? st.slice(0, dashIdx) : st;
        const code = dashIdx >= 0 ? st.slice(dashIdx + 3) : "";

        if (code === q || st === q) {
          exactCode.push(st);
        } else if (code.startsWith(q)) {
          codePrefix.push(st);
        } else if (name.startsWith(q)) {
          namePrefix.push(st);
        } else if (st.includes(q)) {
          other.push(st);
        }
      }

      return [...exactCode, ...codePrefix, ...namePrefix, ...other].slice(0, 80);
    }

    function closeList() {
      dropdownEl.classList.add("hidden");
      activeIdx = -1;
    }

    function renderList(query) {
      visibleMatches = findMatches(query);
      activeIdx = -1;

      if (visibleMatches.length === 0) {
        dropdownEl.innerHTML = `<div class="station-meta">No matching station found.</div>`;
        dropdownEl.classList.remove("hidden");
        return;
      }

      const header = query.trim()
        ? `Showing top ${visibleMatches.length} match(es) across ${allStations.length} stations`
        : `Popular stations & alphabetical list (${allStations.length} total — type to filter)`;

      dropdownEl.innerHTML =
        `<div class="station-meta">${escapeHtml(header)}</div>` +
        visibleMatches
          .map((st, idx) => `<div class="station-option" data-idx="${idx}">${escapeHtml(st)}</div>`)
          .join("");

      dropdownEl.querySelectorAll(".station-option").forEach((optEl) => {
        optEl.addEventListener("mousedown", (e) => {
          e.preventDefault();
          const chosen = visibleMatches[Number(optEl.dataset.idx)];
          if (chosen) {
            inputEl.value = chosen;
            updateSameStationWarning();
          }
          closeList();
        });
      });

      dropdownEl.classList.remove("hidden");
    }

    function highlightActive() {
      const opts = dropdownEl.querySelectorAll(".station-option");
      opts.forEach((o, idx) => o.classList.toggle("active", idx === activeIdx));
      if (activeIdx >= 0 && opts[activeIdx]) {
        opts[activeIdx].scrollIntoView({ block: "nearest" });
      }
    }

    inputEl.addEventListener("focus", () => renderList(inputEl.value));
    inputEl.addEventListener("input", () => {
      updateSameStationWarning();
      renderList(inputEl.value);
    });
    inputEl.addEventListener("change", updateSameStationWarning);
    inputEl.addEventListener("blur", () => {
      setTimeout(closeList, 140);
    });

    inputEl.addEventListener("keydown", (e) => {
      if (dropdownEl.classList.contains("hidden")) {
        if (e.key === "ArrowDown") {
          renderList(inputEl.value);
          e.preventDefault();
        }
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (visibleMatches.length > 0) {
          activeIdx = (activeIdx + 1) % visibleMatches.length;
          highlightActive();
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (visibleMatches.length > 0) {
          activeIdx = (activeIdx - 1 + visibleMatches.length) % visibleMatches.length;
          highlightActive();
        }
      } else if (e.key === "Enter" && activeIdx >= 0 && visibleMatches[activeIdx]) {
        e.preventDefault();
        inputEl.value = visibleMatches[activeIdx];
        updateSameStationWarning();
        closeList();
      } else if (e.key === "Escape") {
        closeList();
      }
    });

    toggleBtn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      if (dropdownEl.classList.contains("hidden")) {
        inputEl.focus();
        renderList("");
      } else {
        closeList();
      }
    });
  }

  setupStationDropdown(optFrom, optFromDropdown, optFromToggleBtn);
  setupStationDropdown(optTo, optToDropdown, optToToggleBtn);

  togglePassVisBtn.addEventListener("click", () => {
    const isPass = optPassword.type === "password";
    optPassword.type = isPass ? "text" : "password";
    togglePassVisBtn.textContent = isPass ? "Hide" : "Show";
  });

  addPassengerBtn.addEventListener("click", () => {
    syncPassengersFromDom();
    if (passengersState.length >= 6) return;
    passengersState.push(IRCTCShared.createDefaultPassenger());
    renderPassengers();
  });

  optSchedTime.addEventListener("change", updateCountdownPreview);
  optSchedTime.addEventListener("input", updateCountdownPreview);

  optClearScheduleBtn.addEventListener("click", async () => {
    optSchedTime.value = "";
    updateCountdownPreview();
    await saveCurrentForm();
  });

  document.querySelectorAll(".preset-btn[data-preset]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const target = IRCTCShared.computeNextPresetTarget(btn.dataset.preset);
      if (!target) return;
      optSchedTime.value = target.time;
      updateCountdownPreview();
      await saveCurrentForm();
    });
  });

  saveSettingsBtn.addEventListener("click", saveCurrentForm);

  saveAndRunBtn.addEventListener("click", async () => {
    await saveCurrentForm();
    await chrome.runtime.sendMessage({ type: "RUN_NOW" });
  });

  exportJsonBtn.addEventListener("click", () => {
    const cfg = collectFormConfig();
    cfg.login.password = "";
    const blob = new Blob([JSON.stringify(cfg, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "irctc-scheduler-profile.json";
    a.click();
    URL.revokeObjectURL(url);
  });

  importJsonBtn.addEventListener("click", () => {
    importFileInput.click();
  });

  importFileInput.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const current = collectFormConfig();
      const merged = IRCTCShared.mergeConfig(parsed);
      if (!merged.login.password && current.login.password) {
        merged.login.password = current.login.password;
      }
      populateForm(merged);
      await saveCurrentForm();
    } catch (err) {
      showValidation([`Failed to import JSON: ${err.message}`]);
    } finally {
      importFileInput.value = "";
    }
  });

  resetDefaultsBtn.addEventListener("click", async () => {
    const defaults = IRCTCShared.getDefaultConfig();
    populateForm(defaults);
    await saveCurrentForm();
  });

  setInterval(updateCountdownPreview, 1000);

  (async () => {
    const cfg = await IRCTCShared.getConfig();
    populateForm(cfg);
  })();
})();
