'use strict';

/* =========================================================
   SPUD PANIC
   Original lille arkade-spil om en flyvende kartoffel der
   flygter gennem en kaotisk grøntafdeling.
   ========================================================= */

/* ---------------- Setup & DOM ---------------- */

const canvas = document.getElementById('game-canvas');
const ctx = canvas.getContext('2d');
const container = document.getElementById('canvas-container');

const hud = document.getElementById('hud');
const scoreDisplay = document.getElementById('score-display');
const bestValueEl = document.getElementById('best-value');
const newHighBanner = document.getElementById('new-highscore-banner');
const soundToggleBtn = document.getElementById('sound-toggle');

const countdownOverlay = document.getElementById('countdown-overlay');
const countdownNumber = document.getElementById('countdown-number');

const startScreen = document.getElementById('start-screen');
const playBtn = document.getElementById('play-btn');

const pauseScreen = document.getElementById('pause-screen');
const resumeBtn = document.getElementById('resume-btn');

const gameoverScreen = document.getElementById('gameover-screen');
const gameoverMessageEl = document.getElementById('gameover-message');
const finalScoreEl = document.getElementById('final-score');
const finalBestEl = document.getElementById('final-best');
const medalDisplayEl = document.getElementById('medal-display');
const retryBtn = document.getElementById('retry-btn');

/* ---------------- Constants ---------------- */

const GRAVITY = 0.4;
const JUMP_STRENGTH = -7.2;
const MAX_FALL_SPEED = 9;
const GROUND_HEIGHT_RATIO = 0.08;
const OBSTACLE_WIDTH = 68;
const OBSTACLE_SPACING = 300;
const PLAYER_RADIUS = 18;
const HIGH_SCORE_KEY = 'spudpanic_highscore';

const OBSTACLE_TYPES = ['shelf', 'cart', 'ketchup', 'veggie'];

const GAMEOVER_MESSAGES = [
  'The potato has been cooked.',
  'Skill issue 🥔',
  'That was embarrassing.',
  'Close one.',
  'The potato deserves better.',
  'Gravity wins again.',
  'Bro forgot how to fly.',
  'Mashed. Absolutely mashed.',
  'Aisle 7: Fresh casualties.',
  'The shelf remembers.'
];

/* ---------------- Game state ---------------- */

let GAME_W = 900;
let GAME_H = 600;
let dpr = 1;

let state = 'start'; // start | countdown | playing | paused | gameover
let animationId = null;
let lastTime = 0;

let player, obstacles, particles, clouds, groundOffset;
let score = 0;
let bestScore = Number(localStorage.getItem(HIGH_SCORE_KEY)) || 0;
let framesSincePass = 0;
let shakeTime = 0;
let shakeMagnitude = 0;
let newHighAchievedThisRun = false;
let countdownStep = 0;
let soundOn = false;
let scoreTextTimeout = null;

bestValueEl.textContent = bestScore;

/* ---------------- Resize / responsive canvas ---------------- */

function resize() {
  const isPortrait = window.innerHeight > window.innerWidth;
  let w, h;

  if (isPortrait) {
    w = Math.min(window.innerWidth * 0.96, 500);
    h = Math.min(window.innerHeight * 0.92, 820);
  } else {
    w = Math.min(window.innerWidth * 0.92, 900);
    h = Math.min(window.innerHeight * 0.9, 600);
  }

  GAME_W = Math.round(w);
  GAME_H = Math.round(h);
  dpr = window.devicePixelRatio || 1;

  canvas.width = Math.round(GAME_W * dpr);
  canvas.height = Math.round(GAME_H * dpr);
  canvas.style.width = GAME_W + 'px';
  canvas.style.height = GAME_H + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  if (player) {
    player.x = GAME_W * 0.28;
  }
}

window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 200));

/* ---------------- Audio (Web Audio API, no external files) ---------------- */

let audioCtx = null;

function ensureAudioContext() {
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AC();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume();
  }
}

