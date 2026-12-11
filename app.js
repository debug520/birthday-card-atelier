(() => {
  "use strict";

  const stage = document.querySelector("#stage");
  if (!stage) return;

  const cardScenes = ["fireworks", "years", "keeper"];
  const cardLabels = {
    fireworks: "礼花卡",
    years: "岁岁年年",
    keeper: "生日祝福",
  };
  const collectAt = { fireworks: 7, years: 4.77 };
  const panels = new Map(
    Array.from(stage.querySelectorAll("[data-scene-panel]"), (panel) => [
      panel.dataset.scenePanel,
      panel,
    ]),
  );
  const cardButtons = new Map(
    Array.from(stage.querySelectorAll("button[data-card]"), (button) => [
      button.dataset.card,
      button,
    ]),
  );
  const openedCards = new Set();
  const openPack = document.querySelector("#open-pack");
  const closePack = document.querySelector("#close-pack");
  const boardTitle = document.querySelector("#board-title");
  const openCake = stage.querySelector("[data-open-cake]");
  const wishButton = document.querySelector("[data-blow]");
  const wishStatus = document.querySelector("#wish-status");
  const soundToggle = document.querySelector("#sound-toggle");
  const music = document.querySelector("#background-music");
  const fullscreenToggle = document.querySelector("#fullscreen-toggle");
  const announcement = document.querySelector("#stage-announcement");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const progressSteps = Array.from(document.querySelectorAll("[data-progress]"));
  let stageVideo = document.querySelector("#stage-video");
  let standbyVideo = null;
  if (stageVideo) {
    standbyVideo = stageVideo.cloneNode(false);
    standbyVideo.removeAttribute("id");
    standbyVideo.removeAttribute("src");
    standbyVideo.hidden = true;
    stageVideo.after(standbyVideo);
  }
  const retryButton = document.querySelector("#media-retry");
  const mediaHelp = document.querySelector("#media-help");
  const mediaErrorText = document.querySelector("#media-error-text");
  const stillButton = document.querySelector("#media-still");
  let stagePoster = document.querySelector("#stage-poster");
  const mediaUrl = (file) => "./assets/" + file + "?v=14";
  const firstWishStatus = wishStatus?.textContent ?? "";
  const hideWishStatusInitially = wishStatus?.hidden ?? true;
  const canvas = document.querySelector("#effects-canvas");
  let fx;

  function effects() {
    if (!fx && canvas) fx = window.BirthdayFX?.create?.(canvas);
    return fx;
  }

  const root = document.documentElement;
  const requestNative = root.requestFullscreen?.bind(root);
  const nativeFullscreenAvailable = () => Boolean(requestNative && document.fullscreenEnabled !== false);
  let autoFullscreenAttempted = false;
  let scene = "pack";
  let soundEnabled = false;
  let autoStartSound = true;
  let musicPlay;
  let opening = false;
  let activeMedia = null;
  let posterRequest = 0;
  let displayedVideo = null;
  const posterCache = new Map();
  const cakeClips = new Map();

  function announce(text) {
    if (announcement) announcement.textContent = text;
  }

  function moveFocus(target) {
    if (!target) return;
    if (target.tabIndex < 0 && !target.hasAttribute("tabindex")) {
      target.setAttribute("tabindex", "-1");
    }
    target.focus({ preventScroll: true });
  }

  function sceneHeading(name) {
    if (name === "board" && boardTitle) return boardTitle;
    return panels.get(name)?.querySelector("[data-scene-focus], h1, h2");
  }

  function updateProgress() {
    const section = cardScenes.includes(scene) ? "board" : scene;
    for (const step of progressSteps) {
      if (step.dataset.progress === section) {
        step.setAttribute("aria-current", "step");
      } else {
        step.removeAttribute("aria-current");
      }
    }
  }

  function nextCard() {
    return cardScenes.find((name) => !openedCards.has(name));
  }

  function updateCollection() {
    const next = nextCard();
    for (const name of cardScenes) {
      const button = cardButtons.get(name);
      if (!button) continue;
      const opened = openedCards.has(name);
      if (opened) {
        button.dataset.opened = "true";
      } else {
        delete button.dataset.opened;
      }
      if (opened || name === next) {
        button.removeAttribute("aria-disabled");
      } else {
        button.setAttribute("aria-disabled", "true");
      }
    }
  }

  function hideVideo(video) {
    if (!video) return;
    if (!video.paused) video.pause();
    video.classList.remove("is-playing");
    video.hidden = true;
  }

  function stopMedia(keepPicture = false) {
    activeMedia?.dispose();
    activeMedia = null;
    if (mediaHelp) mediaHelp.hidden = true;
    for (const video of [stageVideo, standbyVideo]) {
      if (keepPicture && displayedVideo && video === displayedVideo) {
        if (!video.paused) video.pause();
      } else hideVideo(video);
    }
    if (!keepPicture) {
      displayedVideo = null;
      stage.dataset.media = "poster";
    }
  }

  function limitedNetwork() {
    const connection = navigator.connection;
    return connection?.saveData || /2g$/.test(connection?.effectiveType || "") ||
      (connection?.downlink > 0 && connection.downlink < 1.2);
  }

  function defaultQuality() {
    return limitedNetwork() ? "lite" : "standard";
  }

  function clipFile(name, quality) {
    return name + (quality === "lite" ? "-lite" : "") + ".mp4";
  }

  async function fetchCakePieces(clip, signal) {
    const pieceSize = 128 * 1024;
    const readPiece = async index => {
      const start = index * pieceSize;
      const response = await fetch(`${mediaUrl(clip)}&part=${index}`, {
        headers: { Range: `bytes=${start}-${start + pieceSize - 1}` }, signal,
      });
      const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get("Content-Range") || "");
      if (response.status !== 206 || !range || Number(range[1]) !== start) {
        throw new Error("Could not load a piece of cake animation");
      }
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength !== Number(range[2]) - start + 1) throw new Error("Incomplete animation data");
      return { buffer, total: Number(range[3]) };
    };
    const first = await readPiece(0);
    const remaining = await Promise.all(Array.from({ length: Math.ceil(first.total / pieceSize) - 1 },
      (_, index) => readPiece(index + 1)));
    return new Blob([first.buffer, ...remaining.map(piece => piece.buffer)], { type: "video/mp4" });
  }

  function cacheCakeClip(clip) {
    const cached = cakeClips.get(clip);
    if (cached) return cached;
    const entry = { url: "" };
    cakeClips.set(clip, entry);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 24000);
    const whole = fetch(mediaUrl(clip), { signal: controller.signal }).then(response => {
      if (!response.ok) throw new Error("Could not load cake animation");
      return response.blob();
    });
    let piecesTimer;
    const sources = [whole];
    if (clip.endsWith("-lite.mp4")) {
      sources.push(new Promise(resolve => { piecesTimer = window.setTimeout(resolve, 2200); })
        .then(() => fetchCakePieces(clip, controller.signal)));
    }
    entry.ready = Promise.any(sources).then(blob => { entry.url = URL.createObjectURL(blob); }).catch(() => {
      cakeClips.delete(clip);
    }).finally(() => {
      window.clearTimeout(timeout);
      window.clearTimeout(piecesTimer);
      controller.abort();
    });
    return entry;
  }

  function prepare(name) {
    if (!name || !standbyVideo || standbyVideo === displayedVideo || document.hidden ||
        navigator.connection?.saveData) return;
    const clip = clipFile(name, defaultQuality());
    if (name === "finale" || name === "finale-loop") {
      cacheCakeClip(clip);
      return;
    }
    if (stageVideo.dataset.clip === clip || standbyVideo.dataset.clip === clip) return;
    standbyVideo.preload = "auto";
    standbyVideo.dataset.clip = clip;
    standbyVideo.src = mediaUrl(clip);
  }

  function chooseVideo(clip, reload, bufferedSource) {
    if (standbyVideo && (standbyVideo.dataset.clip === clip || stageVideo === displayedVideo)) {
      stageVideo.removeAttribute("id");
      [stageVideo, standbyVideo] = [standbyVideo, stageVideo];
      stageVideo.id = "stage-video";
      if (standbyVideo !== displayedVideo) standbyVideo.hidden = true;
    }
    const video = stageVideo;
    if (video.dataset.clip !== clip || video.error || reload || (bufferedSource && video.src !== bufferedSource)) {
      video.dataset.clip = clip;
      video.preload = "auto";
      video.src = bufferedSource || mediaUrl(clip);
    } else if (video.currentTime > 0) {
      video.currentTime = 0;
    }
    return video;
  }

  function playMedia(name, options = {}, {
    reload = false, quality = defaultQuality(), startAt = 0, collecting = false,
  } = {}) {
    if (!stageVideo) return;
    stopMedia(true);
    const clip = clipFile(options.clip ?? name, quality);
    const cakeClip = name === "finale" ? cacheCakeClip(clip) : null;
    const video = chooseVideo(clip, reload, cakeClip?.url);
    let startupTimer;
    let hintTimer;
    let frameId;
    let held = false;
    let shown = false;
    const pauseAt = options.collectAt;
    const hasVideoFrames = typeof video.requestVideoFrameCallback === "function";
    const request = { dispose, retry, showStill, collect };
    activeMedia = request;

    cakeClip?.ready.then(() => {
      if (!shown || startupTimer !== undefined) useBufferedCake();
    });

    // A complete local copy also works when a connection stalls on byte-range requests.
    function useBufferedCake() {
      if (activeMedia !== request || !cakeClip?.url || video.src === cakeClip.url) return false;
      playMedia(name, options, { quality, startAt: video.currentTime });
      return true;
    }

    function retry() {
      playMedia(name, options, { reload: true, quality, startAt: video.currentTime, collecting });
    }

    function showStill() {
      if (activeMedia !== request) return;
      stopMedia(true);
      setPoster(name, true);
      if (!pauseAt || collecting) options.onEnd?.();
    }

    function tryLowerQuality() {
      if (quality === "lite" || activeMedia !== request) return false;
      playMedia(name, options, { quality: "lite", startAt: video.currentTime, collecting });
      return true;
    }

    function clearWait() {
      window.clearTimeout(startupTimer);
      window.clearTimeout(hintTimer);
      startupTimer = undefined;
    }

    function queueFrame() {
      if (frameId !== undefined) return;
      frameId = hasVideoFrames ? video.requestVideoFrameCallback(paint) : window.requestAnimationFrame(paint);
    }

    function paint(_, frame) {
      frameId = undefined;
      if (activeMedia !== request) return;
      if (!shown) {
        if (displayedVideo !== video) hideVideo(displayedVideo);
        displayedVideo = video;
        video.classList.add("is-playing");
        shown = true;
        setPoster(name);
      }
      stage.dataset.media = "video";
      stage.dataset.quality = quality;
      const time = frame?.mediaTime ?? video.currentTime;
      if (pauseAt && !collecting && time >= pauseAt) {
        video.pause();
        held = true;
        prepare(options.next);
      } else if (pauseAt && !collecting) queueFrame();
    }

    function playing() {
      if (activeMedia !== request || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
      clearWait();
      if (mediaHelp) mediaHelp.hidden = true;
      if (shown) stage.dataset.media = "video";
      if (!shown || (pauseAt && !collecting)) queueFrame();
      progress();
    }

    function offerRetry(message) {
      if (activeMedia !== request) return;
      stage.dataset.media = "retry";
      if (mediaHelp) {
        mediaErrorText.textContent = message;
        mediaHelp.hidden = false;
      }
      announce(message);
    }

    function waiting() {
      if (activeMedia !== request || startupTimer !== undefined || (held && !collecting)) return;
      if (useBufferedCake()) return;
      hintTimer = window.setTimeout(() => {
        if (activeMedia === request) stage.dataset.media = "pending";
      }, 320);
      startupTimer = window.setTimeout(() => {
        startupTimer = undefined;
        if (!tryLowerQuality()) offerRetry("动画缓冲时间较长");
      }, quality === "lite" ? (cakeClip ? 16000 : 7500) : (cakeClip ? 5000 : 3900));
    }

    function progress() {
      if (activeMedia !== request) return;
      const buffered = video.buffered;
      const ahead = buffered.length && buffered.end(buffered.length - 1) - video.currentTime;
      if (options.next && ahead >= Math.min(2.5, video.duration - video.currentTime - 0.08)) {
        prepare(options.next);
      }
    }

    function ended() {
      if (activeMedia !== request) return;
      clearWait();
      prepare(options.next);
      if (pauseAt && !collecting) {
        held = true;
      } else {
        options.onEnd?.();
      }
    }

    function collect() {
      if (!pauseAt || activeMedia !== request || !held || collecting) return false;
      const buffered = video.buffered;
      if (!video.ended && (!buffered.length || buffered.end(buffered.length - 1) < video.duration - 0.06)) return false;
      collecting = true;
      if (video.ended) {
        options.onEnd();
      } else {
        waiting();
        video.play().catch(failed);
      }
      return true;
    }

    function failed() {
      if (activeMedia !== request) return;
      clearWait();
      if (!tryLowerQuality()) offerRetry("动画暂时无法播放");
    }

    function dispose() {
      clearWait();
      if (frameId !== undefined) {
        if (hasVideoFrames) video.cancelVideoFrameCallback(frameId);
        else window.cancelAnimationFrame(frameId);
      }
      video.removeEventListener("playing", playing);
      video.removeEventListener("waiting", waiting);
      video.removeEventListener("progress", progress);
      video.removeEventListener("canplaythrough", progress);
      video.removeEventListener("ended", ended);
      video.removeEventListener("error", failed);
    }

    video.addEventListener("playing", playing);
    video.addEventListener("waiting", waiting);
    video.addEventListener("progress", progress);
    video.addEventListener("canplaythrough", progress);
    video.addEventListener("ended", ended);
    video.addEventListener("error", failed);
    video.muted = true;
    video.loop = Boolean(options.loop);
    video.playsInline = true;
    // Leave the matching poster in place until playback starts.
    video.removeAttribute("poster");
    video.hidden = false;
    if (startAt > 0) video.currentTime = startAt;
    waiting();
    video.play().catch(failed);
  }

  retryButton?.addEventListener("click", () => activeMedia?.retry());
  stillButton?.addEventListener("click", () => activeMedia?.showStill());

  function preloadPoster(file) {
    const cached = posterCache.get(file);
    if (cached) return cached;
    const url = mediaUrl(file);
    const image = stagePoster?.getAttribute("src") === url ? stagePoster : new Image(1040, 512);
    image.className = "screen-media";
    image.alt = "";
    image.decoding = "async";
    const loaded = () => new Promise((resolve) => {
      if (image.complete) resolve(Boolean(image.naturalWidth));
      else {
        image.onload = () => resolve(true);
        image.onerror = () => resolve(false);
      }
    });
    const entry = { image, decoded: false, ready: null };
    if (image !== stagePoster) image.src = url;
    entry.ready = (async () => {
      for (const source of [url, mediaUrl(file.replace(/\.webp$/, ".jpg"))]) {
        if (image.getAttribute("src") !== source) image.src = source;
        if (await loaded()) {
          try {
            await image.decode?.();
            entry.decoded = true;
            return true;
          } catch { /* Try the original poster if decoding fails. */ }
        }
      }
      return false;
    })();
    posterCache.set(file, entry);
    return entry;
  }

  function setPoster(name, releasePicture = false) {
    if (!stagePoster) return;
    const number = Math.min(openedCards.size, 2);
    const file = name === "board" && number ? "board-" + number + ".webp" : name + "-poster.webp";
    const entry = preloadPoster(file);
    const request = ++posterRequest;

    function paint() {
      if (request !== posterRequest || scene !== name) return;
      const image = entry.image;
      if (stagePoster !== image) {
        stagePoster.removeAttribute("id");
        stagePoster.replaceWith(image);
        image.id = "stage-poster";
        stagePoster = image;
      }
      stage.style.setProperty("--scene-art", 'url("' + image.src + '")');
      if (releasePicture && !activeMedia) {
        hideVideo(displayedVideo);
        displayedVideo = null;
        stage.dataset.media = "poster";
      }
    }

    if (entry.decoded) paint();
    else entry.ready.then(ready => { if (ready) paint(); });
  }

  function showScene(name, options = {}) {
    if (!panels.has(name)) return;

    stopMedia(true);
    scene = name;
    stage.dataset.scene = name;
    if (closePack) closePack.hidden = name === "pack";
    if (options.animated) preloadPoster(name + "-poster.webp");
    else setPoster(name, true);
    for (const [id, panel] of panels) panel.hidden = id !== name;
    updateProgress();
    if (name === "board") {
      const next = nextCard();
      if (next) preloadPoster(next + "-poster.webp");
      prepare(next);
    }
    if (options.focus === false) return;

    const heading = sceneHeading(name);
    const target = options.returnCard ? cardButtons.get(options.returnCard) : heading;
    moveFocus(target ?? heading);
    announce(options.message ?? heading?.textContent?.trim() ?? "");
  }

  function cancelOpening() {
    opening = false;
    stage.classList.remove("opening");
    if (openPack) openPack.disabled = false;
  }

  function enterBoard() {
    cancelOpening();
    showScene("board");
  }

  openPack?.addEventListener("click", () => {
    if (scene !== "pack" || opening) return;
    if (autoStartSound) {
      autoStartSound = false;
      setSound(true);
    }
    const tryFullscreen = !autoFullscreenAttempted && nativeFullscreenAvailable()
      && !document.fullscreenElement && !root.classList.contains("viewport-windowed");
    autoFullscreenAttempted = true;
    if (reducedMotion.matches) {
      if (tryFullscreen) requestNative().catch(syncFullscreenButton);
      enterBoard();
      return;
    }

    opening = true;
    stage.classList.add("opening");
    openPack.disabled = true;
    announce("生日封套正在打开");
    preloadPoster("board-poster.webp");
    playMedia("pack", { next: "fireworks", onEnd: enterBoard });
    // Browsers require a user gesture; the page already fills the viewport before this tap.
    if (tryFullscreen) requestNative().catch(syncFullscreenButton);
  });

  reducedMotion.addEventListener?.("change", ({ matches }) => {
    if (matches && opening) enterBoard();
  });

  for (const name of cardScenes) {
    cardButtons.get(name)?.addEventListener("click", () => {
      if (scene !== "board" || !panels.has(name)) return;
      if (!openedCards.has(name) && name !== nextCard()) {
        announce("请先打开" + cardLabels[nextCard()] + "。");
        return;
      }
      openedCards.add(name);
      updateCollection();
      showScene(name, { animated: true });
      preloadPoster(openedCards.size === 3 ? "finale-poster.webp" : "board-" + openedCards.size + ".webp");
      const collect = panels.get(name).querySelector("[data-return]");
      if (collect) collect.disabled = false;
      const pauseAt = collectAt[name];
      if (name === "keeper") prepare("finale");
      playMedia(name, {
        next: nextCard() || "finale",
        collectAt: pauseAt,
        onEnd: pauseAt ? () => returnToBoard(name) : undefined,
      });
    });
  }

  function returnToBoard(name) {
    const message = "已打开" + cardLabels[name] + "，目前收集 " + openedCards.size + " 张卡片。";
    if (scene === "finale") {
      stage.dataset.wish = "false";
      if (canvas) canvas.hidden = true;
    }
    showScene("board", { returnCard: name, message });
  }

  for (const button of stage.querySelectorAll("[data-return]")) {
    button.addEventListener("click", () => {
      if (scene === "finale") {
        returnToBoard("keeper");
        return;
      }
      if (!cardScenes.includes(scene)) return;
      if (activeMedia?.collect()) {
        button.disabled = true;
        return;
      }
      returnToBoard(scene);
    });
  }

  stage.addEventListener("click", (event) => {
    if ((scene === "keeper" || scene === "finale") && !event.target.closest("button")) returnToBoard("keeper");
  });

  function unlockWish() {
    if (wishButton && scene === "finale" && stage.dataset.wish !== "true") {
      wishButton.disabled = false;
    }
  }

  function enterFinale() {
    if (!panels.has("finale")) return;
    stage.dataset.wish = "false";
    if (canvas) canvas.hidden = true;
    if (wishStatus) wishStatus.textContent = firstWishStatus;
    showScene("finale", { animated: true });
    if (wishButton) {
      wishButton.disabled = true;
    }
    playMedia("finale", { next: "finale-loop", onEnd: () => {
      unlockWish();
      playMedia("finale", { clip: "finale-loop", loop: true });
    } });
  }

  openCake?.addEventListener("click", () => {
    if (scene === "keeper") enterFinale();
  });

  wishButton?.addEventListener("click", () => {
    if (scene !== "finale" || wishButton.disabled || stage.dataset.wish === "true") return;
    stage.dataset.wish = "true";
    wishButton.disabled = true;
    const message = wishStatus?.dataset.complete ?? "愿望已经收到，生日快乐！";
    if (wishStatus) {
      wishStatus.hidden = false;
      wishStatus.textContent = message;
      moveFocus(wishStatus);
    } else {
      announce(message);
    }
    if (canvas) canvas.hidden = false;
    effects()?.burst("wish");
  });

  function resetStory() {
    cancelOpening();
    openedCards.clear();
    delete stage.dataset.wish;
    if (canvas) canvas.hidden = true;
    if (wishButton) wishButton.disabled = false;
    if (wishStatus) {
      wishStatus.textContent = firstWishStatus;
      wishStatus.hidden = hideWishStatusInitially;
    }
    fx?.setScene("pack");
    prepare("pack");
    updateCollection();
    showScene("pack", { message: "已回到生日封套，可以再打开一次。" });
    if (openPack) moveFocus(openPack);
  }

  for (const button of document.querySelectorAll("[data-restart]")) {
    button.addEventListener("click", resetStory);
  }

  function syncSoundButton() {
    if (!soundToggle) return;
    soundToggle.setAttribute("aria-pressed", String(soundEnabled));
    const action = soundEnabled ? "关闭声音" : "开启声音";
    soundToggle.setAttribute("aria-label", action);
    soundToggle.title = action;

  }

  function setSound(enabled) {
    soundEnabled = enabled;
    syncSoundButton();
    if (!enabled) {
      musicPlay = undefined;
      music?.pause();
      fx?.setSound(false);
      return;
    }
    const request = music?.play();
    musicPlay = request;
    effects()?.setSound(true);
    request?.catch(() => {
      if (musicPlay === request) setSound(false);
    });
  }

  soundToggle?.addEventListener("click", () => {
    autoStartSound = false;
    setSound(!soundEnabled);
  });

  function syncFullscreenButton() {
    if (!fullscreenToggle) return;
    const viewportOnly = !nativeFullscreenAvailable() || root.classList.contains("native-fullscreen-unavailable");
    const fullscreen = Boolean(document.fullscreenElement) ||
      (viewportOnly && !root.classList.contains("viewport-windowed"));
    const text = viewportOnly
      ? (fullscreen ? "退出沉浸视图" : "进入沉浸视图")
      : (fullscreen ? "退出全屏" : "进入全屏");
    fullscreenToggle.setAttribute("aria-pressed", String(fullscreen));
    fullscreenToggle.setAttribute("aria-label", text);
    fullscreenToggle.title = text;
  }

  if (fullscreenToggle) {
    document.addEventListener("fullscreenchange", syncFullscreenButton);
    fullscreenToggle.addEventListener("click", async () => {
      autoFullscreenAttempted = true;
      if (document.fullscreenElement) {
        await document.exitFullscreen().catch(() => {});
      } else if (nativeFullscreenAvailable() && !root.classList.contains("native-fullscreen-unavailable")) {
        try {
          await requestNative();
        } catch {
          root.classList.add("native-fullscreen-unavailable");
          announce("浏览器不支持隐藏边框，已保留沉浸视图。");
        }
      } else {
        root.classList.toggle("viewport-windowed");
      }
      syncFullscreenButton();
    });
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && root.classList.contains("viewport-windowed")) {
        root.classList.remove("viewport-windowed");
        syncFullscreenButton();
      }
    });
  }

  window.addEventListener("pagehide", ({ persisted }) => {
    if (persisted) return;
    cancelOpening();
    stopMedia();
    music?.pause();
    fx?.destroy?.();
  });

  if (canvas) canvas.hidden = true;
  syncSoundButton();
  syncFullscreenButton();
  updateCollection();
  showScene("pack", { focus: false });
  const warmOpening = () => {
    if (scene === "pack" && !opening && !reducedMotion.matches) prepare("pack");
  };
  preloadPoster("pack-poster.webp").ready.then(warmOpening);
})();
