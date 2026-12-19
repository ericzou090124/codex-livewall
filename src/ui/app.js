const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
let status = null;
let filter = 'all';
let typeFilter = 'all';
let search = '';
let busy = false;
let toastTimer;

const TYPE_LABEL = { video: '视频', scene: '场景', web: '网页' };
const TYPE_TECH = { video: 'VIDEO', scene: 'SCENE', web: 'WEB' };
const SUPPORT_LABEL = { native: '原生可播', experimental: '实验性', unsupported: '暂不支持' };
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

function toast(message) {
  const node = $('#toast'); node.textContent = message; node.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => node.classList.remove('on'), 2600);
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
  $$('.choice[data-fit]').forEach((button) => button.classList.toggle('on', button.dataset.fit === config.fit));
  $('#playCustomBtn').hidden = config.playlist.length === 0;
  $('#toggleText').textContent = config.enabled ? '暂停壁纸' : '继续播放';
  $('#toggleIcon').textContent = config.enabled ? 'Ⅱ' : '▶';
}

function visibleItems() {
  const needle = search.trim().toLowerCase();
  return status.library.items.filter((item) => {
    if (needle && !`${item.title} ${item.id} ${item.type} ${item.support} ${(item.blockers || []).join(' ')}`.toLowerCase().includes(needle)) return false;
    if (typeFilter !== 'all' && item.type !== typeFilter) return false;
    if (filter === 'playable') return item.playable;
    if (filter === 'experimental') return item.support === 'experimental';
    if (filter === 'cached') return item.cached;
    return true;
  });
}

function qualityLine(active) {
  if (!active) return '扫描本地 Wallpaper Engine 项目，按原始画质统一调度 Video、Scene 与 Web。';
  if (active.type === 'video') return `${active.megabytes} MB · 原生 VIDEO · Codex 播放器直接解码原始 ${active.extension.slice(1).toUpperCase()}，不转码`;
  if (active.type === 'scene') return `${active.megabytes} MB · 原生 SCENE · LiveWall WebGL2 实时渲染 · PKGV${active.features?.packageVersion || '?'} · ${active.features?.images || 0} 图像层 / ${active.features?.particles || 0} 粒子系统`;
  if (active.type === 'web') return `${active.megabytes} MB · 原生 WEB · 隔离 Chromium 实时运行原始 HTML/CSS/JS/WebGL · 资源零转码`;
  return '';
}

function renderLibrary() {
  const items = visibleItems(); const config = status.config; const activeId = status.runtime?.activeId || status.state.currentId;
  const counts = status.library.counts || {};
  $('#libraryCount').textContent = status.library.items.length;
  $('#typeSummary').textContent = `原生 ${counts.native || 0} · 实验性 ${counts.experimental || 0} · 待支持 ${counts.unsupported || 0}`;
  $$('#typeTabs button').forEach((button) => { const type = button.dataset.type; const count = type === 'all' ? status.library.items.length : status.library.items.filter((item) => item.type === type).length; button.textContent = `${type === 'all' ? '全部类型' : TYPE_LABEL[type]} ${count}`; button.classList.toggle('on', type === typeFilter); });
  if (!items.length) { $('#libraryGrid').innerHTML = `<div class="empty">${status.library.items.length ? '没有符合当前条件的壁纸。' : '尚未发现 Wallpaper Engine 项目。'}</div>`; return; }
  $('#libraryGrid').innerHTML = items.map((item) => {
    const current = item.id === activeId; const inList = config.playlist.includes(item.id); const blockers = (item.blockers || []).join(' · ');
    const supportText = item.support === 'experimental' ? `实验性 · 待补：${blockers || '完整效果管线'}` : item.support === 'unsupported' ? `暂不支持：${blockers || '未知格式'}` : '原生实时 · 无损后端';
    return `<article class="card ${current ? 'active' : ''} ${item.playable ? '' : 'limited'}" data-id="${esc(item.id)}" data-type="${esc(item.type)}">
      ${item.preview ? `<div class="thumb"><img loading="lazy" src="${esc(item.preview)}" alt=""><span class="state-chip ${current ? 'current' : 'type-' + esc(item.type)}">${current ? '正在播放' : TYPE_TECH[item.type] || esc(item.type)}</span>${item.cached ? '<span class="state-chip cached">已就绪</span>' : ''}</div>` : '<div class="thumb"></div>'}
      <div class="card-body"><h3 class="card-title" title="${esc(item.title)}">${esc(item.title)}</h3><div class="card-sub"><span>#${esc(item.id)}</span><span>${item.megabytes} MB</span></div>
      <div class="support-line ${esc(item.support)}" title="${esc(blockers)}"><span class="support-dot"></span><span>${esc(supportText)}</span></div>
      <div class="card-actions">${config.playlist.length ? `<button class="pick ${inList ? 'on' : ''}" data-pick="${esc(item.id)}" ${item.playable ? '' : 'disabled'}> ${inList ? '已选 ✓' : '＋ 列表'}</button>` : ''}<button data-play="${esc(item.id)}" ${item.playable && config.enabled ? '' : 'disabled'} title="${esc(blockers)}">${current ? '重播' : item.playable ? '立即播放' : item.support === 'experimental' ? '尚未完整支持' : '不可播放'}</button></div></div></article>`;
  }).join('');
}

