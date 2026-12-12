(function () {
  "use strict";

  const statusPill = document.getElementById("statusPill");
  const activeRunCard = document.getElementById("activeRunCard");
  const runStageText = document.getElementById("runStageText");
  const runMessageText = document.getElementById("runMessageText");
  const togglePauseBtn = document.getElementById("togglePauseBtn");
  const stopRunBtn = document.getElementById("stopRunBtn");

  const schedTimeInput = document.getElementById("schedTime");
  const scheduleTargetText = document.getElementById("scheduleTargetText");
  const countdownText = document.getElementById("countdownText");
  const armScheduleBtn = document.getElementById("armScheduleBtn");
  const cancelScheduleBtn = document.getElementById("cancelScheduleBtn");
  const scheduleFeedback = document.getElementById("scheduleFeedback");

  const sumUser = document.getElementById("sumUser");
  const sumRoute = document.getElementById("sumRoute");
  const sumTrain = document.getElementById("sumTrain");
  const sumPassengers = document.getElementById("sumPassengers");
  const sumPayment = document.getElementById("sumPayment");
  const warningsBox = document.getElementById("warningsBox");

  const openOptionsBtn = document.getElementById("openOptionsBtn");
  const runNowBtn = document.getElementById("runNowBtn");
  const runCurrentTabBtn = document.getElementById("runCurrentTabBtn");

  let currentConfig = null;
  let currentRunState = null;
  let activeIrctcTabId = null;

  function renderStatus() {
    if (!currentConfig || !currentRunState) return;

    statusPill.className = "pill";
    if (currentRunState.active) {
      activeRunCard.classList.remove("hidden");
      runStageText.textContent = currentRunState.stage || "";
      runMessageText.textContent = currentRunState.message || "Running...";
      togglePauseBtn.textContent = currentRunState.paused ? "Resume" : "Pause";
      if (currentRunState.paused) {
        statusPill.classList.add("pill-paused");
        statusPill.textContent = "Paused";
      } else {
        statusPill.classList.add("pill-running");
        statusPill.textContent = "Running";
      }
    } else {
      activeRunCard.classList.add("hidden");
      const ts = IRCTCShared.getScheduleTargetTimestamp(currentConfig.schedule);
      if (currentConfig.schedule.enabled && ts && ts > Date.now()) {
        statusPill.classList.add("pill-scheduled");
        statusPill.textContent = "Armed";
      } else {
        statusPill.textContent = "Idle";
      }
    }

    const schedEnabled = currentConfig.schedule.enabled;
    const ts = IRCTCShared.getScheduleTargetTimestamp(currentConfig.schedule);
    cancelScheduleBtn.disabled = !schedEnabled;

    if (schedEnabled && ts && ts > Date.now()) {
      scheduleTargetText.textContent = IRCTCShared.formatLocalDateTime(ts);
      countdownText.textContent = IRCTCShared.formatCountdown(ts - Date.now());
    } else {
      scheduleTargetText.textContent = "Not scheduled";
      countdownText.textContent = "--";
    }
  }

  function renderProfileSummary(config) {
    sumUser.textContent = config.login.userId ? config.login.userId : "Not set";
    const from = config.journey.from || "?";
    const to = config.journey.to || "?";
    const date = config.journey.date ? IRCTCShared.formatDateDDMMYYYY(config.journey.date) : "?";
    sumRoute.textContent = `${from} -> ${to} (${date})`;

    const train = config.journey.trainNumber || "Any";
    sumTrain.textContent = `${train} · ${config.journey.travelClass} · ${config.journey.quota}`;

    const validPax = config.passengers.filter((p) => p.name.trim() && String(p.age).trim());
    sumPassengers.textContent = `${validPax.length} configured`;

    const modeLabel = config.payment.mode === "bhim_upi" ? "BHIM/UPI" : "Card/NB/Wallet";
    sumPayment.textContent = `${modeLabel} · Auto-Pay: ${config.payment.autoClickPay ? "ON" : "OFF"}`;

    const warnings = IRCTCShared.validateConfig(config);
    if (warnings.length > 0) {
      warningsBox.classList.remove("hidden");
      warningsBox.innerHTML =
        `<strong>Complete setup in Edit All Details:</strong><ul>` +
        warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join("") +
        `</ul>`;
    } else {
      warningsBox.classList.add("hidden");
      warningsBox.innerHTML = "";
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  async function loadAll() {
    currentConfig = await IRCTCShared.getConfig();
    currentRunState = await IRCTCShared.getRunState();

    schedTimeInput.value = currentConfig.schedule.time || "";

    renderProfileSummary(currentConfig);
    renderStatus();

    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs[0] && tabs[0].url && /^https:\/\/([^/]+\.)?irctc\.co\.in\//i.test(tabs[0].url)) {
      activeIrctcTabId = tabs[0].id;
      runCurrentTabBtn.classList.remove("hidden");
    } else {
      activeIrctcTabId = null;
      runCurrentTabBtn.classList.add("hidden");
    }
  }

  armScheduleBtn.addEventListener("click", async () => {
    scheduleFeedback.textContent = "";
    const timeVal = schedTimeInput.value;
    const ts = IRCTCShared.computeNextTimeTimestamp(timeVal);

    if (!ts) {
      scheduleFeedback.textContent = "Pick a launch time (HH:MM:SS).";
      scheduleFeedback.style.color = "#dc2626";
      return;
    }

    const nextConfig = IRCTCShared.mergeConfig(currentConfig);
    nextConfig.schedule.enabled = true;
    nextConfig.schedule.time = timeVal;
    nextConfig.schedule.targetTimestamp = ts;

    currentConfig = await IRCTCShared.saveConfig(nextConfig);
    await chrome.runtime.sendMessage({ type: "CONFIG_UPDATED" });

    scheduleFeedback.textContent = `Armed for ${IRCTCShared.formatLocalDateTime(ts)}! Keep Chrome open.`;
    scheduleFeedback.style.color = "#166534";
    renderStatus();
  });

  cancelScheduleBtn.addEventListener("click", async () => {
    const nextConfig = IRCTCShared.mergeConfig(currentConfig);
    nextConfig.schedule.enabled = false;
    nextConfig.schedule.targetTimestamp = null;

    currentConfig = await IRCTCShared.saveConfig(nextConfig);
    await chrome.runtime.sendMessage({ type: "CONFIG_UPDATED" });

    scheduleFeedback.textContent = "Schedule cancelled.";
    scheduleFeedback.style.color = "#475569";
    renderStatus();
  });

  document.querySelectorAll(".preset-btn[data-preset]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const target = IRCTCShared.computeNextPresetTarget(btn.dataset.preset);
      if (!target) return;

      schedTimeInput.value = target.time;

      const nextConfig = IRCTCShared.mergeConfig(currentConfig);
      nextConfig.schedule.enabled = true;
      nextConfig.schedule.time = target.time;
      nextConfig.schedule.targetTimestamp = target.timestamp;

      currentConfig = await IRCTCShared.saveConfig(nextConfig);
      await chrome.runtime.sendMessage({ type: "CONFIG_UPDATED" });

      const dayWord = target.isTomorrow ? "tomorrow" : "today";
      let msg = `Armed ${target.preset.label} (${dayWord} ${target.time}, 3s before ${target.preset.openLabel}).`;
      if (target.preset.quota === "TATKAL" && currentConfig.journey.quota !== "TATKAL" && currentConfig.journey.quota !== "PREMIUM TATKAL") {
        msg += ` Note: Quota is ${currentConfig.journey.quota}.`;
        scheduleFeedback.style.color = "#b45309";
      } else {
        scheduleFeedback.style.color = "#166534";
      }
      scheduleFeedback.textContent = msg;
      renderStatus();
    });
  });

  openOptionsBtn.addEventListener("click", () => {
    chrome.runtime.openOptionsPage();
  });

  runNowBtn.addEventListener("click", async () => {
    await chrome.runtime.sendMessage({ type: "RUN_NOW" });
    window.close();
  });

  runCurrentTabBtn.addEventListener("click", async () => {
    if (!activeIrctcTabId) return;
    await chrome.runtime.sendMessage({ type: "RUN_ON_CURRENT_TAB", tabId: activeIrctcTabId });
    window.close();
  });

  togglePauseBtn.addEventListener("click", async () => {
    const res = await chrome.runtime.sendMessage({ type: "TOGGLE_PAUSE" });
    if (res?.runState) {
      currentRunState = res.runState;
      renderStatus();
    }
  });

  stopRunBtn.addEventListener("click", async () => {
    const res = await chrome.runtime.sendMessage({ type: "STOP_RUN" });
    if (res?.runState) {
      currentRunState = res.runState;
      renderStatus();
    }
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    if (changes[IRCTCShared.STORAGE_KEYS.CONFIG]) {
      currentConfig = IRCTCShared.mergeConfig(changes[IRCTCShared.STORAGE_KEYS.CONFIG].newValue);
      renderProfileSummary(currentConfig);
      renderStatus();
    }
    if (changes[IRCTCShared.STORAGE_KEYS.RUN_STATE]) {
      currentRunState = {
        ...IRCTCShared.getDefaultRunState(),
        ...(changes[IRCTCShared.STORAGE_KEYS.RUN_STATE].newValue || {})
      };
      renderStatus();
    }
  });

  setInterval(() => {
    if (currentConfig && currentConfig.schedule.enabled) {
      renderStatus();
    }
  }, 1000);

  loadAll();
})();
