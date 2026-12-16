from __future__ import annotations

import json

from django.http import HttpRequest, HttpResponse
from django.middleware.csrf import get_token

from api.accounts.authentication import JWTCookieAuthentication
from api.models.user import User
from api.vault.models import VaultSpace

_PAGE = """<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>私密相册</title>
<style>
:root { color-scheme: light dark; --bg: #f4f1ea; --card: #ffffff; --text: #1f2328; --muted: #6b7280; --line: #e3ded4; --accent: #b8863b; --danger: #c0362c; }
@media (prefers-color-scheme: dark) { :root { --bg: #14161a; --card: #1d2025; --text: #ece9e2; --muted: #9aa1ab; --line: #2e333b; --accent: #d3a45a; --danger: #f07a6e; } }
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; }
body { background: var(--bg); color: var(--text); font-family: "Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif; display: flex; align-items: center; justify-content: center; padding: 24px; }
.card { width: 100%; max-width: 380px; background: var(--card); border: 1px solid var(--line); border-radius: 18px; padding: 32px 28px 24px; box-shadow: 0 18px 60px rgba(0, 0, 0, 0.14); }
.badge { width: 46px; height: 46px; border-radius: 14px; display: flex; align-items: center; justify-content: center; background: color-mix(in srgb, var(--accent) 16%, transparent); color: var(--accent); margin-bottom: 18px; }
.badge svg { width: 24px; height: 24px; }
h1 { font-size: 21px; line-height: 1.3; margin: 0 0 6px; }
p.lead { margin: 0 0 18px; color: var(--muted); font-size: 14px; line-height: 1.6; }
.tabs { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; padding: 4px; border-radius: 12px; border: 1px solid var(--line); margin-bottom: 16px; }
.tab-btn { margin-top: 0; padding: 8px 10px; border-radius: 9px; background: transparent; color: var(--muted); font-size: 13px; font-weight: 600; }
.tab-btn.active { background: var(--accent); color: #1a1408; }
label { display: block; font-size: 13px; color: var(--muted); margin-bottom: 7px; }
input { width: 100%; padding: 12px 13px; border-radius: 11px; border: 1px solid var(--line); background: transparent; color: var(--text); font-size: 16px; outline: none; }
input:focus { border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 18%, transparent); }
button { width: 100%; margin-top: 14px; padding: 12px; border: 0; border-radius: 11px; background: var(--accent); color: #1a1408; font-size: 15px; font-weight: 600; cursor: pointer; }
button:disabled { opacity: 0.6; cursor: default; }
.actions { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 14px; }
.actions.single { grid-template-columns: 1fr; }
.actions button { margin-top: 0; }
.btn-secondary { background: transparent; color: var(--text); border: 1px solid var(--line); }
.btn-secondary:not(:disabled) { background: var(--accent); color: #1a1408; border-color: transparent; }
.status { min-height: 20px; margin-top: 10px; color: #2f855a; font-size: 13px; line-height: 1.5; }
@media (prefers-color-scheme: dark) { .status { color: #68d391; } }
.hidden { display: none !important; }
.gesture-wrap { display: flex; flex-direction: column; align-items: center; gap: 10px; }
.gesture-hint { font-size: 13px; color: var(--muted); text-align: center; }
.gesture-pad { position: relative; width: 234px; height: 234px; touch-action: none; user-select: none; -webkit-user-select: none; }
.gesture-svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.gesture-line { stroke: var(--accent); stroke-width: 4; stroke-linecap: round; stroke-linejoin: round; fill: none; opacity: 0.85; }
.gesture-grid { position: relative; display: grid; grid-template-columns: repeat(3, 1fr); grid-template-rows: repeat(3, 1fr); width: 100%; height: 100%; }
.dot-cell { display: flex; align-items: center; justify-content: center; }
.dot { width: 18px; height: 18px; border-radius: 999px; border: 2px solid var(--line); background: var(--card); transition: transform 120ms ease, background-color 120ms ease, border-color 120ms ease; }
.dot.active { background: var(--accent); border-color: var(--accent); transform: scale(1.28); }
.error { min-height: 20px; margin-top: 12px; color: var(--danger); font-size: 13px; line-height: 1.5; }
.note { margin: 18px 0 0; padding-top: 16px; border-top: 1px solid var(--line); color: var(--muted); font-size: 12px; line-height: 1.6; }
</style>
</head>
<body>
<main class="card">
<div class="badge"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="4" y="10" width="16" height="10" rx="2"></rect><path d="M8 10V7a4 4 0 0 1 8 0v3"></path></svg></div>
<h1>私密相册</h1>
<p class="lead">输入私密口令或绘制手势图案，进去就是这套应用的完整界面，只是内容只有私密的那一份。</p>
<div id="mode-tabs" class="tabs hidden" role="tablist">
<button type="button" id="tab-gesture" class="tab-btn">手势解锁</button>
<button type="button" id="tab-passphrase" class="tab-btn">口令解锁</button>
</div>
<div id="gesture-panel" class="gesture-wrap hidden">
<div class="gesture-hint">连接至少 4 个点以解锁</div>
<div id="gesture-pad" class="gesture-pad" aria-label="手势九宫格">
<svg id="gesture-svg" class="gesture-svg" viewBox="0 0 234 234"><polyline id="gesture-line" class="gesture-line" points=""></polyline></svg>
<div class="gesture-grid" id="gesture-grid"></div>
</div>
</div>
<form id="unlock-form" autocomplete="off">
<label for="passphrase">口令</label>
<input id="passphrase" type="password" name="passphrase" autocomplete="current-password" autofocus required>
</form>
<div id="actions" class="actions">
<button id="submit" type="submit" form="unlock-form">解锁</button>
<button id="enter-btn" type="button" class="btn-secondary" disabled>进入</button>
</div>
<div class="status" id="status" role="status"></div>
<div class="error" id="error" role="alert"></div>
<p class="note">私密相册不是加密：它把内容挡在图库和主站外面，但拿到这台电脑或数据目录的人仍然能够读到文件。三分钟没有操作会自动锁上。</p>
</main>
<script>
const CSRF = __CSRF_JSON__;
const NEXT = __NEXT_JSON__;
const GESTURE_ENABLED = __GESTURE_ENABLED__;
const DEFAULT_METHOD = __DEFAULT_METHOD__;
const form = document.getElementById("unlock-form");
const input = document.getElementById("passphrase");
const actions = document.getElementById("actions");
const button = document.getElementById("submit");
const enterBtn = document.getElementById("enter-btn");
const statusEl = document.getElementById("status");
const error = document.getElementById("error");
const modeTabs = document.getElementById("mode-tabs");
const tabGesture = document.getElementById("tab-gesture");
const tabPassphrase = document.getElementById("tab-passphrase");
const gesturePanel = document.getElementById("gesture-panel");
const gesturePad = document.getElementById("gesture-pad");
const gestureGrid = document.getElementById("gesture-grid");
const gestureLine = document.getElementById("gesture-line");

let unlocked = false;
let activeMode = GESTURE_ENABLED && DEFAULT_METHOD === "gesture" ? "gesture" : "passphrase";
let selected = [];
let drawing = false;
const dots = [];

function setMode(mode) {
  activeMode = mode;
  error.textContent = "";
  const isGesture = mode === "gesture";
  gesturePanel.classList.toggle("hidden", !isGesture);
  form.classList.toggle("hidden", isGesture);
  button.classList.toggle("hidden", isGesture);
  actions.classList.toggle("single", isGesture);
  tabGesture.classList.toggle("active", isGesture);
  tabPassphrase.classList.toggle("active", !isGesture);
  if (!isGesture && !unlocked) {
    input.focus();
  }
}

if (GESTURE_ENABLED) {
  modeTabs.classList.remove("hidden");
  tabGesture.addEventListener("click", () => setMode("gesture"));
  tabPassphrase.addEventListener("click", () => setMode("passphrase"));
}

function dotCenter(index) {
  const col = index % 3;
  const row = Math.floor(index / 3);
  return { x: col * 78 + 39, y: row * 78 + 39 };
}

function renderGesture(pointerPos) {
  dots.forEach((dot, idx) => dot.classList.toggle("active", selected.includes(idx)));
  const pts = selected.map(idx => {
    const c = dotCenter(idx);
    return `${c.x},${c.y}`;
  });
  if (drawing && pointerPos && selected.length > 0) {
    pts.push(`${pointerPos.x},${pointerPos.y}`);
  }
  gestureLine.setAttribute("points", pts.join(" "));
}

function hitTest(clientX, clientY) {
  const rect = gesturePad.getBoundingClientRect();
  const x = clientX - rect.left;
  const y = clientY - rect.top;
  const scaleX = 234 / rect.width;
  const scaleY = 234 / rect.height;
  const sx = x * scaleX;
  const sy = y * scaleY;
  for (let i = 0; i < 9; i += 1) {
    const c = dotCenter(i);
    if (Math.hypot(sx - c.x, sy - c.y) <= 26) {
      return { index: i, pos: { x: sx, y: sy } };
    }
  }
  return { index: -1, pos: { x: sx, y: sy } };
}

for (let i = 0; i < 9; i += 1) {
  const cell = document.createElement("div");
  cell.className = "dot-cell";
  const dot = document.createElement("div");
  dot.className = "dot";
  cell.appendChild(dot);
  gestureGrid.appendChild(cell);
  dots.push(dot);
}

setMode(activeMode);

async function refreshSession() {
  const cookie = document.cookie.split("; ").find(part => part.startsWith("refresh="));
  if (!cookie) {
    return false;
  }
  try {
    const response = await fetch("/api/auth/token/refresh/", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRFToken": CSRF },
      credentials: "include",
      body: JSON.stringify({ refresh: decodeURIComponent(cookie.slice("refresh=".length)) }),
    });
    return response.ok;
  } catch (ignored) {
    return false;
  }
}

async function submitUnlock(payload) {
  error.textContent = "";
  button.disabled = true;
  try {
    let response = await fetch("/api/vault/unlock/", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRFToken": CSRF },
      credentials: "include",
      body: JSON.stringify(payload),
    });
    if (response.status === 401 && (await refreshSession())) {
      response = await fetch("/api/vault/unlock/", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRFToken": CSRF },
        credentials: "include",
        body: JSON.stringify(payload),
      });
    }
    if (response.ok) {
      unlocked = true;
      enterBtn.disabled = false;
      input.value = "";
      button.textContent = "已解锁";
      button.disabled = true;
      statusEl.textContent = "已解锁，点击「进入」打开私密相册。";
      return;
    }
    let code = "";
    try {
      const data = await response.json();
      code = data && data.errors && data.errors[0] ? data.errors[0].code : "";
    } catch (ignored) {
      code = "";
    }
    if (response.status === 401) {
      error.textContent = "登录状态已过期：先在主站打开一次（或重新登录），再回来解锁。";
    } else if (code === "vault_gesture_wrong") {
      error.textContent = "手势不对。";
    } else if (code === "vault_gesture_disabled") {
      error.textContent = "手势解锁未启用。";
    } else if (code === "vault_passphrase_wrong") {
      error.textContent = "口令不对。";
    } else if (code === "vault_locked_out") {
      error.textContent = "错误次数太多，请过几分钟再试。";
    } else if (code === "vault_locked") {
      error.textContent = "还没有设置私密口令：先到主站「设置 -> 私密空间」里设置一个。";
    } else {
      error.textContent = "暂时打不开，请稍后再试。";
    }
  } catch (failure) {
    error.textContent = "连不上服务器。";
  } finally {
    if (!unlocked) {
      button.disabled = false;
    }
  }
}

enterBtn.addEventListener("click", () => {
  if (!unlocked) return;
  window.location.replace(NEXT || "/");
});

gesturePad.addEventListener("pointerdown", (event) => {
  if (!GESTURE_ENABLED) return;
  drawing = true;
  selected = [];
  error.textContent = "";
  gesturePad.setPointerCapture(event.pointerId);
  const hit = hitTest(event.clientX, event.clientY);
  if (hit.index >= 0) selected.push(hit.index);
  renderGesture(hit.pos);
});

gesturePad.addEventListener("pointermove", (event) => {
  if (!drawing) return;
  const hit = hitTest(event.clientX, event.clientY);
  if (hit.index >= 0 && !selected.includes(hit.index)) {
    selected.push(hit.index);
  }
  renderGesture(hit.pos);
});

async function finishGesture() {
  if (!drawing) return;
  drawing = false;
  const pattern = selected.slice();
  renderGesture(null);
  if (pattern.length < 4) {
    error.textContent = "至少连接 4 个点。";
    selected = [];
    renderGesture(null);
    return;
  }
  selected = [];
  renderGesture(null);
  await submitUnlock({ gesture: pattern });
}

gesturePad.addEventListener("pointerup", finishGesture);
gesturePad.addEventListener("pointercancel", () => {
  drawing = false;
  selected = [];
  renderGesture(null);
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  await submitUnlock({ passphrase: input.value });
});
</script>
</body>
</html>
"""


