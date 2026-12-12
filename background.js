importScripts("shared.js");

const ALARM_LAUNCH = "irctc-scheduled-launch";
const ALARM_PREWAKE = "irctc-prewake-launch";
const PREWAKE_LEAD_MS = 20000;

let exactTimerId = null;
let activeLaunchPromise = null;
let isTriggeringSchedule = false;

function clearExactTimer() {
  if (exactTimerId !== null) {
    clearTimeout(exactTimerId);
    exactTimerId = null;
  }
}

async function updateBadge(config, runState) {
  try {
    if (runState && runState.active) {
      if (runState.paused) {
        await chrome.action.setBadgeText({ text: "WAIT" });
        await chrome.action.setBadgeBackgroundColor({ color: "#b45309" });
      } else {
        await chrome.action.setBadgeText({ text: "RUN" });
        await chrome.action.setBadgeBackgroundColor({ color: "#d97706" });
      }
      return;
    }

    if (config && config.schedule && config.schedule.enabled) {
      const ts = IRCTCShared.getScheduleTargetTimestamp(config.schedule);
      if (ts && ts > Date.now()) {
        await chrome.action.setBadgeText({ text: "ON" });
        await chrome.action.setBadgeBackgroundColor({ color: "#0284c7" });
        return;
      }
    }

    await chrome.action.setBadgeText({ text: "" });
  } catch (err) {
    console.warn("Failed to update badge:", err);
  }
}

function notifyUser(idSuffix, title, message) {
  chrome.notifications
    .create(`irctc-${idSuffix}-${Date.now()}`, {
      type: "basic",
      iconUrl: "icons/icon128.png",
      title,
      message,
      priority: 2
    })
    .catch(() => {});
}

function armExactCountdown(targetTs) {
  clearExactTimer();
  const remainingMs = targetTs - Date.now();
  if (remainingMs <= 0) {
    triggerScheduledLaunch("immediate-due");
    return;
  }
  if (remainingMs <= 28000) {
    exactTimerId = setTimeout(() => {
      triggerScheduledLaunch("exact-ms-timer");
    }, remainingMs);
  }
}

async function syncScheduleAlarm() {
  clearExactTimer();
  await Promise.all([
    chrome.alarms.clear(ALARM_LAUNCH),
    chrome.alarms.clear(ALARM_PREWAKE)
  ]);

  const config = await IRCTCShared.getConfig();
  const runState = await IRCTCShared.getRunState();

  if (config.schedule.enabled) {
    const ts = IRCTCShared.getScheduleTargetTimestamp(config.schedule);
    if (ts && ts > Date.now()) {
      const delayMs = ts - Date.now();
      await chrome.alarms.create(ALARM_LAUNCH, { when: ts });
      if (delayMs > PREWAKE_LEAD_MS) {
        await chrome.alarms.create(ALARM_PREWAKE, { when: ts - PREWAKE_LEAD_MS });
      } else {
        armExactCountdown(ts);
      }
    } else {
      config.schedule.enabled = false;
      config.schedule.targetTimestamp = null;
      await IRCTCShared.saveConfig(config);
    }
  }

  await updateBadge(config, runState);
  return config;
}

async function broadcastRunState(tabId, runState, allowInject = false) {
  if (!tabId) return;
  try {
    await chrome.tabs.sendMessage(tabId, {
      type: "RUN_STATE_UPDATED",
      runState
    });
  } catch (_err) {
    if (!allowInject) return;
    try {
      const tab = await chrome.tabs.get(tabId);
      if (tab?.url && /^https:\/\/([^/]+\.)?irctc\.co\.in\//i.test(tab.url)) {
        await chrome.scripting.insertCSS({ target: { tabId }, files: ["hud.css"] });
        await chrome.scripting.executeScript({ target: { tabId }, files: ["shared.js", "content.js"] });
      }
    } catch (_injectErr) {
      // Tab may still be loading; content script fetches context on load.
    }
  }
}

