(() => {
  const overlay = document.getElementById('archiveOverlay');
  const frame = document.getElementById('archiveFrame');
  const randomButton = document.getElementById('randomBtn');
  let randomAfterLoad = false;

  function openArchive(random = false) {
    overlay.hidden = false;
    document.body.style.overflow = 'hidden';
    if (random) {
      randomAfterLoad = true;
      tryRandomTrack();
    }
  }
  function tryRandomTrack() {
    if (!randomAfterLoad) return;
    try {
      const button = frame.contentDocument?.getElementById('randomBtn');
      if (button) {
        button.click();
        randomAfterLoad = false;
      }
    } catch (_) {
      randomAfterLoad = false;
    }
  }
  frame.addEventListener('load', tryRandomTrack);
  document.getElementById('enterBtn').addEventListener('click', () => openArchive(false));
  randomButton.addEventListener('click', () => openArchive(true));
  document.getElementById('closeArchive').addEventListener('click', () => {
    overlay.hidden = true;
    document.body.style.overflow = '';
  });
  document.getElementById('aboutBtn').addEventListener('click', () => {
    document.getElementById('aboutOverlay').hidden = false;
  });
  document.getElementById('closeAbout').addEventListener('click', () => {
    document.getElementById('aboutOverlay').hidden = true;
  });
  document.getElementById('aboutOverlay').addEventListener('click', event => {
    if (event.target.id === 'aboutOverlay') event.currentTarget.hidden = true;
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      overlay.hidden = true;
      document.getElementById('aboutOverlay').hidden = true;
      document.body.style.overflow = '';
    }
  });
  function updateClock() {
    document.getElementById('clock').textContent =
      new Intl.DateTimeFormat('ru-RU', {hour:'2-digit',minute:'2-digit'}).format(new Date());
  }
  updateClock();
  setInterval(updateClock, 30000);
})();