def _lock_page_gesture_state(request: HttpRequest) -> tuple[bool, str]:
    try:
        auth = JWTCookieAuthentication().authenticate(request)
    except Exception:
        return False, VaultSpace.UNLOCK_PASSPHRASE
    if not auth:
        return False, VaultSpace.UNLOCK_PASSPHRASE
    user = auth[0]
    if not isinstance(user, User):
        return False, VaultSpace.UNLOCK_PASSPHRASE
    space = VaultSpace.objects.for_user(user).first()
    if space is None or not space.gesture_active:
        return False, VaultSpace.UNLOCK_PASSPHRASE
    return True, space.effective_default_unlock_method


def locked_page(request: HttpRequest) -> HttpResponse:
    gesture_enabled, default_method = _lock_page_gesture_state(request)
    html = (
        _PAGE.replace("__CSRF_JSON__", json.dumps(get_token(request)))
        .replace("__NEXT_JSON__", json.dumps(request.get_full_path()))
        .replace("__GESTURE_ENABLED__", json.dumps(gesture_enabled))
        .replace("__DEFAULT_METHOD__", json.dumps(default_method))
    )
    response = HttpResponse(html, content_type="text/html; charset=utf-8")
    response["Cache-Control"] = "no-store"
    response["X-Robots-Tag"] = "noindex, nofollow"
    return response
