const locale = document.documentElement.lang;
const messages = locale === 'en' ? {
  dark: 'Switch to dark theme', light: 'Switch to light theme',
  pause: 'Pause slideshow', play: 'Play slideshow',
  selected: (n, total) => `${n} of ${total} selected`,
  noChanges: 'No changes selected',
  totalAmount: 'Total value', totalCount: 'Orders',
  amount: share => `Completed orders account for ${share} of total value, slightly more than their share of orders.`,
  count: (n, share) => `${n} orders are complete, or ${share} of all orders.`,
} : {
  dark: '切换到深色主题', light: '切换到浅色主题',
  pause: '暂停自动演示', play: '播放自动演示',
  selected: (n, total) => `已选 ${n} / ${total}`,
  noChanges: '未选择改动',
  totalAmount: '订单总额', totalCount: '订单总数',
  amount: share => `已完成订单占总金额的 ${share}，略高于笔数占比。`,
  count: (n, share) => `已完成 ${n} 笔，占全部订单的 ${share}。`,
};

const languageLink = document.querySelector('#language');
const alternate = new URL(languageLink.href);
alternate.search = location.search;
alternate.searchParams.set('lang', languageLink.hreflang);
function syncLanguageLink() {
  alternate.hash = location.hash;
  languageLink.href = alternate.href;
}
syncLanguageLink();
window.addEventListener('hashchange', syncLanguageLink);

const menu = document.querySelector('#menu');
const nav = document.querySelector('#nav');
function showMenu(open) {
  menu.setAttribute('aria-expanded', String(open));
  nav.classList.toggle('open', open);
}
menu.addEventListener('click', event => {
  const open = !nav.classList.contains('open');
  showMenu(open);
  if (open && event.detail === 0) nav.querySelector('a').focus();
});
document.addEventListener('click', event => {
  if (!menu.contains(event.target)) showMenu(false);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && nav.classList.contains('open')) {
    showMenu(false);
    menu.focus();
  }
});
document.querySelector('header').addEventListener('focusout', event => {
  if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) showMenu(false);
});
matchMedia('(max-width: 960px)').addEventListener('change', () => showMenu(false));

const header = document.querySelector('header');
const reading = header.querySelector('.reading-progress');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const links = [...nav.querySelectorAll('a[href^="#"]')];
const sections = links.map(link => document.querySelector(link.hash));
function markSection() {
  const height = document.documentElement.scrollHeight - innerHeight;
  const progress = height > 0 ? Math.max(0, Math.min(scrollY / height, 1)) : 0;
  reading.style.transform = 'scaleX(' + progress + ')';
  header.toggleAttribute('data-scrolled', scrollY > 12);
  const line = header.offsetHeight + 32;
  sections.forEach((section, i) => {
    const rect = section.getBoundingClientRect();
    if (rect.top <= line && rect.bottom > line) links[i].setAttribute('aria-current', 'location');
    else links[i].removeAttribute('aria-current');
  });
}
let readingFrame;
window.addEventListener('scroll', () => {
  readingFrame ??= requestAnimationFrame(() => {
    readingFrame = undefined;
    markSection();
  });
}, { passive: true });
window.addEventListener('resize', markSection);
markSection();

const theme = document.querySelector('#theme');
const images = document.querySelectorAll('img[data-light]');
images.forEach(image => { image.dataset.dark = image.getAttribute('src'); });

function setTheme(light) {
  document.documentElement.classList.toggle('light', light);
  document.querySelector('meta[name="theme-color"]').content = light ? '#f8fafe' : '#0c1017';
  theme.title = light ? messages.dark : messages.light;
  theme.setAttribute('aria-label', theme.title);
  images.forEach(image => {
    const source = light ? image.dataset.light : image.dataset.dark;
    if (image.getAttribute('src') !== source) image.src = source;
    if (image.parentElement.matches('a')) image.parentElement.href = image.src;
  });
}

