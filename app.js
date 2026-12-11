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
  const verseAt = { fireworks: 3, years: 2.5, keeper: 0.9, finale: 3.8 };
  const collectAt = { fireworks: 7, years: 4.77 };
  const boardPrompts = {
    fireworks: "轻点紫色卡片，翻开第一张",
    years: "轻点金色卡片，翻开第二张",
    keeper: "轻点问号卡片，揭晓隐藏卡",
  };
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
  const boardTitle = document.querySelector("#board-title");
  const boardPrompt = document.querySelector("#board-prompt");
  const verse = document.querySelector("#scene-verse");
  const collectionCount = document.querySelector("#collection-count");
  const toFinale = document.querySelector("#to-finale");
  const wishButton = document.querySelector("[data-blow]");
  const wishStatus = document.querySelector("#wish-status");
  const soundToggle = document.querySelector("#sound-toggle");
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
  const nextSceneButton = document.querySelector("#next-scene");
  let stagePoster = document.querySelector("#stage-poster");
  const mediaUrl = (file) => "./assets/" + file +
    (file.endsWith(".webp") || file.startsWith("keeper") ? "?v=10" : "?v=9");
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
  let opening = false;
  let activeMedia = null;
  let posterRequest = 0;
  let displayedVideo = null;
  const posterCache = new Map();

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
    if (collectionCount) {
      collectionCount.textContent = `${openedCards.size} / ${cardScenes.length}`;
    }
    if (toFinale) toFinale.hidden = openedCards.size !== cardScenes.length;
    if (boardPrompt) boardPrompt.textContent = boardPrompts[next] || "点亮生日蛋糕";
  }

  function showVerse(name) {
    if (!verse || scene !== name || !(name in verseAt)) return;
    verse.textContent = sceneHeading(name)?.textContent?.trim() || "";
    verse.hidden = !verse.textContent;
  }

  function hideVideo(video) {
    if (!video) return;
    if (!video.paused) video.pause();
    video.classList.remove("is-playing");
    video.hidden = true;
  }

  function stopMedia(keepPicture = false) {
    if (verse) {
      verse.hidden = true;
      verse.textContent = "";
    }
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

  function prepare(name) {
    if (!name || !standbyVideo || standbyVideo === displayedVideo || document.hidden ||
        navigator.connection?.saveData) return;
    const clip = clipFile(name, defaultQuality());
    if (stageVideo.dataset.clip === clip || standbyVideo.dataset.clip === clip) return;
    standbyVideo.preload = "auto";
    standbyVideo.dataset.clip = clip;
    standbyVideo.src = mediaUrl(clip);
  }

  function chooseVideo(clip, reload) {
    if (standbyVideo && (standbyVideo.dataset.clip === clip || stageVideo === displayedVideo)) {
      stageVideo.removeAttribute("id");
      [stageVideo, standbyVideo] = [standbyVideo, stageVideo];
      stageVideo.id = "stage-video";
      if (standbyVideo !== displayedVideo) standbyVideo.hidden = true;
    }
    const video = stageVideo;
    if (video.dataset.clip !== clip || video.error || reload) {
      video.dataset.clip = clip;
      video.preload = "auto";
      video.src = mediaUrl(clip);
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
    const video = chooseVideo(clipFile(name, quality), reload);
    let startupTimer;
    let hintTimer;
    let frameId;
    let held = false;
    let shown = false;
    const pauseAt = options.collectAt;
    const hasVideoFrames = typeof video.requestVideoFrameCallback === "function";
    const request = { dispose, retry, showStill, collect };
    activeMedia = request;

    function retry() {
      playMedia(name, options, { reload: true, quality, startAt: video.currentTime, collecting });
    }

    function showStill() {
      if (activeMedia !== request) return;
      stopMedia(true);
      setPoster(name, true);
      showVerse(name);
      if (pauseAt && !collecting) options.onHold();
      else options.onEnd?.();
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
        options.onHold();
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
      hintTimer = window.setTimeout(() => {
        if (activeMedia === request) stage.dataset.media = "pending";
      }, 320);
      startupTimer = window.setTimeout(() => {
        startupTimer = undefined;
        if (!tryLowerQuality()) offerRetry("动画缓冲时间较长");
      }, quality === "lite" ? 7500 : 3900);
    }

    function progress() {
      if (activeMedia !== request) return;
      const buffered = video.buffered;
      const ahead = buffered.length && buffered.end(buffered.length - 1) - video.currentTime;
      if (options.next && ahead >= Math.min(2.5, video.duration - video.currentTime - 0.08)) {
        prepare(options.next);
      }
    }

    function timeupdate() {
      if (!collecting && verse?.hidden && video.currentTime >= verseAt[name]) showVerse(name);
    }

    function ended() {
      if (activeMedia !== request) return;
      clearWait();
      prepare(options.next);
      if (pauseAt && !collecting) {
        held = true;
        showVerse(name);
        options.onHold();
      } else {
        if (!collecting) showVerse(name);
        options.onEnd?.();
      }
    }

    function collect() {
      if (!pauseAt || activeMedia !== request) return false;
      if (!held || collecting) return true;
      collecting = true;
      if (verse) verse.hidden = true;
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
      video.removeEventListener("timeupdate", timeupdate);
      video.removeEventListener("ended", ended);
      video.removeEventListener("error", failed);
    }

    video.addEventListener("playing", playing);
    video.addEventListener("waiting", waiting);
    video.addEventListener("progress", progress);
    video.addEventListener("canplaythrough", progress);
    if (name in verseAt) video.addEventListener("timeupdate", timeupdate);
    video.addEventListener("ended", ended);
    video.addEventListener("error", failed);
    video.muted = !soundEnabled;
    video.playsInline = true;
    // Leave the matching poster in place until playback starts.
    video.removeAttribute("poster");
    video.hidden = false;
    if (startAt > 0) video.currentTime = startAt;
    waiting();
    video.play().catch(error => {
      if (activeMedia !== request) return;
      if (error.name === "NotAllowedError" && !video.muted) {
        soundEnabled = false;
        syncSoundButton();
        fx?.setSound(false);
        video.play().catch(failed);
      } else failed();
    });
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
      for (const source of [url, "./assets/" + file.replace(/\.webp$/, ".jpg") + "?v=6"]) {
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
    if (nextSceneButton) nextSceneButton.hidden = true;
    scene = name;
    stage.dataset.scene = name;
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
      if (collect) collect.disabled = true;
      const pauseAt = collectAt[name];
      playMedia(name, {
        next: nextCard() || "finale",
        collectAt: pauseAt,
        onHold: () => showNextAction(collect),
        onEnd: pauseAt ? () => returnToBoard(name) : () => showNextAction(collect),
      });
    });
  }

  function returnToBoard(name) {
    const message = "已打开" + cardLabels[name] + "，目前收集 " + openedCards.size + " 张卡片。";
    showScene("board", { returnCard: name, message });
  }

  for (const button of stage.querySelectorAll("[data-return]")) {
    button.addEventListener("click", () => {
      if (!cardScenes.includes(scene)) return;
      if (activeMedia?.collect()) {
        if (nextSceneButton) nextSceneButton.hidden = true;
        button.disabled = true;
        return;
      }
      if (openedCards.size === cardScenes.length) {
        enterFinale();
        return;
      }
      returnToBoard(scene);
    });
  }

  function showNextAction(button) {
    if (!button) return;
    button.disabled = false;
    if (!nextSceneButton) return;
    nextSceneButton.textContent = button.getAttribute("aria-label");
    nextSceneButton.hidden = false;
  }

  nextSceneButton?.addEventListener("click", () => {
    const action = scene === "finale" ? wishButton : panels.get(scene)?.querySelector("[data-return]");
    action?.click();
  });

  function unlockWish() {
    if (wishButton && scene === "finale" && stage.dataset.wish !== "true") {
      showNextAction(wishButton);
    }
  }

  function enterFinale() {
    if (!panels.has("finale")) return;
    showScene("finale", { animated: true });
    if (wishButton) {
      wishButton.disabled = true;
    }
    playMedia("finale", { onEnd: unlockWish });
  }

  toFinale?.addEventListener("click", () => {
    if (scene !== "board" || openedCards.size !== cardScenes.length) return;
    enterFinale();
  });

  wishButton?.addEventListener("click", () => {
    if (scene !== "finale" || wishButton.disabled || stage.dataset.wish === "true") return;
    stage.dataset.wish = "true";
    wishButton.disabled = true;
    if (nextSceneButton) nextSceneButton.hidden = true;
    stopMedia(true);
    setPoster("finale", true);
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

  for (const button of stage.querySelectorAll("[data-restart]")) {
    button.addEventListener("click", resetStory);
  }

  function syncSoundButton() {
    if (stageVideo) stageVideo.muted = !soundEnabled;
    if (!soundToggle) return;
    soundToggle.setAttribute("aria-pressed", String(soundEnabled));
    const action = soundEnabled ? "关闭声音" : "开启声音";
    soundToggle.setAttribute("aria-label", action);
    soundToggle.title = action;

  }

  soundToggle?.addEventListener("click", () => {
    soundEnabled = !soundEnabled;
    syncSoundButton();
    effects()?.setSound(soundEnabled);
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
