"use strict";

const GALLERY_ARCHIVE_THRESHOLD = 10;

const state = {
  inspection: null,
  inspectionUrl: "",
  items: [],
  current: null,
  selection: null,
  viewingResult: false,
  downloadJob: null,
  cleanJob: null,
  health: null,
  drag: null,
  toastTimer: null,
  mediaDimensions: null,
  deleteTarget: null,
  deleteReturnFocus: null,
  deleting: false,
  pendingGalleryDownload: null,
  downloadDialogReturnFocus: null,
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const elements = {
  sourceForm: $("#sourceForm"),
  videoUrl: $("#videoUrl"),
  browserCookies: $("#browserCookies"),
  inspectButton: $("#inspectButton"),
  wechatTitleHint: $("#wechatTitleHint"),
  wechatDownloadButton: $("#wechatDownloadButton"),
  inspectResult: $("#inspectResult"),
  summaryThumb: $("#summaryThumb"),
  summarySource: $("#summarySource"),
  summaryTitle: $("#summaryTitle"),
  summaryDuration: $("#summaryDuration"),
  summaryResolution: $("#summaryResolution"),
  autoWatermarkOption: $("#autoWatermarkOption"),
  autoRemoveWatermark: $("#autoRemoveWatermark"),
  downloadButton: $("#downloadButton"),
  downloadProgress: $("#downloadProgress"),
  downloadStatus: $("#downloadStatus"),
  downloadPercent: $("#downloadPercent"),
  downloadBar: $("#downloadBar"),
  cancelDownloadButton: $("#cancelDownloadButton"),
  refreshLibraryButton: $("#refreshLibraryButton"),
  clearLibraryButton: $("#clearLibraryButton"),
  libraryList: $("#libraryList"),
  libraryEmpty: $("#libraryEmpty"),
  stageTitle: $("#stageTitle"),
  stageResolution: $("#stageResolution"),
  resultBadge: $("#resultBadge"),
  browserDownloadButton: $("#browserDownloadButton"),
  playerArea: $("#playerArea"),
  playerEmpty: $("#playerEmpty"),
  galleryFrame: $("#galleryFrame"),
  galleryGrid: $("#galleryGrid"),
  videoFrame: $("#videoFrame"),
  video: $("#video"),
  selectionLayer: $("#selectionLayer"),
  selectionBox: $("#selectionBox"),
  playButton: $("#playButton"),
  currentTime: $("#currentTime"),
  seekRange: $("#seekRange"),
  totalTime: $("#totalTime"),
  muteButton: $("#muteButton"),
  fullscreenButton: $("#fullscreenButton"),
  transport: $("#transport"),
  inspectorDisabled: $("#inspectorDisabled"),
  inspectorDisabledText: $("#inspectorDisabledText"),
  inspectorContent: $("#inspectorContent"),
  selectionStatusText: $("#selectionStatusText"),
  clearSelectionButton: $("#clearSelectionButton"),
  areaX: $("#areaX"),
  areaY: $("#areaY"),
  areaWidth: $("#areaWidth"),
  areaHeight: $("#areaHeight"),
  cleanButton: $("#cleanButton"),
  cleanProgress: $("#cleanProgress"),
  cleanStatus: $("#cleanStatus"),
  cleanPercent: $("#cleanPercent"),
  cleanBar: $("#cleanBar"),
  cancelCleanButton: $("#cancelCleanButton"),
  resultSection: $("#resultSection"),
  resultMeta: $("#resultMeta"),
  previewResultButton: $("#previewResultButton"),
  downloadResultButton: $("#downloadResultButton"),
  openFolderButton: $("#openFolderButton"),
  deleteDialog: $("#deleteDialog"),
  deleteDialogTitle: $("#deleteDialogTitle"),
  deleteDialogName: $("#deleteDialogName"),
  deleteDialogSuffix: $("#deleteDialogSuffix"),
  cancelDeleteButton: $("#cancelDeleteButton"),
  confirmDeleteButton: $("#confirmDeleteButton"),
  downloadDialog: $("#downloadDialog"),
  downloadDialogName: $("#downloadDialogName"),
  downloadDialogSuffix: $("#downloadDialogSuffix"),
  cancelDownloadDialogButton: $("#cancelDownloadDialogButton"),
  confirmDownloadDialogButton: $("#confirmDownloadDialogButton"),
  ffmpegHealth: $("#ffmpegHealth"),
  ytdlpHealth: $("#ytdlpHealth"),
  wechatHealth: $("#wechatHealth"),
  toast: $("#toast"),
};

function refreshIcons(root = document) {
  if (window.lucide) {
    window.lucide.createIcons({
      root,
      attrs: {
        "stroke-width": 1.8,
        "aria-hidden": "true",
      },
    });
  }
}

function setButtonIcon(button, iconName) {
  button.innerHTML = `<i data-lucide="${iconName}"></i>`;
  refreshIcons(button);
}

function setActionButton(button, { icon, label, loading = false, disabled = false }) {
  button.innerHTML = `<i data-lucide="${icon || "loader-circle"}"></i><span></span>`;
  button.querySelector("span").textContent = label;
  button.disabled = disabled;
  button.classList.toggle("is-loading", loading);
  refreshIcons(button);
}

function showToast(message, type = "") {
  clearTimeout(state.toastTimer);
  elements.toast.textContent = message;
  elements.toast.className = `toast show${type === "error" ? " error" : ""}`;
  state.toastTimer = setTimeout(() => {
    elements.toast.className = "toast";
  }, type === "error" ? 6500 : 4200);
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  const text = await response.text();
  let payload = {};
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = {};
    }
  }
  if (!response.ok) {
    throw new Error(payload.error || `请求失败（${response.status}）`);
  }
  return payload;
}

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function extractUrlFromText(value) {
  const text = String(value || "")
    .trim()
    .replace(/\\\//g, "/")
    .replace(/\\:/g, ":");
  const match = text.match(/https?:\/\/[^\s<>"'`]+/i);
  if (!match) return "";
  const candidate = match[0].replace(/[，。！？；、)\]}>】》]+$/u, "");
  try {
    return new URL(candidate).href;
  } catch {
    return candidate;
  }
}

function formatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(
      secs
    ).padStart(2, "0")}`;
  }
  return `${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
  }
  return date.toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" });
}

function resolutionLabel(width, height) {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  return w > 0 && h > 0 ? `${w} × ${h}` : "--";
}

function detailLine(source, uploader) {
  return [source, uploader].filter(Boolean).join(" · ") || "视频";
}

