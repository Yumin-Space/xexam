// Xexam: what the first paint needs before the app's script is there (index.html loads this file ahead of the style sheet): the theme
// the person chose and the hand-written name, both from this browser's own storage. It only reads; the app decides everything
// again when it starts. Plain JavaScript that is not bundled; an inline script would be refused by the Content-Security-Policy.
// The build writes it to /assets/ under a name with its hash (bootScript() in vite.config.ts), so the browser never has to ask for it again.
// The keys and the colours are the ones of src/state/storage-keys.ts and src/domain/theme-color.ts (src/domain/boot-contract.test.ts).
'use strict';
(function () {
  function read(key) {
    try {
      return localStorage.getItem(key);
    } catch (e) {
      return null;
    }
  }
  function themeIn(key) {
    try {
      var o = JSON.parse(read(key));
      return o ? String(o.theme) : null;
    } catch (e) {
      return null;
    }
  }
  var root = document.documentElement;
  if (read('xexam.handMode') !== '0') root.setAttribute('data-hand', '1');
  var user = Number(read('xexam.lastUser.v1'));
  var theme = (user > 0 && themeIn('xexam.u' + user + '.settings.v1')) || themeIn('xexam.settings.v1');
  if (theme !== 'dark' && theme !== 'light') return;
  root.setAttribute('data-theme', theme);
  var metas = document.querySelectorAll('meta[name="theme-color"]');
  for (var i = 0; i < metas.length; i++) metas[i].setAttribute('content', theme === 'dark' ? '#000000' : '#F6F8FA');
  // the empty page before the style sheet
  var scheme = document.querySelector('meta[name="color-scheme"]');
  if (scheme) scheme.setAttribute('content', theme);
})();
