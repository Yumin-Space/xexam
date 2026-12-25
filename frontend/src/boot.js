// Xexam: what the first paint needs before the app's script is there (index.html loads this file ahead of the style sheet): the theme
// the person chose and which of the two looks (hand-written or system), both from this browser's own storage. It only reads; the app decides
// everything again when it starts. Plain JavaScript that is not bundled; an inline script would be refused by the Content-Security-Policy.
// The build writes it to /assets/ under a name with its hash (bootScript() in vite.config.ts), so the browser never has to ask for it again.
// The keys and the colours are the ones of src/state/storage-keys.ts and src/domain/theme-color.ts (src/domain/boot-contract.test.ts).
'use strict';
(function () {
  function read(session, key) {
    try {
      return (session ? sessionStorage : localStorage).getItem(key);
    } catch (e) {
      return null;
    }
  }
  function json(text) {
    try {
      return JSON.parse(text) || {};
    } catch (e) {
      return {};
    }
  }
  var root = document.documentElement;
  // what was chosen on the sign-in page of this tab, then the last user's settings, then those of the version before there were users
  var user = Number(read(false, 'xexam.lastUser.v1'));
  var from = [json(read(true, 'xexam.pendingLook.v1')), user > 0 ? json(read(false, 'xexam.u' + user + '.settings.v1')) : {}, json(read(false, 'xexam.settings.v1'))];
  var theme, hand;
  for (var k = 0; k < from.length; k++) {
    if (!theme && typeof from[k].theme === 'string') theme = from[k].theme;
    if (hand === undefined && typeof from[k].handMode === 'boolean') hand = from[k].handMode;
  }
  // (until v3.9 the hand-written look belonged to the browser)
  if (hand === undefined) hand = read(false, 'xexam.handMode') !== '0';
  if (hand) {
    root.setAttribute('data-hand', '1');
    root.setAttribute('data-ink', '');
  }
  var forced = theme === 'dark' || theme === 'light';
  if (forced) root.setAttribute('data-theme', theme);
  // the browser bar: one meta for a light system, one for a dark one; the light page of the hand-written look is white
  var metas = document.querySelectorAll('meta[name="theme-color"]');
  for (var i = 0; i < metas.length; i++) {
    var dark = forced ? theme === 'dark' : /dark/.test(metas[i].getAttribute('media'));
    metas[i].setAttribute('content', dark ? '#000000' : hand ? '#FFFFFF' : '#F6F8FA');
  }
  if (!forced) return;
  // the empty page before the style sheet
  var scheme = document.querySelector('meta[name="color-scheme"]');
  if (scheme) scheme.setAttribute('content', theme);
})();
