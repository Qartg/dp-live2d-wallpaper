// Tuning panel (browser only, ?tune): trigger emotions, animations, events, props and dance, and tweak animation speed/size.
// Speed/size tweaks are kept in localStorage between reloads.
(function () {
  "use strict";
  if (!/[?&]tune/.test(location.search)) return;
  var DSC = window.DSC, T = DSC.TUNE, LS = "dsc-tune";
  DSC.tuning = true;                                            // brain.js: no random idle animations while tuning
  try { var saved = JSON.parse(localStorage.getItem(LS) || "null"); if (saved && saved.anim) T.anim = saved.anim; if (saved && saved.minSide) T.minSide = saved.minSide; } catch (e) {}
  function save() { try { localStorage.setItem(LS, JSON.stringify({ anim: T.anim, minSide: T.minSide })); } catch (e) {} }

  var box = document.createElement("div");
  box.style.cssText = "position:fixed;right:8px;top:8px;bottom:8px;width:360px;overflow:auto;z-index:100;background:rgba(15,20,40,.88);" +
    "color:#eee;font:12px/1.3 'Segoe UI',sans-serif;padding:8px;border-radius:8px";
  document.body.appendChild(box);
  box.addEventListener("pointerdown", function (e) { e.stopPropagation(); });   // clicks here aren't pokes

  function slider(val, min, max, on) {
    var s = document.createElement("input"), out = document.createElement("span");
    s.type = "range"; s.min = min; s.max = max; s.step = 0.05; s.value = val; s.style.width = "80px";
    out.textContent = (+val).toFixed(2); out.style.cssText = "display:inline-block;width:30px";
    s.oninput = function () { out.textContent = (+s.value).toFixed(2); on(+s.value); save(); };
    var w = document.createElement("span"); w.appendChild(s); w.appendChild(out); return w;
  }
  function row(name, onPlay) {
    var r = document.createElement("div"), b = document.createElement("button"), t = T.anim;
    r.style.cssText = "display:flex;align-items:center;gap:4px;margin:2px 0";
    b.textContent = name; b.style.cssText = "width:96px;text-align:left;cursor:pointer"; b.onclick = function () { onPlay(b); };
    function set(key) { return function (v) { t[name] = t[name] || {}; t[name][key] = v; }; }
    var cur = t[name] || {};
    r.appendChild(b);
    r.appendChild(document.createTextNode("spd")); r.appendChild(slider(cur.speed || 1, 0.3, 2, set("speed")));
    r.appendChild(document.createTextNode("size")); r.appendChild(slider(cur.size == null ? 1 : cur.size, 0, 1.6, set("size")));
    return r;
  }
  function h(text) { var e = document.createElement("div"); e.textContent = text; e.style.cssText = "font-weight:700;margin:8px 0 4px"; box.appendChild(e); }

  h("Dance");
  var play = document.createElement("button");
  play.textContent = "Dance without music"; play.style.cssText = "cursor:pointer";
  play.onclick = function () { DSC.tuneDance = !DSC.tuneDance; play.style.background = DSC.tuneDance ? "#7c6" : ""; };
  box.appendChild(play);
  var ms = document.createElement("div"); ms.appendChild(document.createTextNode("min ms per side "));
  var msOut = document.createElement("span"), msIn = document.createElement("input");
  msIn.type = "range"; msIn.min = 300; msIn.max = 1000; msIn.step = 10; msIn.value = T.minSide; msOut.textContent = T.minSide;
  msIn.oninput = function () { T.minSide = +msIn.value; msOut.textContent = msIn.value; save(); };
  ms.appendChild(msIn); ms.appendChild(msOut); box.appendChild(ms);

  h("Look");
  [["← left", -1, 0.1], ["center", 0, 0], ["right →", 1, 0.1], ["up", 0.15, -0.4], ["down", -0.2, 0.6]].forEach(function (l) {
    var b = document.createElement("button");
    b.textContent = l[0]; b.style.cssText = "cursor:pointer;margin:2px";
    b.onclick = function () { DSC.lookTo(l[1], l[2], 5000); };
    box.appendChild(b);
  });

  h("Props");
  var propBtns = [];
  Object.keys(window.DSC_PROFILE.props || {}).forEach(function (n) {
    var b = document.createElement("button");
    b.textContent = n; b.style.cssText = "cursor:pointer;margin:2px";
    b.onclick = function () {
      DSC.api.setProp(n, !DSC.api.getProps()[n]);
      var st = DSC.api.getProps(); propBtns.forEach(function (x) { x.style.background = st[x.textContent] ? "#7c6" : ""; });   // exclusive sets switch others off
    };
    propBtns.push(b); box.appendChild(b);
  });

  h("Entrance");
  [["bottom", "bottom"], ["left", "left"], ["right", "right"], ["random", ""]].forEach(function (l) {
    var b = document.createElement("button");
    b.textContent = l[0]; b.style.cssText = "cursor:pointer;margin:2px";
    // the panel hides while she comes in (it covers the right edge), then comes back
    b.onclick = function () { DSC.entrance(l[1]); box.style.display = "none"; setTimeout(function () { box.style.display = ""; }, 7000); };
    box.appendChild(b);
  });

  h("In space");
  [["side", "x", 0, 1.5, 0.05], ["down", "y", 0, 3, 0.1], ["zoom", "s", 0, 0.12, 0.005]].forEach(function (l) {
    var d = document.createElement("div"); d.appendChild(document.createTextNode(l[0] + " "));
    var sl = slider(DSC.SPACE[l[1]], l[2], l[3], function (v) { DSC.SPACE[l[1]] = v; });
    sl.firstChild.step = l[4]; sl.firstChild.value = DSC.SPACE[l[1]]; d.appendChild(sl); box.appendChild(d);
  });

  h("Emotions");
  Object.keys(DSC.EMO).forEach(function (n) {
    var b = document.createElement("button");
    b.textContent = n; b.style.cssText = "cursor:pointer;margin:2px";
    b.onclick = function () { DSC.feel(n); };
    box.appendChild(b);
  });

  h("Events");
  var moodSel = document.createElement("select");
  ["auto"].concat(Object.keys(DSC.MOODS)).forEach(function (n) {
    var o = document.createElement("option"); o.value = n; o.textContent = n; moodSel.appendChild(o);
  });
  moodSel.onchange = function () { DSC.tuneMood(moodSel.value === "auto" ? null : moodSel.value); };
  box.appendChild(moodSel);
  var langSel = document.createElement("select");
  langSel.style.marginLeft = "4px";
  [["auto", "lang: auto"], ["ru", "ru"], ["en", "en"], ["zh", "zh"]].forEach(function (l) {
    var o = document.createElement("option"); o.value = l[0]; o.textContent = l[1]; langSel.appendChild(o);
  });
  langSel.onchange = function () { if (DSC.setLang) DSC.setLang(langSel.value); };
  box.appendChild(langSel);
  [["poke:head", "poke", { zone: "head" }], ["poke:eyes", "poke", { zone: "eyes" }],
   ["poke:face", "poke", { zone: "face" }], ["poke:chest", "poke", { zone: "chest" }],
   ["poke:legs", "poke", { zone: "legs" }], ["near", "near", {}], ["near_fast", "near_fast", {}],
   ["start", "start", {}], ["spam", "spam", {}], ["spam_end", "spam_end", {}],
   ["pet", "pet", {}], ["pet_end", "pet_end", {}],
   ["return_30", "return_30", {}], ["return_120", "return_120", {}], ["return_240", "return_240", {}],
   ["leave", "leave", {}], ["music_start", "music_start", {}], ["music_stop", "music_stop", {}],
   ["night", "night", {}], ["silence", "silence", {}], ["bored_deep", "bored_deep", {}],
   ["app_video", "app_video", {}],
   ["act_glasses_on", "act_glasses_on", {}], ["act_glasses_off", "act_glasses_off", {}],
   ["act_spinner_done", "act_spinner_done", {}], ["wake_poke", "wake_poke", {}],
   ["idle_thought", "idle_thought", {}], ["poke_then_pet", "poke_then_pet", {}],
   ["pet_repeat", "pet_repeat", {}], ["grudge_pet", "grudge_pet", {}],
   ["prop_glasses", "prop_glasses", {}], ["prop_bowl", "prop_bowl", {}],
   ["cursor_tease", "cursor_tease", {}],
   ["long_session", "long_session", {}], ["track_skip", "track_skip", {}]].forEach(function (l) {
    var b = document.createElement("button");
    b.textContent = l[0]; b.style.cssText = "cursor:pointer;margin:2px";
    b.onclick = function () { DSC.event(l[1], l[2]); };
    box.appendChild(b);
  });
  [["activity: glasses", "glasses", 15000], ["activity: spinner", "spinner", 5000], ["activity: doze", "doze", 15000]].forEach(function (l) {
    var b = document.createElement("button");
    b.textContent = l[0]; b.style.cssText = "cursor:pointer;margin:2px";
    b.onclick = function () { DSC.startActivity(l[1], l[2]); };
    box.appendChild(b);
  });

  h("Animations");
  var animBox = document.createElement("div"); box.appendChild(animBox);
  Object.keys(DSC.ANIM).forEach(function (n) { animBox.appendChild(row(n, function () { DSC.play(n); })); });
  window.addEventListener("dsc-anim", function (e) { var n = e.detail; if (/^ent[e]?rance_/.test(n)) return;   // entrances move her off screen: they have their own buttons
    animBox.appendChild(row(n, function () { DSC.play(n); })); });   // animations/ files

  // record: per-frame parameter values for `ms`, POSTed as JSON to a local capture server on :8767.
  DSC.record = function (name, ms, start) {
    var core = DSC.api.model.internalModel.coreModel, P = window.DSC_PROFILE.params, out = { t: [] }, t0 = performance.now();
    var chans = ["head_x", "head_y", "head_z", "body_x", "body_y", "body_z", "lean", "eye_x", "eye_y", "eye_l", "mouth", "smile"];
    chans.forEach(function (c) { out[c] = []; });
    return new Promise(function (done) {
      if (start) start();
      function tick() {
        var t = performance.now() - t0;
        out.t.push(Math.round(t));
        chans.forEach(function (c) { var id = P[c]; out[c].push(core.getParameterValueById(typeof id === "string" ? id : id[0])); });
        var m = DSC.api.model; (out.pos_x = out.pos_x || []).push(1000 * m.x / innerHeight); (out.pos_y = out.pos_y || []).push(1000 * m.y / innerHeight);
        (out.pos_s = out.pos_s || []).push(m.scale.x);
        if (t < ms) return requestAnimationFrame(tick);
        fetch("http://127.0.0.1:8767/" + name + ".json", { method: "POST", body: JSON.stringify(out) })
          .then(function () { done(name); }, function () { done("no capture server"); });
      }
      requestAnimationFrame(tick);
    });
  };

  // capture: n frames every `every` ms into a sprite strip JPEG, POSTed to a local capture server on :8767.
  DSC.capture = function (name, n, every, start, zoom, fixed) {
    var app = DSC.app, m = DSC.api.model, P = window.DSC_PROFILE, W = 360, H = 400;
    var out = document.createElement("canvas"), g = out.getContext("2d");
    out.width = W * Math.min(n, 6); out.height = H * Math.ceil(n / 6);
    g.fillStyle = "#40549e"; g.fillRect(0, 0, out.width, out.height);
    var i = 0, res = app.renderer.resolution;
    return new Promise(function (done) {
      if (start) start();
      (function shot() {
        // crop: a square around her face, a bit below it, sized to the screen height
        var fx = m.x + m.width * P.face.x, fy = m.y + m.height * P.face.y, s = innerHeight * 0.85 / (zoom || 1);
        if (fixed) { if (!out.f) out.f = [fx, fy]; fx = out.f[0]; fy = out.f[1]; }
        if (zoom === "screen") {
          app.renderer.render(app.stage);
          g.drawImage(app.view, 0, 0, app.view.width, app.view.height, (i % 6) * W, Math.floor(i / 6) * H, W, W * app.view.height / app.view.width);
          if (++i < n) return setTimeout(shot, every);
          return finish();
        }
        app.renderer.render(app.stage);
        g.drawImage(app.view, (fx - s / 2) * res, (fy - s * (zoom > 1 ? -0.45 : 0.32)) * res, s * res, s * 1.11 * res, (i % 6) * W, Math.floor(i / 6) * H, W, H);
        if (++i < n) return setTimeout(shot, every);
        finish();
      })();
      function finish() {
        out.toBlob(function (b) {
          fetch("http://127.0.0.1:8767/" + name + ".jpg", { method: "POST", body: b }).then(function () { done(name); }, function () { done("no capture server"); });
        }, "image/jpeg", 0.85);
      }
    });
  };
})();