let light = false;
try { light = localStorage.getItem('dbfolio-site-theme') === 'light'; } catch {}
setTheme(light);
theme.addEventListener('click', () => {
  light = !light;
  setTheme(light);
  try { localStorage.setItem('dbfolio-site-theme', light ? 'light' : 'dark'); } catch {}
});

const preview = document.querySelector('#workspace');
const tabs = [...preview.querySelectorAll('[role="tab"]')];
const tabLine = preview.querySelector('.tab-line');
const panels = tabs.map(tab => document.getElementById(tab.getAttribute('aria-controls')));
const screens = preview.querySelector('.screens');
const playback = document.querySelector('#playback');
const dialog = document.querySelector('dialog');
const progress = preview.querySelector('.screen-progress span');
let active = 0;
let playing = !motion.matches;
let visible = false;
let timer;
let hovering = false;

function syncPlayback() {
  playback.toggleAttribute('data-playing', playing);
  playback.title = playing ? messages.pause : messages.play;
  playback.setAttribute('aria-label', playback.title);
  if (!progress.animate || !playing || !visible || document.hidden || dialog.open || hovering) {
    timer?.pause();
    return;
  }
  if (timer) {
    timer.play();
    return;
  }
  timer = progress.animate({ transform: ['scaleX(0)', 'scaleX(1)'] }, { duration: 7000, fill: 'forwards' });
  timer.onfinish = () => select((active + 1) % tabs.length, false);
}

function select(index, manual = true) {
  timer?.cancel();
  timer = null;
  const before = tabLine.getBoundingClientRect();
  active = index;
  if (manual) playing = false;
  tabs.forEach((tab, i) => {
    tab.setAttribute('aria-selected', String(index === i));
    tab.tabIndex = index === i ? 0 : -1;
    panels[i].hidden = index !== i;
  });
  const tab = tabs[index];
  tabLine.getAnimations?.().forEach(animation => animation.cancel());
  tab.append(tabLine);
  const after = tabLine.getBoundingClientRect();
  if (!motion.matches && tabLine.animate) {
    const start = 'translate(' + (before.x - after.x) + 'px,' + (before.y - after.y) + 'px) scaleX(' + before.width / after.width + ')';
    tabLine.animate({ transform: [start, 'none'] }, {
      duration: 340, easing: 'cubic-bezier(.22,.68,.25,1)',
    });
  }
  const rail = tab.parentElement;
  const offset = tab.getBoundingClientRect().left - rail.getBoundingClientRect().left;
  if (offset < 0 || offset + tab.offsetWidth > rail.clientWidth) {
    rail.scrollLeft += offset - (rail.clientWidth - tab.offsetWidth) / 2;
  }
  syncPlayback();
}

tabs.forEach((tab, index) => {
  tab.addEventListener('click', () => select(index));
  tab.addEventListener('keydown', event => {
    const keys = {
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      Home: 0, End: tabs.length - 1,
    };
    if (!Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    select(keys[event.key]);
    tabs[active].focus();
  });
});

if ('IntersectionObserver' in window) {
  const minVisibility = 0.22;
  playback.hidden = !progress.animate;
  new IntersectionObserver(([entry]) => {
    visible = entry.intersectionRatio >= minVisibility;
    if (visible) preview.classList.add('seen');
    syncPlayback();
  }, { threshold: minVisibility }).observe(screens);
  playback.addEventListener('click', () => {
    playing = !playing;
    if (playing && !visible) preview.scrollIntoView({ block: 'start' });
    syncPlayback();
  });
  preview.addEventListener('focusin', event => {
    if (event.target !== playback) {
      playing = false;
      syncPlayback();
    }
  });
  screens.addEventListener('pointerenter', event => {
    hovering = event.pointerType === 'mouse';
    syncPlayback();
  });
  screens.addEventListener('pointerleave', () => {
    hovering = false;
    syncPlayback();
  });
  document.addEventListener('visibilitychange', syncPlayback);
  const reveal = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('revealed');
      reveal.unobserve(entry.target);
    }
  }, { threshold: 0.12 });
  const targets = '.block > h2, #ai, .example, .report-text, .report-view, article, .engines > div:first-child, dl > div, .cases h3, .case-list button';
  document.querySelectorAll(targets).forEach(item => reveal.observe(item));
  motion.addEventListener('change', () => {
    playing = !motion.matches;
    syncPlayback();
  });
}

