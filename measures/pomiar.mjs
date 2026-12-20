import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const FILE = process.argv[2];
const BASE = process.env.APP_URL ?? "http://localhost:5173";
const INTERVAL_MS = 1000;
const BEFORE_MS = 5000;
const AFTER_MS = 30000;
const MAX_MS = (Number(process.env.MAX_MIN) || 30) * 60000;

if (!FILE || !fs.existsSync(FILE)) {
  console.error("Użycie: node pomiar.mjs <ścieżka do pliku> [wynik.csv]");
  process.exit(1);
}
const fileSize = fs.statSync(FILE).size;
const OUT = process.argv[3] ??
  `pomiar_${path.basename(FILE)}_${new Date().toISOString().replace(/[:.]/g, "-")}.csv`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const now = () => (Date.now() - t0) / 1000;
const mb = (b) => (b / 1024 / 1024).toFixed(1).replace(".", ",");

const state = { hostOpen: false, received: false, failed: false };
let pendingEvent = "";
const mark = (e) => {
  pendingEvent += (pendingEvent ? " | " : "") + e;
  console.log(`${now().toFixed(1)} s  ${e}`);
};

const browser = await chromium.launch({ channel: "chrome", headless: false });
const hostCtx = await browser.newContext();
const guestCtx = await browser.newContext();
const host = await hostCtx.newPage();
const guest = await guestCtx.newPage();

for (const [name, page] of [["nadawca", host], ["odbiorca", guest]]) {
  page.on("console", (msg) => {
    const text = msg.text();
    if (!text.startsWith("[WebRTC]") && msg.type() !== "error") return;
    if (text.includes("DataChannel open") && name === "nadawca") state.hostOpen = true;
    if (text.includes("file received")) state.received = true;
    if (text.includes("send failed")) state.failed = true;
    if (text.includes("connectionState")) return;
    mark(`${name}: ${text}`);
  });
  page.on("pageerror", (err) => {
    state.failed = true;
    mark(`${name} BŁĄD: ${err.message}`);
  });
}

let downloadDone = null;
guest.on("download", (download) => {
  mark(`odbiorca: rozpoczęto pobieranie ${download.suggestedFilename()}`);
  downloadDone = download.path().then((p) => {
    const size = p ? fs.statSync(p).size : -1;
    mark(`odbiorca: pobieranie zakończone, zapisano ${size} B (oczekiwano ${fileSize} B)`);
  }).catch((err) => mark(`odbiorca: pobieranie nieudane: ${err.message}`));
});

const hostCdp = await hostCtx.newCDPSession(host);
const guestCdp = await guestCtx.newCDPSession(guest);
const heap = (cdp) => cdp.send("Runtime.getHeapUsage");

const rows = [[
  "czas_s", "nadawca_sterta_JS_MB", "nadawca_bufory_MB", "nadawca_razem_MB",
  "odbiorca_sterta_JS_MB", "odbiorca_bufory_MB", "odbiorca_razem_MB", "zdarzenie",
]];
let warned = false;
async function sample() {
  const [h, g] = await Promise.all([heap(hostCdp), heap(guestCdp)]);
  if (h.backingStorageSize === undefined && !warned) {
    console.warn("UWAGA: ta wersja Chrome nie podaje backingStorageSize, mierzę tylko stertę JS.");
    warned = true;
  }
  const hb = h.backingStorageSize ?? 0, gb = g.backingStorageSize ?? 0;
  rows.push([
    now().toFixed(1).replace(".", ","),
    mb(h.usedSize), mb(hb), mb(h.usedSize + hb),
    mb(g.usedSize), mb(gb), mb(g.usedSize + gb),
    pendingEvent,
  ]);
  pendingEvent = "";
}

async function waitUntil(cond, ms, what) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`Przekroczono czas oczekiwania: ${what}`);
    await sleep(200);
  }
}

try {
  console.log(`Plik: ${FILE} (${fileSize} B), aplikacja: ${BASE}`);
  await host.goto(BASE);
  await guest.goto(BASE);

  await host.getByRole("button", { name: "Create New Room" }).click();
  const codeBtn = host.locator('button[title="Click to copy"]');
  await codeBtn.waitFor();
  const code = (await codeBtn.innerText()).match(/\d{6}/)[0];
  mark(`pokój ${code}`);

  await guest.getByLabel("Six-digit room code").fill(code);
  await guest.getByRole("button", { name: "Connect to Room" }).click();
  await host.getByRole("button", { name: "Approve Peer" }).click();
  await waitUntil(() => state.hostOpen, 30000, "otwarcie kanału danych");

  const fileInput = host.locator('input[type="file"]');
  await fileInput.waitFor();

  const beforeEnd = Date.now() + BEFORE_MS;
  while (Date.now() < beforeEnd) { await sample(); await sleep(INTERVAL_MS); }

  await fileInput.setInputFiles(FILE);
  mark("kliknięcie Send file");
  await host.getByRole("button", { name: "Send file" }).click();
  await guest.getByRole("button", { name: "Accept & download" }).click();
  mark("odbiorca: akceptacja pliku");

  const end = Date.now() + MAX_MS;
  let failedAt = null;
  while (!state.received && Date.now() < end) {
    await sample();
    if (state.failed) { failedAt ??= Date.now(); if (Date.now() - failedAt > 10000) break; }
    await sleep(INTERVAL_MS);
  }
  if (state.received) mark("odbiorca: odebrano cały plik");
  else if (!state.failed) mark("przekroczono maksymalny czas pomiaru");

  if (downloadDone) await Promise.race([downloadDone, sleep(60000)]);
  const afterEnd = Date.now() + AFTER_MS;
  while (Date.now() < afterEnd) { await sample(); await sleep(INTERVAL_MS); }
} catch (err) {
  console.error("Pomiar przerwany:", err.message);
} finally {
  fs.writeFileSync(OUT, "﻿" + rows.map((r) => r.join(";")).join("\r\n"), "utf8");
  console.log(`Zapisano ${rows.length - 1} pomiarów do ${OUT}`);
  await browser.close();
}
