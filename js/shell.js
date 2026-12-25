// Wallpaper shell: loads the Live2D model from DSC_PROFILE, frames it on screen,
// emits "dsc-click" zone events, handles WE properties/pause, and exposes DSC.api.
(function () {
  "use strict";
  var PR = window.DSC_PROFILE, L2D = window.PIXI && PIXI.live2d, DSC = window.DSC = window.DSC || {};
  var S = { size: PR.layout.size, x: PR.layout.x, top: PR.layout.top, drag: true, fps: 60, dust: true };
  var app = null, model = null, core = null, box = null;
  var mouse = { x: 0, y: 0, inside: false }, dragX = 0, dragY = 0;
  var exprs = {}, active = [], reset = {};
  var pose = "rest", activePose = "rest", posePhase = "idle", poseFiles = [], poseMs = {}, poseElapsed = 0, poseDur = 0, poseParams = {}, poseHold = {};

  function $(id) { return document.getElementById(id); }
  function fail(msg) {
    $("loading").style.display = "none";
    $("err").style.display = "block"; $("err").textContent = "Wallpaper failed to load:\n" + msg;
  }
  window.addEventListener("error", function (e) {
    if (!model) fail(e.message + "\n" + (e.filename || "") + ":" + (e.lineno || ""));
    else console.error(e.error || e.message);
  });
  window.addEventListener("unhandledrejection", function (e) {
    if (!model) fail(String(e.reason && (e.reason.stack || e.reason.message) || e.reason));
    else console.error(e.reason);
  });

  // XHR instead of fetch because Wallpaper Engine serves local files over file:// where fetch fails.
  function getJSON(url) {
    return new Promise(function (ok, no) {
      var x = new XMLHttpRequest();
      x.open("GET", url);
      x.onload = function () {
        if (x.status && x.status !== 200) return no(new Error(url + ": HTTP " + x.status));
        try { ok(JSON.parse(x.responseText)); } catch (e) { no(new Error(url + ": " + e.message)); }
      };
      x.onerror = function () { no(new Error(url + ": can't read")); };
      x.send();
    });
  }

  // ------------------------------------------------------------------ parameters
  var pcache = {};
  function pinfo(id) {
    // Cache index/range lookups because each call crosses into Cubism WASM.
    var c = pcache[id];
    if (c === undefined) {
      var i = core.getParameterIndex(id);
      c = pcache[id] = i < 0 ? null : { i: i, lo: core.getParameterMinimumValue(i), hi: core.getParameterMaximumValue(i), d: core.getParameterDefaultValue(i) };
    }
    return c;
  }
  function write(id, v) { var c = pinfo(id); if (c) core.setParameterValueByIndex(c.i, v < c.lo ? c.lo : v > c.hi ? c.hi : v); }
  function read(id) { var c = pinfo(id); return c ? core.getParameterValueByIndex(c.i) : 0; }
  function ids(ch) { var p = PR.params[ch] || ch; return typeof p === "string" ? [p] : p; }
  // The library saves parameters after this hook, so tracked channels reset to default next frame.
  function track(id) { var c = pinfo(id); if (c && !(id in reset)) reset[id] = c.d; }

  var exW = {}, lastP = 0;
  var props = {};
  for (var pn in PR.props || {}) props[pn] = { p: PR.props[pn], to: 0, w: 0, dirty: false };
  function onParams() {
    var now = performance.now(), id, n, j, dt = Math.min(0.1, (now - (lastP || now)) / 1000), k = 1 - Math.exp(-dt / 0.1);
    lastP = now;
    for (id in reset) write(id, reset[id]);
    if (posePhase === "idle") {
      for (id in poseParams) { var pc = pinfo(id); if (pc) write(id, pc.d); }
      if (activePose !== "rest") { var pt = poseHold[activePose] || PR.poses[activePose].params; for (id in pt) write(id, pt[id]); }
    }
    for (n in props) {
      var q = props[n], pw = q.w = q.w + (q.to - q.w) * k;
      if (Math.abs(q.to - pw) < 0.005) pw = q.w = q.to;
      if (pw === 0 && !q.dirty) continue;
      q.dirty = pw !== 0;
      for (id in q.p) { var c = pinfo(id); if (c) write(id, c.d + (q.p[id] - c.d) * pw); }
    }
    for (n in exprs) {
      var want = active.indexOf(n) >= 0 ? 1 : 0, w = exW[n] = (exW[n] || 0) + (want - (exW[n] || 0)) * k;
      if (w < 0.005) continue;
      for (j = 0; j < exprs[n].length; j++) {
        var p = exprs[n][j], v = read(p.Id);
        write(p.Id, p.Blend === "Overwrite" ? v + (p.Value - v) * w : p.Blend === "Multiply" ? v * (1 + (p.Value - 1) * w) : v + p.Value * w);
      }
    }
    if (DSC.onParams) {
      try { DSC.onParams(now); } catch (e) {
        var msg = String(e && e.stack || e).slice(0, 600);
        if (msg !== DSC.lastErr) { DSC.lastErr = msg; console.error(e); }
      }
    }
  }

  // ------------------------------------------------------------------ hand poses
  // Only rest <-> pose transitions exist; switching poses passes through rest first.
  function startPoseMotion(file, phase) {
    var mm = model && model.internalModel && model.internalModel.motionManager;
    if (!mm) return;
    mm.stopAllMotions();
    posePhase = phase; poseElapsed = 0; poseDur = (poseMs[file] || 1000) * 0.96;
    model.motion("Pose", poseFiles.indexOf(file), 3);
  }
  function setPose(name) {
    name = PR.poses && PR.poses[name] ? name : "rest";
    if (name === pose || !model) return;
    pose = name;
    if (posePhase === "exit") return;
    if (activePose !== "rest") {
      startPoseMotion(PR.poses[activePose].exit, "exit");
    } else if (pose !== "rest") {
      activePose = pose;
      startPoseMotion(PR.poses[activePose].enter, "enter");
    }
  }

  // ------------------------------------------------------------------ layout
  function measure() {
    var im = model.internalModel, x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (var i = 0; i < core.getDrawableCount(); i++) {
      if (core.getDrawableOpacity(i) < 0.1 || PR.hide.indexOf(i) >= 0) continue;
      var v = im.getDrawableVertices(i);
      for (var k = 0; k < v.length; k += 2) {
        if (v[k] < x0) x0 = v[k]; if (v[k] > x1) x1 = v[k];
        if (v[k + 1] < y0) y0 = v[k + 1]; if (v[k + 1] > y1) y1 = v[k + 1];
      }
    }
    return y1 - y0 > 1 ? { x0: x0, x1: x1, y0: y0, y1: y1 } : null;
  }
  var place = { x: 0, y: 0, s: 0 }, placed = false, frame = null;
  function layout() {
    if (!model || !app.screen || app.screen.width < 2 || app.screen.height < 2 || !(box = box || measure())) return;
    var sw = app.screen.width, sh = app.screen.height, s = sh * S.size / 100 / (box.y1 - box.y0);
    var cx = (box.x0 + box.x1) / 2, fy = box.y0 + (box.y1 - box.y0) * PR.face.y;
    var bx = sw * S.x / 100 + dragX, by = sh * S.top / 100 + (fy - box.y0) * s + dragY;
    frame = { sw: sw, sh: sh, faceX: bx, faceY: by, left: bx + (box.x0 - cx) * s, right: bx + (box.x1 - cx) * s, top: by + (box.y0 - fy) * s };
    var faceX = bx + place.x * sh, faceY = by + place.y * sh;
    s *= 1 + place.s;
    model.scale.set(s);
    model.x = faceX - cx * s;
    model.y = faceY - fy * s;
    // Keep alpha > 0 before placement so PIXI continues ticking the entrance animation.
    model.alpha = placed ? 1 : 0.001;
    model.visible = true;
  }

  // ------------------------------------------------------------------ clicks and drag
  function onMesh(x, y) {
    var im = model.internalModel, p = model.toModelPosition(new PIXI.Point(x, y));
    for (var i = core.getDrawableCount() - 1; i >= 0; i--) {
      if (core.getDrawableOpacity(i) < 0.1 || PR.hide.indexOf(i) >= 0) continue;
      var v = im.getDrawableVertices(i), ix = core.getDrawableVertexIndices(i);
      for (var t = 0; t < ix.length; t += 3) {
        var a = ix[t] * 2, b = ix[t + 1] * 2, c = ix[t + 2] * 2;
        var d1 = (p.x - v[b]) * (v[a + 1] - v[b + 1]) - (v[a] - v[b]) * (p.y - v[b + 1]);
        var d2 = (p.x - v[c]) * (v[b + 1] - v[c + 1]) - (v[b] - v[c]) * (p.y - v[c + 1]);
        var d3 = (p.x - v[a]) * (v[c + 1] - v[a + 1]) - (v[c] - v[a]) * (p.y - v[a + 1]);
        if (!((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))) return true;
      }
    }
    return false;
  }
  function clickAt(x, y) {
    if (!model) return;
    var ry = (y - model.y) / model.height;
    for (var i = 0; i < PR.zones.length; i++) {
      if (ry < PR.zones[i].to) { window.dispatchEvent(new CustomEvent("dsc-click", { detail: PR.zones[i].id })); return; }
    }
    if (PR.zones.length) window.dispatchEvent(new CustomEvent("dsc-click", { detail: PR.zones[PR.zones.length - 1].id }));
  }
  var down = false, dragging = false, downOnModel = false, sx = 0, sy = 0, lx = 0, ly = 0, lastClickT = 0, lastClickX = 0, lastClickY = 0;
  function cancelDrag() { down = dragging = downOnModel = false; }
  window.addEventListener("pointerdown", function (e) {
    if (e.button > 0) return;
    down = true; dragging = false; downOnModel = !!(model && onMesh(e.clientX, e.clientY));
    sx = lx = e.clientX; sy = ly = e.clientY;
  });
  window.addEventListener("pointermove", function (e) {
    mouse.x = e.clientX; mouse.y = e.clientY; mouse.inside = true;
    if (!down || !S.drag || !downOnModel) return;
    if (!dragging && Math.abs(e.clientX - sx) + Math.abs(e.clientY - sy) > 8) { dragging = true; lastClickT = 0; }
    if (dragging) { dragX += e.clientX - lx; dragY += e.clientY - ly; }
    lx = e.clientX; ly = e.clientY;
  });
  // Detect background-only double-click from pointerup: WE CEF drops dblclick, and character clicks must not reset position.
  window.addEventListener("pointerup", function (e) {
    if (e.button > 0) return;
    if (down && !dragging) {
      var hit = !!(model && onMesh(e.clientX, e.clientY));
      if (hit) {
        lastClickT = 0;
        clickAt(e.clientX, e.clientY);
      } else if (S.drag && (dragX || dragY)) {
        var now = performance.now();
        if (now - lastClickT < 380 && Math.abs(e.clientX - lastClickX) + Math.abs(e.clientY - lastClickY) <= 16) {
          lastClickT = 0; dragX = dragY = 0;
        } else {
          lastClickT = now; lastClickX = e.clientX; lastClickY = e.clientY;
        }
      }
    }
    cancelDrag();
  });
  window.addEventListener("pointercancel", cancelDrag);
  window.addEventListener("pointerleave", function () { mouse.inside = false; });
  window.addEventListener("blur", function () { mouse.inside = false; cancelDrag(); });

  // ------------------------------------------------------------------ pause
  var wePaused = false, stopped = false;
  function applyPause() {
    if (!app || wePaused === stopped) return;
    stopped = wePaused;
    if (wePaused) { app.stop(); PIXI.Ticker.shared.stop(); } else { app.start(); PIXI.Ticker.shared.start(); }
  }

  // ------------------------------------------------------------------ background
  var bg = { color: "rgb(64,84,158)" };
  function parseColor(str) {
    if (typeof str !== "string") return null;
    var parts = str.trim().split(/\s+/);
    if (parts.length !== 3) return null;
    var rgb = [];
    for (var i = 0; i < 3; i++) {
      var n = parseFloat(parts[i]);
      if (!isFinite(n)) return null;
      rgb.push(Math.round(Math.max(0, Math.min(1, n)) * 255));
    }
    return "rgb(" + rgb[0] + "," + rgb[1] + "," + rgb[2] + ")";
  }
  function applyBackground() {
    $("bg").style.backgroundColor = bg.color;
  }

  var dust = null;
  function dot(coreShare) {
    var c = document.createElement("canvas"), g = c.getContext("2d"), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    c.width = c.height = 64;
    r.addColorStop(0, "rgba(255,255,255,1)"); r.addColorStop(coreShare, "rgba(255,255,255,.55)"); r.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
    return PIXI.Texture.from(c);
  }
  function makeDust() {
    var soft = dot(0.3), sharp = dot(0.75), tints = [0xdff1ff, 0xfff1dc, 0xe9e4ff];
    dust = new PIXI.Container(); app.stage.addChildAt(dust, 0);
    for (var i = 0; i < 54; i++) {
      var crisp = i % 4 === 0, z = Math.pow(Math.random(), 2);
      var s = new PIXI.Sprite(crisp ? sharp : soft);
      s.anchor.set(0.5); s.scale.set(crisp ? 0.08 + Math.random() * 0.07 : 0.06 + z * 0.3);
      s.tint = tints[i % 3];
      s.d = { z: crisp ? 0.3 : z, x: Math.random(), y: Math.random(), ph: Math.random() * 6.3,
              a: crisp ? 0.65 + Math.random() * 0.3 : 0.22 + 0.3 * (1 - z) * Math.random() };
      dust.addChild(s);
    }
  }
  function stepDust(dt) {
    dust.visible = S.dust;
    if (!S.dust) return;
    var w = app.screen.width, h = app.screen.height, t = performance.now() / 1000;
    dust.children.forEach(function (s) {
      var d = s.d, v = 0.004 + d.z * 0.012;
      d.y -= v * dt; d.x += Math.sin(t * 0.3 + d.ph) * v * 0.4 * dt;
      if (d.y < -0.05) { d.y = 1.05; d.x = Math.random(); }
      d.x -= Math.floor(d.x);
      s.position.set(d.x * w, d.y * h);
      s.alpha = d.a * (0.65 + 0.35 * Math.sin(t * 0.8 + d.ph * 3));
    });
  }

  // ------------------------------------------------------------------ boot
  function onModel(m) {
    model = m; core = m.internalModel.coreModel; model.visible = false;
    // Default 256px mask atlas causes jagged clipping edges on high-mask rigs.
    if (m.internalModel.renderer && m.internalModel.renderer.setClippingMaskBufferSize) {
      m.internalModel.renderer.setClippingMaskBufferSize(2048);
    }
    app.stage.addChild(model);
    // Disable built-in eyeBlink so it doesn't fight brain.js blinks.
    m.internalModel.eyeBlink = null;
    var update = core.update.bind(core), dr = (core._model || core).drawables;
    core.update = function () {
      var r = update.apply(null, arguments);
      for (var i = 0; i < PR.hide.length; i++) dr.opacities[PR.hide[i]] = 0;
      return r;
    };
    for (var e in exprs) exprs[e].forEach(function (p) { track(p.Id); });
    m.internalModel.on("afterMotionUpdate", onParams);
    DSC.api = {
      model: model, mouse: mouse, active: active, dragging: function () { return dragging; },
      express: function (list) { active.length = 0; (list || []).forEach(function (n) { if (exprs[n]) active.push(n); }); },
      setPose: setPose, getPose: function () { return pose; },
      setProp: function (name, on) {
        if (!props[name]) return;
        props[name].to = on === true ? 1 : on === false ? 0 : Math.max(0, Math.min(1, +on || 0));
        if (props[name].to) (PR.propsExclusive || []).forEach(function (g) {
          if (g.indexOf(name) >= 0) g.forEach(function (o) { if (o !== name && props[o]) props[o].to = 0; });
        });
      },
      getProps: function () { var r = {}; for (var n in props) r[n] = props[n].to; return r; },
      add: function (ch, dv) { ids(ch).forEach(function (id) { track(id); write(id, read(id) + dv); }); },
      set: function (ch, v) { ids(ch).forEach(function (id) { write(id, v); }); },
      place: function (x, y, s) { place.x = x; place.y = y; place.s = s; placed = true; },
      frame: function () { return frame; }
    };
    $("loading").style.display = "none";
    window.dispatchEvent(new Event("dsc-ready"));
  }

  function applyFps() {
    if (app) app.ticker.maxFPS = S.fps;
    if (window.PIXI && PIXI.Ticker && PIXI.Ticker.shared) PIXI.Ticker.shared.maxFPS = S.fps;
  }

  function boot() {
    if (!L2D || !window.Live2DCubismCore) return fail("lib/ scripts missing");
    $("credits").textContent = [].concat(PR.credits).join("\n");
    applyBackground();
    L2D.Live2DModel.registerTicker(PIXI.Ticker);
    // Cap backbuffer around ~5.8 Mpx so 4K monitors stay smooth.
    var res = Math.max(0.6, Math.min(1, Math.sqrt(3200 * 1800 / Math.max(1, innerWidth * innerHeight))));
    app = new PIXI.Application({ view: $("stage"), backgroundAlpha: 0, antialias: res >= 1, resizeTo: window, resolution: res, autoDensity: true, sharedTicker: true });
    if ($("stage") && $("stage").addEventListener) $("stage").addEventListener("webglcontextlost", function (e) { e.preventDefault(); });
    applyFps();
    DSC.app = app;
    makeDust();
    app.ticker.add(function () {
      var dtMs = Math.min(100, app.ticker.deltaMS);
      stepDust(dtMs / 1000);
      if (!model) return;
      var mm = model.internalModel.motionManager;
      if (posePhase !== "idle") {
        poseElapsed += dtMs;
        if (poseElapsed >= poseDur) {
          var donePhase = posePhase;
          posePhase = "idle";
          mm.stopAllMotions();
          if (donePhase === "exit") {
            activePose = "rest";
            if (pose !== "rest") {
              activePose = pose;
              startPoseMotion(PR.poses[activePose].enter, "enter");
            }
          } else if (donePhase === "enter" && pose !== activePose) {
            startPoseMotion(PR.poses[activePose].exit, "exit");
          }
        }
      }
      if (posePhase === "idle" && mm.isFinished()) model.motion("Idle", 0, 1);
      layout();
    });

    var url = new URL(PR.model, location.href).href, dir = url.slice(0, url.lastIndexOf("/") + 1);
    var names = [], files = [];
    for (var em in PR.emotions) PR.emotions[em].forEach(function (n) { if (names.indexOf(n) < 0) names.push(n); });
    for (var p in PR.poses) poseFiles.push(PR.poses[p].enter, PR.poses[p].exit);
    files = names.map(function (n) { return getJSON(dir + PR.expressionFile.replace("%s", n)); })
      .concat(poseFiles.map(function (f) { return getJSON(dir + f); }));
    Promise.all([getJSON(url), getJSON(dir + PR.idle)].concat(files)).then(function (r) {
      var settings = r[0], idleJ = r[1], idleIds = {}, poseJson = {};
      (idleJ.Curves || []).forEach(function (c) { idleIds[c.Id] = true; });
      names.forEach(function (n, i) { exprs[n] = r[2 + i].Parameters || []; });
      poseFiles.forEach(function (f, i) {
        var mj = r[2 + names.length + i];
        poseMs[f] = mj.Meta.Duration * 1000;
        poseJson[f] = mj;
        (mj.Curves || []).forEach(function (c) { if (!idleIds[c.Id]) poseParams[c.Id] = true; });
      });
      for (var pn in PR.poses) {
        var hold = {}, ej = poseJson[PR.poses[pn].enter];
        if (ej && ej.Curves) ej.Curves.forEach(function (c) {
          if (poseParams[c.Id] && c.Segments && c.Segments.length) hold[c.Id] = c.Segments[c.Segments.length - 1];
        });
        for (var pid in PR.poses[pn].params) { poseParams[pid] = true; hold[pid] = PR.poses[pn].params[pid]; }
        poseHold[pn] = hold;
      }
      settings.url = url;
      settings.FileReferences.Motions = { Idle: [{ File: PR.idle }], Pose: poseFiles.map(function (f) { return { File: f }; }) };
      return L2D.Live2DModel.from(settings, { autoInteract: false, motionPreload: L2D.MotionPreloadStrategy.ALL });
    }).then(onModel).catch(function (e) { fail(e && e.message || String(e)); });
  }

  // ------------------------------------------------------------------ Wallpaper Engine properties
  var earlyWE = window._dscWE;
  delete window._dscWE;
  window.wallpaperPropertyListener = {
    applyGeneralProperties: function (p) {
      var wl = p && (typeof p.language === "string" ? p.language : p.language && p.language.value);
      if (wl && DSC.setSystemLang) DSC.setSystemLang(String(wl));
    },
    applyUserProperties: function (p) {
      function v(k) { return p[k] && p[k].value; }
      if (p.schemecolor) { var c = parseColor(v("schemecolor")); if (c) bg.color = c; }
      if (p.lang && p.lang.value != null && DSC.setLang) DSC.setLang(String(v("lang")));
      if (p.speech) { var on = !!v("speech"); DSC.speech = on; if (!on && DSC.stopSpeech) DSC.stopSpeech(); }
      if (p.size) { var ns = +v("size"); if (isFinite(ns) && ns > 0) S.size = ns; }
      if (p.posx) { var nx = +v("posx"); if (isFinite(nx) && nx !== S.x) { S.x = nx; dragX = 0; } }
      if (p.posy) { var ny = +v("posy"); if (isFinite(ny) && ny !== S.top) { S.top = ny; dragY = 0; } }
      if (p.dragenabled) { S.drag = !!v("dragenabled"); if (!S.drag) cancelDrag(); }
      if (p.particles) S.dust = !!v("particles");
      if (p.fpslimit) { S.fps = +v("fpslimit") || 60; applyFps(); }
      applyBackground();
    },
    setPaused: function (paused) {
      wePaused = !!paused;
      DSC.paused = wePaused;
      // Update away/frame timers before resuming ticker so the first resumed frame sees them.
      if (!wePaused && DSC.onPause) DSC.onPause(false);
      applyPause();
      if (wePaused && DSC.onPause) DSC.onPause(true);
    }
  };
  if (earlyWE) {
    if (earlyWE.gen) window.wallpaperPropertyListener.applyGeneralProperties(earlyWE.gen);
    if (earlyWE.usr && Object.keys(earlyWE.usr).length) window.wallpaperPropertyListener.applyUserProperties(earlyWE.usr);
    if (earlyWE.paused !== null) window.wallpaperPropertyListener.setPaused(earlyWE.paused);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();
