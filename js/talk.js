// Speech bubble overlay: renders typed text next to the character's head and follows her screen drift.
(function () {
  "use strict";
  var box = null, txt = null, typeT = null, hideT = null;
  var DSC = window.DSC = window.DSC || {};

  function css() {
    var s = document.createElement("style");
    s.textContent =
      "#dscBubble{position:fixed;z-index:50;box-sizing:border-box;max-width:420px;min-height:30px;padding:12px 16px;border-radius:16px;" +
      "background:rgba(255,255,255,.96);color:#1f2a5c;font:600 22px/1.35 'Segoe UI','Microsoft YaHei',sans-serif;" +
      "box-shadow:0 6px 24px rgba(10,20,60,.25);opacity:0;transform:translateY(8px) scale(.96);" +
      "transition:opacity .25s,transform .25s;pointer-events:none}" +
      "#dscBubble.on{opacity:1;transform:none}" +
      "#dscBubble:after{content:'';position:absolute;right:-9px;top:19px;border:8px solid transparent;" +
      "border-left:9px solid rgba(255,255,255,.96);border-right:0}" +
      "#dscBubble.flip:after{right:auto;left:-9px;border-left:0;border-right:9px solid rgba(255,255,255,.96)}";
    document.head.appendChild(s);
    box = document.createElement("div"); box.id = "dscBubble";
    txt = document.createElement("span"); box.appendChild(txt);
    document.body.appendChild(box);
  }

  var at = null, following = false;
  function face() {
    var m = DSC.api.model, P = window.DSC_PROFILE;
    return [m.x + m.width * P.face.x, m.y + m.height * P.face.y, m.width * (P.head.x1 - P.head.x0)];
  }
  function place() {
    if (!(DSC.api && DSC.api.model)) return;
    box.style.width = "";
    var f = face(), w = box.offsetWidth, h = box.offsetHeight;
    // Lock full text width so the right-edge arrow stays anchored to the face while typing.
    if (w > 0) box.style.width = w + "px";
    var rawLeft = f[0] - f[2] * 0.55 - w, flip = rawLeft < 16 && f[0] + f[2] * 0.55 + w <= window.innerWidth - 16;
    box.classList.toggle("flip", flip);
    var left = flip ? f[0] + f[2] * 0.55 : Math.max(16, Math.min(window.innerWidth - w - 16, rawLeft));
    var top = Math.max(16, Math.min(window.innerHeight - h - 80, f[1]));
    at = { left: left, top: top, x: f[0], y: f[1] };
    box.style.left = left + "px"; box.style.top = top + "px";
  }
  function follow() {
    if (!box || !at || !box.classList.contains("on")) { following = false; return; }
    var f = face(), w = box.offsetWidth, h = box.offsetHeight;
    // Re-clamp each frame so character drift never pushes the bubble off screen or under the taskbar.
    box.style.left = Math.max(16, Math.min(innerWidth - w - 16, at.left + f[0] - at.x)) + "px";
    box.style.top = Math.max(16, Math.min(innerHeight - h - 80, at.top + f[1] - at.y)) + "px";
    requestAnimationFrame(follow);
  }

  function bubble(text, ms) {
    if (!text) return;
    if (!box) css();
    clearTimeout(typeT); clearTimeout(hideT);
    // Measure full text width/height before starting typewriter animation.
    txt.textContent = text; place(); txt.textContent = "";
    box.classList.add("on");
    if (!following) { following = true; requestAnimationFrame(follow); }
    var i = 0;
    (function type() { i++; txt.textContent = text.slice(0, i); if (i < text.length) typeT = setTimeout(type, DSC.typeDelay ? DSC.typeDelay(text[i - 1]) : 45); })();
    hideT = setTimeout(function () { box.classList.remove("on"); }, ms);
  }
  DSC.bubble = bubble;
  DSC.hideBubble = function () { clearTimeout(typeT); clearTimeout(hideT); if (box) box.classList.remove("on"); };
})();