async function launchIrctcAutomation(source, existingTabId = null) {
  const task = (async () => {
    const config = await IRCTCShared.getConfig();
    let targetTabId = existingTabId;
    let reusedExisting = Boolean(existingTabId);

    if (!targetTabId && config.login.reuseOpenTab !== false) {
      const openIrctcTabs = await chrome.tabs.query({ url: ["https://*.irctc.co.in/*"] });
      if (openIrctcTabs.length > 0) {
        const preferred =
          openIrctcTabs.find((t) => t.active && t.url?.includes("/nget/")) ||
          openIrctcTabs.find((t) => t.url?.includes("/nget/train-search")) ||
          openIrctcTabs.find((t) => t.url?.includes("/nget/")) ||
          openIrctcTabs.find((t) => t.active) ||
          openIrctcTabs[0];
        if (preferred?.id) {
          targetTabId = preferred.id;
          reusedExisting = true;
        }
      }
    }

    const initialRunState = await IRCTCShared.saveRunState({
      active: true,
      paused: false,
      tabId: targetTabId,
      source,
      stage: reusedExisting ? "STARTING" : "OPENING_TAB",
      message: reusedExisting ? "Using open IRCTC tab..." : "Opening IRCTC website...",
      startedAt: Date.now()
    });

    let tab;
    if (targetTabId) {
      tab = await chrome.tabs.get(targetTabId);
      await chrome.tabs.update(targetTabId, { active: true });
    } else {
      tab = await chrome.tabs.create({
        url: IRCTCShared.IRCTC_URL,
        active: true
      });
    }

    if (tab && tab.windowId) {
      chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
    }

    const updatedRunState = await IRCTCShared.saveRunState({
      ...initialRunState,
      tabId: tab.id
    });

    updateBadge(config, updatedRunState);
    broadcastRunState(tab.id, updatedRunState, reusedExisting);

    if (source === "schedule") {
      notifyUser(
        "launch",
        "IRCTC Scheduled Launch",
        reusedExisting
          ? "Switched to your open IRCTC tab and started autofill."
          : "Opened IRCTC at scheduled time and started autofill."
      );
    }

    return { tabId: tab.id, runState: updatedRunState };
  })();

  activeLaunchPromise = task;
  try {
    return await task;
  } finally {
    if (activeLaunchPromise === task) {
      activeLaunchPromise = null;
    }
  }
}

async function triggerScheduledLaunch(origin) {
  if (isTriggeringSchedule) return;
  isTriggeringSchedule = true;
  try {
    clearExactTimer();
    await Promise.all([
      chrome.alarms.clear(ALARM_LAUNCH),
      chrome.alarms.clear(ALARM_PREWAKE)
    ]);

    const config = await IRCTCShared.getConfig();
    if (!config.schedule.enabled) return;

    config.schedule.enabled = false;
    config.schedule.targetTimestamp = null;
    await IRCTCShared.saveConfig(config);

    await launchIrctcAutomation("schedule");
    console.log(`Triggered IRCTC scheduled launch via ${origin}`);
  } finally {
    isTriggeringSchedule = false;
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const cfg = await IRCTCShared.getConfig();
  if (
    cfg.payment.gatewayCategory === "BHIM/ UPI/ USSD" &&
    cfg.payment.gatewayProvider === "Pay using BHIM"
  ) {
    cfg.payment.gatewayCategory = "Multiple Payment Service";
    cfg.payment.gatewayProvider = "PhonePe";
    await IRCTCShared.saveConfig(cfg);
  }
  await syncScheduleAlarm();
});

chrome.runtime.onStartup.addListener(() => {
  syncScheduleAlarm();
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === ALARM_PREWAKE) {
    const config = await IRCTCShared.getConfig();
    if (!config.schedule.enabled) return;
    const ts = IRCTCShared.getScheduleTargetTimestamp(config.schedule);
    if (ts) {
      armExactCountdown(ts);
    }
    return;
  }
  if (alarm.name === ALARM_LAUNCH) {
    triggerScheduledLaunch("alarm");
  }
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  if (!changeInfo.url || !/^https:\/\/([^/]+\.)?irctc\.co\.in\//i.test(changeInfo.url)) return;
  const runState = await IRCTCShared.getRunState();
  if (runState.active && runState.tabId === tabId) {
    chrome.tabs.sendMessage(tabId, { type: "URL_CHANGED", url: changeInfo.url }).catch(() => {});
  }
});

