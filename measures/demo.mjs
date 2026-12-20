import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const FILE = process.argv[2];
const BASE = process.env.APP_URL ?? "http://localhost:5173";
const OUT = "demo-nagranie";
const SIZE = { width: 640, height: 820 };d
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!FILE || !fs.existsSync(FILE)) {
  console.error("Użycie: node demo.mjs <plik>");
  process.exit(1);
}
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT);

const browser = await chromium.launch({ channel: "chrome", headless: false, slowMo: 60 });
const t0 = Date.now();
const hostCtx = await browser.newContext({ viewport: SIZE, recordVideo: { dir: OUT, size: SIZE } });
const hostStart = Date.now() - t0;
const guestCtx = await browser.newContext({ viewport: SIZE, recordVideo: { dir: OUT, size: SIZE } });
const guestStart = Date.now() - t0;
const host = await hostCtx.newPage();
const guest = await guestCtx.newPage();

let open = false;
let received = false;
host.on("console", (m) => m.text().includes("DataChannel open") && (open = true));
guest.on("console", (m) => m.text().includes("file received") && (received = true));

async function typeSlowly(locator, text) {
  await locator.click();
  for (const ch of text) {
    await locator.press(ch);
    await sleep(180);
  }
}

try {
  await host.goto(BASE);
  await guest.goto(BASE);
  await sleep(1500);

  await host.getByRole("button", { name: "Create New Room" }).click();
  const codeBtn = host.locator('button[title="Click to copy"]');
  await codeBtn.waitFor();
  const code = (await codeBtn.innerText()).match(/\d{6}/)[0];
  await sleep(2000);

  await typeSlowly(guest.getByLabel("Six-digit room code"), code);
  await sleep(800);
  await guest.getByRole("button", { name: "Connect to Room" }).click();
  await sleep(2500);

  await host.getByRole("button", { name: "Approve Peer" }).click();
  const end0 = Date.now() + 30000;
  while (!open && Date.now() < end0) await sleep(200);
  await sleep(2000);

  await host.locator('input[type="file"]').setInputFiles(FILE);
  await sleep(1800);
  await host.getByRole("button", { name: "Send file" }).click();
  await sleep(2500);

  await guest.getByRole("button", { name: "Accept & download" }).click();
  const end1 = Date.now() + 10 * 60000;
  while (!received && Date.now() < end1) await sleep(300);
  await sleep(4000);
} catch (e) {
  console.error("Demo przerwane:", e.message);
} finally {
  const hostVideo = host.video();
  const guestVideo = guest.video();
  await hostCtx.close();
  await guestCtx.close();
  await browser.close();
  fs.renameSync(await hostVideo.path(), path.join(OUT, "host.webm"));
  fs.renameSync(await guestVideo.path(), path.join(OUT, "gosc.webm"));
  fs.writeFileSync(path.join(OUT, "czasy.json"), JSON.stringify({ hostStart, guestStart }));
  console.log(`Gotowe: ${OUT}\\host.webm, ${OUT}\\gosc.webm`);
}
