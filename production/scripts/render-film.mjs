import { chromium } from "playwright";
import JSZip from "jszip";
import { mkdir, stat, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const filmPath = "production/films/episode-pilote-5-scenes.ara-studio.json";
const root = process.env.GITHUB_WORKSPACE || process.cwd();
const outputDir = resolve(root, "dist/video");
const sceneIndex = Number(process.env.SCENE_INDEX || 0);
const output = resolve(outputDir, sceneIndex ? `legendes-roblox-scene-${String(sceneIndex).padStart(2, "0")}.mp4` : "legendes-roblox-pilote.mp4");
const checkpointPath = resolve(outputDir, "ara-studio-project-checkpoint.json");
const audioBundlePath = resolve(outputDir, "ara-studio-audio-project.ara-studio.zip");
const projectFile = resolve(root, filmPath);

await mkdir(outputDir, { recursive: true });

// Reuse the last fully voiced Ara Studio project when a previous render failed.
let projectText = await readFile(checkpointPath, "utf8").catch(() => null);
let usingCheckpoint = false;
if (projectText) {
  try {
    const saved = JSON.parse(projectText);
    usingCheckpoint = Array.isArray(saved?.scenes) && saved.scenes.length === 5;
  } catch {
    usingCheckpoint = false;
  }
}
const sourceProjectText = await readFile(projectFile, "utf8");
if (usingCheckpoint) {
  try {
    const saved = JSON.parse(projectText);
    const source = JSON.parse(sourceProjectText);
    const signature = value => JSON.stringify(value.scenes.map(scene => ({
      name: scene.sceneName,
      actors: (scene.actors || []).map(actor => actor.id).sort()
    })));
    if (signature(saved) !== signature(source)) {
      console.log("Saved voice checkpoint belongs to an older cast/scene layout; discarding it to prevent missing characters.");
      usingCheckpoint = false;
    }
  } catch {
    usingCheckpoint = false;
  }
}
if (!usingCheckpoint) projectText = sourceProjectText;
if (sceneIndex) {
  if (!Number.isInteger(sceneIndex) || sceneIndex < 1 || sceneIndex > 5) {
    throw new Error("SCENE_INDEX must be an integer from 1 to 5.");
  }
  const fullProject = JSON.parse(projectText);
  if (!Array.isArray(fullProject.scenes) || fullProject.scenes.length !== 5) {
    throw new Error("A complete five-scene project is required before segmented rendering.");
  }
  const selectedScene = fullProject.scenes[sceneIndex - 1];
  if (!selectedScene) throw new Error("Requested scene does not exist: " + sceneIndex);
  projectText = JSON.stringify({
    ...fullProject,
    // Ara Studio treats the first scene in an imported project as the title-card scene.
    // Keep the title card only in segment 1 to avoid repeating it five times.
    caption: sceneIndex === 1 ? fullProject.caption : false,
    scenes: [selectedScene]
  });
  console.log(`Segmented render: scene ${sceneIndex}/5 — ${selectedScene.sceneName || "unnamed"}.`);
}
console.log(usingCheckpoint
  ? "Resuming from the saved five-scene project and French voice checkpoint."
  : "Starting from the source project; no complete voice checkpoint was found.");

const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--enable-webgl", "--ignore-gpu-blocklist", "--use-gl=angle", "--use-angle=swiftshader"]
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, acceptDownloads: true });
page.setDefaultTimeout(60000);
page.on("console", message => { if (message.type() === "error") console.error("[browser]", message.text()); });
page.on("pageerror", error => console.error("[pageerror]", error.message));

