const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
let status = null;
let filter = 'all';
let search = '';
let busy = false;
let toastTimer;

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

function toast(message) {
  const node = $('#toast'); node.textContent = message; node.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => node.classList.remove('on'), 2400);
}

async function request(url, body) {
  const response = await fetch(url, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || `HTTP ${response.status}`);
  return payload;
}

async function act(action, extra = {}) {
  if (busy) return;
  busy = true; document.body.style.cursor = 'progress';
  try { const result = await request('/api/action', { action, ...extra }); if (result.status) { status = result.status; render(); } }
  catch (error) { toast(error.message); }
  finally { busy = false; document.body.style.cursor = ''; }
}

async function patch(patchValue) {
  try { const result = await request('/api/config', patchValue); status = result.status; render(); }
  catch (error) { toast(error.message); }
}

function formatTime(iso) {
  if (!iso) return '—';
  const seconds = Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 1000));
  if (seconds >= 60) return `${Math.floor(seconds / 60)} 分 ${String(seconds % 60).padStart(2, '0')} 秒`;
  return `${seconds} 秒`;
}

function renderControls() {
  const { config } = status;
  if (document.activeElement !== $('#intervalInput')) $('#intervalInput').value = config.rotationSeconds;
  if (document.activeElement !== $('#fadeInput')) $('#fadeInput').value = config.crossfadeMs;
  if (document.activeElement !== $('#scrimInput')) $('#scrimInput').value = Math.round(config.glassScrim * 100);
  $('#fadeOutput').textContent = `${config.crossfadeMs} ms`;
  $('#scrimOutput').textContent = `${Math.round(config.glassScrim * 100)}%`;
  $('#customToggle').checked = config.playlist.length > 0;
  $$('.choice[data-order]').forEach((button) => button.classList.toggle('on', button.dataset.order === config.order));
  $('#playCustomBtn').hidden = config.playlist.length === 0;
  $('#toggleText').textContent = config.enabled ? '暂停壁纸' : '继续播放';
  $('#toggleIcon').textContent = config.enabled ? 'Ⅱ' : '▶';
}

function visibleItems() {
  const needle = search.trim().toLowerCase();
  return status.library.items.filter((item) => {
    if (needle && !`${item.title} ${item.id}`.toLowerCase().includes(needle)) return false;
    if (filter === 'playable') return item.playable;
    if (filter === 'cached') return item.cached;
    return true;
  });
}

function renderLibrary() {
  const items = visibleItems();
  const config = status.config;
  const activeId = status.runtime?.activeId || status.state.currentId;
  $('#libraryCount').textContent = status.library.items.length;
  if (!items.length) {
    $('#libraryGrid').innerHTML = `<div class="empty">${status.library.items.length ? '没有符合筛选条件的视频壁纸。' : '尚未发现 Video 类型的 Wallpaper Engine 项目。'}</div>`;
    return;
  }
  $('#libraryGrid').innerHTML = items.map((item) => {
    const current = item.id === activeId;
    const inList = config.playlist.includes(item.id);
    return `<article class="card ${current ? 'active' : ''}" data-id="${esc(item.id)}">
      ${item.preview ? `<div class="thumb"><img loading="lazy" src="${esc(item.preview)}" alt=""><span class="state-chip ${current ? 'current' : ''}">${current ? '正在播放' : item.extension.slice(1).toUpperCase()}</span>${item.cached ? '<span class="state-chip cached">已缓冲</span>' : ''}</div>` : '<div class="thumb"></div>'}
      <div class="card-body"><h3 class="card-title" title="${esc(item.title)}">${esc(item.title)}</h3><div class="card-sub"><span>#${esc(item.id)}</span><span>${item.megabytes} MB</span></div>
      <div class="card-actions">${config.playlist.length ? `<button class="pick ${inList ? 'on' : ''}" data-pick="${esc(item.id)}" ${item.playable ? '' : 'disabled'}>${inList ? '已选 ✓' : '＋ 列表'}</button>` : ''}<button data-play="${esc(item.id)}" ${item.playable && config.enabled ? '' : 'disabled'}>${current ? '重播' : item.playable ? '立即播放' : `超过上限`}</button></div></div></article>`;
  }).join('');
}

