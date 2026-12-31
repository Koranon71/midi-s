(() => {
  const windows = [...document.querySelectorAll('.app-window')];
  const toast = document.getElementById('toast');
  let z = 10;
  const showToast = (message) => {
    toast.textContent = message;
    toast.classList.add('show');
    setTimeout(() => toast.classList.remove('show'), 2200);
  };

  const archiveFrame = document.querySelector('.archive-content iframe');
  let randomWhenReady = false;

  function triggerRandomTrack() {
    try {
      const button = archiveFrame.contentDocument?.getElementById('randomBtn');
      if (button) {
        button.click();
        randomWhenReady = false;
      } else {
        showToast('Кнопка случайного трека пока недоступна.');
      }
    } catch (_) {
      showToast('Не удалось обратиться к музыкальному архиву.');
    }
  }

  archiveFrame.addEventListener('load', () => {
    if (randomWhenReady) triggerRandomTrack();
  });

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
    win.hidden = false;
    win.style.zIndex = ++z;
    document.querySelectorAll('.dock-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.open === name);
    });
    if (name === 'archive') showToast('Музыкальный архив загружается…');
    if (name === 'terminal') document.getElementById('terminalInput').focus();
  }

  document.querySelectorAll('[data-open]').forEach(button => {
    button.addEventListener('click', () => openApp(button.dataset.open));
  });

  function closeWindow(button) {
    button.closest('.app-window').hidden = true;
    document.querySelectorAll('.dock-btn').forEach(b => b.classList.remove('active'));
  }

  document.querySelectorAll('.win-close, .win-min').forEach(button => {
    button.addEventListener('click', () => closeWindow(button));
  });

  // Окна можно перетаскивать за заголовок.
  windows.forEach(win => {
    const bar = win.querySelector('.window-bar');
    win.addEventListener('pointerdown', () => { win.style.zIndex = ++z; });
    bar.addEventListener('pointerdown', event => {
      if (event.target.closest('button')) return;
      const rect = win.getBoundingClientRect();
      const startX = event.clientX;
      const startY = event.clientY;
      const offsetX = startX - rect.left;
      const offsetY = startY - rect.top;
      win.style.left = rect.left + 'px';
      win.style.top = rect.top + 'px';
      win.style.transform = 'none';
      bar.setPointerCapture(event.pointerId);
      const move = e => {
        win.style.left = Math.max(0, Math.min(window.innerWidth - 100, e.clientX - offsetX)) + 'px';
        win.style.top = Math.max(0, Math.min(window.innerHeight - 55, e.clientY - offsetY)) + 'px';
      };
      const stop = () => {
        bar.removeEventListener('pointermove', move);
        bar.removeEventListener('pointerup', stop);
        bar.removeEventListener('pointercancel', stop);
      };
      bar.addEventListener('pointermove', move);
      bar.addEventListener('pointerup', stop);
      bar.addEventListener('pointercancel', stop);
    });
  });

  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    const visible = windows.filter(win => !win.hidden).sort((a, b) =>
      Number(b.style.zIndex || 0) - Number(a.style.zIndex || 0)
    )[0];
    if (visible) {
      visible.hidden = true;
      document.querySelectorAll('.dock-btn').forEach(b => b.classList.remove('active'));
    }
  });

  document.getElementById('aboutBtn').addEventListener('click', () => openApp('about'));

  function clock() {
    document.getElementById('clock').textContent =
      new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' }).format(new Date());
  }
  clock();
  setInterval(clock, 15000);

  const notes = document.getElementById('notes');
  try { notes.value = localStorage.getItem('sunbeam-notes') || ''; } catch (_) {}
  let saveTimer;
  notes.addEventListener('input', () => {
    document.getElementById('saveState').textContent = 'Сохранение…';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        localStorage.setItem('sunbeam-notes', notes.value);
        document.getElementById('saveState').textContent = 'Сохранено на этом устройстве.';
      } catch (_) {
        document.getElementById('saveState').textContent = 'Не удалось сохранить заметку.';
      }
    }, 300);
  });

  const input = document.getElementById('terminalInput');
  input.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    const command = input.value.trim().toLowerCase();
    input.value = '';
    const out = document.getElementById('terminalOutput');
    const messages = {
      help: 'Доступные команды: help, date, whoami, clear',
      date: new Date().toString(),
      whoami: 'guest — обычный пользователь. Наверное.',
      clear: ''
    };
    if (command === 'clear') out.textContent = '';
    else out.textContent = (messages[command] || 'Команда не найдена: ' + command) + '\\n';
  });
})();