// 普通首页按记忆或浏览器语言选择。指定语言的链接始终优先，禁用存储也能切换。
(() => {
  const url = new URL(location.href);
  const requested = url.searchParams.get('lang');
  const key = 'dbfolio-site-language';
  let language = requested;
  if (requested === 'zh-CN' || requested === 'en') {
    try { localStorage.setItem(key, requested); } catch {}
  } else {
    if (document.documentElement.lang === 'en') return;
    try { language = localStorage.getItem(key); } catch {}
    if (language !== 'zh-CN' && language !== 'en') {
      language = /^zh(?:-|$)/i.test(navigator.language) ? 'zh-CN' : 'en';
    }
  }
  if (language !== document.documentElement.lang) {
    const destination = new URL(language === 'en' ? 'en.html' : 'index.html', url);
    destination.search = url.search;
    destination.hash = url.hash;
    location.replace(destination);
  }
})();