chrome.tabs.onRemoved.addListener(async (closedTabId) => {
  const runState = await IRCTCShared.getRunState();
  if (runState.active && runState.tabId === closedTabId) {
    const nextState = await IRCTCShared.saveRunState({
      active: false,
      paused: false,
      stage: "STOPPED",
      message: "Target IRCTC tab was closed."
    });
    const config = await IRCTCShared.getConfig();
    await updateBadge(config, nextState);
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    switch (msg?.type) {
      case "GET_TAB_CONTEXT": {
        if (activeLaunchPromise) {
          await activeLaunchPromise.catch(() => {});
        }
        const [config, runState] = await Promise.all([
          IRCTCShared.getConfig(),
          IRCTCShared.getRunState()
        ]);
        sendResponse({
          tabId: sender.tab?.id ?? null,
          config,
          runState
        });
        break;
      }

      case "CONFIG_UPDATED": {
        const config = await syncScheduleAlarm();
        sendResponse({ ok: true, config });
        break;
      }

      case "RUN_NOW": {
        const result = await launchIrctcAutomation("manual", null);
        sendResponse({ ok: true, ...result });
        break;
      }

      case "RUN_ON_CURRENT_TAB": {
        if (!msg.tabId) {
          sendResponse({ ok: false, error: "Missing tabId" });
          break;
        }
        const result = await launchIrctcAutomation("manual", msg.tabId);
        sendResponse({ ok: true, ...result });
        break;
      }

      case "STOP_RUN": {
        const prev = await IRCTCShared.getRunState();
        const nextState = await IRCTCShared.saveRunState({
          active: false,
          paused: false,
          stage: "STOPPED",
          message: msg.reason || "Stopped by user."
        });
        const config = await IRCTCShared.getConfig();
        await updateBadge(config, nextState);
        await broadcastRunState(prev.tabId, nextState);
        sendResponse({ ok: true, runState: nextState });
        break;
      }

      case "TOGGLE_PAUSE": {
        const prev = await IRCTCShared.getRunState();
        if (!prev.active) {
          sendResponse({ ok: false, error: "No active run" });
          break;
        }
        const nextPaused = typeof msg.paused === "boolean" ? msg.paused : !prev.paused;
        const nextState = await IRCTCShared.saveRunState({
          paused: nextPaused,
          message: nextPaused ? "Paused by user." : "Resuming automation..."
        });
        const config = await IRCTCShared.getConfig();
        await updateBadge(config, nextState);
        await broadcastRunState(prev.tabId, nextState);
        sendResponse({ ok: true, runState: nextState });
        break;
      }

      case "UPDATE_RUN_STATUS": {
        const prev = await IRCTCShared.getRunState();
        if (sender.tab?.id && prev.tabId && sender.tab.id !== prev.tabId) {
          sendResponse({ ok: false, ignored: true });
          break;
        }
        const patch = {};
        if (typeof msg.active === "boolean") patch.active = msg.active;
        if (typeof msg.paused === "boolean") patch.paused = msg.paused;
        if (typeof msg.stage === "string") patch.stage = msg.stage;
        if (typeof msg.message === "string") patch.message = msg.message;

        const nextState = await IRCTCShared.saveRunState(patch);
        const config = await IRCTCShared.getConfig();
        await updateBadge(config, nextState);
        sendResponse({ ok: true, runState: nextState });
        break;
      }

      case "NOTIFY_USER": {
        notifyUser(msg.idSuffix || "notice", msg.title || "IRCTC Assistant", msg.message || "");
        sendResponse({ ok: true });
        break;
      }

      default:
        sendResponse({ ok: false, error: "Unknown message type" });
    }
  })().catch((err) => {
    console.error("Background error:", err);
    sendResponse({ ok: false, error: String(err?.message || err) });
  });

  return true;
});