function playTone(freq, duration, type, volume, delay) {
  if (!soundOn || !audioCtx) return;
  const t0 = audioCtx.currentTime + (delay || 0);
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = type || 'sine';
  osc.frequency.setValueAtTime(freq, t0);
  gain.gain.setValueAtTime(0, t0);
  gain.gain.linearRampToValueAtTime(volume || 0.2, t0 + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.001, t0 + duration);
  osc.connect(gain);
  gain.connect(audioCtx.destination);
  osc.start(t0);
  osc.stop(t0 + duration + 0.02);
}

function sfxFlap() {
  playTone(520, 0.09, 'square', 0.12, 0);
  playTone(720, 0.06, 'square', 0.08, 0.02);
}

function sfxPoint() {
  playTone(880, 0.1, 'triangle', 0.15, 0);
  playTone(1180, 0.14, 'triangle', 0.15, 0.07);
}

function sfxGameOver() {
  playTone(300, 0.2, 'sawtooth', 0.14, 0);
  playTone(220, 0.2, 'sawtooth', 0.14, 0.15);
  playTone(140, 0.35, 'sawtooth', 0.16, 0.3);
}

function sfxButton() {
  playTone(600, 0.05, 'square', 0.1, 0);
}

function sfxHighScore() {
  [660, 880, 1100, 1320].forEach((f, i) => playTone(f, 0.16, 'triangle', 0.16, i * 0.09));
}

soundToggleBtn.addEventListener('click', () => {
  soundOn = !soundOn;
  ensureAudioContext();
  soundToggleBtn.textContent = soundOn ? '🔊' : '🔇';
  if (soundOn) sfxButton();
});

/* ---------------- Entities ---------------- */

function createPlayer() {
  return {
    x: GAME_W * 0.28,
    y: GAME_H / 2,
    vy: 0,
    angle: 0,
    radius: PLAYER_RADIUS,
    wingPhase: 0
  };
}

function groundHeight() {
  return GAME_H * GROUND_HEIGHT_RATIO;
}

function difficultyForScore(s) {
  const gap = Math.max(120, 180 - s * 1.4);
  const speed = Math.min(4.2, 2.5 + s * 0.045);
  return { gap, speed };
}

function spawnObstacle(xOverride) {
  const { gap } = difficultyForScore(score);
  const gH = groundHeight();
  const margin = 50;
  const minGapY = margin + gap / 2;
  const maxGapY = GAME_H - gH - margin - gap / 2;
  const gapY = minGapY + Math.random() * Math.max(10, maxGapY - minGapY);
  const type = OBSTACLE_TYPES[Math.floor(Math.random() * OBSTACLE_TYPES.length)];

  obstacles.push({
    x: xOverride !== undefined ? xOverride : GAME_W + OBSTACLE_WIDTH,
    width: OBSTACLE_WIDTH,
    gapY,
    gapHeight: gap,
    passed: false,
    type,
    wobble: Math.random() * Math.PI * 2
  });
}

function createClouds() {
  const arr = [];
  for (let i = 0; i < 6; i++) {
    arr.push({
      x: Math.random() * GAME_W,
      y: 20 + Math.random() * (GAME_H * 0.4),
      scale: 0.5 + Math.random() * 1,
      speed: 0.2 + Math.random() * 0.3
    });
  }
  return arr;
}

/* ---------------- Reset / start ---------------- */

function resetGame() {
  player = createPlayer();
  obstacles = [];
  particles = [];
  clouds = createClouds();
  score = 0;
  framesSincePass = 0;
  shakeTime = 0;
  newHighAchievedThisRun = false;
  updateScoreDisplay(false);

  spawnObstacle(GAME_W + 200);
  spawnObstacle(GAME_W + 200 + OBSTACLE_SPACING);
}

function startCountdown() {
  state = 'countdown';
  hideAllScreens();
  countdownOverlay.classList.remove('hidden');
  countdownStep = 3;
  countdownNumber.textContent = countdownStep;
  countdownNumber.style.animation = 'none';
  void countdownNumber.offsetWidth;
  countdownNumber.style.animation = '';

  const tick = () => {
    countdownStep--;
    if (countdownStep > 0) {
      countdownNumber.textContent = countdownStep;
      countdownNumber.style.animation = 'none';
      void countdownNumber.offsetWidth;
      countdownNumber.style.animation = '';
      setTimeout(tick, 650);
    } else {
      countdownNumber.textContent = 'GO!';
      countdownNumber.style.animation = 'none';
      void countdownNumber.offsetWidth;
      countdownNumber.style.animation = '';
      setTimeout(() => {
        countdownOverlay.classList.add('hidden');
        beginPlaying();
      }, 450);
    }
  };
  setTimeout(tick, 650);
}

