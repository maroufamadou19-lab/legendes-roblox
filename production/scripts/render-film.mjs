import { chromium } from "playwright";
import { mkdir, stat, readFile } from "node:fs/promises";
import { resolve } from "node:path";

const filmPath = "production/films/episode-pilote-5-scenes.ara-studio.json";
const output = resolve(process.env.GITHUB_WORKSPACE || process.cwd(), "dist/video/legendes-roblox-pilote-720p.mp4");
const projectFile = resolve(process.env.GITHUB_WORKSPACE || process.cwd(), filmPath);

await mkdir(resolve(output, ".."), { recursive: true });
const projectText = await readFile(projectFile, "utf8");
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--enable-webgl", "--ignore-gpu-blocklist", "--use-gl=angle", "--use-angle=swiftshader"]
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
page.setDefaultTimeout(60000);
page.on("console", message => { if (message.type() === "error") console.error("[browser]", message.text()); });
page.on("pageerror", error => console.error("[pageerror]", error.message));

await page.addInitScript(({ text, filename }) => {
  Object.defineProperty(window, "showOpenFilePicker", {
    configurable: true,
    value: async () => [{
      name: filename,
      getFile: async () => new File([text], filename, { type: "application/json" })
    }]
  });
}, { text: projectText, filename: "episode-pilote-5-scenes.ara-studio.json" });

try {
  console.log("Opening Ara Studio for the five-scene French pilot.");
  await page.goto("https://ara3dgen.com/studio/#demo", { waitUntil: "domcontentloaded", timeout: 120000 });
  await page.waitForFunction(() => !!window.studio, { timeout: 180000 });

  // Dismiss the first-run tour through its own UI handler. Do not remove
  // the dialog node: Ara Studio may call showModal() on it again internally.
  await page.waitForSelector("#studio-tour", { state: "visible", timeout: 30000 });
  await page.locator("#studio-tour").getByText("Skip tour", { exact: true }).evaluate(el => el.click());
  await page.waitForFunction(() => {
    const tour = document.querySelector("#studio-tour");
    const button = document.querySelector("#load-project");
    return !!button && !button.disabled && (!tour || !tour.open);
  }, { timeout: 30000 });

  console.log("Importing project via the browser File System Access API.");
  await page.locator("#load-project").click({ timeout: 30000 });
  await page.waitForFunction(() => Array.isArray(window.studio?.film) && window.studio.film.length === 5, { timeout: 300000 });
  console.log("Ara Studio imported all five scenes.");

  console.log("Generating French dialogue with Ara's free on-device voices.");
  for (let index = 0; index < 5; index++) {
    await page.evaluate(async i => { await window.studio.showScene(i); }, index);
    await page.locator("#open-sound").click();
    await page.locator("#sound-generate-all").waitFor({ state: "visible", timeout: 30000 });
    const summary = await page.locator("#sound-generation-summary").innerText();
    if (summary.trim() !== "Every line has a voice") {
      console.log(`Scene ${index + 1}: ${summary.trim()}. Starting local voice generation.`);
      await page.locator("#sound-generate-all").click();
      await page.waitForFunction(() => document.querySelector("#sound-generation-summary")?.textContent?.trim() === "Every line has a voice", { timeout: 2700000 });
    }
    await page.locator("#sound-close").click();
    console.log(`Scene ${index + 1}/5: French dialogue ready.`);
  }
  await page.waitForFunction(() => window.studio.film.every(scene => scene.audio.speech.every(line => !!line.asset)), { timeout: 60000 });

  console.log("Preparing 720p MP4 export.");
  await page.getByRole("button", { name: /Export film/i }).click();
  await page.locator("#resolution").waitFor({ state: "visible", timeout: 30000 });
  await page.locator("#resolution").selectOption("720");
  await page.waitForFunction(() => {
    const button = document.querySelector("#start-export");
    return button && !button.disabled;
  }, { timeout: 60000 });
  console.log("Starting five-minute / 9,000-frame MP4 render.");
  await page.locator("#start-export").click();
  await page.waitForFunction(() => {
    const link = document.querySelector("#download-film");
    return link && !link.hidden && link.href.startsWith("blob:");
  }, { timeout: 6600000 });
  const downloadPromise = page.waitForEvent("download", { timeout: 120000 });
  await page.locator("#download-film").click();
  const download = await downloadPromise;
  await download.saveAs(output);
  const info = await stat(output);
  if (info.size < 1000000) throw new Error(`The MP4 is unexpectedly small (${info.size} bytes).`);
  console.log(`MP4_READY path=${output} bytes=${info.size}`);
} catch (error) {
  await mkdir(resolve(output, ".."), { recursive: true });
  await page.screenshot({ path: resolve(output, "..", "render-failure.png"), fullPage: true }).catch(() => {});
  throw error;
} finally {
  await browser.close();
}
