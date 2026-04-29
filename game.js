(function () {
  "use strict";

  // ─── DOM refs ────────────────────────────────────────────────
  const canvas = document.getElementById("game-canvas");
  const ctx = canvas.getContext("2d");
  const startBtn = document.getElementById("start-btn");
  const pauseBtn = document.getElementById("pause-btn");
  const overlay = document.getElementById("game-overlay");
  const overlayTitle = document.getElementById("overlay-title");
  const overlayMsg = document.getElementById("overlay-message");
  const overlaySub = document.getElementById("overlay-sub");
  const scoreDisplay = document.getElementById("score-display");
  const livesDisplay = document.getElementById("lives-display");
  const levelDisplay = document.getElementById("level-display");
  const enemiesDisplay = document.getElementById("enemies-display");

  // ─── Constants ───────────────────────────────────────────────
  const COLS = 26;
  const ROWS = 26;
  const CELL = 24; // px per tile (26×24 = 624)
  const TANK_SIZE = 20; // slightly smaller than cell for corridor navigation
  const BULLET_SIZE = 6;
  const BULLET_SPEED = 6;
  const PLAYER_SPEED = 2.2;
  const ENEMY_SPEED_BASE = 1.0;
  const ENEMY_SPEED_FAST = 1.8;
  const ENEMY_SPEED_HEAVY = 0.7;

  const TILE_EMPTY = 0;
  const TILE_BRICK = 1;
  const TILE_STEEL = 2;
  const TILE_WATER = 3;
  const TILE_GRASS = 4;
  const TILE_BASE = 5;

  const DIR_UP = 0;
  const DIR_RIGHT = 1;
  const DIR_DOWN = 2;
  const DIR_LEFT = 3;
  const DIR_VECTORS = [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ];

  const STATE_IDLE = "idle";
  const STATE_PLAYING = "playing";
  const STATE_PAUSED = "paused";
  const STATE_WIN = "win";
  const STATE_LOSE = "lose";

  // ─── Audio (Web Audio API synthesis) ─────────────────────────
  let audioCtx = null;
  function initAudio() {
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (audioCtx.state === "suspended") audioCtx.resume();
  }
  function playTone(freq, duration, type, vol, rampDown) {
    if (!audioCtx) return;
    const t = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type || "square";
    osc.frequency.setValueAtTime(freq, t);
    gain.gain.setValueAtTime(vol || 0.08, t);
    if (rampDown !== false) gain.gain.exponentialRampToValueAtTime(0.001, t + duration);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(t);
    osc.stop(t + duration);
  }
  function sfxShoot() { playTone(800, 0.08, "square", 0.06); playTone(400, 0.06, "sawtooth", 0.04); }
  function sfxHit() { playTone(120, 0.18, "sawtooth", 0.1); playTone(60, 0.25, "triangle", 0.12); }
  function sfxExplosion() { playTone(80, 0.35, "sawtooth", 0.15); playTone(40, 0.4, "square", 0.12); }
  function sfxWin() { playTone(523, 0.12, "square", 0.08); setTimeout(() => playTone(659, 0.12, "square", 0.08), 120); setTimeout(() => playTone(784, 0.2, "square", 0.08), 240); }
  function sfxLose() { playTone(200, 0.3, "sawtooth", 0.1); setTimeout(() => playTone(150, 0.3, "sawtooth", 0.1), 250); setTimeout(() => playTone(100, 0.5, "triangle", 0.12), 450); }

  // ─── Input ───────────────────────────────────────────────────
  const keys = {};
  let inputFrozen = true;
  window.addEventListener("keydown", (e) => {
    keys[e.key] = true;
    if (e.key === "Enter") { e.preventDefault(); handleEnter(); }
    if (e.key === " ") { e.preventDefault(); }
    if (e.key === "p" || e.key === "P") { e.preventDefault(); togglePause(); }
  });
  window.addEventListener("keyup", (e) => { keys[e.key] = false; });

  function isDown(key) { return !!keys[key]; }
  function consume(key) { const v = keys[key]; keys[key] = false; return v; }

  function handleEnter() {
    if (gameState === STATE_IDLE) startGame();
    else if (gameState === STATE_WIN) nextLevel();
    else if (gameState === STATE_LOSE) {
      if (lives > 0) continueAfterDeath();
      else startGame(); // full restart
    }
  }

  // ─── Level maps (26×26) ──────────────────────────────────────
  // Encoding: 0=empty 1=brick 2=steel 3=water 4=grass 5=base
  function emptyMap() {
    return Array.from({ length: ROWS }, () => new Array(COLS).fill(0));
  }

  function placeBase(map) {
    map[24][12] = TILE_BASE;
    map[24][13] = TILE_BASE;
    map[25][12] = TILE_BASE;
    map[25][13] = TILE_BASE;
    // Brick walls around base
    for (let r = 23; r <= 25; r++) {
      for (let c = 11; c <= 14; c++) {
        if (map[r][c] === TILE_EMPTY) map[r][c] = TILE_BRICK;
      }
    }
    map[23][11] = TILE_EMPTY; map[23][14] = TILE_EMPTY; // gaps
  }

  function fillRect(map, r1, c1, r2, c2, tile) {
    for (let r = r1; r <= r2; r++)
      for (let c = c1; c <= c2; c++)
        map[r][c] = tile;
  }

  function buildLevel1() {
    const m = emptyMap();
    placeBase(m);
    // Brick clusters
    fillRect(m, 1, 1, 3, 4, TILE_BRICK);
    fillRect(m, 1, 8, 2, 11, TILE_BRICK);
    fillRect(m, 1, 14, 2, 17, TILE_BRICK);
    fillRect(m, 1, 21, 3, 24, TILE_BRICK);
    fillRect(m, 5, 4, 7, 7, TILE_BRICK);
    fillRect(m, 5, 18, 7, 21, TILE_BRICK);
    fillRect(m, 9, 0, 10, 3, TILE_BRICK);
    fillRect(m, 9, 12, 10, 13, TILE_STEEL);
    fillRect(m, 9, 22, 10, 25, TILE_BRICK);
    fillRect(m, 13, 5, 13, 8, TILE_BRICK);
    fillRect(m, 13, 17, 13, 20, TILE_BRICK);
    fillRect(m, 16, 0, 17, 2, TILE_BRICK);
    fillRect(m, 16, 7, 17, 9, TILE_BRICK);
    fillRect(m, 16, 14, 17, 18, TILE_BRICK);
    fillRect(m, 16, 23, 17, 25, TILE_BRICK);
    fillRect(m, 19, 3, 20, 5, TILE_BRICK);
    fillRect(m, 19, 10, 20, 15, TILE_STEEL);
    fillRect(m, 19, 20, 20, 22, TILE_BRICK);
    // Water
    fillRect(m, 7, 10, 8, 15, TILE_WATER);
    // Grass
    fillRect(m, 11, 1, 12, 4, TILE_GRASS);
    fillRect(m, 11, 21, 12, 24, TILE_GRASS);
    fillRect(m, 14, 9, 15, 16, TILE_GRASS);
    return m;
  }

  function buildLevel2() {
    const m = emptyMap();
    placeBase(m);
    fillRect(m, 0, 0, 0, 25, TILE_BRICK);
    fillRect(m, 25, 0, 25, 25, TILE_BRICK);
    fillRect(m, 1, 0, 24, 0, TILE_BRICK);
    fillRect(m, 1, 25, 24, 25, TILE_BRICK);
    // Clear spawn areas
    fillRect(m, 0, 0, 2, 1, TILE_EMPTY);
    fillRect(m, 0, 11, 2, 14, TILE_EMPTY);
    fillRect(m, 0, 24, 2, 25, TILE_EMPTY);
    // Inner structures
    fillRect(m, 3, 3, 5, 6, TILE_STEEL);
    fillRect(m, 3, 19, 5, 22, TILE_STEEL);
    fillRect(m, 4, 9, 6, 16, TILE_BRICK);
    fillRect(m, 8, 3, 10, 5, TILE_BRICK);
    fillRect(m, 8, 20, 10, 22, TILE_BRICK);
    fillRect(m, 10, 8, 12, 11, TILE_WATER);
    fillRect(m, 10, 14, 12, 17, TILE_WATER);
    fillRect(m, 14, 0, 14, 4, TILE_BRICK);
    fillRect(m, 14, 21, 14, 25, TILE_BRICK);
    fillRect(m, 17, 5, 18, 9, TILE_BRICK);
    fillRect(m, 17, 16, 18, 20, TILE_BRICK);
    fillRect(m, 20, 1, 21, 6, TILE_BRICK);
    fillRect(m, 20, 19, 21, 24, TILE_BRICK);
    fillRect(m, 15, 10, 16, 15, TILE_GRASS);
    fillRect(m, 22, 8, 22, 17, TILE_GRASS);
    return m;
  }

  function buildLevel3() {
    const m = emptyMap();
    placeBase(m);
    // Fortress around base
    fillRect(m, 22, 10, 25, 10, TILE_STEEL);
    fillRect(m, 22, 15, 25, 15, TILE_STEEL);
    fillRect(m, 22, 11, 22, 14, TILE_STEEL);
    // Maze-like structures
    fillRect(m, 2, 2, 4, 5, TILE_STEEL);
    fillRect(m, 2, 20, 4, 23, TILE_STEEL);
    fillRect(m, 3, 8, 5, 8, TILE_BRICK);
    fillRect(m, 3, 17, 5, 17, TILE_BRICK);
    fillRect(m, 6, 1, 6, 4, TILE_BRICK);
    fillRect(m, 6, 12, 6, 13, TILE_BRICK);
    fillRect(m, 6, 21, 6, 24, TILE_BRICK);
    fillRect(m, 8, 5, 9, 9, TILE_WATER);
    fillRect(m, 8, 16, 9, 20, TILE_WATER);
    fillRect(m, 11, 0, 12, 3, TILE_BRICK);
    fillRect(m, 11, 10, 12, 15, TILE_STEEL);
    fillRect(m, 11, 22, 12, 25, TILE_BRICK);
    fillRect(m, 14, 4, 15, 9, TILE_BRICK);
    fillRect(m, 14, 16, 15, 21, TILE_BRICK);
    fillRect(m, 17, 0, 17, 5, TILE_BRICK);
    fillRect(m, 17, 11, 18, 14, TILE_BRICK);
    fillRect(m, 17, 20, 17, 25, TILE_BRICK);
    fillRect(m, 20, 2, 20, 7, TILE_GRASS);
    fillRect(m, 20, 18, 20, 23, TILE_GRASS);
    fillRect(m, 9, 11, 10, 14, TILE_GRASS);
    return m;
  }

  const LEVELS = [buildLevel1, buildLevel2, buildLevel3];

  // ─── Game state ──────────────────────────────────────────────
  let gameState = STATE_IDLE;
  let mapData = emptyMap();
  let player = null;
  let enemies = [];
  let bullets = [];
  let explosions = [];
  let score = 0;
  let lives = 3;
  let level = 1;
  let enemiesRemaining = 0;
  let enemiesPerLevel = 0;
  let enemySpawnTimer = 0;
  let enemySpawnInterval = 90; // frames
  let frameCount = 0;
  let animFrameId = null;

  // ─── Helpers ─────────────────────────────────────────────────
  function cellRect(r, c) {
    return { x: c * CELL, y: r * CELL, w: CELL, h: CELL };
  }

  function rectsOverlap(a, b) {
    return (
      a.x < b.x + b.w &&
      a.x + a.w > b.x &&
      a.y < b.y + b.h &&
      a.y + a.h > b.y
    );
  }

  function tankRect(tank) {
    const half = TANK_SIZE / 2;
    return { x: tank.x - half, y: tank.y - half, w: TANK_SIZE, h: TANK_SIZE };
  }

  function collidesWithMap(x, y) {
    const half = TANK_SIZE / 2;
    const left = x - half;
    const top = y - half;
    const right = x + half;
    const bottom = y + half;

    const c1 = Math.floor(left / CELL);
    const r1 = Math.floor(top / CELL);
    const c2 = Math.floor((right - 0.01) / CELL);
    const r2 = Math.floor((bottom - 0.01) / CELL);

    for (let r = r1; r <= r2; r++) {
      for (let c = c1; c <= c2; c++) {
        if (r < 0 || r >= ROWS || c < 0 || c >= COLS) return true; // border
        const tile = mapData[r][c];
        if (tile === TILE_BRICK || tile === TILE_STEEL || tile === TILE_WATER || tile === TILE_BASE) {
          return true;
        }
      }
    }
    return false;
  }

  function wrapMapBounds(x, y) {
    const half = TANK_SIZE / 2;
    return {
      x: Math.max(half, Math.min(COLS * CELL - half, x)),
      y: Math.max(half, Math.min(ROWS * CELL - half, y)),
    };
  }

  // ─── Bullet ──────────────────────────────────────────────────
  function createBullet(x, y, dir, isPlayer) {
    return {
      x,
      y,
      dir,
      speed: isPlayer ? BULLET_SPEED * 1.2 : BULLET_SPEED * 0.8,
      isPlayer,
      alive: true,
    };
  }

  function updateBullet(b) {
    if (!b.alive) return;
    const v = DIR_VECTORS[b.dir];
    b.x += v[0] * b.speed;
    b.y += v[1] * b.speed;

    // Out of bounds
    if (b.x < 0 || b.x > COLS * CELL || b.y < 0 || b.y > ROWS * CELL) {
      b.alive = false;
      return;
    }

    // Hit map
    const col = Math.floor(b.x / CELL);
    const row = Math.floor(b.y / CELL);
    if (row >= 0 && row < ROWS && col >= 0 && col < COLS) {
      const tile = mapData[row][col];
      if (tile === TILE_BRICK) {
        mapData[row][col] = TILE_EMPTY;
        b.alive = false;
        spawnExplosion(b.x, b.y, false);
        return;
      }
      if (tile === TILE_STEEL) {
        b.alive = false;
        spawnExplosion(b.x, b.y, false);
        sfxHit();
        return;
      }
      if (tile === TILE_BASE) {
        mapData[row][col] = TILE_EMPTY;
        b.alive = false;
        spawnExplosion(b.x, b.y, true);
        sfxExplosion();
        // Destroy entire base
        for (let r = 24; r <= 25; r++)
          for (let c = 12; c <= 13; c++)
            if (mapData[r] && mapData[r][c] === TILE_BASE) mapData[r][c] = TILE_EMPTY;
        return;
      }
    }
  }

  function bulletRect(b) {
    const half = BULLET_SIZE / 2;
    return { x: b.x - half, y: b.y - half, w: BULLET_SIZE, h: BULLET_SIZE };
  }

  // ─── Explosion ───────────────────────────────────────────────
  function spawnExplosion(x, y, big) {
    explosions.push({
      x,
      y,
      life: big ? 25 : 14,
      maxLife: big ? 25 : 14,
      big,
    });
    if (big) sfxExplosion(); else sfxHit();
  }

  function updateExplosions() {
    for (const e of explosions) e.life--;
    explosions = explosions.filter((e) => e.life > 0);
  }

  // ─── Tank ────────────────────────────────────────────────────
  function createTank(x, y, dir, color, speed) {
    return {
      x,
      y,
      dir,
      color,
      speed,
      moving: false,
      shootCooldown: 0,
      alive: true,
      hp: 1,
      type: "basic",
    };
  }

  function tankMove(tank, dir) {
    tank.dir = dir;
    tank.moving = true;
    const v = DIR_VECTORS[dir];
    const nx = tank.x + v[0] * tank.speed;
    const ny = tank.y + v[1] * tank.speed;
    if (!collidesWithMap(nx, ny)) {
      tank.x = nx;
      tank.y = ny;
    }
    // Wrap to bounds
    const clamped = wrapMapBounds(tank.x, tank.y);
    tank.x = clamped.x;
    tank.y = clamped.y;
  }

  function tankShoot(tank, isPlayer) {
    if (tank.shootCooldown > 0) return null;
    const v = DIR_VECTORS[tank.dir];
    const bx = tank.x + v[0] * (TANK_SIZE / 2 + 4);
    const by = tank.y + v[1] * (TANK_SIZE / 2 + 4);
    tank.shootCooldown = isPlayer ? 18 : 50;
    return createBullet(bx, by, tank.dir, isPlayer);
  }

  // Check if two tanks overlap
  function tanksOverlap(a, b) {
    const ra = tankRect(a);
    const rb = tankRect(b);
    return rectsOverlap(ra, rb);
  }

  // ─── Enemy AI ────────────────────────────────────────────────
  function updateEnemyAI(enemy) {
    if (!enemy.alive) return;
    if (enemy.shootCooldown > 0) enemy.shootCooldown--;

    // Random direction change
    if (enemy.aiChangeTimer === undefined) enemy.aiChangeTimer = 0;
    enemy.aiChangeTimer--;
    if (enemy.aiChangeTimer <= 0) {
      // Prefer facing toward player sometimes
      if (player && player.alive && Math.random() < 0.35) {
        const dx = player.x - enemy.x;
        const dy = player.y - enemy.y;
        if (Math.abs(dx) > Math.abs(dy)) {
          enemy.aiDir = dx > 0 ? DIR_RIGHT : DIR_LEFT;
        } else {
          enemy.aiDir = dy > 0 ? DIR_DOWN : DIR_UP;
        }
      } else {
        enemy.aiDir = Math.floor(Math.random() * 4);
      }
      enemy.aiChangeTimer = 30 + Math.floor(Math.random() * 50);
    }

    // Move
    const v = DIR_VECTORS[enemy.aiDir];
    const nx = enemy.x + v[0] * enemy.speed;
    const ny = enemy.y + v[1] * enemy.speed;
    enemy.dir = enemy.aiDir;
    if (!collidesWithMap(nx, ny)) {
      enemy.x = nx;
      enemy.y = ny;
    } else {
      // Try turning
      const dirs = [enemy.aiDir, (enemy.aiDir + 1) % 4, (enemy.aiDir + 3) % 4, (enemy.aiDir + 2) % 4];
      let moved = false;
      for (const d of dirs) {
        const dv = DIR_VECTORS[d];
        const tx = enemy.x + dv[0] * enemy.speed;
        const ty = enemy.y + dv[1] * enemy.speed;
        if (!collidesWithMap(tx, ty)) {
          enemy.aiDir = d;
          enemy.dir = d;
          enemy.x = tx;
          enemy.y = ty;
          enemy.aiChangeTimer = 10 + Math.floor(Math.random() * 40);
          moved = true;
          break;
        }
      }
      if (!moved) {
        enemy.aiDir = dirs[Math.floor(Math.random() * 4)];
        enemy.aiChangeTimer = 5;
      }
    }
    const clamped = wrapMapBounds(enemy.x, enemy.y);
    enemy.x = clamped.x;
    enemy.y = clamped.y;

    // Shoot occasionally
    if (enemy.shootCooldown <= 0 && Math.random() < 0.018) {
      const bullet = tankShoot(enemy, false);
      if (bullet) {
        bullets.push(bullet);
        if (Math.random() < 0.4) sfxShoot();
      }
    }
  }

  // ─── Collision resolution between tanks ──────────────────────
  function resolveTankCollisions() {
    const allTanks = player && player.alive ? [player, ...enemies] : [...enemies];
    for (let i = 0; i < allTanks.length; i++) {
      for (let j = i + 1; j < allTanks.length; j++) {
        if (!allTanks[i].alive || !allTanks[j].alive) continue;
        if (tanksOverlap(allTanks[i], allTanks[j])) {
          // Push apart
          const dx = allTanks[j].x - allTanks[i].x;
          const dy = allTanks[j].y - allTanks[i].y;
          const dist = Math.sqrt(dx * dx + dy * dy) || 1;
          const overlap = TANK_SIZE - dist;
          if (overlap > 0) {
            const pushX = (dx / dist) * overlap * 0.55;
            const pushY = (dy / dist) * overlap * 0.55;
            if (!collidesWithMap(allTanks[i].x - pushX, allTanks[i].y - pushY)) {
              allTanks[i].x -= pushX;
              allTanks[i].y -= pushY;
            }
            if (!collidesWithMap(allTanks[j].x + pushX, allTanks[j].y + pushY)) {
              allTanks[j].x += pushX;
              allTanks[j].y += pushY;
            }
          }
        }
      }
    }
  }

  // ─── Enemy spawning ──────────────────────────────────────────
  const ENEMY_SPAWNS = [
    { x: 1.5 * CELL, y: 0.5 * CELL },
    { x: 13 * CELL, y: 0.5 * CELL },
    { x: 24.5 * CELL, y: 0.5 * CELL },
  ];

  function spawnEnemy() {
    if (enemiesRemaining <= 0) return;
    // Pick a spawn point that's clear
    const shuffled = ENEMY_SPAWNS.slice().sort(() => Math.random() - 0.5);
    for (const sp of shuffled) {
      if (collidesWithMap(sp.x, sp.y)) continue;
      const blocked = enemies.some(
        (e) => e.alive && Math.abs(e.x - sp.x) < TANK_SIZE && Math.abs(e.y - sp.y) < TANK_SIZE
      );
      if (blocked) continue;
      if (player && player.alive && Math.abs(player.x - sp.x) < TANK_SIZE && Math.abs(player.y - sp.y) < TANK_SIZE) continue;

      // Determine type
      const roll = Math.random();
      let hp, speed, color;
      if (roll < 0.5) {
        hp = 1; speed = ENEMY_SPEED_BASE; color = "#cc4444";
      } else if (roll < 0.8) {
        hp = 1; speed = ENEMY_SPEED_FAST; color = "#ee8833";
      } else {
        hp = 2; speed = ENEMY_SPEED_HEAVY; color = "#88aa44";
      }
      const enemy = createTank(sp.x, sp.y, DIR_DOWN, color, speed);
      enemy.hp = hp;
      enemy.type = hp === 2 ? "heavy" : speed === ENEMY_SPEED_FAST ? "fast" : "basic";
      enemies.push(enemy);
      enemiesRemaining--;
      break;
    }
  }

  // ─── Rendering ───────────────────────────────────────────────
  function drawMap() {
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const tile = mapData[r][c];
        const rx = c * CELL, ry = r * CELL;
        if (tile === TILE_BRICK) {
          ctx.fillStyle = "#b5651d";
          ctx.fillRect(rx, ry, CELL, CELL);
          ctx.fillStyle = "#8b4513";
          ctx.fillRect(rx + 1, ry + 1, CELL - 2, CELL - 2);
          ctx.fillStyle = "#b5651d";
          ctx.fillRect(rx + 4, ry, CELL - 8, CELL); // horizontal mortar
          ctx.fillRect(rx, ry + 4, CELL, CELL - 8); // vertical mortar
        } else if (tile === TILE_STEEL) {
          ctx.fillStyle = "#888";
          ctx.fillRect(rx, ry, CELL, CELL);
          ctx.fillStyle = "#aaa";
          ctx.fillRect(rx + 2, ry + 2, CELL - 4, CELL - 4);
          ctx.fillStyle = "#666";
          ctx.fillRect(rx + 2, ry + 2, CELL / 2 - 3, CELL / 2 - 3);
          ctx.fillRect(rx + CELL / 2 + 1, ry + CELL / 2 + 1, CELL / 2 - 3, CELL / 2 - 3);
        } else if (tile === TILE_WATER) {
          ctx.fillStyle = "#2244aa";
          ctx.fillRect(rx, ry, CELL, CELL);
          const wave = Math.sin(frameCount * 0.1 + r + c) * 3;
          ctx.fillStyle = "#3366cc";
          ctx.fillRect(rx + 2, ry + 2 + wave, CELL - 4, 4);
          ctx.fillRect(rx + 2, ry + 10 + wave, CELL - 4, 4);
          ctx.fillRect(rx + 2, ry + 18 + wave, CELL - 4, 4);
        } else if (tile === TILE_BASE) {
          ctx.fillStyle = "#444";
          ctx.fillRect(rx, ry, CELL, CELL);
          // Eagle/flag symbol
          ctx.fillStyle = "#ffcc00";
          ctx.beginPath();
          ctx.moveTo(rx + 6, ry + 18);
          ctx.lineTo(rx + 12, ry + 4);
          ctx.lineTo(rx + 18, ry + 18);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = "#fff";
          ctx.fillRect(rx + 10, ry + 4, 4, 8);
        }
      }
    }
  }

  function drawTank(tank) {
    if (!tank.alive) return;
    const { x, y, dir, color } = tank;
    const half = TANK_SIZE / 2;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate((dir * Math.PI) / 2);

    // Tracks
    ctx.fillStyle = "#333";
    ctx.fillRect(-half, -half, half - 2, TANK_SIZE); // left track
    ctx.fillRect(2, -half, half - 2, TANK_SIZE); // right track
    // Track details
    ctx.fillStyle = "#555";
    for (let i = 0; i < 5; i++) {
      const ty = -half + 4 + i * 4.5;
      ctx.fillRect(-half, ty, half - 2, 1.5);
      ctx.fillRect(2, ty, half - 2, 1.5);
    }

    // Body
    ctx.fillStyle = color;
    ctx.fillRect(-half + 3, -half + 2, TANK_SIZE - 6, TANK_SIZE - 4);

    // Turret
    ctx.fillStyle = color;
    const darker = shadeColor(color, -30);
    ctx.fillStyle = darker;
    ctx.beginPath();
    ctx.arc(0, 0, half - 4, 0, Math.PI * 2);
    ctx.fill();

    // Barrel
    ctx.fillStyle = darker;
    ctx.fillRect(-2.5, -half - 2, 5, half + 2);

    // Hatch
    ctx.fillStyle = "#222";
    ctx.fillRect(-3, -3, 6, 6);

    // HP indicator for heavy enemies
    if (tank.hp > 1) {
      ctx.fillStyle = "#fff";
      ctx.font = "bold 11px monospace";
      ctx.textAlign = "center";
      ctx.fillText("×" + tank.hp, 0, half + 14);
    }

    ctx.restore();
  }

  function drawBullet(bullet) {
    if (!bullet.alive) return;
    ctx.fillStyle = bullet.isPlayer ? "#ff0" : "#f66";
    ctx.shadowColor = bullet.isPlayer ? "#ff0" : "#f66";
    ctx.shadowBlur = 4;
    ctx.beginPath();
    ctx.arc(bullet.x, bullet.y, BULLET_SIZE / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  function drawExplosion(e) {
    const progress = 1 - e.life / e.maxLife;
    const radius = e.big ? 18 + progress * 24 : 8 + progress * 16;
    const alpha = 1 - progress;
    ctx.fillStyle = `rgba(255,${Math.floor(200 - progress * 150)},${Math.floor(50 - progress * 50)},${alpha})`;
    ctx.beginPath();
    ctx.arc(e.x, e.y, radius, 0, Math.PI * 2);
    ctx.fill();
    // Inner white core
    ctx.fillStyle = `rgba(255,255,200,${alpha * 0.7})`;
    ctx.beginPath();
    ctx.arc(e.x, e.y, radius * 0.4, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawGrass() {
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        if (mapData[r][c] === TILE_GRASS) {
          const rx = c * CELL, ry = r * CELL;
          ctx.fillStyle = "#2d5a1e";
          ctx.fillRect(rx, ry, CELL, CELL);
          // Grass blades
          ctx.fillStyle = "#3a7a28";
          for (let i = 0; i < 6; i++) {
            const gx = rx + 2 + Math.floor(Math.random() * 10000 + r * 100 + c * 7 + i * 13) % (CELL - 4);
            const gh = 6 + ((r * 31 + c * 17 + i * 11) % 8);
            ctx.fillRect(gx, ry + CELL - gh, 1.5, gh);
          }
        }
      }
    }
  }

  function shadeColor(color, percent) {
    const num = parseInt(color.replace("#", ""), 16);
    const amt = Math.round(2.55 * percent);
    const R = Math.max(0, Math.min(255, (num >> 16) + amt));
    const G = Math.max(0, Math.min(255, ((num >> 8) & 0x00ff) + amt));
    const B = Math.max(0, Math.min(255, (num & 0x0000ff) + amt));
    return `rgb(${R},${G},${B})`;
  }

  function render() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Background
    ctx.fillStyle = "#1a1a1a";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    drawMap();

    // Draw all tanks
    for (const enemy of enemies) drawTank(enemy);
    if (player && player.alive) drawTank(player);

    // Draw bullets
    for (const b of bullets) drawBullet(b);

    // Draw explosions
    for (const e of explosions) drawExplosion(e);

    // Grass drawn on top (hides tanks)
    drawGrass();

    // Grid lines (subtle)
    ctx.strokeStyle = "rgba(255,255,255,0.04)";
    ctx.lineWidth = 0.5;
    for (let r = 0; r <= ROWS; r++) {
      ctx.beginPath();
      ctx.moveTo(0, r * CELL);
      ctx.lineTo(COLS * CELL, r * CELL);
      ctx.stroke();
    }
    for (let c = 0; c <= COLS; c++) {
      ctx.beginPath();
      ctx.moveTo(c * CELL, 0);
      ctx.lineTo(c * CELL, ROWS * CELL);
      ctx.stroke();
    }
  }

  // ─── Game flow ────────────────────────────────────────────────
  function resetLevel() {
    bullets = [];
    explosions = [];
    enemies = [];
    enemySpawnTimer = 60; // brief delay before first spawn
    enemiesRemaining = enemiesPerLevel;
  }

  function loadLevel(n) {
    const builder = LEVELS[(n - 1) % LEVELS.length];
    mapData = builder();
    enemiesPerLevel = 4 + n * 2;
    level = n;
    resetLevel();

    player = createTank(9 * CELL + CELL / 2, 24 * CELL + CELL / 2, DIR_UP, "#ffcc00", PLAYER_SPEED);
    player.shootCooldown = 0;

    updateHUD();
  }

  function startGame() {
    initAudio();
    score = 0;
    lives = 3;
    level = 1;
    gameState = STATE_PLAYING;
    inputFrozen = false;
    loadLevel(1);
    overlay.classList.remove("visible");
    overlay.classList.add("hidden");
    startBtn.textContent = "重新开始";
    pauseBtn.disabled = false;
    pauseBtn.textContent = "暂停";
    if (!animFrameId) loop();
  }

  function nextLevel() {
    level++;
    gameState = STATE_PLAYING;
    inputFrozen = false;
    loadLevel(level);
    overlay.classList.remove("visible");
    overlay.classList.add("hidden");
    pauseBtn.textContent = "暂停";
    updateHUD();
  }

  function continueAfterDeath() {
    gameState = STATE_PLAYING;
    inputFrozen = false;
    resetLevel();
    player = createTank(9 * CELL + CELL / 2, 24 * CELL + CELL / 2, DIR_UP, "#ffcc00", PLAYER_SPEED);
    overlay.classList.remove("visible");
    overlay.classList.add("hidden");
    pauseBtn.textContent = "暂停";
  }

  function togglePause() {
    if (gameState === STATE_PLAYING) {
      gameState = STATE_PAUSED;
      pauseBtn.textContent = "继续";
      showOverlay("暂停", "按 P 或点击继续", "");
    } else if (gameState === STATE_PAUSED) {
      gameState = STATE_PLAYING;
      pauseBtn.textContent = "暂停";
      overlay.classList.remove("visible");
      overlay.classList.add("hidden");
    }
  }

  function gameOver(won) {
    inputFrozen = true;
    bullets = [];
    enemies = [];
    explosions = [];

    if (won) {
      gameState = STATE_WIN;
      sfxWin();
      showOverlay("胜利！", `第 ${level} 关完成！`, `总分: ${score}  |  按 Enter 进入下一关`);
    } else {
      // Base destroyed or player died with no lives left
      gameState = STATE_LOSE;
      sfxLose();
      showOverlay("游戏结束", "基地被摧毁了...", `最终分数: ${score}  |  按 Enter 重新开始`);
      lives = 0;
    }
    updateHUD();
  }

  function showOverlay(title, msg, sub) {
    overlayTitle.textContent = title;
    overlayMsg.textContent = msg;
    overlaySub.textContent = sub;
    overlaySub.classList.toggle("hidden", !sub);
    overlay.classList.remove("hidden");
    overlay.classList.add("visible");
  }

  function updateHUD() {
    scoreDisplay.textContent = `分数: ${score}`;
    livesDisplay.textContent = `生命: ${Math.max(0, lives)}`;
    levelDisplay.textContent = `关卡: ${level}`;
    const alive = enemies.filter((e) => e.alive).length;
    enemiesDisplay.textContent = `敌人: ${alive + enemiesRemaining}`;
  }

  function handlePlayerDeath() {
    sfxExplosion();
    spawnExplosion(player.x, player.y, true);
    player.alive = false;
    player = null;
    lives--;
    inputFrozen = true;
    bullets = [];
    updateHUD();

    if (lives <= 0) {
      setTimeout(() => {
        gameState = STATE_LOSE;
        showOverlay("游戏结束", "你被击败了...", `最终分数: ${score}  |  按 Enter 重新开始`);
      }, 600);
    } else {
      setTimeout(() => {
        bullets = [];
        player = createTank(9 * CELL + CELL / 2, 24 * CELL + CELL / 2, DIR_UP, "#ffcc00", PLAYER_SPEED);
        inputFrozen = false;
        updateHUD();
      }, 800);
    }
  }

  // ─── Main loop ────────────────────────────────────────────────
  function update() {
    if (gameState !== STATE_PLAYING) return;
    frameCount++;

    // Player input
    if (player && player.alive && !inputFrozen) {
      player.shootCooldown = Math.max(0, player.shootCooldown - 1);
      let moved = false;
      if (isDown("ArrowUp") || isDown("w") || isDown("W")) { tankMove(player, DIR_UP); moved = true; }
      else if (isDown("ArrowDown") || isDown("s") || isDown("S")) { tankMove(player, DIR_DOWN); moved = true; }
      else if (isDown("ArrowLeft") || isDown("a") || isDown("A")) { tankMove(player, DIR_LEFT); moved = true; }
      else if (isDown("ArrowRight") || isDown("d") || isDown("D")) { tankMove(player, DIR_RIGHT); moved = true; }
      else { player.moving = false; }

      if (isDown(" ") || isDown("Enter")) {
        const bullet = tankShoot(player, true);
        if (bullet) { bullets.push(bullet); sfxShoot(); }
      }

      // Check if player hit by enemy bullet
      const pr = tankRect(player);
      for (const b of bullets) {
        if (!b.alive || b.isPlayer) continue;
        if (rectsOverlap(pr, bulletRect(b))) {
          b.alive = false;
          handlePlayerDeath();
          break;
        }
      }
    }

    // Enemy AI
    for (const enemy of enemies) {
      if (!enemy.alive) continue;
      updateEnemyAI(enemy);
      // Check enemy hit by player bullet
      const er = tankRect(enemy);
      for (const b of bullets) {
        if (!b.alive || !b.isPlayer) continue;
        if (rectsOverlap(er, bulletRect(b))) {
          b.alive = false;
          enemy.hp--;
          if (enemy.hp <= 0) {
            enemy.alive = false;
            spawnExplosion(enemy.x, enemy.y, true);
            score += enemy.type === "heavy" ? 300 : enemy.type === "fast" ? 200 : 100;
          } else {
            spawnExplosion(enemy.x, enemy.y, false);
          }
          break;
        }
      }
    }

    // Check if enemies hit player by collision
    if (player && player.alive) {
      for (const enemy of enemies) {
        if (!enemy.alive) continue;
        if (tanksOverlap(player, enemy)) {
          handlePlayerDeath();
          break;
        }
      }
    }

    // Update bullets
    for (const b of bullets) updateBullet(b);
    bullets = bullets.filter((b) => b.alive);

    // Update explosions
    updateExplosions();

    // Resolve tank-tank collisions
    resolveTankCollisions();

    // Remove dead enemies
    enemies = enemies.filter((e) => e.alive);

    // Spawn enemies
    if (enemiesRemaining > 0) {
      enemySpawnTimer--;
      if (enemySpawnTimer <= 0) {
        spawnEnemy();
        enemySpawnTimer = enemySpawnInterval;
      }
    }

    // Check win condition
    if (enemiesRemaining <= 0 && enemies.every((e) => !e.alive)) {
      gameOver(true);
    }

    // Check base destroyed (check before gameState could change)
    if (gameState === STATE_PLAYING) {
      let baseAlive = false;
      for (let r = 0; r < ROWS; r++)
        for (let c = 0; c < COLS; c++)
          if (mapData[r][c] === TILE_BASE) baseAlive = true;
      if (!baseAlive) gameOver(false);
    }

    updateHUD();
  }

  function loop() {
    update();
    render();
    animFrameId = requestAnimationFrame(loop);
  }

  // ─── Button handlers ─────────────────────────────────────────
  startBtn.addEventListener("click", () => {
    initAudio();
    if (gameState === STATE_IDLE || gameState === STATE_WIN || gameState === STATE_LOSE) {
      if (gameState === STATE_WIN) nextLevel();
      else if (gameState === STATE_LOSE && lives > 0) continueAfterDeath();
      else startGame();
    }
  });
  pauseBtn.addEventListener("click", togglePause);

  // ─── Initial render ──────────────────────────────────────────
  mapData = buildLevel1();
  render();
  updateHUD();
})();
