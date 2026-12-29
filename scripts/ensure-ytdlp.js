"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const binaryName = process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp";
const destination = path.join(root, "bin", binaryName);
const vendorDirectory = path.join(root, "vendor");
const python = process.env.PYTHON_PATH || (process.platform === "win32" ? "python" : "python3");

function isWorking() {
  try {
    if (fs.existsSync(destination)) {
      execFileSync(destination, ["--version"], { stdio: "ignore", timeout: 15000 });
      return "standalone";
    }
    if (fs.existsSync(path.join(vendorDirectory, "yt_dlp"))) {
      execFileSync(python, ["-m", "yt_dlp", "--version"], {
        env: { ...process.env, PYTHONPATH: vendorDirectory },
        stdio: "ignore",
        timeout: 15000,
      });
      return "python";
    }
    return false;
  } catch {
    return false;
  }
}

async function downloadStandalone() {
  const asset =
    process.platform === "win32"
      ? "yt-dlp.exe"
      : process.platform === "darwin"
        ? "yt-dlp_macos"
        : "yt-dlp";
  const url = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`;

  console.log(`Downloading yt-dlp from ${url}`);
  const response = await fetch(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) {
    throw new Error(`yt-dlp download failed: HTTP ${response.status}`);
  }

  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const tempPath = `${destination}.download`;
  const bytes = Buffer.from(await response.arrayBuffer());
  fs.writeFileSync(tempPath, bytes);
  fs.renameSync(tempPath, destination);
  if (process.platform !== "win32") fs.chmodSync(destination, 0o755);
}

function installFromPip() {
  console.log("Standalone download is unavailable. Installing yt-dlp with pip...");
  fs.mkdirSync(vendorDirectory, { recursive: true });
  execFileSync(
    python,
    [
      "-m",
      "pip",
      "install",
      "--disable-pip-version-check",
      "--no-input",
      "--upgrade",
      "--target",
      vendorDirectory,
      "yt-dlp",
    ],
    { stdio: "inherit", timeout: 180000 }
  );
}

async function main() {
  const existingRuntime = isWorking();
  if (existingRuntime) {
    console.log(`yt-dlp is ready (${existingRuntime}).`);
    return;
  }

  console.log("yt-dlp is not installed. Preparing a local copy...");
  try {
    await downloadStandalone();
  } catch (error) {
    console.log(`Standalone download failed: ${error.message}`);
    installFromPip();
  }

  if (!isWorking()) {
    throw new Error("yt-dlp was downloaded but could not be executed.");
  }
  console.log("yt-dlp is ready.");
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