function beginPlaying() {
  state = 'playing';
  hud.classList.remove('hidden');
}

function hideAllScreens() {
  startScreen.classList.add('hidden');
  pauseScreen.classList.add('hidden');
  gameoverScreen.classList.add('hidden');
}

/* ---------------- Input ---------------- */

function flap() {
  ensureAudioContext();
  if (state === 'start') {
    sfxButton();
    resetGame();
    startCountdown();
    return;
  }
  if (state === 'gameover') return;
  if (state === 'paused') return;
  if (state !== 'playing') return;

  player.vy = JUMP_STRENGTH;
  sfxFlap();
  spawnFlapParticles();
}

function togglePause() {
  if (state === 'playing') {
    state = 'paused';
    pauseScreen.classList.remove('hidden');
  } else if (state === 'paused') {
    state = 'playing';
    pauseScreen.classList.add('hidden');
  }
}

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' || e.code === 'ArrowUp') {
    e.preventDefault();
    flap();
  } else if (e.code === 'KeyP') {
    e.preventDefault();
    togglePause();
  }
});

canvas.addEventListener('mousedown', (e) => {
  e.preventDefault();
  flap();
});

canvas.addEventListener('touchstart', (e) => {
  e.preventDefault();
  flap();
}, { passive: false });

document.addEventListener('touchmove', (e) => {
  if (state === 'playing' || state === 'countdown') e.preventDefault();
}, { passive: false });

playBtn.addEventListener('click', () => {
  sfxButton();
  ensureAudioContext();
  resetGame();
  startCountdown();
});

resumeBtn.addEventListener('click', () => {
  sfxButton();
  togglePause();
});

retryBtn.addEventListener('click', () => {
  sfxButton();
  hideAllScreens();
  resetGame();
  startCountdown();
});

/* ---------------- Particles ---------------- */

function spawnFlapParticles() {
  for (let i = 0; i < 3; i++) {
    particles.push({
      x: player.x - 14,
      y: player.y + 6,
      vx: -1.5 - Math.random() * 1.5,
      vy: (Math.random() - 0.5) * 1.5,
      life: 20 + Math.random() * 10,
      maxLife: 30,
      size: 3 + Math.random() * 2,
      color: '255,255,255',
      type: 'puff'
    });
  }
}

function spawnScoreParticles(x, y) {
  for (let i = 0; i < 8; i++) {
    const angle = (Math.PI * 2 * i) / 8;
    particles.push({
      x,
      y,
      vx: Math.cos(angle) * (1.5 + Math.random()),
      vy: Math.sin(angle) * (1.5 + Math.random()),
      life: 30,
      maxLife: 30,
      size: 3 + Math.random() * 2,
      color: '255,214,107',
      type: 'spark'
    });
  }
}

function spawnCollisionParticles(x, y) {
  for (let i = 0; i < 16; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 1 + Math.random() * 4;
    particles.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 1,
      life: 40 + Math.random() * 20,
      maxLife: 60,
      size: 3 + Math.random() * 4,
      color: i % 2 === 0 ? '200,140,80' : '160,100,50',
      type: 'chunk'
    });
  }
}

function updateParticles() {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x += p.vx;
    p.y += p.vy;
    if (p.type === 'chunk') p.vy += 0.15;
    p.life--;
    if (p.life <= 0) particles.splice(i, 1);
  }
}

function drawParticles() {
  for (const p of particles) {
    const alpha = Math.max(0, p.life / p.maxLife);
    ctx.fillStyle = `rgba(${p.color},${alpha})`;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
    ctx.fill();
  }
}

/* ---------------- Score / HUD ---------------- */