function galleryCountLabel(mediaCount, animatedCount) {
  const count = Math.max(0, Number(mediaCount) || 0);
  const animated = Math.max(0, Number(animatedCount) || 0);
  if (!count) return "多图";
  if (animated > 0 && animated === count) return `${count} 张动图`;
  if (animated > 0) return `${count} 项 · ${animated} 张动图`;
  return `${count} 张图片`;
}

function itemGalleryLabel(item) {
  return galleryCountLabel(item?.mediaCount, item?.animatedCount);
}

function isGalleryInspection(inspection) {
  return inspection?.kind === "gallery";
}

function shouldArchiveGallery(item) {
  return (
    item?.kind === "gallery" &&
    (Number(item.mediaCount) || 0) > GALLERY_ARCHIVE_THRESHOLD
  );
}

function galleryDownloadLabel(mediaCount) {
  const count = Math.max(1, Number(mediaCount) || 1);
  return count > GALLERY_ARCHIVE_THRESHOLD
    ? `打包下载 ${count} 项`
    : `下载全部 ${count} 项`;
}

function downloadCompletionMessage(item) {
  if (item?.kind !== "gallery") {
    return "已交给浏览器下载，可在浏览器下载目录中查看。";
  }
  const count = Math.max(1, Number(item.mediaCount) || 1);
  if (shouldArchiveGallery(item)) {
    return `共 ${count} 项，已打包后交给浏览器下载。`;
  }
  return `已开始逐个下载 ${count} 个文件；如浏览器提示，请允许下载多个文件。`;
}

async function loadHealth() {
  try {
    const health = await api("/api/health");
    state.health = health;

    [
      [elements.ffmpegHealth, health.ffmpeg, "FFmpeg"],
      [elements.ytdlpHealth, health.ytdlp, "yt-dlp"],
      [elements.wechatHealth, health.wechat, "微信视频号"],
    ].forEach(([element, tool, name]) => {
      element.classList.toggle("ready", Boolean(tool?.available));
      element.classList.toggle("missing", !tool?.available);
      element.title = tool?.available
        ? `${name} ${tool.version || ""}`.trim()
        : `${name} 不可用`;
    });

    elements.inspectButton.disabled = !health.ytdlp?.available;
    updateDownloadControls();
    if (!health.ytdlp?.available) {
      showToast("yt-dlp 不可用，请重新启动工具以自动安装。", "error");
    }
    if (!health.wechat?.available) {
      showToast("微信视频号下载组件不可用，请重新启动一键效。", "error");
    }
    if (!health.ffmpeg?.available) {
      showToast("未找到 FFmpeg，视频去水印功能暂不可用。", "error");
    }
    updateInspector();
  } catch (error) {
    showToast(error.message, "error");
  }
}

function renderInspection(inspection) {
  state.inspection = inspection;
  state.inspectionUrl = elements.videoUrl.value.trim();
  const gallery = isGalleryInspection(inspection);
  elements.inspectResult.classList.remove("is-hidden");
  elements.summaryTitle.textContent = inspection.title || "未命名视频";
  elements.summarySource.textContent = gallery
    ? [
        inspection.extractor,
        inspection.uploader,
        galleryCountLabel(inspection.mediaCount, inspection.animatedCount),
      ]
        .filter(Boolean)
        .join(" · ")
    : detailLine(inspection.extractor, inspection.uploader);
  elements.summaryDuration.textContent = gallery
    ? galleryCountLabel(inspection.mediaCount, inspection.animatedCount)
    : formatDuration(inspection.duration);
  elements.summaryResolution.textContent = gallery
    ? "多图"
    : resolutionLabel(inspection.width, inspection.height);
  const supportsAutoWatermark = inspection.extractor === "Douyin";
  elements.autoWatermarkOption.classList.toggle("is-hidden", !supportsAutoWatermark);
  elements.autoRemoveWatermark.checked = supportsAutoWatermark;
  updateDownloadButtonLabel();
  updateDownloadControls();
  elements.summaryThumb.innerHTML = `<i data-lucide="${gallery ? "images" : "film"}"></i>`;
  refreshIcons(elements.summaryThumb);

  if (inspection.thumbnail) {
    const image = document.createElement("img");
    image.alt = "";
    image.referrerPolicy = "no-referrer";
    image.src = inspection.thumbnail;
    image.addEventListener("error", () => {
      elements.summaryThumb.innerHTML = `<i data-lucide="${gallery ? "images" : "film"}"></i>`;
      refreshIcons(elements.summaryThumb);
    });
    elements.summaryThumb.replaceChildren(image);
  }
}

function autoWatermarkEnabled() {
  return (
    state.inspection?.extractor === "Douyin" &&
    elements.autoRemoveWatermark.checked
  );
}

function updateDownloadButtonLabel() {
  if (isGalleryInspection(state.inspection)) {
    elements.downloadButton.querySelector("span").textContent = galleryDownloadLabel(
      state.inspection.mediaCount
    );
    return;
  }
  elements.downloadButton.querySelector("span").textContent = autoWatermarkEnabled()
    ? "下载无水印视频"
    : "下载视频";
}

function updateDownloadControls() {
  const busy = Boolean(state.downloadJob);
  elements.downloadButton.disabled = busy || !state.inspection;
  elements.wechatDownloadButton.disabled = busy || !state.health?.wechat?.available;
}

async function inspectSource(event) {
  event.preventDefault();
  const url = extractUrlFromText(elements.videoUrl.value);
  if (!url) {
    showToast("没有识别到有效链接，请重新粘贴视频分享内容。", "error");
    return;
  }
  if (state.inspection) return;
  elements.videoUrl.value = url;

  setActionButton(elements.inspectButton, {
    icon: "loader-circle",
    label: "正在解析",
    loading: true,
  });
  try {
    const result = await api("/api/inspect", {
      method: "POST",
      body: JSON.stringify({
        url,
        browser: elements.browserCookies.value,
      }),
    });
    renderInspection(result.inspection);
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    setActionButton(elements.inspectButton, {
      icon: "search",
      label: "解析内容",
      disabled: state.health?.ytdlp?.available === false,
    });
  }
}

function setProgress(prefix, job) {
  const progressElement =
    prefix === "download" ? elements.downloadProgress : elements.cleanProgress;
  const statusElement =
    prefix === "download" ? elements.downloadStatus : elements.cleanStatus;
  const percentElement =
    prefix === "download" ? elements.downloadPercent : elements.cleanPercent;
  const barElement = prefix === "download" ? elements.downloadBar : elements.cleanBar;
  const progress = Math.max(0, Math.min(100, Number(job.progress) || 0));
  progressElement.classList.remove("is-hidden");
  statusElement.textContent = job.message || (prefix === "download" ? "正在下载" : "正在处理");
  percentElement.textContent = `${Math.round(progress)}%`;
  barElement.style.width = `${progress}%`;
}

