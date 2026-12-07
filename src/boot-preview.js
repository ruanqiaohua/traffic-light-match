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
      // 开始按钮命中由 game 判定（与菜单绘制共用同一矩形常量，不在 boot 写死坐标）
      if (game.hitStartButton(p.x, p.y)) game.startGame();
      return;
    }
    // 指针捕获：按住后拖出画布再抬起，canvas 仍能收到 pointerup，避免 drag 永久卡住
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    var q = toLogical(e);
    game.pointerDown(q.x, q.y);
  });
  canvas.addEventListener('pointermove', function (e) {
    var q = toLogical(e);
    game.pointerMove(q.x, q.y);
  });
  // pointerup/cancel 挂到 window：指针已在画布外抬起也能收到；cancel/失焦只清 drag，不触发点按消除
  window.addEventListener('pointerup', function () { game.pointerUp(); });
  window.addEventListener('pointercancel', function () { game.clearDrag(); });
  window.addEventListener('blur', function () { game.clearDrag(); });
})();