function zoom(panel = panels[active]) {
  const image = panel.querySelector('img');
  const full = dialog.querySelector('img');
  full.src = image.src;
  full.alt = image.alt;
  dialog.querySelector('a').href = image.src;
  dialog.showModal();
  dialog.querySelector('.full-image').scrollTo(0, 0);
  syncPlayback();
}
document.querySelector('#zoom').addEventListener('click', () => zoom());
for (const button of document.querySelectorAll('[data-shot]')) {
  button.addEventListener('click', () => zoom(document.getElementById('panel-' + button.dataset.shot)));
}
panels.forEach(panel => panel.querySelector('a').addEventListener('click', event => {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  zoom();
}));
dialog.querySelector('button').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
dialog.addEventListener('close', syncPlayback);

// 固定示例，不连接数据库或模型。
const example = document.querySelector('.example');
const choices = example.querySelectorAll('input');
const changes = [
  'COLUMN delivery_note VARCHAR(255)',
  'COLUMN shipped_at DATETIME',
  'INDEX idx_orders_status (status)',
];
function showMigration() {
  const selected = changes.filter((_, i) => choices[i].checked);
  example.querySelector('.sql-bar span').textContent = messages.selected(selected.length, changes.length);
  example.querySelector('pre code').innerHTML = selected.length
    ? '<b>ALTER TABLE</b> orders\n  <b>ADD</b> ' + selected.join(',\n  <b>ADD</b> ') + ';'
    : '-- ' + messages.noChanges;
}
example.addEventListener('change', () => {
  showMigration();
  if (!motion.matches) example.querySelector('pre').animate?.(
    { opacity: [0.55, 1], transform: ['translateY(3px)', 'none'] }, 230
  );
});
showMigration();

// 与订单查询截图使用同一组数据，图表与表格共享统计口径。
const report = document.querySelector('.report-view');
const rows = [...report.querySelectorAll('tbody tr')];
const slices = report.querySelectorAll('circle');
const metrics = report.querySelectorAll('button');
const circumference = 2 * Math.PI * slices[0].r.baseVal.value;

function renderReport(metric) {
  const values = rows.map(row => Number(row.dataset[metric]));
  const total = values.reduce((sum, value) => sum + value, 0);
  const byAmount = metric === 'amount';
  const name = metrics[byAmount ? 0 : 1].textContent;
  metrics.forEach((button, index) => button.setAttribute('aria-pressed', String(index === (byAmount ? 0 : 1))));
  report.querySelector('thead th:nth-child(2)').textContent = name;
  report.querySelector('.donut strong').textContent = total.toLocaleString(locale);
  report.querySelector('.donut span').textContent = byAmount ? messages.totalAmount : messages.totalCount;
  let offset = 0;
  rows.forEach((row, i) => {
    const share = values[i] / total;
    const length = circumference * share;
    slices[i].style.strokeDasharray = (length - 1.4) + ' ' + circumference;
    slices[i].style.strokeDashoffset = -offset;
    offset += length;
    row.cells[1].textContent = values[i].toLocaleString(locale);
    row.cells[2].textContent = (share * 100).toFixed(1) + '%';
  });
  const share = rows[0].cells[2].textContent;
  report.querySelector('p').textContent = byAmount ? messages.amount(share) : messages.count(values[0], share);
}
metrics[0].addEventListener('click', () => renderReport('amount'));
metrics[1].addEventListener('click', () => renderReport('count'));
renderReport('amount');
