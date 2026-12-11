(function () {
  'use strict';

  const TURN = Math.PI * 2;
  const PALETTES = [
    ['#fff2d7', '#efc17b', '#cb8e57'],
    ['#ffe6ef', '#ed99b9', '#d36b9d'],
    ['#f3e9ff', '#c3aaf8', '#9b83d5'],
    ['#e1f7ff', '#9fd8e4', '#82b6e2'],
    ['#fff0d7', '#ffc194', '#e9a16d'],
  ];
  const SCENES = new Set(['pack', 'board', 'fireworks', 'years', 'keeper', 'finale']);
  const SHOWS = {
    fireworks: [
      [0.07, 0.22, 0.29, 1.02, 0],
      [0.37, 0.79, 0.24, 0.92, 2],
      [0.75, 0.63, 0.48, 0.65, 3],
      [1.09, 0.29, 0.54, 0.79, 1],
    ],
    finale: [
      [0.14, 0.13, 0.28, 0.62, 0],
      [0.46, 0.87, 0.27, 0.65, 1],
      [0.86, 0.16, 0.65, 0.43, 2],
      [1.06, 0.86, 0.65, 0.43, 3],
    ],
  };
  const BURSTS = {
    open: [[0.00, 0.24, 0.45, 0.79, 0], [0.12, 0.76, 0.45, 0.74, 1]],
    card: [[0.00, 0.75, 0.37, 0.43, 4]],
    wish: [[0.00, 0.20, 0.34, 0.75, 0], [0.17, 0.80, 0.34, 0.73, 1]],
    finale: SHOWS.finale,
  };
  const NOTES = {
    toggle: [523.25, 783.99],
    open: [391.99, 523.25, 659.25, 783.99],
    card: [587.33, 783.99],
    wish: [440, 587.33, 659.25, 880],
    finale: [392, 523.25, 659.25, 783.99, 1046.5],
  };

  function createSound() {
    let audio = null;
    let bus = null;
    let enabled = false;
    let destroyed = false;

    function setGain() {
      if (audio && bus && audio.state !== 'closed') {
        bus.gain.setTargetAtTime(enabled && !document.hidden ? 0.24 : 0, audio.currentTime, 0.045);
      }
    }

    function play(kind) {
      if (!enabled || destroyed || !audio || !bus || audio.state !== 'running' || document.hidden) return;
      const notes = Object.hasOwn(NOTES, kind) ? NOTES[kind] : NOTES.card;
      const start = audio.currentTime + 0.015;
      notes.forEach((frequency, index) => {
        const time = start + index * 0.084;
        const volume = 0.12 * Math.pow(0.85, index);
        const floor = 0.0001;
        [1, 2].forEach((harmonic) => {
          const voice = audio.createOscillator();
          const envelope = audio.createGain();
          const end = time + (harmonic === 1 ? 0.58 : 0.32);
          voice.type = 'sine';
          voice.frequency.value = frequency * (harmonic === 1 ? 1 : 2.011);
          envelope.gain.setValueAtTime(floor, time);
          envelope.gain.exponentialRampToValueAtTime(volume * (harmonic === 1 ? 1 : 0.19), time + 0.018);
          envelope.gain.exponentialRampToValueAtTime(floor, end - 0.02);
          voice.connect(envelope);
          envelope.connect(bus);
          voice.onended = () => {
            voice.disconnect();
            envelope.disconnect();
          };
          voice.start(time);
          voice.stop(end);
        });
      });
    }

    async function setEnabled(active) {
      if (destroyed) return;
      enabled = Boolean(active);
      if (!enabled) {
        setGain();
        return;
      }
      try {
        if (!audio) {
          const Audio = window.AudioContext || window.webkitAudioContext;
          if (!Audio) return;
          audio = new Audio();
          bus = audio.createGain();
          bus.gain.value = 0;
          bus.connect(audio.destination);
        }
        if (audio.state === 'suspended' || audio.state === 'interrupted') await audio.resume();
        if (destroyed || !enabled) return;
        setGain();
        play('toggle');
      } catch (error) {
        // Audio remains optional when playback is unavailable or blocked.
      }
    }

    function destroy() {
      enabled = false;
      destroyed = true;
      setGain();
      if (audio && audio.state !== 'closed') audio.close().catch(() => {});
    }

    return { play, setEnabled, setGain, destroy };
  }

  function create(canvas) {
    const sound = createSound();
    let context = null;
    try {
      if (canvas && canvas.getContext) context = canvas.getContext('2d', { alpha: true });
    } catch (error) {
      // The interface works independently of the decorative canvas.
    }
    if (!context) {
      return { setScene() {}, burst: sound.play, setSound: sound.setEnabled, destroy: sound.destroy };
    }

    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.pointerEvents = 'none';
    const motion = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    const points = Array.from({ length: 48 }, (_, index) => ({
      x: Math.random(),
      y: Math.random(),
      radius: index % 8 === 0 ? 1.45 : 0.52 + Math.random() * 0.55,
      pace: 0.26 + Math.random() * 0.64,
      phase: Math.random() * TURN,
      color: index % 5 === 0 ? PALETTES[1][0] : PALETTES[0][0],
    }));
    const active = [];
    let queued = [];
    let width = 0;
    let height = 0;
    let scene = 'pack';
    let frameId = 0;
    let elapsed = 0;
    let previous = null;
    let nextAmbient = Infinity;
    let destroyed = false;

    function enqueue(entries) {
      queued.push(...entries.map(([delay, x, y, size, color]) => ({ at: elapsed + delay, x, y, size, color })));
      queued.sort((a, b) => a.at - b.at);
    }

    function bloom(x, y, size, color) {
      const palette = PALETTES[color];
      const span = Math.min(width, height);
      const narrow = width < 600;
      const radius = Math.max(17, Math.min(span * (narrow ? 0.13 : 0.18), 112) * size);
      const count = Math.round((narrow ? 29 : 45) + 17 * size);
      const offset = Math.random() * TURN;
      const sparks = Array.from({ length: count }, (_, index) => {
        const angle = offset + TURN * index / count + (Math.random() - 0.5) * 0.13;
        const pace = radius * (1.17 + Math.random() * 1.13);
        return {
          dx: Math.cos(angle) * pace,
          dy: Math.sin(angle) * pace,
          life: 0.74 + Math.random() * 0.79,
          lag: Math.random() * 0.11,
          radius: 0.57 + Math.random() * 1.18,
          phase: Math.random() * TURN,
          tint: palette[index % palette.length],
        };
      });
      if (active.length >= 11) active.shift();
      active.push({ x: x * width, y: y * height, start: elapsed, size, palette, sparks });
    }

    function dot(x, y, radius, tint, opacity) {
      context.globalAlpha = opacity;
      context.fillStyle = tint;
      context.beginPath();
      context.arc(x, y, radius, 0, TURN);
      context.fill();
    }

    function paintAmbient(still) {
      const count = width < 600 ? 26 : 48;
      for (let index = 0; index < count; index++) {
        const point = points[index];
        const wave = still ? 0.56 : 0.5 + 0.5 * Math.sin(elapsed * point.pace + point.phase);
        const bob = still ? 0 : Math.sin(elapsed * 0.24 + point.phase) * 4;
        const brightness = scene === 'fireworks' ? 0.095 : 0.12;
        dot(point.x * width, point.y * height + bob, point.radius, point.color, 0.055 + brightness * wave);
      }
    }

    function paintStill() {
      const positions = scene === 'fireworks' ? [[0.23, 0.28, 0], [0.77, 0.29, 2]] : [[0.15, 0.27, 0], [0.85, 0.27, 1]];
      for (const [x, y, color] of positions) {
        const radius = Math.min(width, height) * 0.055;
        for (let index = 0; index < 26; index++) {
          const angle = index / 26 * TURN;
          const distance = radius * (0.48 + ((index * 9) % 11) / 18);
          dot(x * width + Math.cos(angle) * distance, y * height + Math.sin(angle) * distance,
            0.7 + (index % 3) * 0.24, PALETTES[color][index % 3], 0.30);
        }
      }
    }

    function paintBloom(item) {
      const age = elapsed - item.start;
      if (age < 0.17) {
        const fade = 1 - age / 0.17;
        dot(item.x, item.y, 1.5 + fade * item.size * 2.8, item.palette[0], fade * 0.65);
      }
      for (const spark of item.sparks) {
        const time = age - spark.lag;
        if (time < 0 || time >= spark.life) continue;
        const back = Math.max(0, time - 0.071);
        const movement = 1 - Math.exp(-time * 1.52);
        const past = 1 - Math.exp(-back * 1.52);
        const fall = time * time * 26;
        const x = item.x + spark.dx * movement;
        const y = item.y + spark.dy * movement + fall;
        const opacity = Math.pow(1 - time / spark.life, 1.52) * (0.87 + 0.13 * Math.sin(22 * time + spark.phase));
        context.strokeStyle = spark.tint;
        context.lineWidth = spark.radius * 0.80;
        context.globalAlpha = opacity * 0.48;
        context.beginPath();
        context.moveTo(item.x + spark.dx * past, item.y + spark.dy * past + back * back * 26);
        context.lineTo(x, y);
        context.stroke();
        dot(x, y, spark.radius * 0.68, spark.tint, opacity);
      }
    }

    function paint(still) {
      if (!width || !height) return;
      context.clearRect(0, 0, width, height);
      context.lineCap = 'round';
      paintAmbient(still);
      if (still) {
        if (scene === 'fireworks' || scene === 'finale') paintStill();
      } else {
        for (const item of active) paintBloom(item);
      }
      context.globalAlpha = 1;
    }

    function reduced() {
      return Boolean(motion && motion.matches);
    }

    function tick(now) {
      frameId = 0;
      if (destroyed || canvas.hidden || document.hidden || reduced()) return;
      elapsed += previous === null ? 0 : Math.min(0.05, (now - previous) / 1000);
      previous = now;
      while (queued.length && queued[0].at <= elapsed) {
        const item = queued.shift();
        if (width && height) bloom(item.x, item.y, item.size, item.color);
      }
      if (elapsed >= nextAmbient) {
        const side = Math.random() > 0.5 ? 1 : -1;
        const finale = scene === 'finale';
        const x = 0.5 + side * ((finale ? 0.32 : 0.26) + Math.random() * 0.07);
        bloom(x, 0.20 + Math.random() * 0.40, finale ? 0.39 : 0.75, Math.floor(Math.random() * PALETTES.length));
        nextAmbient = elapsed + (finale ? 4 : 2) + Math.random();
      }
      while (active.length && elapsed - active[0].start > 1.67) active.shift();
      paint(false);
      if (queued.length || active.length || Number.isFinite(nextAmbient)) {
        frameId = window.requestAnimationFrame(tick);
      } else {
        previous = null;
      }
    }

    function refresh() {
      if (frameId) window.cancelAnimationFrame(frameId);
      frameId = 0;
      previous = null;
      if (destroyed || document.hidden || canvas.hidden) return;
      if (reduced()) {
        active.length = 0;
        queued = [];
        paint(true);
      } else if (queued.length || active.length || Number.isFinite(nextAmbient)) {
        frameId = window.requestAnimationFrame(tick);
      }
    }

    function resize() {
      if (destroyed || canvas.hidden) return;
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      const density = Math.min(1.5, Math.max(1, window.devicePixelRatio || 1));
      const pixelWidth = Math.round(width * density);
      const pixelHeight = Math.round(height * density);
      if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
      if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
      context.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
      paint(reduced());
    }

    function onVisibility() {
      sound.setGain();
      refresh();
    }

    function setScene(next) {
      if (destroyed || !SCENES.has(next)) return;
      scene = next;
      active.length = 0;
      queued = [];
      nextAmbient = Infinity;
      if (SHOWS[scene]) {
        enqueue(SHOWS[scene]);
        nextAmbient = elapsed + (scene === 'finale' ? 4.3 : 2.4);
      }
      refresh();
    }

    function burst(kind) {
      if (destroyed || document.hidden) return;
      resize();
      if (!reduced()) enqueue(Object.hasOwn(BURSTS, kind) ? BURSTS[kind] : BURSTS.card);
      refresh();
      sound.play(kind);
    }

    const observer = typeof window.ResizeObserver === 'function' ? new window.ResizeObserver(resize) : null;
    if (observer) observer.observe(canvas);
    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', onVisibility);
    if (motion) {
      if (motion.addEventListener) motion.addEventListener('change', refresh);
      else if (motion.addListener) motion.addListener(refresh);
    }
    resize();
    refresh();

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      if (observer) observer.disconnect();
      if (frameId) window.cancelAnimationFrame(frameId);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibility);
      if (motion) {
        if (motion.removeEventListener) motion.removeEventListener('change', refresh);
        else if (motion.removeListener) motion.removeListener(refresh);
      }
      active.length = 0;
      queued = [];
      context.clearRect(0, 0, width, height);
      sound.destroy();
    }

    return { setScene, burst, setSound: sound.setEnabled, destroy };
  }

  window.BirthdayFX = { create };
})();
