# IRCTC Smart Scheduler & Autofill

A fast, reactive **Google Chrome Extension (Manifest V3)** that schedules exact-second launches for IRCTC and automates login, train search, class/date selection, passenger & preference autofill, review continuation, and payment gateway selection.

## Features

- **Exact-Second Launch Scheduler (`HH:MM:SS`)**
  - Uses a 20-second pre-wake `chrome.alarms` trigger paired with an exact millisecond `setTimeout` in the background service worker.
  - Automatically schedules the next occurrence (today if upcoming, or tomorrow if the time has already passed).
  - **1-Click Booking Presets** (3 seconds before official IST opening times):
    - **General (8:00 AM IST)** → `07:59:57`
    - **Tatkal AC (10:00 AM IST)** → `09:59:57`
    - **Tatkal Sleeper (11:00 AM IST)** → `10:59:57`
- **Smart Open-Tab Reuse & Login Skip**
  - Detects an already-open `*.irctc.co.in` tab and switches to it without reloading, skipping login when you are already signed in.
  - Otherwise opens IRCTC, dismisses the welcome language alert (`English`), fills credentials, and clicks `SIGN IN`.
- **All 8,968 Indian Railway Stations**
  - Built-in searchable **From** / **To** station dropdown (`stations.js`) with station-code priority matching and live same-station validation warnings.
- **Fast Reactive Automation (`MutationObserver`)**
  - Event-driven DOM detection across IRCTC's Angular SPA without unnecessary sleep delays:
    - Fills `From`, `To`, `Journey Date`, `Class`, `Quota`, and clicks `Search Trains`.
    - Finds your target train number, clicks the class `Refresh` button, selects the 1st availability date box, and clicks `Book Now`.
    - Adds and fills 1–6 passengers (`Name`, `Age`, `Gender`, `Nationality`, `Berth Preference`, `Food Choice`), contact override, coach ID, `Auto Upgradation`, `Book only if confirm berths`, `Travel Insurance`, and `Payment Mode`.
    - Continues past `Review Journey` and selects your configured payment category & provider (defaults to **Multiple Payment Service → PhonePe**) before clicking **Pay & Book** (pausing for your manual OTP / UPI PIN authorization).
- **On-Page Floating HUD & Local Storage**
  - Live stage tracker, action log, and **Pause / Resume / Stop** controls directly on the IRCTC page.
  - All credentials and booking profiles stay local in `chrome.storage.local` (with JSON profile export/import).

## Project Structure

```text
├── manifest.json       # Chrome Manifest V3 configuration
├── background.js       # Service worker: precision scheduler, alarms, tab reuse
├── content.js          # Reactive MutationObserver autofill & HUD controller
├── shared.js           # Shared config defaults, validation, and schedule helpers
├── stations.js         # Searchable dataset of 8,968 Indian Railway stations
├── popup.html / .js    # Quick scheduler popup & active run controls
├── options.html / .js  # Full profile & booking preferences settings page
├── ui.css / hud.css    # Extension UI and on-page floating HUD styles
├── icons/              # Extension icons (16x16, 48x48, 128x128)
├── .gitignore
├── .gitattributes
├── LICENSE
└── README.md
```

## Installation (Unpacked Extension)

1. Clone or download this repository.
2. Open `chrome://extensions/` in Google Chrome and enable **Developer mode**.
3. Click **Load unpacked** and select this repository folder.
4. Click the extension icon → **Edit All Details** to save your credentials, journey, passengers, and payment preferences.
5. Choose a preset (**General**, **Tatkal AC**, or **Tatkal SL**) or enter a custom **Launch Time (`HH:MM:SS`)**, or click **Open IRCTC & Run Now** to start immediately.

> **Note:** Google Chrome must remain running for scheduled launches to fire. Final payment authorization (bank OTP / UPI PIN) must always be completed manually on the payment gateway.