async function pollJob(jobId, onUpdate) {
  for (;;) {
    await sleep(650);
    const job = await api(`/api/jobs/${jobId}`);
    onUpdate?.(job);
    if (job.status === "completed") return job;
    if (job.status === "failed") throw new Error(job.error || "任务失败");
    if (job.status === "cancelled") {
      const error = new Error("任务已取消");
      error.cancelled = true;
      throw error;
    }
  }
}

function triggerBrowserDownload(item) {
  if (!item?.id) return;
  const gallery = item.kind === "gallery";
  if (gallery && !shouldArchiveGallery(item)) {
    const mediaList = Array.isArray(item.media) ? item.media : [];
    mediaList.forEach((media, index) => {
      setTimeout(() => {
        const anchor = document.createElement("a");
        anchor.href = `/api/download-source?id=${encodeURIComponent(
          item.id
        )}&file=${encodeURIComponent(media.file)}`;
        anchor.download = "";
        anchor.style.display = "none";
        document.body.append(anchor);
        anchor.click();
        anchor.remove();
      }, index * 220);
    });
    return;
  }

  const anchor = document.createElement("a");
  anchor.href = gallery
    ? `/api/download-archive?id=${encodeURIComponent(item.id)}`
    : `/api/download-source?id=${encodeURIComponent(item.id)}`;
  anchor.download = gallery
    ? `${item.title}.zip`
    : `${item.title}${item.watermarkFree ? "-无水印" : "-原片"}.mp4`;
  anchor.style.display = "none";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
}

function needsMultiDownloadConfirmation(item) {
  return (
    item?.kind === "gallery" &&
    (Number(item.mediaCount) || 0) > 1 &&
    !shouldArchiveGallery(item)
  );
}

function openDownloadDialog(item, trigger = null) {
  state.pendingGalleryDownload = item;
  state.downloadDialogReturnFocus = trigger || document.activeElement;
  elements.downloadDialogName.textContent = `“${item.title}”`;
  elements.downloadDialogSuffix.textContent = `，将下载 ${
    item.mediaCount
  } 个独立文件，不会生成压缩包。`;
  elements.downloadDialog.classList.remove("is-hidden");
  document.body.classList.add("modal-open");
  requestAnimationFrame(() => elements.confirmDownloadDialogButton.focus());
}

function closeDownloadDialog({ restoreFocus = true } = {}) {
  elements.downloadDialog.classList.add("is-hidden");
  document.body.classList.remove("modal-open");
  state.pendingGalleryDownload = null;
  if (restoreFocus) state.downloadDialogReturnFocus?.focus?.();
  state.downloadDialogReturnFocus = null;
}

function requestBrowserDownload(item, trigger = null) {
  if (!item?.id) return;
  if (needsMultiDownloadConfirmation(item)) {
    openDownloadDialog(item, trigger);
    return;
  }
  triggerBrowserDownload(item);
  showToast(downloadCompletionMessage(item));
}

function confirmPendingDownload() {
  const item = state.pendingGalleryDownload;
  if (!item) return;
  elements.downloadDialog.classList.add("is-hidden");
  document.body.classList.remove("modal-open");
  state.pendingGalleryDownload = null;
  state.downloadDialogReturnFocus = null;
  triggerBrowserDownload(item);
  showToast(downloadCompletionMessage(item));
}

async function startDownload() {
  if (!state.inspection) {
    showToast("请先解析内容地址。", "error");
    return;
  }
  if (state.downloadJob) return;

  setActionButton(elements.downloadButton, {
    icon: "loader-circle",
    label: "正在下载",
    loading: true,
  });
  state.downloadJob = "starting";
  elements.cancelDownloadButton.disabled = true;
  updateDownloadControls();
  elements.downloadProgress.classList.remove("is-hidden");
  setProgress("download", { progress: 1, message: "准备下载" });

  try {
    const initialJob = await api("/api/download", {
      method: "POST",
      body: JSON.stringify({
        url: state.inspectionUrl,
        inspection: state.inspection,
        browser: elements.browserCookies.value,
        autoRemoveWatermark: autoWatermarkEnabled(),
      }),
    });
    state.downloadJob = initialJob.id;
    elements.cancelDownloadButton.disabled = false;

    const finishedJob = await pollJob(initialJob.id, (job) => {
      state.downloadJob = job.id;
      setProgress("download", job);
    });

    await refreshLibrary();
    const item = state.items.find((entry) => entry.id === finishedJob.downloadId);
    if (item) {
      selectItem(item);
      setTimeout(() => requestBrowserDownload(item), 250);
    }
    setProgress("download", finishedJob);
  } catch (error) {
    if (!error.cancelled) showToast(error.message, "error");
  } finally {
    state.downloadJob = null;
    elements.cancelDownloadButton.disabled = false;
    const gallery = isGalleryInspection(state.inspection);
    setActionButton(elements.downloadButton, {
      icon: "download",
      label: gallery
        ? galleryDownloadLabel(state.inspection?.mediaCount)
        : autoWatermarkEnabled()
          ? "下载无水印视频"
          : "下载视频",
    });
    updateDownloadControls();
    setTimeout(() => {
      if (!state.downloadJob) elements.downloadProgress.classList.add("is-hidden");
    }, 1400);
  }
}

async function startWechatDownload() {
  if (state.downloadJob) return;
  if (state.health?.wechat?.available === false) {
    showToast("微信视频号下载组件不可用，请重新启动一键效。", "error");
    return;
  }

  setActionButton(elements.wechatDownloadButton, {
    icon: "loader-circle",
    label: "正在读取视频号",
    loading: true,
  });
  state.downloadJob = "starting";
  elements.cancelDownloadButton.disabled = true;
  updateDownloadControls();
  elements.downloadProgress.classList.remove("is-hidden");
  setProgress("download", { progress: 3, message: "正在读取当前视频号视频" });

  try {
    const initialJob = await api("/api/wechat/download", {
      method: "POST",
      body: JSON.stringify({ title: elements.wechatTitleHint.value.trim() }),
    });
    state.downloadJob = initialJob.id;
    elements.cancelDownloadButton.disabled = false;

    const finishedJob = await pollJob(initialJob.id, (job) => {
      state.downloadJob = job.id;
      setProgress("download", job);
    });

    await refreshLibrary();
    const item = state.items.find((entry) => entry.id === finishedJob.downloadId);
    if (!item) throw new Error("下载完成，但没有找到视频记录");
    selectItem(item);
    setTimeout(() => requestBrowserDownload(item), 250);
    setProgress("download", finishedJob);
  } catch (error) {
    if (!error.cancelled) showToast(error.message, "error");
  } finally {
    state.downloadJob = null;
    elements.cancelDownloadButton.disabled = false;
    setActionButton(elements.wechatDownloadButton, {
      icon: "download",
      label: "下载当前视频号视频",
    });
    updateDownloadControls();
    setTimeout(() => {
      if (!state.downloadJob) elements.downloadProgress.classList.add("is-hidden");
    }, 1400);
  }
}

