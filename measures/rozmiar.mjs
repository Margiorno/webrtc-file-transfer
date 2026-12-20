import { chromium } from "playwright";
import fs from "node:fs";

const FILE = process.argv[2];
const REPEATS = Number(process.argv[3] ?? 3);
const SIZES_KB = (process.argv[4] ?? "16,32,64,128,256").split(",").map(Number);
const BASE = process.env.APP_URL ?? "http://localhost:5173";
const TIMEOUT_MS = (Number(process.env.MAX_MIN) || 15) * 60000;

if (!FILE || !fs.existsSync(FILE)) {
  console.error("Użycie: node rozmiar.mjs <plik> [powtórzenia] [rozmiary_KB]");
  process.exit(1);
}
const fileSize = fs.statSync(FILE).size;
const OUT = `rozmiar_${new Date().toISOString().replace(/[:.]/g, "-")}.csv`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rows = [["fragment_KB", "proba", "czas_nadawcy_ms", "czas_odbiorcy_ms", "przepustowosc_MB_s", "rozmiar_zapisany_B", "uwagi"]];
const save = () => fs.writeFileSync(OUT, "﻿" + rows.map((r) => r.join(";")).join("\r\n"), "utf8");

async function run(chunkKB, attempt) {
  const browser = await chromium.launch({ channel: "chrome", headless: false });
  const hostCtx = await browser.newContext();
  const guestCtx = await browser.newContext();
  const host = await hostCtx.newPage();
  const guest = await guestCtx.newPage();
  const r = { open: false, sent: null, received: null, error: null, saved: null };

  host.on("console", (m) => {
    const t = m.text();
    if (t.includes("DataChannel open")) r.open = true;
    const s = t.match(/sent \d+ chunks in (\d+) ms/);
    if (s) r.sent = Number(s[1]);
    if (t.includes("send failed")) r.error = t;
  });
  guest.on("console", (m) => {
    const t = m.text();
    const g = t.match(/file received: .* (\d+) ms/);
    if (g) r.received = Number(g[1]);
  });
  for (const p of [host, guest]) p.on("pageerror", (e) => (r.error = e.message));
  guest.on("download", (d) =>
    d.path().then((p) => (r.saved = p ? fs.statSync(p).size : -1)).catch((e) => (r.error = e.message)),
  );

  try {
    await host.goto(`${BASE}/?chunk=${chunkKB * 1024}`);
    await guest.goto(BASE);
    await host.getByRole("button", { name: "Create New Room" }).click();
    const codeBtn = host.locator('button[title="Click to copy"]');
    await codeBtn.waitFor();
    const code = (await codeBtn.innerText()).match(/\d{6}/)[0];
    await guest.getByLabel("Six-digit room code").fill(code);
    await guest.getByRole("button", { name: "Connect to Room" }).click();
    await host.getByRole("button", { name: "Approve Peer" }).click();
    const end0 = Date.now() + 30000;
    while (!r.open && Date.now() < end0) await sleep(200);
    if (!r.open) throw new Error("kanał danych się nie otworzył");

    await host.locator('input[type="file"]').setInputFiles(FILE);
    await host.getByRole("button", { name: "Send file" }).click();
    await guest.getByRole("button", { name: "Accept & download" }).click();

    const end = Date.now() + TIMEOUT_MS;
    while ((r.received === null || r.saved === null) && !r.error && Date.now() < end) await sleep(500);
  } catch (e) {
    r.error = e.message;
  } finally {
    await browser.close();
  }

  const mbs = r.received ? (fileSize / 1024 / 1024 / (r.received / 1000)).toFixed(2).replace(".", ",") : "";
  rows.push([chunkKB, attempt, r.sent ?? "", r.received ?? "", mbs, r.saved ?? "", r.error ?? ""]);
  save();
  console.log(`fragment ${chunkKB} KB, próba ${attempt}: odbiorca ${r.received ?? "-"} ms, ${mbs} MB/s, zapisano ${r.saved ?? "-"} B ${r.error ? "BŁĄD: " + r.error : ""}`);
}

console.log(`Plik ${FILE} (${fileSize} B), rozmiary: ${SIZES_KB.join(", ")} KB, powtórzenia: ${REPEATS}`);
for (let attempt = 1; attempt <= REPEATS; attempt++) {
  for (const kb of SIZES_KB) await run(kb, attempt);
}
console.log(`Zapisano wyniki do ${OUT}`);