function render() {
  if (!status) return;
  const { config, runtime, library } = status; const activeId = runtime?.activeId || status.state.currentId; const active = library.items.find((item) => item.id === activeId);
  const connected = status.connection === 'connected' && runtime;
  $('#connDot').classList.toggle('on', Boolean(connected));
  $('#connText').textContent = connected ? 'Codex 已连接' : status.connection === 'connecting' ? '正在连接 Codex…' : '等待 Codex 调试会话';
  $('#version').textContent = `v${status.version}`;
  $('#heroBackdrop').style.backgroundImage = active?.preview ? `url("${active.preview.replace(/"/g, '')}")` : '';
  $('#activeTitle').textContent = active?.title || (connected ? '等待选择壁纸' : '等待 Codex 连接');
  const stateLabel = !connected ? '等待连接' : !config.enabled || runtime?.paused ? '已暂停' : runtime?.transitioning || runtime?.loopScheduled ? '平滑过渡中' : '播放中';
  $('#heroState').textContent = stateLabel.toUpperCase();
  $('#heroType').textContent = active ? `${TYPE_LABEL[active.type] || active.type} · ${SUPPORT_LABEL[active.support] || active.support}` : '';
  $('#activeMeta').textContent = qualityLine(active) || status.connectionError || '统一调度本地 Video、Scene 与 Web 动态壁纸。';
  $('#fpsValue').textContent = runtime?.measuredFps ? Number(runtime.measuredFps).toFixed(runtime.measuredFps % 1 ? 1 : 0) : '—';
  let resolution = '—';
  if (active?.type === 'video' && runtime?.videoWidth) resolution = `${runtime.videoWidth}×${runtime.videoHeight}`;
  else if (active?.type === 'scene' && runtime?.width) resolution = `${runtime.width}×${runtime.height}`;
  else if (active?.type === 'web' && runtime?.web?.viewport) resolution = `${Math.round(runtime.web.viewport.width * runtime.web.viewport.dpr)}×${Math.round(runtime.web.viewport.height * runtime.web.viewport.dpr)}`;
  $('#resValue').textContent = resolution;
  $('#transitionValue').textContent = runtime?.transitioning ? '正在淡化' : runtime?.loopScheduled ? '循环衔接' : '稳定';
  $('#toggleBtn').disabled = !connected || busy; $('#nextBtn').disabled = !connected || !config.enabled || busy || status.library.items.filter((item) => item.playable).length < 2;
  renderControls(); renderLibrary();
  $('#sysConn').textContent = connected ? `已连接 :${status.cdpPort}` : status.connection === 'connecting' ? '连接中' : '等待连接';
  $('#sysMode').textContent = runtime?.mode === 'livewall' ? 'LiveWall 原生玻璃' : runtime?.mode === 'standalone' ? '独立覆盖' : '—';
  $('#sysBackend').textContent = runtime?.backend === 'video-native' ? 'Video · Chromium <video>' : runtime?.backend === 'livewall-scene-gl' ? 'Scene · LiveWall WebGL2' : runtime?.backend === 'isolated-chromium-oopif' ? 'Web · 隔离 Chromium' : '—';
  $('#sysQuality').textContent = runtime?.quality === 'native-video' ? '原始文件直通' : runtime?.quality === 'native-realtime' ? '真正实时 · GPU' : runtime?.quality === 'native-web' ? '原项目实时 · 不转码' : '—';
  $('#sysTypes').textContent = `视频 ${library.types?.video || 0} · 场景 ${library.types?.scene || 0} · 网页 ${library.types?.web || 0}`;
  $('#sysCache').textContent = status.warm ? `${status.warm.cached} / ${status.warm.total} 已就绪 · ${(status.warm.bytes / 1048576).toFixed(0)} / ${(status.warm.budgetBytes / 1048576).toFixed(0)} MB` : '—';
  const governor = status.governance;
  $('#sysGovernor').textContent = governor ? `${governor.cache.pressure === 'normal' ? '正常' : governor.cache.pressure === 'soft' ? '接近上限' : governor.cache.pressure === 'evict' ? 'LRU 回收' : '超限保护'} · 60 FPS · GPU ${runtime?.memory?.gpuEstimatedBytes ? (runtime.memory.gpuEstimatedBytes / 1048576).toFixed(0) + ' MB' : '—'}` : '—';
  $('#sysCircuit').textContent = governor ? `${governor.stats.fallbacks || 0} 次回退 · ${governor.circuit.open || 0} 条熔断` : '—';
  $('#sysNext').textContent = config.enabled ? formatTime(status.nextRotationAt) : '已暂停'; $('#sysCount').textContent = status.state.rotationCount || 0; $('#sysControl').textContent = `127.0.0.1:${config.controlPort}`;
  $('#errorLine').textContent = status.connectionError || runtime?.lastError || status.library.scanError || '';
}