async function cancelDownload() {
  if (!state.downloadJob) return;
  elements.cancelDownloadButton.disabled = true;
  try {
    await api(`/api/jobs/${state.downloadJob}/cancel`, { method: "POST" });
    elements.downloadStatus.textContent = "正在取消";
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    elements.cancelDownloadButton.disabled = false;
  }
}

function createLibraryItem(item) {
  const row = document.createElement("div");
  row.className = `library-item${state.current?.id === item.id ? " active" : ""}`;
  row.dataset.id = item.id;

  const openButton = document.createElement("button");
  openButton.type = "button";
  openButton.className = "library-open";
  openButton.title = "打开视频";
  openButton.addEventListener("click", () => selectItem(item));

  const thumb = document.createElement("span");
  thumb.className = "library-thumb";
  thumb.innerHTML = `<i data-lucide="film"></i>`;
  if (item.thumbnail) {
    const image = document.createElement("img");
    image.alt = "";
    image.referrerPolicy = "no-referrer";
    image.src = item.thumbnail;
    image.addEventListener("error", () => {
      thumb.innerHTML = `<i data-lucide="film"></i>`;
      refreshIcons(thumb);
    });
    thumb.replaceChildren(image);
  }

  const copy = document.createElement("span");
  copy.className = "library-copy";
  const title = document.createElement("b");
  title.textContent = item.title;
  const meta = document.createElement("span");
  meta.textContent = `${formatDate(item.createdAt)} · ${
    item.kind === "gallery" ? itemGalleryLabel(item) : formatDuration(item.duration)
  }`;
  copy.append(title, meta);

  const status = document.createElement("span");
  status.className = "library-state";
  status.innerHTML = item.outputs?.length
    ? `<i data-lucide="badge-check"></i>`
    : `<i data-lucide="chevron-right"></i>`;

  const deleteButton = document.createElement("button");
  deleteButton.type = "button";
  deleteButton.className = "library-delete";
  deleteButton.title = "清理这个视频";
  deleteButton.setAttribute("aria-label", `清理 ${item.title}`);
  deleteButton.innerHTML = `<i data-lucide="trash-2"></i>`;
  deleteButton.addEventListener("click", () => openDeleteDialog(item, deleteButton));

  openButton.append(thumb, copy, status);
  row.append(openButton, deleteButton);
  return row;
}

function renderLibrary() {
  elements.libraryList.replaceChildren(...state.items.map(createLibraryItem));
  elements.libraryEmpty.classList.toggle("is-hidden", state.items.length > 0);
  elements.clearLibraryButton.disabled = state.items.length === 0;
  refreshIcons(elements.libraryList);
}

function openDeleteDialog(item = null, trigger = null) {
  if (!item && state.items.length === 0) return;
  state.deleteTarget = item;
  state.deleteReturnFocus = trigger || document.activeElement;
  state.deleting = false;
  elements.cancelDeleteButton.disabled = false;
  elements.deleteDialogTitle.textContent = item ? "删除这个视频？" : "清理全部最近文件？";
  elements.deleteDialogName.textContent = item
    ? `“${item.title}”`
    : `共 ${state.items.length} 个最近文件`;
  elements.deleteDialogSuffix.textContent = item
    ? "的原视频和全部去水印结果都会从本机永久删除。"
    : "，所有原视频和去水印结果都会从本机永久删除。";
  elements.deleteDialog.classList.remove("is-hidden");
  document.body.classList.add("modal-open");
  requestAnimationFrame(() => elements.cancelDeleteButton.focus());
}

function closeDeleteDialog() {
  if (state.deleting) return;
  elements.deleteDialog.classList.add("is-hidden");
  document.body.classList.remove("modal-open");
  state.deleteTarget = null;
  elements.cancelDeleteButton.disabled = false;
  setActionButton(elements.confirmDeleteButton, {
    icon: "trash-2",
    label: "确认删除",
  });
  state.deleteReturnFocus?.focus?.();
  state.deleteReturnFocus = null;
}

function clearCurrentVideo() {
  elements.video.pause();
  elements.video.removeAttribute("src");
  elements.video.load();
  state.current = null;
  state.selection = null;
  state.viewingResult = false;
  state.mediaDimensions = null;
  elements.videoFrame.classList.add("is-hidden");
  elements.galleryFrame.classList.add("is-hidden");
  elements.galleryGrid.replaceChildren();
  elements.playerEmpty.classList.remove("is-hidden");
  elements.transport.classList.remove("is-hidden");
  elements.selectionBox.classList.add("is-hidden");
  elements.resultBadge.classList.add("is-hidden");
  elements.browserDownloadButton.classList.add("is-hidden");
  elements.stageResolution.classList.add("is-hidden");
  elements.stageTitle.textContent = "尚未选择视频";
  elements.currentTime.textContent = "00:00";
  elements.totalTime.textContent = "00:00";
  elements.seekRange.value = "0";
  elements.seekRange.style.setProperty("--seek", "0%");
  elements.resultSection.classList.add("is-hidden");
  elements.cleanProgress.classList.add("is-hidden");
  elements.inspectorDisabledText.textContent = "尚未选择视频";
  updateMediaActions(false);
  renderSelection();
  renderResult();
  updateInspector();
}

async function confirmDeleteLibrary() {
  const target = state.deleteTarget;
  const deletingAll = target === null;
  if (!deletingAll && !target) return;

  if (deletingAll || state.current?.id === target.id) {
    elements.video.pause();
  }
  elements.cancelDeleteButton.disabled = true;
  state.deleting = true;
  setActionButton(elements.confirmDeleteButton, {
    icon: "loader-circle",
    label: "正在清理",
    loading: true,
    disabled: true,
  });

  try {
    await api(deletingAll ? "/api/library" : `/api/library/${target.id}`, {
      method: "DELETE",
    });

    if (deletingAll || state.current?.id === target.id) {
      clearCurrentVideo();
    }
    state.items = deletingAll
      ? []
      : state.items.filter((item) => item.id !== target.id);
    renderLibrary();
    state.deleting = false;
    closeDeleteDialog();
    showToast(deletingAll ? "最近文件已全部清理。" : "视频及其处理结果已清理。");
    await refreshLibrary();
  } catch (error) {
    state.deleting = false;
    elements.cancelDeleteButton.disabled = false;
    setActionButton(elements.confirmDeleteButton, {
      icon: "trash-2",
      label: "确认删除",
    });
    showToast(error.message, "error");
  }
}

