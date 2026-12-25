import { chromium } from "playwright";
import { mkdir, stat } from "node:fs/promises";
import { resolve } from "node:path";

const owner = "maroufamadou19-lab";
const repo = "legendes-roblox";
const ref = process.env.GITHUB_SHA || "main";
const filmPath = "production/films/episode-pilote-5-scenes.ara-studio.json";
const filmUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${filmPath}`;
const studioUrl = "https://ara3dgen.com/studio/#demo";
const output = resolve(process.env.GITHUB_WORKSPACE || process.cwd(), "dist/video/legendes-roblox-pilote-720p.mp4");

await mkdir(resolve(output, ".."), { recursive: true });
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--enable-webgl", "--ignore-gpu-blocklist", "--use-gl=angle", "--use-angle=swiftshader"]
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
page.setDefaultTimeout(60000);
page.on("console", message => { if (message.type() === "error") console.error("[browser]", message.text()); });
page.on("pageerror", error => console.error("[pageerror]", error.message));

try {
  console.log("Opening Ara Studio with the five-scene French pilot:", studioUrl);
  await page.goto(studioUrl, { waitUntil: "domcontentloaded", timeout: 120000 });
  await page.waitForFunction(() => !!window.studio, { timeout: 180000 });
  // The first-run Quick Tour overlays the toolbar and can prevent the Open action.
  const skipTour = page.getByText("Skip tour", { exact: true });
  if (await skipTour.count()) await skipTour.click({ timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(1000);
  console.log("Ara Studio ready. Importing the project through its Open control.");
  const projectFile = resolve(process.env.GITHUB_WORKSPACE || process.cwd(), filmPath);
  const chooserPromise = page.waitForEvent("filechooser", { timeout: 30000 });
  await page.getByRole("button", { name: /^Open$/i }).click({ timeout: 30000 });
  const chooser = await chooserPromise;
  await chooser.setFiles(projectFile);
  console.log("Project JSON selected through Ara Studio Open dialog.");
  await page.waitForFunction(() => Array.isArray(window.studio?.film) && window.studio.film.length === 5, { timeout: 300000 });
  console.log("Ara Studio imported the five-scene pilot. Visible buttons:", await page.locator("button").allTextContents());
  console.log("Studio page title:", await page.title());
  console.log("Ara Studio loaded all five scenes. Generating the 24 French dialogue lines with Ara's free on-device voices.");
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
  console.log("All dialogue is voiced. Preparing 720p MP4 export.");
  await page.getByRole("button", { name: /Export film/i }).click();
  await page.locator("#resolution").waitFor({ state: "visible", timeout: 30000 });
  await page.locator("#resolution").selectOption("720");
  await page.waitForFunction(() => {
    const button = document.querySelector("#start-export");
    return button && !button.disabled;
  }, { timeout: 60000 });
  console.log("Starting 5-minute / 9,000-frame MP4 render. This may take a while.");
  await page.locator("#start-export").click();
  await page.waitForFunction(() => {
    const link = document.querySelector("#download-film");
    return link && !link.hidden && link.href.startsWith("blob:");
  }, { timeout: 6600000 });
  console.log("Ara Studio finished rendering. Downloading the MP4 artifact.");
  const downloadPromise = page.waitForEvent("download", { timeout: 120000 });
  await page.locator("#download-film").click();
  const download = await downloadPromise;
  await download.saveAs(output);
  const info = await stat(output);
  if (info.size < 1000000) throw new Error(`The MP4 is unexpectedly small (${info.size} bytes).`);
  console.log(`MP4_READY path=${output} bytes=${info.size}`);
} catch (error) {
  await page.screenshot({ path: "dist/video/render-failure.png", fullPage: true }).catch(() => {});
  throw error;
} finally {
  await browser.close();
}