function render() {
  if (!status) return;
  const { config, runtime, library } = status;
  const activeId = runtime?.activeId || status.state.currentId;
  const active = library.items.find((item) => item.id === activeId);
  const connected = status.connection === 'connected' && runtime;
  $('#connDot').classList.toggle('on', Boolean(connected));
  $('#connText').textContent = connected ? 'Codex 已连接' : status.connection === 'connecting' ? '正在连接 Codex…' : '等待 Codex 调试会话';
  $('#version').textContent = `v${status.version}`;
  $('#heroBackdrop').style.backgroundImage = active?.preview ? `url("${active.preview.replace(/"/g, '')}")` : '';
  $('#activeTitle').textContent = active?.title || (connected ? '等待选择视频壁纸' : '等待 Codex 连接');
  const stateLabel = !connected ? '等待连接' : !config.enabled || runtime?.paused ? '已暂停' : runtime?.transitioning || runtime?.loopScheduled ? '平滑过渡中' : '播放中';
  $('#heroState').textContent = stateLabel.toUpperCase();
  $('#activeMeta').textContent = active ? `${active.megabytes} MB · 原生 ${active.extension.slice(1).toUpperCase()} · 由 Codex 播放器直接解码` : status.connectionError || '扫描本地 Wallpaper Engine Video 项目，保留源帧率与源画质。';
  $('#fpsValue').textContent = runtime?.measuredFps ? Number(runtime.measuredFps).toFixed(runtime.measuredFps % 1 ? 1 : 0) : '—';
  $('#resValue').textContent = runtime?.videoWidth ? `${runtime.videoWidth}×${runtime.videoHeight}` : '—';
  $('#transitionValue').textContent = runtime?.transitioning ? '正在淡化' : runtime?.loopScheduled ? '循环衔接' : '稳定';
  $('#toggleBtn').disabled = !connected || busy;
  $('#nextBtn').disabled = !connected || !config.enabled || busy || status.library.items.filter((item) => item.playable).length < 2;
  renderControls(); renderLibrary();
  $('#sysConn').textContent = connected ? `已连接 :${status.cdpPort}` : status.connection === 'connecting' ? '连接中' : '等待连接';
  $('#sysMode').textContent = runtime?.mode === 'livewall' ? 'LiveWall 原生玻璃' : runtime?.mode === 'standalone' ? '独立覆盖' : '—';
  $('#sysCache').textContent = status.warm ? `${status.warm.cached} / ${status.warm.total} 已缓冲 · ${(status.warm.bytes / 1048576).toFixed(0)} MB` : '—';
  $('#sysNext').textContent = config.enabled ? formatTime(status.nextRotationAt) : '已暂停';
  $('#sysCount').textContent = status.state.rotationCount || 0;
  $('#sysControl').textContent = `127.0.0.1:${config.controlPort}`;
  $('#errorLine').textContent = status.connectionError || runtime?.lastError || status.library.scanError || '';
}

async function poll() {
  try { status = await request('/api/status'); render(); }
  catch { $('#connDot').classList.remove('on'); $('#connText').textContent = '本地控制服务不可用'; }
}

$('#toggleBtn').addEventListener('click', () => act(status?.config.enabled ? 'pause' : 'resume'));
$('#nextBtn').addEventListener('click', () => { act('next'); toast('已请求下一条动态壁纸'); });
$('#scanBtn').addEventListener('click', () => { act('scan'); toast('已重新扫描 Wallpaper Engine 视频库'); });
$('#playCustomBtn').addEventListener('click', () => { act('next'); toast('正在播放自定义列表中的下一条'); });
$('#searchInput').addEventListener('input', (event) => { search = event.target.value; renderLibrary(); });
$$('#modeTabs button').forEach((button) => button.addEventListener('click', () => { $$('#modeTabs button').forEach((item) => item.classList.toggle('on', item === button)); filter = button.dataset.filter; renderLibrary(); }));
$('#intervalInput').addEventListener('change', (event) => patch({ rotationSeconds: Math.max(5, Math.min(86400, Number(event.target.value) || 300)) }));
$('#fadeInput').addEventListener('input', (event) => { $('#fadeOutput').textContent = `${event.target.value} ms`; });
$('#fadeInput').addEventListener('change', (event) => patch({ crossfadeMs: Number(event.target.value) }));
$('#scrimInput').addEventListener('input', (event) => { $('#scrimOutput').textContent = `${event.target.value}%`; });
$('#scrimInput').addEventListener('change', (event) => patch({ glassScrim: Number(event.target.value) / 100 }));
$$('.choice[data-order]').forEach((button) => button.addEventListener('click', () => patch({ order: button.dataset.order })));
$('#customToggle').addEventListener('change', (event) => {
  if (event.target.checked) {
    const initial = status.state.currentId ? [status.state.currentId] : status.library.items.filter((item) => item.playable).slice(0, 1).map((item) => item.id);
    patch({ playlist: initial });
  } else patch({ playlist: [] });
});
$('#libraryGrid').addEventListener('click', (event) => {
  const pick = event.target.closest('[data-pick]');
  if (pick) {
    const id = pick.dataset.pick; const list = new Set(status.config.playlist);
    if (list.has(id)) list.delete(id); else list.add(id);
    patch({ playlist: [...list] }); return;
  }
  const play = event.target.closest('[data-play]');
  if (play) { act('play', { id: play.dataset.play }); toast('正在应用所选视频壁纸…'); }
});
poll(); setInterval(poll, 800);