function updateScoreDisplay(animate) {
  scoreDisplay.textContent = score;
  if (animate) {
    scoreDisplay.classList.remove('pop');
    void scoreDisplay.offsetWidth;
    scoreDisplay.classList.add('pop');
  }
}

function addScore(x, y) {
  score++;
  updateScoreDisplay(true);
  sfxPoint();
  spawnScoreParticles(x, y);

  if (score > bestScore) {
    bestScore = score;
    localStorage.setItem(HIGH_SCORE_KEY, String(bestScore));
    bestValueEl.textContent = bestScore;
    if (!newHighAchievedThisRun) {
      newHighAchievedThisRun = true;
      newHighBanner.classList.remove('hidden');
      void newHighBanner.offsetWidth;
      newHighBanner.style.animation = 'none';
      void newHighBanner.offsetWidth;
      newHighBanner.style.animation = '';
      sfxHighScore();
      setTimeout(() => newHighBanner.classList.add('hidden'), 1400);
    }
  }
}

function getMedal(s) {
  if (s >= 100) return { label: 'POTATO GOD', emoji: '👑' };
  if (s >= 50) return { label: 'GOLD', emoji: '🥇' };
  if (s >= 25) return { label: 'SILVER', emoji: '🥈' };
  if (s >= 10) return { label: 'BRONZE', emoji: '🥉' };
  return null;
}

/* ---------------- Collision ---------------- */

function checkCollision() {
  const gH = groundHeight();
  const r = player.radius - 5;

  if (player.y - r < 0) return true;
  if (player.y + r > GAME_H - gH) return true;

  const px0 = player.x - r;
  const px1 = player.x + r;
  const py0 = player.y - r;
  const py1 = player.y + r;

  for (const o of obstacles) {
    if (o.x + o.width < px0 || o.x > px1) continue;

    const topRectBottom = o.gapY - o.gapHeight / 2;
    const bottomRectTop = o.gapY + o.gapHeight / 2;

    const overlapsTop = py0 < topRectBottom;
    const overlapsBottom = py1 > bottomRectTop;

    if (overlapsTop || overlapsBottom) {
      return true;
    }
  }
  return false;
}

/* ---------------- Update ---------------- */

function update(dt) {
  const { speed } = difficultyForScore(score);

  player.vy += GRAVITY;
  if (player.vy > MAX_FALL_SPEED) player.vy = MAX_FALL_SPEED;
  player.y += player.vy;

  const targetAngle = player.vy < 0
    ? Math.max(-0.5, player.vy * 0.06)
    : Math.min(1.4, player.vy * 0.09);
  player.angle += (targetAngle - player.angle) * 0.25;
  player.wingPhase += 0.35;

  for (const o of obstacles) {
    o.x -= speed;
    o.wobble += 0.02;
  }

  while (obstacles.length && obstacles[0].x + obstacles[0].width < -20) {
    obstacles.shift();
  }

  const lastObstacle = obstacles[obstacles.length - 1];
  if (lastObstacle && lastObstacle.x < GAME_W - OBSTACLE_SPACING) {
    spawnObstacle();
  }

  for (const o of obstacles) {
    if (!o.passed && o.x + o.width < player.x) {
      o.passed = true;
      addScore(player.x, player.y);
    }
  }

  for (const c of clouds) {
    c.x -= c.speed;
    if (c.x < -80) {
      c.x = GAME_W + 80;
      c.y = 20 + Math.random() * (GAME_H * 0.4);
    }
  }

  groundOffset = ((groundOffset || 0) - speed) % 40;

  updateParticles();

  if (checkCollision()) {
    triggerGameOver();
  }
}

/* ---------------- Game over ---------------- */

function triggerGameOver() {
  state = 'gameover';
  shakeTime = 18;
  shakeMagnitude = 8;
  sfxGameOver();
  spawnCollisionParticles(player.x, player.y);

  setTimeout(() => {
    finalScoreEl.textContent = score;
    finalBestEl.textContent = bestScore;

    const msg = GAMEOVER_MESSAGES[Math.floor(Math.random() * GAMEOVER_MESSAGES.length)];
    gameoverMessageEl.textContent = `"${msg}"`;

    const medal = getMedal(score);
    if (medal) {
      medalDisplayEl.textContent = `${medal.emoji} ${medal.label}`;
      medalDisplayEl.classList.remove('hidden');
    } else {
      medalDisplayEl.classList.add('hidden');
    }

    gameoverScreen.classList.remove('hidden');
    hud.classList.add('hidden');
  }, 350);
}

