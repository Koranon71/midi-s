(() => {
  const windows = [...document.querySelectorAll('.app-window')];
  const toast = document.getElementById('toast');
  let z = 10;
  const showToast = (message) => { toast.textContent = message; toast.classList.add('show'); setTimeout(() => toast.classList.remove('show'), 2200); };
  const archiveFrame = document.querySelector('.archive-content iframe');
  let randomWhenReady = false;
  function triggerRandomTrack() {
    try {
      const button = archiveFrame.contentDocument?.getElementById('randomBtn');
      if (button) { button.click(); randomWhenReady = false; }
    } catch (_) { showToast('Открой музыкальный архив и попробуй ещё раз.'); }
  }
  archiveFrame.addEventListener('load', () => { if (randomWhenReady) triggerRandomTrack(); });
  function openApp(name) {
    if (name === 'random') {
      openApp('archive');
      randomWhenReady = true;
      if (archiveFrame.contentDocument?.readyState === 'complete') triggerRandomTrack();
      return;
    }
    const win = document.querySelector('[data-window="' + name + '"]');
    if (!win) return;
    windows.forEach(w => { if (w !== win) w.hidden = true; });
    win.hidden = false; win.style.zIndex = ++z;
    document.querySelectorAll('.dock-btn').forEach(b => b.classList.toggle('active', b.dataset.open === name));
    if (name === 'archive') showToast('Музыкальный архив загружается…');
    if (name === 'terminal') document.getElementById('terminalInput').focus();
  }
  document.querySelectorAll('[data-open]').forEach(button => button.addEventListener('click', () => openApp(button.dataset.open)));
  function closeWindow(button) {
    button.closest('.app-window').hidden = true;
    document.querySelectorAll('.dock-btn').forEach(b => b.classList.remove('active'));
  }
  document.querySelectorAll('.win-close').forEach(button => button.addEventListener('click', () => closeWindow(button)));
  document.querySelectorAll('.win-min').forEach(button => button.addEventListener('click', () => closeWindow(button)));
  document.querySelectorAll('.app-window').forEach(win => win.addEventListener('pointerdown', () => win.style.zIndex = ++z));
  document.getElementById('aboutBtn').addEventListener('click', () => openApp('about'));
  function clock(){ document.getElementById('clock').textContent = new Intl.DateTimeFormat('ru-RU',{hour:'2-digit',minute:'2-digit'}).format(new Date()); }
  clock(); setInterval(clock, 15000);
  const notes = document.getElementById('notes');
  try { notes.value = localStorage.getItem('sunbeam-notes') || ''; } catch (_) {}
  let saveTimer;
  notes.addEventListener('input', () => {
    document.getElementById('saveState').textContent = 'Сохранение…';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { try { localStorage.setItem('sunbeam-notes', notes.value); document.getElementById('saveState').textContent = 'Сохранено на этом устройстве.'; } catch (_) { document.getElementById('saveState').textContent = 'Не удалось сохранить заметку.'; } }, 300);
  });
  const input = document.getElementById('terminalInput');
  input.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    const command = input.value.trim().toLowerCase(); input.value = '';
    const out = document.getElementById('terminalOutput');
    const messages = {help:'Доступные команды: help, date, whoami, clear',date:new Date().toString(),whoami:'guest — обычный пользователь. Наверное.',clear:''};
    if (command === 'clear') out.textContent = '';
    else out.textContent = (messages[command] || 'Команда не найдена: ' + command) + '\n';
  });
  // Start with a quiet desktop; opening the archive is an explicit user action.
})();