try {
  console.log("Opening Ara Studio for the five-scene French pilot.");
  await page.goto("https://ara3dgen.com/studio/#demo", { waitUntil: "domcontentloaded", timeout: 120000 });
  await page.waitForFunction(() => !!window.studio, null, { timeout: 180000 });

  await page.waitForSelector("#studio-tour", { state: "visible", timeout: 30000 });
  await page.locator("#studio-tour").getByText("Skip tour", { exact: true }).evaluate(el => el.click());
  await page.waitForFunction(() => {
    const tour = document.querySelector("#studio-tour");
    const button = document.querySelector("#load-project");
    return !!button && !button.disabled && (!tour || !tour.open);
  }, null, { timeout: 30000 });

  console.log("Importing the source project or resumable checkpoint.");
  const projectInput = page.locator("#project-file");
  await projectInput.evaluate(el => {
    el.dataset.automationChangeSeen = "no";
    el.addEventListener("change", () => { el.dataset.automationChangeSeen = "yes"; }, { once: true });
  });
  const cachedAudioBundleExists = await stat(audioBundlePath).then(() => true).catch(() => false);
  const importAsAudioBundle = process.env.AUDIO_BUNDLE === "1" || (process.env.VOICE_ONLY === "1" && cachedAudioBundleExists);
  let importBuffer;
  if (importAsAudioBundle) {
    const portableBundle = await JSZip.loadAsync(await readFile(audioBundlePath));
    const projectEntry = portableBundle.file("project.json");
    if (!projectEntry) throw new Error("Portable Ara Studio bundle does not contain project.json.");
    const bundledProject = JSON.parse(await projectEntry.async("string"));
    if (!Array.isArray(bundledProject.scenes) || bundledProject.scenes.length !== 5) {
      throw new Error("Portable audio bundle must contain exactly five scenes before segmented rendering.");
    }
    if (sceneIndex) {
      const chosenScene = bundledProject.scenes[sceneIndex - 1];
      if (!chosenScene) throw new Error("Requested scene is missing from the portable audio bundle: " + sceneIndex);
      bundledProject.scenes = [chosenScene];
      bundledProject.caption = sceneIndex === 1 ? bundledProject.caption : false;
      portableBundle.file("project.json", JSON.stringify(bundledProject));
      console.log("Prepared a true one-scene audio bundle; retained the matching audio assets.");
    }
    importBuffer = await portableBundle.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  } else {
    importBuffer = Buffer.from(projectText, "utf8");
  }
  const importName = importAsAudioBundle ? "ara-studio-audio-project.ara-studio.zip" : (usingCheckpoint ? "ara-studio-project-checkpoint.json" : "episode-pilote-5-scenes.ara-studio.json");
  await projectInput.setInputFiles({
    name: importName,
    mimeType: importAsAudioBundle ? "application/zip" : "application/json",
    buffer: importBuffer
  });
  await page.waitForFunction(() => document.querySelector("#project-file")?.dataset.automationChangeSeen === "yes", null, { timeout: 30000 });
  await page.waitForFunction(() => document.querySelector("#project-file")?.getAttribute("aria-busy") !== "true", null, { timeout: 300000 });
  const importState = await page.evaluate(() => {
    const scenes = Array.isArray(window.studio?.film) ? window.studio.film : [];
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem("ara.studio.project.v2") || "null"); } catch {}
    return {
      liveSceneCount: scenes.length,
      savedSceneCount: Array.isArray(saved?.scenes) ? saved.scenes.length : null,
      voicedLines: scenes.reduce((n, scene) => n + (scene.audio?.speech || []).filter(line => !!line.asset).length, 0),
      missingVoices: scenes.reduce((n, scene) => n + (scene.audio?.speech || []).filter(line => !line.asset).length, 0),
      notice: document.querySelector("#notice")?.textContent?.trim() || "",
      sceneLabels: [...document.querySelectorAll("[data-scene], .scene-card, .scene-tab")].map(el => el.textContent?.trim()).filter(Boolean).slice(0, 8)
    };
  });
  console.log("Ara Studio import diagnostic:", JSON.stringify(importState));
  const expectedSceneCount = sceneIndex ? 1 : 5;
  if (importState.liveSceneCount !== expectedSceneCount) {
    throw new Error("Ara Studio did not load the expected scenes. Notice: " + (importState.notice || "no visible notice") + "; expected scenes: " + expectedSceneCount + "; live scenes: " + importState.liveSceneCount);
  }
  if (process.env.SKIP_VOICE_GENERATION === "1" && importState.missingVoices !== 0) {
    throw new Error("Imported scene is missing " + importState.missingVoices + " French voice assets.");
  }
  if (process.env.AUDIO_BUNDLE === "1" && !importName.endsWith(".ara-studio.zip")) {
    throw new Error("The render job must import the portable audio bundle, not a JSON-only project.");
  }

  if (process.env.SKIP_VOICE_GENERATION !== "1") {
  console.log("Generating only missing French dialogue with Ara's free local voices.");
  for (let index = 0; index < 5; index++) {
    await page.evaluate(async i => { await window.studio.showScene(i); }, index);
    await page.locator("#open-sound").click();
    await page.locator("#sound-generate-all").waitFor({ state: "visible", timeout: 30000 });
    const summary = await page.locator("#sound-generation-summary").innerText();
    if (summary.trim() !== "Every line has a voice") {
      console.log(`Scene ${index + 1}: ${summary.trim()}. Generating missing lines only.`);
      await page.locator("#sound-generate-all").click();
      await page.waitForFunction(() => document.querySelector("#sound-generation-summary")?.textContent?.trim() === "Every line has a voice", null, { timeout: 2700000 });
    } else {
      console.log(`Scene ${index + 1}/5: existing French voices reused.`);
    }
    await page.locator("#sound-close").click();
  }
  await page.waitForFunction(() => window.studio.film.every(scene => scene.audio.speech.every(line => !!line.asset)), null, { timeout: 60000 });

  } else {
    console.log("Voice generation skipped: importing the verified checkpoint only.");
  }
  await page.waitForFunction(() => window.studio.film.every(scene => scene.audio.speech.every(line => !!line.asset)), null, { timeout: 60000 });

  // Save the complete project only in the dedicated voice-preparation job.
  // Scene jobs consume the immutable full checkpoint but import a one-scene render slice.
  if (!sceneIndex) {
    const checkpoint = await page.evaluate(() => localStorage.getItem("ara.studio.project.v2"));
    if (!checkpoint) throw new Error("Could not save the Ara Studio project checkpoint.");
    const parsedCheckpoint = JSON.parse(checkpoint);
    const missingVoices = parsedCheckpoint.scenes?.reduce((n, scene) => n + (scene.audio?.speech || []).filter(line => !line.asset).length, 0);
    if (!Array.isArray(parsedCheckpoint.scenes) || parsedCheckpoint.scenes.length !== expectedSceneCount || missingVoices !== 0) {
      throw new Error("Voice checkpoint is incomplete; refusing to start the MP4 render.");
    }
    await writeFile(checkpointPath, checkpoint, "utf8");
    console.log("VOICE_CHECKPOINT_READY scenes=" + expectedSceneCount + " missingVoices=0");
  } else {
    console.log("SCENE_VOICE_CHECK_OK scene=" + sceneIndex + " missingVoices=0");
  }

  if (process.env.VOICE_ONLY === "1") {
    console.log("Creating a portable Ara Studio audio bundle with every generated voice file.");
    await page.locator("#open-sound").click();
    await page.locator("#sound-tab-music").click();
    await page.locator("#sound-music-panel").waitFor({ state: "visible", timeout: 30000 });
    await page.locator("#sound-bundle").waitFor({ state: "visible", timeout: 30000 });
    const bundleDownloadPromise = page.waitForEvent("download", { timeout: 120000 });
    await page.locator("#sound-bundle").click();
    const bundleDownload = await bundleDownloadPromise;
    await bundleDownload.saveAs(audioBundlePath);
    const bundleInfo = await stat(audioBundlePath);
    const bundleBytes = await readFile(audioBundlePath);
    if (bundleInfo.size < 1000 || bundleBytes.subarray(0, 2).toString("ascii") !== "PK") {
      throw new Error("Ara Studio audio bundle is missing or invalid.");
    }
    console.log(`AUDIO_BUNDLE_READY path=${audioBundlePath} bytes=${bundleInfo.size}`);
    console.log("VOICE_STAGE_COMPLETE: complete audio bundle saved; MP4 export delegated to the next job.");
  } else {
  console.log("Preparing MP4 export using a resolution actually offered by Ara Studio.");
  await page.getByRole("button", { name: /Export film/i }).click();
  const resolutionSelect = page.locator("#resolution");
  await resolutionSelect.waitFor({ state: "visible", timeout: 30000 });
  const availableResolutions = await resolutionSelect.locator("option").evaluateAll(options =>
    options.map(option => ({ value: option.value, label: option.label || option.textContent.trim(), disabled: option.disabled }))
  );
  console.log("Ara Studio resolution options:", JSON.stringify(availableResolutions));
  const usable = availableResolutions.filter(option => !option.disabled && option.value);
  if (!usable.length) throw new Error("Ara Studio exposes no selectable export resolution: " + JSON.stringify(availableResolutions));
  // Prefer 720p: the previous run accidentally selected 1080p because
  // its numeric-label parser was over-escaped and never recognized resolutions.
  const chosenResolution = usable.find(option => option.value === "720")
    || usable.find(option => /720p/i.test(option.label))
    || usable[0];
  await resolutionSelect.selectOption(chosenResolution.value);
  console.log("Selected export resolution (720p preferred):", chosenResolution.label, "(value=" + chosenResolution.value + ")");
  await page.waitForFunction(() => {
    const button = document.querySelector("#start-export");
    return button && !button.disabled;
  }, null, { timeout: 60000 });
  console.log("Starting " + (sceneIndex ? "scene " + sceneIndex + "/5" : "five-scene") + " MP4 render at " + chosenResolution.label + ".");
  await page.locator("#start-export").click();
  await page.waitForFunction(() => {
    const link = document.querySelector("#download-film");
    return link && !link.hidden && link.href.startsWith("blob:");
  }, null, { timeout: 7200000 });
  const downloadPromise = page.waitForEvent("download", { timeout: 120000 });
  await page.locator("#download-film").click();
  const download = await downloadPromise;
  await download.saveAs(output);
  const info = await stat(output);
  if (info.size < 500000) throw new Error(`The MP4 is unexpectedly small (${info.size} bytes).`);
  console.log(`MP4_READY scene=${sceneIndex || "all"} resolution=${chosenResolution.label} path=${output} bytes=${info.size}`);
  }
} catch (error) {
  await page.screenshot({ path: resolve(outputDir, "render-failure.png"), fullPage: true }).catch(() => {});
  throw error;
} finally {
  await browser.close();
}
