(function (globalScope) {
  "use strict";

  const IRCTC_URL = "https://www.irctc.co.in/nget/train-search";
  const STORAGE_KEYS = {
    CONFIG: "irctc_scheduler_config",
    RUN_STATE: "irctc_scheduler_run_state"
  };

  const BOOKING_PRESETS = {
    general: {
      id: "general",
      label: "General",
      openTime: "08:00:00",
      openLabel: "8:00 AM",
      leadSeconds: 3,
      quota: "GENERAL"
    },
    tatkal_ac: {
      id: "tatkal_ac",
      label: "Tatkal AC",
      openTime: "10:00:00",
      openLabel: "10:00 AM",
      leadSeconds: 3,
      quota: "TATKAL"
    },
    tatkal_sleeper: {
      id: "tatkal_sleeper",
      label: "Tatkal Sleeper",
      openTime: "11:00:00",
      openLabel: "11:00 AM",
      leadSeconds: 3,
      quota: "TATKAL"
    }
  };

  function getTodayLocalDateStr() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function createDefaultPassenger() {
    return {
      name: "",
      age: "",
      gender: "Male",
      berth: "No Preference",
      food: "No Preference",
      nationality: "India"
    };
  }

  function getDefaultConfig() {
    return {
      schedule: {
        enabled: false,
        time: "",
        targetTimestamp: null
      },
      login: {
        userId: "",
        password: "",
        autoOpenLogin: true,
        reuseOpenTab: true
      },
      journey: {
        from: "",
        to: "",
        date: getTodayLocalDateStr(),
        quota: "GENERAL",
        travelClass: "SL",
        trainNumber: "",
        autoSearch: true,
        autoSelectBook: true,
        autoConfirmDialogs: true
      },
      passengers: [createDefaultPassenger()],
      preferences: {
        mobile: "",
        autoUpgradation: false,
        bookOnlyIfConfirmed: false,
        coachId: "",
        travelInsurance: "yes",
        autoContinuePassenger: true,
        stepDelayMs: 0
      },
      payment: {
        mode: "bhim_upi",
        gatewayCategory: "Multiple Payment Service",
        gatewayProvider: "PhonePe",
        upiId: "",
        autoClickPay: true
      }
    };
  }

  function getDefaultRunState() {
    return {
      active: false,
      paused: false,
      tabId: null,
      source: null,
      stage: "IDLE",
      message: "Idle",
      startedAt: null,
      updatedAt: null
    };
  }

  function mergeConfig(raw) {
    const defaults = getDefaultConfig();
    const src = raw && typeof raw === "object" ? raw : {};

    const passengers = Array.isArray(src.passengers) && src.passengers.length > 0
      ? src.passengers.slice(0, 6).map((p) => ({
          ...createDefaultPassenger(),
          ...(p && typeof p === "object" ? p : {})
        }))
      : defaults.passengers;

    return {
      schedule: { ...defaults.schedule, ...(src.schedule || {}) },
      login: { ...defaults.login, ...(src.login || {}) },
      journey: { ...defaults.journey, ...(src.journey || {}) },
      passengers,
      preferences: { ...defaults.preferences, ...(src.preferences || {}) },
      payment: { ...defaults.payment, ...(src.payment || {}) }
    };
  }

  function computeNextTimeTimestamp(timeStr, nowMs = Date.now()) {
    if (!timeStr) return null;
    const matchTime = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(timeStr).trim());
    if (!matchTime) return null;

    const hour = Number(matchTime[1]);
    const minute = Number(matchTime[2]);
    const second = matchTime[3] ? Number(matchTime[3]) : 0;

    const now = new Date(nowMs);
    const dt = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      hour,
      minute,
      second,
      0
    );
    if (Number.isNaN(dt.getTime())) return null;
    if (dt.getTime() <= nowMs) {
      dt.setDate(dt.getDate() + 1);
    }
    return dt.getTime();
  }

  function getScheduleTargetTimestamp(schedule) {
    if (!schedule || !schedule.enabled) return null;
    if (typeof schedule.targetTimestamp === "number" && schedule.targetTimestamp > 0) {
      return schedule.targetTimestamp;
    }
    return computeNextTimeTimestamp(schedule.time);
  }

  function formatDateDDMMYYYY(yyyyMmDd) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(yyyyMmDd || "").trim());
    if (!m) return "";
    return `${m[3]}/${m[2]}/${m[1]}`;
  }

  function formatCountdown(ms) {
    if (ms <= 0) return "Due now";
    const totalSeconds = Math.floor(ms / 1000);
    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const parts = [];
    if (days > 0) parts.push(`${days}d`);
    if (hours > 0 || days > 0) parts.push(`${hours}h`);
    parts.push(`${String(minutes).padStart(2, "0")}m`);
    parts.push(`${String(seconds).padStart(2, "0")}s`);
    return parts.join(" ");
  }

  function formatLocalDateTime(ts) {
    if (!ts) return "Not set";
    const dt = new Date(ts);
    if (Number.isNaN(dt.getTime())) return "Invalid";
    return dt.toLocaleString([], {
      year: "numeric",
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    });
  }

  function extractStationCode(stationText) {
    const upper = String(stationText || "").trim().toUpperCase();
    if (!upper) return "";
    const dashCode = /-\s*([A-Z0-9]{1,6})(?:\s|$|\()/.exec(upper);
    if (dashCode) return dashCode[1];
    const endCode = /\b([A-Z0-9]{1,6})\b$/.exec(upper);
    if (endCode) return endCode[1];
    return upper;
  }

  function areStationsSame(fromVal, toVal) {
    const f = String(fromVal || "").trim().toUpperCase();
    const t = String(toVal || "").trim().toUpperCase();
    if (!f || !t) return false;
    if (f === t) return true;
    const fCode = extractStationCode(f);
    const tCode = extractStationCode(t);
    return Boolean(fCode && tCode && fCode === tCode);
  }

  function validateConfig(config, options = {}) {
    const warnings = [];
    const cfg = mergeConfig(config);

    if (options.requireSchedule) {
      const ts = computeNextTimeTimestamp(cfg.schedule.time);
      if (!ts) {
        warnings.push("Launch time (HH:MM:SS) is required.");
      }
    }

    if (!cfg.login.userId.trim()) {
      warnings.push("IRCTC User ID is missing (only needed if not already logged in).");
    }
    if (!cfg.login.password) {
      warnings.push("IRCTC Password is missing (only needed if not already logged in).");
    }
    if (!cfg.journey.from.trim()) {
      warnings.push("From Station is missing.");
    }
    if (!cfg.journey.to.trim()) {
      warnings.push("To Station is missing.");
    }
    if (areStationsSame(cfg.journey.from, cfg.journey.to)) {
      warnings.push("From Station and To Station cannot be the same.");
    }
    if (!cfg.journey.date) {
      warnings.push("Journey Date is missing.");
    }

    const validPassengers = cfg.passengers.filter((p) => p.name.trim() && String(p.age).trim());
    if (validPassengers.length === 0) {
      warnings.push("At least one passenger with Name and Age is required.");
    }

    return warnings;
  }

  async function getConfig() {
    const res = await chrome.storage.local.get(STORAGE_KEYS.CONFIG);
    return mergeConfig(res[STORAGE_KEYS.CONFIG]);
  }

  async function saveConfig(config) {
    const merged = mergeConfig(config);
    if (merged.schedule.enabled) {
      merged.schedule.targetTimestamp =
        typeof merged.schedule.targetTimestamp === "number" && merged.schedule.targetTimestamp > 0
          ? merged.schedule.targetTimestamp
          : computeNextTimeTimestamp(merged.schedule.time);
    } else {
      merged.schedule.targetTimestamp = null;
    }
    await chrome.storage.local.set({ [STORAGE_KEYS.CONFIG]: merged });
    return merged;
  }

  async function getRunState() {
    const res = await chrome.storage.local.get(STORAGE_KEYS.RUN_STATE);
    return { ...getDefaultRunState(), ...(res[STORAGE_KEYS.RUN_STATE] || {}) };
  }

  async function saveRunState(patch) {
    const current = await getRunState();
    const next = {
      ...current,
      ...patch,
      updatedAt: Date.now()
    };
    await chrome.storage.local.set({ [STORAGE_KEYS.RUN_STATE]: next });
    return next;
  }

  function formatLocalDateStr(dt) {
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, "0");
    const d = String(dt.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function computeNextPresetTarget(presetId, nowMs = Date.now()) {
    const preset = BOOKING_PRESETS[presetId];
    if (!preset) return null;
    const match = /^(\d{2}):(\d{2}):(\d{2})$/.exec(preset.openTime);
    if (!match) return null;

    const now = new Date(nowMs);
    const target = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      Number(match[1]),
      Number(match[2]),
      Number(match[3]),
      0
    );
    target.setSeconds(target.getSeconds() - Number(preset.leadSeconds || 0));

    let isTomorrow = false;
    if (target.getTime() <= nowMs) {
      target.setDate(target.getDate() + 1);
      isTomorrow = true;
    }

    const hh = String(target.getHours()).padStart(2, "0");
    const mm = String(target.getMinutes()).padStart(2, "0");
    const ss = String(target.getSeconds()).padStart(2, "0");

    return {
      preset,
      date: formatLocalDateStr(target),
      time: `${hh}:${mm}:${ss}`,
      timestamp: target.getTime(),
      isTomorrow
    };
  }

  globalScope.IRCTCShared = {
    IRCTC_URL,
    STORAGE_KEYS,
    BOOKING_PRESETS,
    getTodayLocalDateStr,
    createDefaultPassenger,
    getDefaultConfig,
    getDefaultRunState,
    mergeConfig,
    computeNextTimeTimestamp,
    getScheduleTargetTimestamp,
    computeNextPresetTarget,
    formatDateDDMMYYYY,
    formatCountdown,
    formatLocalDateTime,
    extractStationCode,
    areStationsSame,
    validateConfig,
    getConfig,
    saveConfig,
    getRunState,
    saveRunState
  };
})(typeof self !== "undefined" ? self : window);