async function refreshLibrary() {
  elements.refreshLibraryButton.disabled = true;
  try {
    const result = await api("/api/library");
    state.items = result.items || [];
    if (state.current) {
      const refreshedCurrent = state.items.find((item) => item.id === state.current.id);
      if (refreshedCurrent) {
        state.current = refreshedCurrent;
      } else {
        clearCurrentVideo();
      }
    }
    renderLibrary();
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    elements.refreshLibraryButton.disabled = false;
  }
}

function currentSourceDimensions() {
  const width =
    Number(state.mediaDimensions?.width) || elements.video.videoWidth || Number(state.current?.width) || 0;
  const height =
    Number(state.mediaDimensions?.height) || elements.video.videoHeight || Number(state.current?.height) || 0;
  return {
    width: width > 0 ? width : 16,
    height: height > 0 ? height : 9,
  };
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function selectionMinimum() {
  const { width, height } = currentSourceDimensions();
  return Math.max(3, Math.round(Math.min(width, height) * 0.004));
}

function normalizeSelection(selection) {
  const dimensions = currentSourceDimensions();
  const minSize = selectionMinimum();
  const width = clamp(Math.round(selection.width || 0), minSize, dimensions.width);
  const height = clamp(Math.round(selection.height || 0), minSize, dimensions.height);
  return {
    x: clamp(Math.round(selection.x || 0), 0, Math.max(0, dimensions.width - width)),
    y: clamp(Math.round(selection.y || 0), 0, Math.max(0, dimensions.height - height)),
    width,
    height,
  };
}

function renderSelection() {
  if (!state.selection) {
    elements.selectionBox.classList.add("is-hidden");
    elements.selectionStatusText.textContent = "尚未框选";
    [elements.areaX, elements.areaY, elements.areaWidth, elements.areaHeight].forEach(
      (input) => {
        input.value = "0";
      }
    );
    updateInspector();
    return;
  }

  if (state.viewingResult) {
    elements.selectionBox.classList.add("is-hidden");
    elements.selectionStatusText.textContent = `${state.selection.width} × ${state.selection.height} px`;
    elements.areaX.value = state.selection.x;
    elements.areaY.value = state.selection.y;
    elements.areaWidth.value = state.selection.width;
    elements.areaHeight.value = state.selection.height;
    updateInspector();
    return;
  }

  const dimensions = currentSourceDimensions();
  const rect = elements.selectionLayer.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  const left = (state.selection.x / dimensions.width) * rect.width;
  const top = (state.selection.y / dimensions.height) * rect.height;
  const width = (state.selection.width / dimensions.width) * rect.width;
  const height = (state.selection.height / dimensions.height) * rect.height;

  elements.selectionBox.classList.remove("is-hidden");
  elements.selectionBox.style.left = `${left}px`;
  elements.selectionBox.style.top = `${top}px`;
  elements.selectionBox.style.width = `${Math.max(4, width)}px`;
  elements.selectionBox.style.height = `${Math.max(4, height)}px`;

  const label = elements.selectionBox.querySelector(".selection-label");
  label.style.top = top < 24 ? "3px" : "-21px";
  label.style.left = top < 24 ? "3px" : "-1px";

  elements.areaX.value = state.selection.x;
  elements.areaY.value = state.selection.y;
  elements.areaWidth.value = state.selection.width;
  elements.areaHeight.value = state.selection.height;
  elements.selectionStatusText.textContent = `${state.selection.width} × ${state.selection.height} px`;
  updateInspector();
}

function sourcePointFromEvent(event) {
  const dimensions = currentSourceDimensions();
  const rect = elements.selectionLayer.getBoundingClientRect();
  return {
    x: clamp(((event.clientX - rect.left) / rect.width) * dimensions.width, 0, dimensions.width),
    y: clamp(((event.clientY - rect.top) / rect.height) * dimensions.height, 0, dimensions.height),
  };
}

function selectionFromPoints(start, end) {
  const dimensions = currentSourceDimensions();
  const left = clamp(Math.min(start.x, end.x), 0, dimensions.width);
  const right = clamp(Math.max(start.x, end.x), 0, dimensions.width);
  const top = clamp(Math.min(start.y, end.y), 0, dimensions.height);
  const bottom = clamp(Math.max(start.y, end.y), 0, dimensions.height);
  return {
    x: Math.round(left),
    y: Math.round(top),
    width: Math.max(1, Math.round(right - left)),
    height: Math.max(1, Math.round(bottom - top)),
  };
}

function beginSelectionDrag(event) {
  if (!state.current || state.viewingResult || event.button !== 0) return;
  event.preventDefault();

  const point = sourcePointFromEvent(event);
  const handle = event.target.closest("[data-handle]")?.dataset.handle;
  const boxHit = event.target.closest("#selectionBox");

  if (handle && state.selection) {
    state.drag = {
      mode: "resize",
      handle,
      start: point,
      initial: { ...state.selection },
    };
  } else if (boxHit && state.selection) {
    state.drag = {
      mode: "move",
      start: point,
      initial: { ...state.selection },
    };
  } else {
    state.selection = null;
    renderSelection();
    state.drag = {
      mode: "create",
      start: point,
      initial: null,
    };
  }

  elements.selectionLayer.setPointerCapture(event.pointerId);
}

function updateSelectionDrag(event) {
  if (!state.drag) return;
  const point = sourcePointFromEvent(event);
  const { mode, start, initial, handle } = state.drag;

  if (mode === "create") {
    state.selection = selectionFromPoints(start, point);
  } else if (mode === "move") {
    const dimensions = currentSourceDimensions();
    state.selection = {
      ...initial,
      x: Math.round(clamp(initial.x + point.x - start.x, 0, dimensions.width - initial.width)),
      y: Math.round(clamp(initial.y + point.y - start.y, 0, dimensions.height - initial.height)),
    };
  } else if (mode === "resize") {
    const dimensions = currentSourceDimensions();
    const minSize = selectionMinimum();
    const dx = point.x - start.x;
    const dy = point.y - start.y;
    let left = initial.x;
    let right = initial.x + initial.width;
    let top = initial.y;
    let bottom = initial.y + initial.height;

    if (handle.includes("w")) left = clamp(initial.x + dx, 0, right - minSize);
    if (handle.includes("e")) right = clamp(initial.x + initial.width + dx, left + minSize, dimensions.width);
    if (handle.includes("n")) top = clamp(initial.y + dy, 0, bottom - minSize);
    if (handle.includes("s")) bottom = clamp(initial.y + initial.height + dy, top + minSize, dimensions.height);

    state.selection = {
      x: Math.round(left),
      y: Math.round(top),
      width: Math.max(1, Math.round(right - left)),
      height: Math.max(1, Math.round(bottom - top)),
    };
  }

  renderSelection();
}

function endSelectionDrag(event) {
  if (!state.drag) return;
  if (state.selection && (state.selection.width < 5 || state.selection.height < 5)) {
    state.selection = null;
  } else if (state.selection) {
    state.selection = normalizeSelection(state.selection);
  }
  state.drag = null;
  if (elements.selectionLayer.hasPointerCapture(event.pointerId)) {
    elements.selectionLayer.releasePointerCapture(event.pointerId);
  }
  renderSelection();
}

function applyPreset(position) {
  if (!state.current || state.viewingResult) return;
  const { width, height } = currentSourceDimensions();
  const landscape = width >= height;
  const boxWidth = Math.max(18, Math.round(width * (landscape ? 0.25 : 0.34)));
  const boxHeight = Math.max(10, Math.round(height * (landscape ? 0.11 : 0.08)));
  const marginX = Math.max(4, Math.round(width * 0.025));
  const marginY = Math.max(4, Math.round(height * 0.025));

  state.selection = normalizeSelection({
    x: position.endsWith("right") ? width - boxWidth - marginX : marginX,
    y: position.startsWith("bottom") ? height - boxHeight - marginY : marginY,
    width: boxWidth,
    height: boxHeight,
  });
  renderSelection();
}

function updateSelectionFromInputs() {
  if (!state.current || state.viewingResult) return;
  const values = [
    elements.areaX.value,
    elements.areaY.value,
    elements.areaWidth.value,
    elements.areaHeight.value,
  ].map(Number);
  if (values.some((value) => !Number.isFinite(value))) return;
  if (values[2] <= 0 || values[3] <= 0) {
    state.selection = null;
  } else {
    state.selection = normalizeSelection({
      x: values[0],
      y: values[1],
      width: values[2],
      height: values[3],
    });
  }
  renderSelection();
}

function updateInspector() {
  const hasCurrent = Boolean(state.current);
  const gallery = state.current?.kind === "gallery";
  const canInspect = hasCurrent && !gallery;
  elements.inspectorDisabled.classList.toggle("is-hidden", canInspect);
  elements.inspectorContent.classList.toggle("is-hidden", !canInspect);
  elements.inspectorDisabledText.textContent = gallery
    ? "多图作品无需框选水印"
    : "尚未选择视频";
  const canProcess =
    canInspect &&
    Boolean(state.selection) &&
    !state.viewingResult &&
    !state.cleanJob &&
    state.health?.ffmpeg?.available !== false;
  elements.cleanButton.disabled = !canProcess;
  elements.clearSelectionButton.disabled = !state.selection || state.viewingResult;
  [elements.areaX, elements.areaY, elements.areaWidth, elements.areaHeight].forEach(
    (input) => {
      input.disabled = !canInspect || state.viewingResult;
    }
  );
  $$(".preset-grid button").forEach((button) => {
    button.disabled = !canInspect || state.viewingResult;
  });
  $$('input[name="method"]').forEach((input) => {
    input.disabled = !canInspect || Boolean(state.cleanJob);
  });
}

function fitVideoFrame() {
  if (!state.current || state.current.kind === "gallery") return;
  const { width: sourceWidth, height: sourceHeight } = currentSourceDimensions();
  const ratio = sourceWidth / Math.max(1, sourceHeight);
  const style = getComputedStyle(elements.playerArea);
  const paddingX =
    (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
  const paddingY =
    (Number.parseFloat(style.paddingTop) || 0) + (Number.parseFloat(style.paddingBottom) || 0);
  const availableWidth = Math.max(80, elements.playerArea.clientWidth - paddingX);
  const availableHeight = Math.max(80, elements.playerArea.clientHeight - paddingY);
  let width = availableWidth;
  let height = width / ratio;

  if (height > availableHeight) {
    height = availableHeight;
    width = height * ratio;
  }

  elements.videoFrame.style.width = `${Math.max(1, Math.floor(width))}px`;
  elements.videoFrame.style.height = `${Math.max(1, Math.floor(height))}px`;
  requestAnimationFrame(renderSelection);
}

function updateTransport() {
  const duration = Number(elements.video.duration) || 0;
  const current = Number(elements.video.currentTime) || 0;
  elements.currentTime.textContent = formatDuration(current);
  elements.totalTime.textContent = formatDuration(duration);
  const seek = duration > 0 ? (current / duration) * 1000 : 0;
  elements.seekRange.value = String(Math.round(seek));
  elements.seekRange.style.setProperty("--seek", `${(seek / 10).toFixed(2)}%`);
}

function setPlayIcon() {
  setButtonIcon(elements.playButton, elements.video.paused ? "play" : "pause");
  elements.playButton.title = elements.video.paused ? "播放" : "暂停";
}

function setMuteIcon() {
  setButtonIcon(elements.muteButton, elements.video.muted ? "volume-x" : "volume-2");
  elements.muteButton.title = elements.video.muted ? "取消静音" : "静音";
}

function updateMediaActions(hasVideo) {
  elements.playButton.disabled = !hasVideo;
  elements.seekRange.disabled = !hasVideo;
  elements.muteButton.disabled = !hasVideo;
  elements.fullscreenButton.disabled = !hasVideo;
}

function renderResult() {
  const output = state.current?.outputs?.at(-1);
  if (!output) {
    elements.resultSection.classList.add("is-hidden");
    return;
  }

  elements.resultSection.classList.remove("is-hidden");
  const method = output.method === "blur" ? "模糊遮盖" : "智能修复";
  elements.resultMeta.textContent = `${resolutionLabel(output.width, output.height)} · ${method}`;
  elements.downloadResultButton.href = `/api/download-result?id=${encodeURIComponent(
    state.current.id
  )}&file=${encodeURIComponent(output.file)}&title=${encodeURIComponent(
    state.current.title
  )}`;
  elements.downloadResultButton.setAttribute(
    "download",
    `${state.current.title}-去水印.mp4`
  );
  setResultPreviewButton();
}

function setResultPreviewButton() {
  setActionButton(elements.previewResultButton, {
    icon: state.viewingResult ? "undo-2" : "eye",
    label: state.viewingResult ? "查看原片" : "预览结果",
  });
}

function updateStageVideo(item, output = null) {
  const source = output?.url || item.url;
  elements.galleryFrame.classList.add("is-hidden");
  elements.galleryGrid.replaceChildren();
  elements.transport.classList.remove("is-hidden");
  state.mediaDimensions = {
    width: Number(output?.width || item.width) || 0,
    height: Number(output?.height || item.height) || 0,
  };
  elements.video.pause();
  elements.video.src = source;
  elements.video.load();
  elements.videoFrame.classList.remove("is-hidden");
  elements.playerEmpty.classList.add("is-hidden");
  const showWatermarkBadge = Boolean(output || item.watermarkFree);
  elements.resultBadge.classList.toggle("is-hidden", !showWatermarkBadge);
  elements.resultBadge.querySelector("span").textContent = output ? "已处理" : "无水印";
  elements.browserDownloadButton.classList.remove("is-hidden");
  elements.browserDownloadButton.title = "浏览器下载";
  elements.browserDownloadButton.setAttribute("aria-label", "浏览器下载当前视频");
  elements.selectionLayer.classList.toggle("disabled", Boolean(output));
  elements.selectionBox.classList.toggle("is-hidden", Boolean(output));
  elements.stageResolution.classList.remove("is-hidden");
  elements.stageTitle.textContent = output ? `${item.title} · 处理结果` : item.title;
  elements.stageResolution.textContent = resolutionLabel(
    output?.width || item.width,
    output?.height || item.height
  );
  updateMediaActions(true);
}

function updateStageGallery(item) {
  elements.video.pause();
  elements.video.removeAttribute("src");
  elements.video.load();
  elements.videoFrame.classList.add("is-hidden");
  elements.playerEmpty.classList.add("is-hidden");
  elements.transport.classList.add("is-hidden");
  elements.galleryFrame.classList.remove("is-hidden");
  elements.selectionBox.classList.add("is-hidden");
  elements.resultBadge.classList.toggle("is-hidden", !item.watermarkFree);
  elements.resultBadge.querySelector("span").textContent = "无水印";
  elements.browserDownloadButton.classList.remove("is-hidden");
  const archive = shouldArchiveGallery(item);
  const downloadTitle = archive
    ? `打包下载全部 ${item.mediaCount} 项`
    : `逐个下载全部 ${item.mediaCount} 项`;
  elements.browserDownloadButton.title = downloadTitle;
  elements.browserDownloadButton.setAttribute(
    "aria-label",
    downloadTitle
  );
  elements.stageResolution.classList.remove("is-hidden");
  elements.stageTitle.textContent = item.title;
  elements.stageResolution.textContent = itemGalleryLabel(item);
  state.mediaDimensions = null;
  updateMediaActions(false);

  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  const tiles = (item.media || []).map((media, index) => {
    const tile = document.createElement("div");
    tile.className = "gallery-item";

    let preview;
    if (media.type === "video") {
      preview = document.createElement("video");
      preview.muted = true;
      preview.loop = true;
      preview.playsInline = true;
      preview.preload = "metadata";
      preview.src = media.url;
      if (!reduceMotion) preview.autoplay = true;
      preview.addEventListener("click", () => {
        if (preview.paused) preview.play().catch(() => {});
        else preview.pause();
      });
      preview.title = preview.paused ? "播放动图" : "暂停动图";
    } else {
      preview = document.createElement("img");
      preview.src = media.url;
      preview.alt = `图片 ${index + 1}`;
      preview.loading = "lazy";
    }

    const kind = document.createElement("span");
    kind.className = "gallery-item-kind";
    const typeLabel = media.type === "image" ? "图片" : media.animated ? "动图" : "视频";
    kind.textContent = `${typeLabel} ${String(index + 1).padStart(2, "0")}`;

    const downloadLink = document.createElement("a");
    downloadLink.className = "gallery-item-download";
    downloadLink.href = `/api/download-source?id=${encodeURIComponent(item.id)}&file=${encodeURIComponent(
      media.file
    )}`;
    downloadLink.download = "";
    downloadLink.title = `下载${typeLabel} ${String(index + 1).padStart(2, "0")}`;
    downloadLink.setAttribute(
      "aria-label",
      `下载${typeLabel} ${String(index + 1).padStart(2, "0")}`
    );
    downloadLink.innerHTML = `<i data-lucide="download"></i>`;

    tile.append(preview, kind, downloadLink);
    return tile;
  });
  elements.galleryGrid.replaceChildren(...tiles);
  refreshIcons(elements.galleryGrid);
}

function selectItem(item) {
  state.current = item;
  state.selection = null;
  state.viewingResult = false;
  elements.drag = null;
  renderLibrary();
  if (item.kind === "gallery") updateStageGallery(item);
  else updateStageVideo(item);
  renderResult();
  renderSelection();
  updateInspector();
  fitVideoFrame();
}

function toggleResultPreview() {
  const output = state.current?.outputs?.at(-1);
  if (!state.current || state.current.kind === "gallery" || !output) return;

  state.viewingResult = !state.viewingResult;
  updateStageVideo(state.current, state.viewingResult ? output : null);
  setResultPreviewButton();
  updateInspector();
  if (!state.viewingResult) requestAnimationFrame(renderSelection);
}

async function startClean() {
  if (!state.current || !state.selection) {
    showToast("请先在画面上框选水印区域。", "error");
    return;
  }
  if (state.health?.ffmpeg?.available === false) {
    showToast("FFmpeg 不可用，无法处理视频。", "error");
    return;
  }

  const method = $('input[name="method"]:checked')?.value || "delogo";
  elements.cleanProgress.classList.remove("is-hidden");
  setProgress("clean", { progress: 0, message: "正在准备处理" });
  state.cleanJob = "starting";
  updateInspector();
  setActionButton(elements.cleanButton, {
    icon: "loader-circle",
    label: "正在处理",
    loading: true,
    disabled: true,
  });

  try {
    const initialJob = await api("/api/clean", {
      method: "POST",
      body: JSON.stringify({
        downloadId: state.current.id,
        method,
        areas: [state.selection],
      }),
    });
    state.cleanJob = initialJob.id;
    const finishedJob = await pollJob(initialJob.id, (job) => {
      state.cleanJob = job.id;
      setProgress("clean", job);
    });

    state.current.outputs = [...(state.current.outputs || []), finishedJob.output];
    state.cleanJob = null;
    setProgress("clean", finishedJob);
    renderResult();
    state.viewingResult = true;
    updateStageVideo(state.current, finishedJob.output);
    setResultPreviewButton();
    showToast("水印区域已处理并保存。");
  } catch (error) {
    if (!error.cancelled) showToast(error.message, "error");
  } finally {
    state.cleanJob = null;
    setActionButton(elements.cleanButton, {
      icon: "sparkles",
      label: "去除水印",
    });
    updateInspector();
    setTimeout(() => {
      if (!state.cleanJob) elements.cleanProgress.classList.add("is-hidden");
    }, 1600);
    refreshLibrary();
  }
}

async function cancelClean() {
  if (!state.cleanJob || state.cleanJob === "starting") return;
  elements.cancelCleanButton.disabled = true;
  try {
    await api(`/api/jobs/${state.cleanJob}/cancel`, { method: "POST" });
    elements.cleanStatus.textContent = "正在取消";
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    elements.cancelCleanButton.disabled = false;
  }
}

async function openResultFolder() {
  const output = state.current?.outputs?.at(-1);
  if (!state.current || !output) return;
  try {
    await api("/api/open-folder", {
      method: "POST",
      body: JSON.stringify({
        downloadId: state.current.id,
        kind: "output",
        file: output.file,
      }),
    });
  } catch (error) {
    showToast(error.message, "error");
  }
}

function bindEvents() {
  elements.sourceForm.addEventListener("submit", inspectSource);
  elements.videoUrl.addEventListener("input", () => {
    if (state.inspection && elements.videoUrl.value.trim() !== state.inspectionUrl) {
      state.inspection = null;
      state.inspectionUrl = "";
      elements.inspectResult.classList.add("is-hidden");
      elements.autoWatermarkOption.classList.add("is-hidden");
    }
  });
  elements.videoUrl.addEventListener("paste", () => {
    setTimeout(() => {
      const url = extractUrlFromText(elements.videoUrl.value);
      if (url) elements.videoUrl.value = url;
    }, 0);
  });
  elements.downloadButton.addEventListener("click", startDownload);
  elements.wechatTitleHint.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || elements.wechatDownloadButton.disabled) return;
    event.preventDefault();
    startWechatDownload();
  });
  elements.wechatDownloadButton.addEventListener("click", startWechatDownload);
  elements.browserDownloadButton.addEventListener("click", () =>
    requestBrowserDownload(state.current, elements.browserDownloadButton)
  );
  elements.autoRemoveWatermark.addEventListener("change", updateDownloadButtonLabel);
  elements.cancelDownloadButton.addEventListener("click", cancelDownload);
  elements.refreshLibraryButton.addEventListener("click", refreshLibrary);
  elements.clearLibraryButton.addEventListener("click", () =>
    openDeleteDialog(null, elements.clearLibraryButton)
  );
  elements.cancelDeleteButton.addEventListener("click", closeDeleteDialog);
  elements.confirmDeleteButton.addEventListener("click", confirmDeleteLibrary);
  elements.deleteDialog.addEventListener("click", (event) => {
    if (event.target === elements.deleteDialog) closeDeleteDialog();
  });
  elements.cancelDownloadDialogButton.addEventListener("click", () =>
    closeDownloadDialog()
  );
  elements.confirmDownloadDialogButton.addEventListener("click", confirmPendingDownload);
  elements.downloadDialog.addEventListener("click", (event) => {
    if (event.target === elements.downloadDialog) closeDownloadDialog();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!elements.downloadDialog.classList.contains("is-hidden")) {
      closeDownloadDialog();
    } else if (!elements.deleteDialog.classList.contains("is-hidden")) {
      closeDeleteDialog();
    }
  });

  elements.video.addEventListener("loadedmetadata", () => {
    state.mediaDimensions = {
      width: elements.video.videoWidth,
      height: elements.video.videoHeight,
    };
    updateTransport();
    fitVideoFrame();
    elements.stageResolution.textContent = resolutionLabel(
      elements.video.videoWidth,
      elements.video.videoHeight
    );
  });
  elements.video.addEventListener("play", setPlayIcon);
  elements.video.addEventListener("pause", setPlayIcon);
  elements.video.addEventListener("ended", setPlayIcon);
  elements.video.addEventListener("timeupdate", updateTransport);
  elements.video.addEventListener("durationchange", updateTransport);
  elements.video.addEventListener("volumechange", setMuteIcon);
  elements.video.addEventListener("error", () => {
    if (state.current?.kind !== "gallery") {
      showToast("当前视频无法在浏览器中预览，但仍可下载或处理。", "error");
    }
  });

  elements.playButton.addEventListener("click", () => {
    if (elements.video.paused) {
      elements.video.play().catch((error) => showToast(error.message, "error"));
    } else {
      elements.video.pause();
    }
  });
  elements.seekRange.addEventListener("input", () => {
    const duration = Number(elements.video.duration) || 0;
    if (duration > 0) {
      elements.video.currentTime = (Number(elements.seekRange.value) / 1000) * duration;
      updateTransport();
    }
  });
  elements.muteButton.addEventListener("click", () => {
    elements.video.muted = !elements.video.muted;
  });
  elements.fullscreenButton.addEventListener("click", async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await elements.playerArea.requestFullscreen();
      }
    } catch (error) {
      showToast(error.message, "error");
    }
  });
  document.addEventListener("fullscreenchange", () => {
    setButtonIcon(elements.fullscreenButton, document.fullscreenElement ? "minimize" : "maximize");
    fitVideoFrame();
  });

  elements.selectionLayer.addEventListener("pointerdown", beginSelectionDrag);
  elements.selectionLayer.addEventListener("pointermove", updateSelectionDrag);
  elements.selectionLayer.addEventListener("pointerup", endSelectionDrag);
  elements.selectionLayer.addEventListener("pointercancel", endSelectionDrag);
  elements.clearSelectionButton.addEventListener("click", () => {
    state.selection = null;
    renderSelection();
  });
  $$(".preset-grid button").forEach((button) => {
    button.addEventListener("click", () => applyPreset(button.dataset.preset));
  });
  [elements.areaX, elements.areaY, elements.areaWidth, elements.areaHeight].forEach((input) => {
    input.addEventListener("change", updateSelectionFromInputs);
  });

  elements.cleanButton.addEventListener("click", startClean);
  elements.cancelCleanButton.addEventListener("click", cancelClean);
  elements.previewResultButton.addEventListener("click", toggleResultPreview);
  elements.openFolderButton.addEventListener("click", openResultFolder);

  const resizeObserver = new ResizeObserver(() => fitVideoFrame());
  resizeObserver.observe(elements.playerArea);
}

async function init() {
  refreshIcons();
  bindEvents();
  setPlayIcon();
  setMuteIcon();
  updateMediaActions(false);
  updateInspector();
  elements.stageResolution.classList.add("is-hidden");
  await Promise.all([loadHealth(), refreshLibrary()]);
  refreshIcons();
}

init();