/* ---------------- Drawing ---------------- */

function drawBackground() {
  const grad = ctx.createLinearGradient(0, 0, 0, GAME_H);
  grad.addColorStop(0, '#5fb8e0');
  grad.addColorStop(1, '#a9e0f0');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, GAME_W, GAME_H);

  for (const c of clouds) {
    drawCloud(c.x, c.y, c.scale);
  }
}

function drawCloud(x, y, scale) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.beginPath();
  ctx.arc(0, 0, 16, 0, Math.PI * 2);
  ctx.arc(16, -6, 14, 0, Math.PI * 2);
  ctx.arc(30, 0, 16, 0, Math.PI * 2);
  ctx.arc(14, 8, 18, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawGround() {
  const gH = groundHeight();
  const y = GAME_H - gH;

  const grad = ctx.createLinearGradient(0, y, 0, GAME_H);
  grad.addColorStop(0, '#b98a4a');
  grad.addColorStop(1, '#8a6033');
  ctx.fillStyle = grad;
  ctx.fillRect(0, y, GAME_W, gH);

  ctx.fillStyle = '#7ec850';
  ctx.fillRect(0, y, GAME_W, 6);

  ctx.fillStyle = 'rgba(0,0,0,0.12)';
  const stripeW = 40;
  const offset = groundOffset || 0;
  for (let x = offset; x < GAME_W + stripeW; x += stripeW) {
    ctx.fillRect(x, y + 6, stripeW / 2, gH - 6);
  }
}

function drawPlayer() {
  ctx.save();
  ctx.translate(player.x, player.y);
  ctx.rotate(player.angle);

  // shadow
  ctx.save();
  ctx.globalAlpha = 0.15;
  ctx.fillStyle = '#000';
  ctx.beginPath();
  ctx.ellipse(0, player.radius + 4, player.radius * 0.9, 5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // wings
  const wingFlap = Math.sin(player.wingPhase) * 10;
  ctx.fillStyle = '#e8b84b';
  ctx.beginPath();
  ctx.ellipse(-6, 2 + wingFlap * 0.2, 12, 6, -0.4 + wingFlap * 0.03, 0, Math.PI * 2);
  ctx.fill();

  // body (potato)
  const bodyGrad = ctx.createRadialGradient(-6, -8, 4, 0, 0, 22);
  bodyGrad.addColorStop(0, '#f0c987');
  bodyGrad.addColorStop(1, '#c98a3f');
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.ellipse(0, 0, 19, 15, 0, 0, Math.PI * 2);
  ctx.fill();

  // potato spots
  ctx.fillStyle = 'rgba(120,70,20,0.35)';
  ctx.beginPath();
  ctx.ellipse(-7, 5, 2.4, 1.8, 0, 0, Math.PI * 2);
  ctx.ellipse(6, -4, 1.8, 1.4, 0, 0, Math.PI * 2);
  ctx.ellipse(3, 7, 1.6, 1.2, 0, 0, Math.PI * 2);
  ctx.fill();

  // propeller hat
  ctx.strokeStyle = '#6b4a2a';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(2, -14);
  ctx.lineTo(2, -22);
  ctx.stroke();

  const propAngle = player.wingPhase * 3;
  ctx.save();
  ctx.translate(2, -22);
  ctx.rotate(propAngle);
  ctx.fillStyle = '#ff6b6b';
  ctx.beginPath();
  ctx.ellipse(-9, 0, 9, 2.5, 0, 0, Math.PI * 2);
  ctx.ellipse(9, 0, 9, 2.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#6b4a2a';
  ctx.beginPath();
  ctx.arc(2, -22, 2.5, 0, Math.PI * 2);
  ctx.fill();

  // eyes
  ctx.fillStyle = '#2b2b2b';
  ctx.beginPath();
  ctx.arc(8, -3, 2.2, 0, Math.PI * 2);
  ctx.arc(8, 3, 2.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(8.7, -3.7, 0.8, 0, Math.PI * 2);
  ctx.arc(8.7, 2.3, 0.8, 0, Math.PI * 2);
  ctx.fill();

  // little worried mouth
  ctx.strokeStyle = '#5a3a1a';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(9, 8, 3, 0.2, Math.PI - 0.2);
  ctx.stroke();

  ctx.restore();
}

function drawObstacle(o) {
  const gH = groundHeight();
  const topH = o.gapY - o.gapHeight / 2;
  const bottomY = o.gapY + o.gapHeight / 2;
  const bottomH = GAME_H - gH - bottomY;

  if (o.type === 'shelf') {
    drawShelf(o.x, 0, o.width, topH, true);
    drawShelf(o.x, bottomY, o.width, bottomH, false);
  } else if (o.type === 'cart') {
    drawCartStack(o.x, 0, o.width, topH, true);
    drawCartStack(o.x, bottomY, o.width, bottomH, false);
  } else if (o.type === 'ketchup') {
    drawKetchup(o.x, 0, o.width, topH, true);
    drawKetchup(o.x, bottomY, o.width, bottomH, false);
  } else {
    drawVeggie(o.x, 0, o.width, topH, true, o.wobble);
    drawVeggie(o.x, bottomY, o.width, bottomH, false, o.wobble + 1.5);
  }
}

function drawShelf(x, y, w, h, isTop) {
  if (h <= 0) return;
  ctx.fillStyle = '#8a6a4a';
  ctx.fillRect(x, y, w, h);

  const capH = 10;
  ctx.fillStyle = '#6b4d33';
  ctx.fillRect(x - 4, isTop ? y + h - capH : y, w + 8, capH);

  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  for (let i = 0; i < 3; i++) {
    ctx.fillRect(x + 6, y + 12 + i * ((h - 24) / 3 > 0 ? (h - 24) / 3 : 0), w - 12, 4);
  }

  const items = ['#e74c3c', '#2ecc71', '#f1c40f', '#e67e22'];
  const rows = Math.max(1, Math.floor(h / 26));
  for (let r = 0; r < rows; r++) {
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = items[(r + i) % items.length];
      const bx = x + 8 + i * ((w - 16) / 3);
      const by = y + 16 + r * 26;
      if (by + 10 < y + h) {
        ctx.fillRect(bx, by, (w - 16) / 3 - 4, 10);
      }
    }
  }
}

function drawCartStack(x, y, w, h, isTop) {
  if (h <= 0) return;
  ctx.strokeStyle = '#9aa5ad';
  ctx.lineWidth = 3;
  ctx.fillStyle = 'rgba(154,165,173,0.25)';
  ctx.fillRect(x + 4, y, w - 8, h);

  const gridSize = 12;
  ctx.beginPath();
  for (let gy = y; gy < y + h; gy += gridSize) {
    ctx.moveTo(x + 4, gy);
    ctx.lineTo(x + w - 4, gy);
  }
  for (let gx = x + 4; gx < x + w - 4; gx += gridSize) {
    ctx.moveTo(gx, y);
    ctx.lineTo(gx, y + h);
  }
  ctx.stroke();

  ctx.fillStyle = '#7d8891';
  const wheelY = isTop ? y + h - 8 : y + 8;
  ctx.beginPath();
  ctx.arc(x + 10, wheelY, 6, 0, Math.PI * 2);
  ctx.arc(x + w - 10, wheelY, 6, 0, Math.PI * 2);
  ctx.fill();
}

function drawKetchup(x, y, w, h, isTop) {
  if (h <= 0) return;
  const bodyX = x + w * 0.15;
  const bodyW = w * 0.7;

  ctx.fillStyle = '#c0392b';
  ctx.beginPath();
  ctx.moveTo(bodyX, isTop ? y + h : y);
  ctx.lineTo(bodyX, isTop ? y + h * 0.25 : y + h * 0.75);
  ctx.quadraticCurveTo(bodyX, isTop ? y + h * 0.12 : y + h * 0.88, bodyX + bodyW * 0.3, isTop ? y + h * 0.1 : y + h * 0.9);
  ctx.lineTo(bodyX + bodyW * 0.3, isTop ? y : y + h);
  ctx.lineTo(bodyX + bodyW * 0.7, isTop ? y : y + h);
  ctx.lineTo(bodyX + bodyW * 0.7, isTop ? y + h * 0.1 : y + h * 0.9);
  ctx.quadraticCurveTo(bodyX + bodyW, isTop ? y + h * 0.12 : y + h * 0.88, bodyX + bodyW, isTop ? y + h * 0.25 : y + h * 0.75);
  ctx.lineTo(bodyX + bodyW, isTop ? y + h : y);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.beginPath();
  ctx.ellipse(bodyX + bodyW * 0.5, isTop ? y + h * 0.55 : y + h * 0.45, bodyW * 0.28, h * 0.16, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#fff';
  ctx.font = 'bold 9px Arial';
  ctx.textAlign = 'center';
  ctx.fillText('SPUD', bodyX + bodyW / 2, isTop ? y + h * 0.55 : y + h * 0.45);

  ctx.fillStyle = '#7a1f1f';
  ctx.fillRect(bodyX + bodyW * 0.3, isTop ? y + h - 6 : y, bodyW * 0.4, 6);
}

function drawVeggie(x, y, w, h, isTop, wobble) {
  if (h <= 0) return;
  const cx = x + w / 2;
  const bulge = Math.sin(wobble) * 4;

  ctx.fillStyle = '#8e44ad';
  ctx.beginPath();
  if (isTop) {
    ctx.moveTo(x + 6, y);
    ctx.quadraticCurveTo(x - bulge, y + h * 0.5, x + 10, y + h);
    ctx.lineTo(x + w - 10, y + h);
    ctx.quadraticCurveTo(x + w + bulge, y + h * 0.5, x + w - 6, y);
  } else {
    ctx.moveTo(x + 6, y + h);
    ctx.quadraticCurveTo(x - bulge, y + h * 0.5, x + 10, y);
    ctx.lineTo(x + w - 10, y);
    ctx.quadraticCurveTo(x + w + bulge, y + h * 0.5, x + w - 6, y + h);
  }
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = 'rgba(255,255,255,0.15)';
  ctx.beginPath();
  ctx.ellipse(cx - 6, isTop ? y + h * 0.3 : y + h * 0.7, 5, h * 0.25, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#2c3e50';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx - 6, isTop ? y + h - 14 : y + 14, 2, 0, Math.PI * 2);
  ctx.arc(cx + 6, isTop ? y + h - 14 : y + 14, 2, 0, Math.PI * 2);
  ctx.stroke();
}

function draw() {
  ctx.clearRect(0, 0, GAME_W, GAME_H);

  ctx.save();
  if (shakeTime > 0) {
    const dx = (Math.random() - 0.5) * shakeMagnitude;
    const dy = (Math.random() - 0.5) * shakeMagnitude;
    ctx.translate(dx, dy);
    shakeTime--;
    shakeMagnitude *= 0.92;
  }

  drawBackground();

  for (const o of obstacles) {
    drawObstacle(o);
  }

  drawGround();
  drawParticles();

  if (state !== 'start') {
    drawPlayer();
  }

  ctx.restore();
}

/* ---------------- Main loop ---------------- */

function loop(timestamp) {
  const dt = timestamp - lastTime;
  lastTime = timestamp;

  if (state === 'playing') {
    update(dt);
  } else if (state === 'gameover') {
    updateParticles();
    for (const c of clouds) {
      c.x -= c.speed * 0.3;
    }
  } else if (state === 'start') {
    for (const c of clouds) {
      c.x -= c.speed;
      if (c.x < -80) c.x = GAME_W + 80;
    }
  }

  draw();
  animationId = requestAnimationFrame(loop);
}

/* ---------------- Init ---------------- */

function init() {
  resize();
  player = createPlayer();
  obstacles = [];
  particles = [];
  clouds = createClouds();
  groundOffset = 0;

  hud.classList.add('hidden');
  startScreen.classList.remove('hidden');

  animationId = requestAnimationFrame(loop);
}

init();