async function poll() { try { status = await request('/api/status'); render(); } catch { $('#connDot').classList.remove('on'); $('#connText').textContent = '本地控制服务不可用'; } }

$('#toggleBtn').addEventListener('click', () => act(status?.config.enabled ? 'pause' : 'resume'));
$('#nextBtn').addEventListener('click', () => { act('next'); toast('已请求下一条动态壁纸'); });
$('#scanBtn').addEventListener('click', () => { act('scan'); toast('已重新扫描三类 Wallpaper Engine 壁纸库'); });
$('#playCustomBtn').addEventListener('click', () => { act('next'); toast('正在播放自定义列表中的下一条'); });
$('#searchInput').addEventListener('input', (event) => { search = event.target.value; renderLibrary(); });
$$('#modeTabs button').forEach((button) => button.addEventListener('click', () => { $$('#modeTabs button').forEach((item) => item.classList.toggle('on', item === button)); filter = button.dataset.filter; renderLibrary(); }));
$$('#typeTabs button').forEach((button) => button.addEventListener('click', () => { typeFilter = button.dataset.type; renderLibrary(); }));
$('#intervalInput').addEventListener('change', (event) => patch({ rotationSeconds: Math.max(5, Math.min(86400, Number(event.target.value) || 300)) }));
$('#fadeInput').addEventListener('input', (event) => { $('#fadeOutput').textContent = `${event.target.value} ms`; }); $('#fadeInput').addEventListener('change', (event) => patch({ crossfadeMs: Number(event.target.value) }));
$('#scrimInput').addEventListener('input', (event) => { $('#scrimOutput').textContent = `${event.target.value}%`; }); $('#scrimInput').addEventListener('change', (event) => patch({ glassScrim: Number(event.target.value) / 100 }));
$$('.choice[data-order]').forEach((button) => button.addEventListener('click', () => patch({ order: button.dataset.order })));
$$('.choice[data-fit]').forEach((button) => button.addEventListener('click', () => patch({ fit: button.dataset.fit })));
$('#customToggle').addEventListener('change', (event) => { if (event.target.checked) { const initial = status.state.currentId ? [status.state.currentId] : status.library.items.filter((item) => item.playable).slice(0, 1).map((item) => item.id); patch({ playlist: initial }); } else patch({ playlist: [] }); });
$('#libraryGrid').addEventListener('click', (event) => {
  const pick = event.target.closest('[data-pick]'); if (pick) { const id = pick.dataset.pick; const list = new Set(status.config.playlist); if (list.has(id)) list.delete(id); else list.add(id); patch({ playlist: [...list] }); return; }
  const play = event.target.closest('[data-play]'); if (play) { const item = status.library.items.find((entry) => entry.id === play.dataset.play); act('play', { id: play.dataset.play }); toast(item ? `正在切换 ${TYPE_LABEL[item.type] || ''} 壁纸…` : '正在切换壁纸…'); }
});
poll(); setInterval(poll, 800);
