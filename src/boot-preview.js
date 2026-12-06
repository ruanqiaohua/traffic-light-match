// preview.html 启动脚本：创建画布游戏实例，挂 window.__tlmGame 供截图脚本驱动。
(function () {
  var canvas = document.getElementById('game');
  var wrap = document.getElementById('wrap');

  function fit() {
    var w = wrap.clientWidth, h = wrap.clientHeight;
    var dpr = window.devicePixelRatio || 1;
    game.resize(w, h, dpr);
    var s = game.scale;
    canvas.style.width = (420 * s) + 'px';
    canvas.style.height = (740 * s) + 'px';
    canvas.style.marginLeft = ((w - 420 * s) / 2) + 'px';
    canvas.style.marginTop = ((h - 740 * s) / 2) + 'px';
  }

  var storage = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
  };

  // 小车图片目录：web/index.html 下是 sprites/，preview.html（工程根目录）下是 web/sprites/
  //（preview.html 内联了 window.__SPRITES__，spriteBase 只是备用）
  var spriteBase = 'web/sprites/';
  try {
    if (location.pathname.indexOf('/web/') !== -1) spriteBase = 'sprites/';
  } catch (e) {}
  var game = new TrafficLightMatch({ canvas: canvas, storage: storage, spriteBase: spriteBase });
  window.__tlmGame = game;
  fit();
  window.addEventListener('resize', fit);
  game.render();
  game.start();

  function toLogical(e) {
    var rect = canvas.getBoundingClientRect();
    var cx = (e.clientX - rect.left) / rect.width * 420;
    var cy = (e.clientY - rect.top) / rect.height * 740;
    return { x: cx, y: cy };
  }
  canvas.addEventListener('pointerdown', function (e) {
    if (game.phase === 'menu') {
      var p = toLogical(e);
      // 开始按钮：x 120–300，y 300–356
      if (p.x >= 120 && p.x <= 300 && p.y >= 300 && p.y <= 356) game.startGame();
      return;
    }
    var q = toLogical(e);
    game.pointerDown(q.x, q.y);
  });
  canvas.addEventListener('pointermove', function (e) {
    var q = toLogical(e);
    game.pointerMove(q.x, q.y);
  });
  canvas.addEventListener('pointerup', function () { game.pointerUp(); });
  canvas.addEventListener('pointercancel', function () { game.pointerUp(); });
})();
