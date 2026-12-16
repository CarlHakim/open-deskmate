// The screenshot links still open the original images without JavaScript.
const byId = (id) => document.getElementById(id);
const menu = byId('menu');
const expanded = () => menu.getAttribute('aria-expanded') === 'true';
const setMenu = (open) => menu.setAttribute('aria-expanded', String(open));
menu.hidden = false;
menu.addEventListener('click', () => setMenu(!expanded()));
byId('nav').addEventListener('click', () => setMenu(false));
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && expanded()) {
    setMenu(false);
    menu.focus();
  }
});
window.matchMedia('(min-width:951px)').addEventListener('change', () => setMenu(false));

const annotated = document.querySelector('.annotated');
if (byId('open') || annotated) setupGallery();

function setupGallery() {
  const dialog = document.querySelector('dialog');
  const tabs = Array.from(document.querySelectorAll(annotated ? '.annotated a[data-title]' : '.tabs a'));
  const image = byId('screen');
  const zoomed = byId('zoomed');
  const stage = byId('stage');
  let selected = 0;
  let scale = 1;

  function zoom(value) {
    scale = Math.max(1, Math.min(5, value));
    zoomed.style.width = scale * 100 + '%';
    zoomed.style.cursor = scale === 1 ? 'zoom-in' : 'zoom-out';
    byId('smaller').disabled = scale === 1;
    byId('larger').disabled = scale === 5;
    stage.scrollTo(0, 0);
  }

  function showPreview() {
    byId('title').textContent = tabs[selected].dataset.title || tabs[selected].textContent.trim();
    zoomed.src = image?.src || tabs[selected].href;
    zoomed.alt = image?.alt || tabs[selected].querySelector('img').alt;
    zoom(1);
  }

  function select(index) {
    selected = (index + tabs.length) % tabs.length;
    if (annotated) return showPreview();
    const tab = tabs[selected];
    tabs.forEach((link) => link.removeAttribute('aria-current'));
    tab.setAttribute('aria-current', 'true');
    image.src = tab.href;
    image.alt = tab.textContent.trim() + '. ' + tab.dataset.description;
    byId('open').href = tab.href;
    document.querySelector('figcaption').textContent = tab.dataset.description;
    if (dialog.open) showPreview();
  }

  tabs.forEach((tab, index) => {
    if (annotated) {
      tab.addEventListener('click', (event) => {
        if (!dialog.showModal || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        select(index);
        dialog.showModal();
        byId('close').focus();
      });
      tab.closest('figure').querySelector('[data-expand]').onclick = () => tab.click();
      if (tabs.length === 1) byId('prev').hidden = byId('next').hidden = true;
      return;
    }
    tab.addEventListener('click', (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      select(index);
    });
    tab.addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      select(index + (event.key === 'ArrowRight' ? 1 : -1));
      tabs[selected].focus();
    });
  });

  byId('open')?.addEventListener('click', (event) => {
    if (!dialog.showModal || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    showPreview();
    dialog.showModal();
    byId('close').focus();
  });
  byId('close').onclick = () => dialog.close();
  byId('larger').onclick = () => zoom(scale + 0.5);
  byId('smaller').onclick = () => zoom(scale - 0.5);
  byId('reset').onclick = () => zoom(1);
  byId('prev').onclick = () => select(selected - 1);
  byId('next').onclick = () => select(selected + 1);
  dialog.addEventListener('keydown', (event) => {
    if (scale === 1 && event.key === 'ArrowRight') select(selected + 1);
    if (scale === 1 && event.key === 'ArrowLeft') select(selected - 1);
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
  zoomed.addEventListener('click', (event) => {
    const x = event.offsetX / zoomed.clientWidth;
    const y = event.offsetY / zoomed.clientHeight;
    zoom(scale === 1 ? (stage.clientWidth < 700 ? 3 : 2) : 1);
    stage.scrollTo(
      x * zoomed.clientWidth - stage.clientWidth / 2,
      y * zoomed.clientHeight - stage.clientHeight / 2
    );
  });
}
