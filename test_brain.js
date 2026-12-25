// node test_brain.js — checks the pure parts of js/brain.js and the profile
const assert = require("assert");
const fs = require("fs");
require("./js/brain.js");
const { energyTarget, ANIM, MOODS, EMO, CLICK, animTrack, loopAt, makeGroove } = globalThis.DSC;

assert(energyTarget(3, 10) > 0.7 && energyTarget(14, 10) > 0.7);   // awake while used, even at night
assert(energyTarget(3, 300) < 0.3 && energyTarget(14, 300) > 0.7); // dozes off sooner at night
assert(energyTarget(14, 3600) > 0.7);                              // daytime stays awake
assert(!MOODS.bored, "bored mood removed");
globalThis.DSC.BG_MOODS.forEach((m) => assert(MOODS[m], "BG_MOODS entry " + m));
// every name a mood or click refers to exists
for (const m of Object.values(MOODS)) {
  m.idle.forEach((a) => assert(ANIM[a], "idle anim " + a));
}
for (const z of Object.values(CLICK)) for (const r of [z.ok, z.cross]) assert(EMO[r[0]] && ANIM[r[1]], r.join());
// keyframes sorted, angles sane, faces only use known channels
const FK = ["smile", "brows", "eyes", "squint", "eye_smile", "pout", "cheeks", "wink", "mouth", "mouth_o", "smirk", "mouth_w", "tongue"];
for (const [n, a] of Object.entries(ANIM)) {
  a.keys.forEach((k, i) => { assert(i === 0 || k.t > a.keys[i - 1].t, n); assert(Math.abs(k.hx) <= 30 && Math.abs(k.hy) <= 30, n); });
  Object.keys(a.face || {}).forEach((k) => assert(FK.includes(k), n + "." + k));
}
for (const e of Object.values(EMO)) Object.keys(e.face).forEach((k) => assert(FK.includes(k), k));
// face tracks never produce NaN (a channel first set mid-animation used to blank her face at the start)
for (const [n, a] of Object.entries(ANIM)) {
  const L = animTrack(a, a.keys, { hx: 9, lean: -5 });
  for (let el = 0; el <= L.dur + 100; el += 25) {
    const o = loopAt(L, el);
    for (const [k, v] of Object.entries(o.face)) assert(Number.isFinite(v), n + "." + k + " @" + el);
    for (const [k, v] of Object.entries(o.body)) assert(Number.isFinite(v) && Math.abs(v) < 45, n + " body." + k + " @" + el);
  }
}
// animation faces stay out of the rig's teeth zone (mouth 0.1-0.35 shows a clenched teeth row)
for (const [n, a] of Object.entries(ANIM)) [a.face || {}].concat(a.keys.map((k) => k.face || {})).forEach((f) =>
  assert(!(f.mouth > 0.08 && f.mouth < 0.38), n + " mouth " + f.mouth + " in the teeth zone"));
// an animation's `show` names an emotion of the profile (its model expressions)
for (const [n, a] of Object.entries(ANIM)) a.keys.forEach((k) => assert(!k.show || EMO[k.show.split("@")[0]], n + " show " + k.show));
// keyed faces only use known channels too
for (const [n, a] of Object.entries(ANIM)) a.keys.forEach((k) => Object.keys(k.face || {}).forEach((f) => assert(FK.includes(f), n + " key." + f)));
// look-around spring: a small overshoot (anticipation/overshoot rule), then it settles; stable at the 0.1 s dt cap
{
  const s = { x: 0, y: 0, vx: 0, vy: 0 }; let peak = 0;
  for (let i = 0; i < 300; i++) { globalThis.DSC.spring(s, 1, 0, 6, 0.7, 1 / 60); peak = Math.max(peak, s.x); }
  assert(peak > 1.02 && peak < 1.1, "overshoot " + peak); assert(Math.abs(s.x - 1) < 0.01, "settles " + s.x);
  const f = { x: 0, y: 0, vx: 0, vy: 0 };
  for (let i = 0; i < 100; i++) globalThis.DSC.spring(f, 1, 0, 9 * Math.sqrt(1.3), 0.7, 0.1);
  assert(Math.abs(f.x - 1) < 0.01, "stable at dt 0.1: " + f.x);
}
// emotion recipes: loops start at 0, are sorted, wrap seamlessly (last key = first), only use known face channels,
// never produce NaN; still in 0..1; poses exist in the profile
{
  const P = globalThis.DSC_PROFILE || (require("./profiles/deepseek-chan.js"), globalThis.DSC_PROFILE);
  const CH = ["hx", "hy", "hz", "bx", "bz", "by", "lean", "ex", "ey"];
  for (const [n, e] of Object.entries(EMO)) {
    if (e.still != null) assert(e.still >= 0 && e.still <= 1, n + " still");
    if (e.pose) assert(P.poses[e.pose], n + " pose " + e.pose);
    if (!e.loop) continue;
    const k = e.loop.keys, first = k[0], last = k[k.length - 1];
    assert.strictEqual(first.t, 0, n + " loop starts at 0");
    k.forEach((x, i) => { assert(i === 0 || x.t > k[i - 1].t, n + " loop sorted"); Object.keys(x.face || {}).forEach((f) => assert(FK.includes(f), n + " loop face " + f)); });
    if (!e.loop.once) CH.forEach((c) => assert(Math.abs(first[c] - last[c]) < 1e-9, n + " loop wraps on " + c));
    for (let el = 0; el < 2 * e.loop.dur; el += 37) {
      const L = globalThis.DSC.loopAt(e.loop, el);
      CH.forEach((c) => assert(Number.isFinite(L.body[c]), n + " body " + c + " @" + el));
      Object.entries(L.face).forEach(([f, v]) => assert(Number.isFinite(v), n + " face " + f + " @" + el));
    }
  }
}
// yawn / pat close the eyes fully
assert(ANIM.yawn.keys.some((k) => k.face && k.face.eyes === 0)); assert.strictEqual(ANIM.pat.face.eyes, 0);
// dance styles stay in range
for (let q = 0; q < 4; q += 0.01) {
  const o = globalThis.DSC.danceAt(q); for (const k of ["x", "y", "z", "px", "py", "pz", "lean"]) assert(Math.abs(o[k]) <= 16, "dance." + k);
}
// a face channel first set at a later key blends in right before that key, not at the start of the segment before
{
  const P = { face: {}, keys: [{ t: 150, head: [1, 0, 0] }, { t: 400, head: [2, 0, 0], face: { eyes: 0 } }].map(globalThis.DSC.flatKey) };
  P.keys[1].face = { eyes: 0 };
  const L = animTrack(P, P.keys, {});
  const w = (t) => { const o = loopAt(L, t); return o.fw.eyes ?? 1; };
  assert(w(200) === 0 && w(395) > 0.9, "eyes blend in before their key: " + w(200) + " " + w(395));
}
// an animation starts where she is, passes through its keys, ends neutral
{
  const k = ANIM.nod.keys, L = animTrack(ANIM.nod, k, { hy: 5 });
  assert(Math.abs(loopAt(L, 0).body.hy - 5) < 1e-9, "starts where she is");
  assert(Math.abs(loopAt(L, k[0].t).body.hy - k[0].hy) < 1e-9, "passes the first key");
  assert(Object.values(loopAt(L, L.dur).body).every((v) => Math.abs(v) < 1e-9), "ends neutral");
}
// the model profile only refers to names the brain knows, and covers every pose and click zone the brain uses
{
  require("./profiles/deepseek-chan.js");
  const P = globalThis.DSC_PROFILE;
  Object.keys(P.emotions).forEach((e) => assert(EMO[e.split("@")[0]], "profile emotion " + e));
  assert.deepStrictEqual(P.zones.map((z) => z.id).sort(), Object.keys(CLICK).sort());
  for (const [n, a] of Object.entries(ANIM)) if (a.pose) assert(P.poses[a.pose], n + " pose " + a.pose);
  for (const [n, p] of Object.entries(P.props)) assert(Object.keys(p).length, "profile prop " + n + " has no params");
  const chans = [...fs.readFileSync(__dirname + "/js/brain.js", "utf8").matchAll(/api\.(?:add|set)\("(\w+)"/g)].map((m) => m[1]);
  chans.forEach((c) => assert(P.params[c], "profile has no channel " + c));
}
// localization + CJK mouth/beats + media state machine + returnEventFor
{
  const D = globalThis.DSC;
  assert.strictEqual(D.resolveLang("ru", "en-US"), "ru");
  assert.strictEqual(D.resolveLang("RU", []), "ru");
  assert.strictEqual(D.resolveLang("zh", "ru-RU"), "zh");
  assert.strictEqual(D.resolveLang("zh-CN", []), "zh");
  assert.strictEqual(D.resolveLang("en", ["ru-RU"], "ru-ru"), "en");
  assert.strictEqual(D.resolveLang("auto", "ru-RU"), "ru");
  assert.strictEqual(D.resolveLang("auto", "zh-CN"), "zh");
  assert.strictEqual(D.resolveLang("auto", "zh-Hans"), "zh");
  assert.strictEqual(D.resolveLang("auto", ["en-US", "ru-RU"]), "ru");
  assert.strictEqual(D.resolveLang("auto", ["en-US", "zh-CN"]), "zh");
  assert.strictEqual(D.resolveLang("auto", ["en-US"]), "en");
  assert.strictEqual(D.resolveLang("auto", ["en-US"], "ru-ru"), "ru");
  assert.strictEqual(D.resolveLang("auto", ["ru-RU"], "en-us"), "en");
  assert.strictEqual(D.resolveLang("auto", "de-DE"), "en");
  assert.strictEqual(D.resolveLang("auto", ""), "en");

  assert.strictEqual(D.returnEventFor(1799), null);
  assert.strictEqual(D.returnEventFor(1800), "return_30");
  assert.strictEqual(D.returnEventFor(7200), "return_120");
  assert.strictEqual(D.returnEventFor(10800), "return_240");

  // WE Media Integration state machine
  const M = D.makeMediaState();
  assert(!D.mediaIsMusic(M, true), "stopped media is not music");
  D.mediaOnProps(M, { title: "Song A", artist: "Artist", albumTitle: "Album", contentType: "music" }, 1000);
  assert(!D.mediaIsMusic(M, false), "paused music does not dance");
  assert.strictEqual(D.mediaOnPlayback(M, { state: 1 }, 1), null);
  assert(D.mediaIsMusic(M, false), "contentType=music with albumTitle dances even if musicStrict=false");
  D.mediaOnProps(M, { title: "Song B", artist: "Artist", albumTitle: "Album", contentType: "music" }, 2000);
  D.mediaOnProps(M, { title: "Song C", artist: "Artist", albumTitle: "Album", contentType: "music" }, 3000);
  assert.strictEqual(D.mediaOnProps(M, { title: "Song D", artist: "Artist", albumTitle: "Album", contentType: "music" }, 4000), "track_skip", "3 rapid track skips with album fire track_skip");

  // Chrome YouTube tabs set contentType="music" without album/genre metadata: only musical audio dances, switching videos does not fire track_skip
  const YT = D.makeMediaState();
  D.mediaOnPlayback(YT, { state: 1 }, 1);
  D.mediaOnProps(YT, { title: "YouTube Talk 1", artist: "Channel", contentType: "music" }, 1000);
  assert(!D.mediaIsMusic(YT, false), "untagged browser video with non-music audio does not dance");
  assert(D.mediaIsMusic(YT, true), "untagged browser music video with strict musical audio dances");
  D.mediaOnProps(YT, { title: "YouTube Talk 2", artist: "Channel", contentType: "music" }, 2000);
  D.mediaOnProps(YT, { title: "YouTube Talk 3", artist: "Channel", contentType: "music" }, 3000);
  assert.strictEqual(D.mediaOnProps(YT, { title: "YouTube Talk 4", artist: "Channel", contentType: "music" }, 4000), null, "switching untagged videos does not fire track_skip");

  // Unknown contentType falls back to artist + musicStrict; video fires app_video once and never dances
  const M2 = D.makeMediaState();
  D.mediaOnPlayback(M2, { state: 1 }, 1);
  D.mediaOnProps(M2, { title: "Podcast", artist: "Host", contentType: "" }, 1000);
  assert(!D.mediaIsMusic(M2, false), "unknown contentType speech does not dance");
  assert(D.mediaIsMusic(M2, true), "unknown contentType with artist + musicStrict dances");
  assert.strictEqual(D.mediaOnProps(M2, { title: "Video 1", contentType: "video" }, 2000), "app_video", "video triggers app_video");
  assert(!D.mediaIsMusic(M2, true), "video never dances");
  assert.strictEqual(D.mediaOnPlayback(M2, { state: 1 }, 1), null, "app_video does not repeat while playing");
  assert.strictEqual(D.mediaOnProps(M2, { title: "Video 2", contentType: "video" }, 3000), null, "video title change does not trigger track_skip");
  D.mediaOnStatus(M2, { enabled: false });
  assert(!M2.playing && M2.skips.length === 0, "media status disabled clears state");
}
// groove: steady 120 bpm kick at WE-like levels (~0.01) -> tempo ~500 ms, phase locked, "playing" only with a music app
{
  const G = makeGroove();
  for (let ms = 0; ms < 12000; ms += 33) {
    const ph = (ms / 500) % 1, a = new Array(128).fill(0.002);
    const k = 0.04 * Math.exp(-ph * 10);
    for (let i = 0; i < 8; i++) { a[i] += k; a[64 + i] += k; }
    G.feed(a, ms); G.step(33);
  }
  assert(Math.abs(G.period - 500) < 40, "tempo " + G.period);
  assert(G.musicStrict, "120 bpm kick satisfies musicStrict");
  assert(G.playing(12000, true), "dances when music app plays");
  assert(!G.playing(12000, false), "never dances without a music app");
  // locked on the kicks: at a kick time the clock reads (close to) a whole beat
  const f = G.phase - Math.round(G.phase); assert(Math.abs(f) < 0.12, "phase off " + f);
}
// speech/game/video audio (including talking over quiet BGM) must NOT satisfy musicStrict
{
  const G = makeGroove();
  for (let ms = 0; ms < 10000; ms += 33) {
    const talking = (ms % 2500) < 1800, syl = Math.max(0, Math.sin(ms / 1000 * 2 * Math.PI * 4));
    const a = new Array(128).fill(0.0003);
    if (talking) for (let i = 12; i < 40; i++) { a[i] += 0.03 * syl; a[64 + i] += 0.03 * syl; }
    G.feed(a, ms); G.step(33);
  }
  assert(!G.musicStrict, "plain speech fails musicStrict");
  assert(!G.playing(10000, false), "non-music audio never triggers dance");

  const BG = makeGroove();
  for (let ms = 0; ms < 12000; ms += 33) {
    const talking = (ms % 2500) < 1800, syl = Math.max(0, Math.sin(ms / 1000 * 2 * Math.PI * 3.7));
    const a = new Array(128).fill(0.003);
    for (let i = 0; i < 6; i++) { a[i] += 0.004; a[64 + i] += 0.004; }
    if (talking) for (let i = 10; i < 38; i++) { a[i] += 0.02 * syl; a[64 + i] += 0.02 * syl; }
    BG.feed(a, ms); BG.step(33);
  }
  assert(!BG.musicStrict, "speech over quiet BGM fails musicStrict");
}
// music app playing: dances when audio is present or no WE audio feed exists, stops when muted/silent
{
  const G = makeGroove();
  assert(G.playing(1000, true), "dances when external music report is active without WE feed");
  for (let ms = 0; ms < 10000; ms += 33) {
    const a = new Array(128).fill(0.0004);
    for (let i = 10; i < 40; i++) { a[i] += 0.0006 * (1 + Math.sin(ms / 90 + i)); a[64 + i] = a[i]; }
    G.feed(a, ms); G.step(33);
  }
  assert(G.playing(10000, true), "dances on active track even on quiet riffs");
  G.feed(new Array(128).fill(0), 20000);
  G.energy = 0;
  assert(!G.playing(20000, true), "stops if WE audio feed is completely silent");
}
console.log("brain ok");
// realistic beat: 120 bpm kick with dropouts + off-beat hats + frame jitter -> tempo stays put, clock never jumps
{
  const G = makeGroove(); let ms = 0, lastP = 0, lastRate = null, maxJump = 0;
  const pers = [];
  for (let n = 0; n < 1800; n++) {                       // ~60 s
    const dt = 28 + Math.random() * 12; ms += dt;
    const ph = (ms / 500) % 1, hp = ((ms + 250) / 500) % 1, a = new Array(128).fill(0.002);
    const k = 0.04 * Math.exp(-ph * 10) * (Math.random() < 0.15 ? 0 : 1), h = 0.03 * Math.exp(-hp * 14);
    for (let i = 0; i < 8; i++) { a[i] += k; a[64 + i] += k; }
    for (let i = 0; i < 4; i++) { a[i] += h * 0.5; a[64 + i] += h * 0.5; }
    G.feed(a, ms); G.step(dt);
    const rate = (G.phase - lastP) / dt * 1000; lastP = G.phase;
    if (n > 600) { if (lastRate !== null) maxJump = Math.max(maxJump, Math.abs(rate - lastRate)); pers.push(G.period); }
    lastRate = rate;
  }
  const lo = Math.min(...pers), hi = Math.max(...pers);
  assert(lo > 470 && hi < 530, "tempo wanders " + lo + ".." + hi);
  assert(maxJump < 0.25, "clock jumps " + maxJump);         // beats/s between frames
}
console.log("groove smooth ok");
// the dance hits a side exactly on each beat; minSide guards against double-time jitter; reset drops fast lock
{
  const o = globalThis.DSC.danceAt(1); assert(o.px === -8 && o.y === -7, "on the beat");
  assert(globalThis.DSC.TUNE.minSide >= 550, "minSide >= 550");
  const G = makeGroove();
  for (let ms = 0; ms < 12000; ms += 33) {
    const ph = (ms / 500) % 1, a = new Array(128).fill(0.002), k = 0.04 * Math.exp(-ph * 10);
    for (let i = 0; i < 8; i++) { a[i] += k; a[64 + i] += k; }
    G.feed(a, ms); G.step(33);
  }
  assert(G.period < 540, "locked 120 bpm: " + G.period);
  G.reset();
  for (let ms = 12000; ms < 24000; ms += 33) {
    const ph = ((ms - 12000) / 800) % 1, a = new Array(128).fill(0.002), k = 0.04 * Math.exp(-ph * 10);
    for (let i = 0; i < 8; i++) { a[i] += k; a[64 + i] += k; }
    G.feed(a, ms); G.step(33);
  }
  assert(G.period > 720, "after reset follows calm 75 bpm: " + G.period);
}
console.log("tune ok");
// talking mouth: follows the typed letter, pauses on punctuation with the ω
{
  const D = globalThis.DSC, s = "Ну да, конечно.", t = D.typeTimes(s);
  assert(t[t.length - 1] === 13 * 45 + 200 + 380, "type timing");
  assert(D.visemeAt(s, t, 50).o > 0.5, "у is round");                 // char 1 shows at 45 ms
  assert(D.visemeAt(s, t, 4 * 45 + 10).w < 0, "а is tall");
  const p = D.visemeAt(s, t, 5 * 45 + 100); assert(p.mouth === 0 && p.rest === 1, "comma pause = ω");
  assert(D.visemeAt(s, t, 0).mouth === 0.4, "Н half-closed, out of the teeth zone");
  const cz = D.visemeAt("你好，真的吗？", D.typeTimes("你好，真的吗？"), 10);
  assert(cz.mouth > 0.4 && cz.rest === 0, "CJK opens without resting");
  assert.strictEqual(D.typeDelay("你"), 75, "CJK char pace");
  assert.strictEqual(D.typeDelay("，"), 200, "CJK comma pause");
  assert.strictEqual(D.typeDelay("？"), 380, "CJK end pause");
  const ct = D.typeTimes("你好，吗？");
  const cp = D.visemeAt("你好，吗？", ct, 2 * 75 + 50);
  assert(cp.mouth === 0 && cp.rest === 1, "CJK comma closes mouth and rests");
}
console.log("mouth ok");
// talking body: beats from the text: a nod on stressed words, a tilt on "?", phrases lean side to side
{
  const D = globalThis.DSC, s = "Привет! Опять работаешь допоздна? Ну ладно.", t = D.typeTimes(s), ev = D.talkBeats(s, t);
  ev.forEach((e) => { assert(e.t >= 0 && e.d > 0, "beat time"); Object.keys(e).forEach((k) => assert(Number.isFinite(e[k]), "beat " + k)); });
  assert(!ev.some((e) => e.lean), "no jab on !");
  assert(ev.some((e) => Math.abs(e.hz) >= 6 && e.hy > 0), "? tilts the head");
  const sides = ev.filter((e) => e.bz).map((e) => Math.sign(e.bz));
  assert(sides.length === 3 && sides[0] !== sides[1] && sides[1] !== sides[2], "phrases alternate sides");
  assert(ev.filter((e) => e.hy === -4).length >= 2, "stressed words nod");

  const zh = "你好！今天怎么样？好吧。", zt = D.typeTimes(zh), zev = D.talkBeats(zh, zt);
  assert(zev.some((e) => Math.abs(e.hz) >= 6 && e.hy > 0), "CJK ？ tilts the head");
  const zSides = zev.filter((e) => e.bz).map((e) => Math.sign(e.bz));
  assert(zSides.length === 3 && zSides[0] !== zSides[1] && zSides[1] !== zSides[2], "CJK phrases alternate sides");
}
console.log("talk body ok");
// entrance: starts hidden past the edge, ends exactly in place, for every side and screen shape
{
  const D = globalThis.DSC;
  for (const f of [{ sw: 1920, sh: 1080, faceX: 1300, faceY: 330 }, { sw: 1206, sh: 854, faceX: 820, faceY: 259 }, { sw: 3440, sh: 1440, faceX: 2340, faceY: 440 }]) {
    for (const side of ["bottom", "left", "right"]) {
      const a = D.entranceOffset(side, f, 0), z = D.entranceOffset(side, f, 9000);
      const fx = f.faceX + a[0] * f.sh, fy = f.faceY + a[1] * f.sh;
      if (side === "bottom") assert(fy - 0.4 * f.sh > f.sh, "hidden below " + fy);
      if (side === "left") assert(fx + 0.5 * f.sh < 0, "hidden left " + fx);
      if (side === "right") assert(fx - 0.5 * f.sh > f.sw, "hidden right " + fx);
      assert(Math.abs(z[0]) < 1e-9 && Math.abs(z[1]) < 1e-9, side + " ends in place");
    }
  }
}
console.log("entrance ok");

// authored animations: move keys (whole figure off her place) go through the same spline and come back to rest
{
  const D = globalThis.DSC, J = { keys: [{ t: 800, move: [0.2, 0] }, { t: 0, move: [-0.6, 0.1], head: [5, 0, 0] }, { t: 1600, move: [0, 0] }] };
  const a = D.animAt(J, 0), b = D.animAt(J, 800), z = D.animAt(J, 1600 + 700);
  assert(Math.abs(a.mx + 0.6) < 1e-9 && Math.abs(a.my - 0.1) < 1e-9 && a.hx === 5, "key at 0 is the start (keys sorted)");
  assert(Math.abs(b.mx - 0.2) < 1e-9, "passes through a key");
  assert(Math.abs(z.mx) < 1e-9 && Math.abs(z.hx) < 1e-9, "back to rest");
  for (let t = 0; t <= 2300; t += 50) assert(Number.isFinite(D.animAt(J, t).mx), "no NaN");
}
console.log("authored anim ok");

// props used by the brain (ANIM prop, CLICK third item, glasses/spinner in code) are in the profile's propsForBrain
{
  const D = globalThis.DSC, P = globalThis.DSC_PROFILE, ok = P.propsForBrain;
  assert(ok.every((n) => P.props[n]), "propsForBrain are props");
  for (const n in D.ANIM) if (D.ANIM[n].prop) assert(ok.includes(D.ANIM[n].prop), n + " prop " + D.ANIM[n].prop);
  for (const z in D.CLICK) for (const r of [D.CLICK[z].ok, D.CLICK[z].cross]) if (r[2]) assert(ok.includes(r[2]), z + " prop");
  const src = require("fs").readFileSync(__dirname + "/js/brain.js", "utf8");
  for (const m of src.matchAll(/wear\("(\w+)"/g)) assert(ok.includes(m[1]), "wear " + m[1]);
  (P.propsExclusive || []).forEach((g) => g.forEach((n) => assert(P.props[n], "exclusive " + n)));
}
console.log("props ok");

// living idle layer: no NaN, bounded, continuous (springs, no steps), every channel keeps moving, states blend and follow the mood
{
  const D = globalThis.DSC;
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;   // seeded: the check is repeatable
  for (const mood of Object.keys(MOODS)) {
    const M = MOODS[mood], L = D.makeIdle(rnd), seen = new Set(), ch = ["hx", "hy", "hz", "bx", "bz", "bl", "px", "py"];
    Object.keys(M.states).forEach((s) => assert(D.IDLE[s], mood + " state " + s));
    let prev = null, maxStep = 0, big = {}; ch.forEach((c) => (big[c] = 0));
    const lo = {}, hi = {}; ch.forEach((c) => { lo[c] = 1e9; hi[c] = -1e9; });
    for (let t = 0; t < 600 * 60; t++) {                          // 10 min at 60 fps
      const o = D.idleStep(L, 1 / 60, M.speed, M.states); seen.add(L.name);
      for (const c of ch) {
        assert(Number.isFinite(o[c]) && Math.abs(o[c]) < 32, mood + " " + c + " " + o[c]);
        if (prev) maxStep = Math.max(maxStep, Math.abs(o[c] - prev[c]));
        lo[c] = Math.min(lo[c], o[c]); hi[c] = Math.max(hi[c], o[c]);
      }
      prev = Object.assign({}, o);
    }
    assert(maxStep < 0.75, mood + " steps " + maxStep);              // degrees per frame: 45 deg/s at most
    ch.forEach((c) => assert(hi[c] - lo[c] > (c[0] === "p" ? 0.03 : 1.5), mood + " " + c + " barely moves"));
    seen.forEach((s) => assert(M.states[s] > 0, mood + " visited " + s));
  }
  // a mood change drops the state the new mood doesn't have
  const L = D.makeIdle(rnd); D.idleStep(L, 1 / 60, 1, { sleepy: 1 }); assert.strictEqual(L.name, "sleepy");
  D.idleStep(L, 1 / 60, 1, { bored: 1 }); assert.strictEqual(L.name, "bored");
}
console.log("idle ok");

// reactions (localized EN/RU/ZH): table names, LRU choice, fallbacks, mood selection
{
  require("./js/lines.js");
  const D = globalThis.DSC, LINES = globalThis.DSC_LINES, P = globalThis.DSC_PROFILE || (require("./profiles/deepseek-chan.js"), globalThis.DSC_PROFILE);
  assert(LINES && LINES.ru && LINES.en && LINES.zh, "localized line banks exist");
  const ruKeys = Object.keys(LINES.ru).sort(), enKeys = Object.keys(LINES.en).sort(), zhKeys = Object.keys(LINES.zh).sort();
  assert.deepStrictEqual(enKeys, ruKeys, "en keys match ru");
  assert.deepStrictEqual(zhKeys, ruKeys, "zh keys match ru");
  assert.strictEqual(ruKeys.length, 34, "34 active line categories");
  for (const dropped of ["game_start", "game_stop", "app_work", "screenshot"]) {
    assert(!LINES.ru[dropped] && !D.REACT[dropped], "dropped category removed: " + dropped);
  }
  const COND = ["mood", "zone", "away", "energy", "irrit", "music", "night"];
  for (const [ev, rows] of Object.entries(D.REACT)) {
    assert(rows.length, ev + " has no rows");
    for (const r of rows) {
      assert(r.emo || r.anim, ev + " row does nothing");
      assert(!(r.emo && r.anim), ev + " row mixes an emotion and an animation");
      if (r.emo) assert(EMO[r.emo], ev + " emo " + r.emo);
      [].concat(r.anim || []).forEach((a) => assert(ANIM[a], ev + " anim " + a));
      if (r.pose) assert(P.poses[r.pose], ev + " pose " + r.pose);
      if (r.prop) assert(P.props[r.prop], ev + " prop " + r.prop);
      if (r.say) {
        for (const lg of ["ru", "en", "zh"]) {
          assert(LINES[lg][r.say] && LINES[lg][r.say].length, ev + " say " + lg + "." + r.say);
          LINES[lg][r.say].forEach((s) => assert(typeof s === "string" && s.trim().length > 0, "non-empty line " + lg + "." + r.say));
        }
      }
      if (!COND.some((c) => r[c] != null)) assert(r.fb, ev + " unconditional row must be fb");
    }
  }
  const c = (o) => Object.assign({ mood: "chill", energy: 0.8, irrit: 0, music: 0, night: false }, o);
  {   // two overlapping rows alternate
    const rows = [{ anim: "nod" }, { anim: "shake_no" }], last = [0, 0];
    assert.strictEqual(D.pickReact(rows, last, c({}), 1000), 0);
    assert.strictEqual(D.pickReact(rows, last, c({}), 2000), 1);
    assert.strictEqual(D.pickReact(rows, last, c({}), 3000), 0);
  }
  {   // fallbacks only when nothing ordinary matches
    const rows = [{ mood: "thoughtful", anim: "sigh" }, { fb: 1, anim: "flinch" }], last = [0, 0];
    assert.strictEqual(D.pickReact(rows, last, c({}), 1000), 1);
    assert.strictEqual(D.pickReact(rows, last, c({ mood: "thoughtful" }), 2000), 0);
    assert.strictEqual(D.pickReact(rows, last, c({}), 3000), 1);
  }
  {   // the stalest matching row wins, even when it is rare and lower in the table
    const rows = [{ zone: "eyes", anim: "flinch" }, { night: true, anim: "yawn" }], last = [9000, 0];
    assert.strictEqual(D.pickReact(rows, last, c({ zone: "eyes", night: true }), 10000), 1);
  }
  {   // nothing matches -> null, the click path falls back to CLICK
    const rows = [{ mood: "grumpy", anim: "huff" }], last = [0];
    assert.strictEqual(D.pickReact(rows, last, c({}), 1000), null);
  }
  assert(D.REACT.near.some((r) => r.fb), "near fallback");
  assert(Array.isArray(D.REACT.near_fast), "near_fast");
  ["near", "near_fast", "start", "spam", "spam_end", "pet", "pet_end", "return_30", "return_120", "return_240",
   "leave", "music_start", "music_stop", "night", "silence", "bored_deep", "app_video",
   "act_glasses_on", "act_glasses_off", "act_spinner_done", "wake_poke", "idle_thought",
   "poke_then_pet", "pet_repeat", "grudge_pet", "prop_glasses", "prop_bowl", "cursor_tease",
   "long_session", "track_skip"].forEach((ev) =>
    assert(Array.isArray(D.REACT[ev]) && D.REACT[ev].length, "REACT event " + ev));
  Object.keys(D.PASSIVE_SAY).forEach((ev) => assert(D.REACT[ev], "passive say " + ev));
  // poke: the old CLICK reaction, only the line key comes from POKE_SAY
  assert(!D.REACT.poke, "poke is not in the table");
  D.POKE_SAY.forEach((r) => {
    if (r.say) for (const lg of ["ru", "en", "zh"]) assert(LINES[lg][r.say] && LINES[lg][r.say].length, "poke say " + lg + "." + r.say);
  });
  assert.strictEqual(D.pickLine(D.POKE_SAY, { mood: "grumpy", zone: "eyes", irrit: 0 }), "poke_grumpy");
  assert.strictEqual(D.pickLine(D.POKE_SAY, { mood: "chill", zone: "eyes", irrit: 0.9 }), "spam");
  assert.strictEqual(D.pickLine(D.POKE_SAY, { mood: "chill", zone: "chest", irrit: 0 }), null);
  assert.strictEqual(D.pickLine(D.POKE_SAY, { mood: "chill", zone: "legs", irrit: 0 }), null);

  // nextBgMood & pickMood: random bg drift + priority order
  {
    for (const cur of D.BG_MOODS) {
      for (const r of [0, 0.5, 0.99]) {
        const nxt = D.nextBgMood(cur, () => r);
        assert.notStrictEqual(nxt, cur, "nextBgMood avoids current mood");
        assert(D.BG_MOODS.includes(nxt), "nextBgMood stays in BG_MOODS");
      }
    }
    const base = { energy: 0.8, irritation: 0, music: 0, pet: 0 };
    assert.strictEqual(D.pickMood("chill", base, null, null, "smug"), "smug", "falls back to bgMood");
    assert.strictEqual(D.pickMood("chill", base, null, null, "unknown"), "chill", "invalid bgMood falls back to chill");
    assert.strictEqual(D.pickMood("chill", { ...base, music: 0.6 }, null, null, "smug"), "cheerful", "music overrides bgMood");
    assert.strictEqual(D.pickMood("chill", { ...base, pet: 0.7 }, null, null, "smug"), "cheerful", "nice petting overrides bgMood");
    assert.strictEqual(D.pickMood("chill", { ...base, pet: 0.7, irritation: 0.5 }, null, null, "smug"), "smug", "irritated petting does not turn cheerful");
    assert.strictEqual(D.pickMood("chill", { ...base, irritation: 0.6 }, null, null, "smug"), "grumpy", "high irritation triggers grumpy");
    assert.strictEqual(D.pickMood("grumpy", { ...base, irritation: 0.4 }, null, null, "smug"), "grumpy", "grumpy hysteresis holds >= 0.35");
    assert.strictEqual(D.pickMood("grumpy", { ...base, irritation: 0.3 }, null, null, "smug"), "smug", "grumpy drops < 0.35");
    assert.strictEqual(D.pickMood("chill", base, "grumpy", null, "smug"), "grumpy", "localMood overrides bgMood");
    assert.strictEqual(D.pickMood("chill", { ...base, energy: 0.3 }, "grumpy", null, "cheerful"), "sleepy", "sleepy overrides local");
    assert.strictEqual(D.pickMood("sleepy", { ...base, energy: 0.45 }, null, null, "cheerful"), "sleepy", "sleepy hysteresis <= 0.5");
    assert.strictEqual(D.pickMood("chill", { ...base, energy: 0.3 }, "grumpy", "thoughtful", "cheerful"), "thoughtful", "tuneMood wins over all");
  }

  // three-tier speech gate (passive 60 s / active 10 s / user 8 s or 1.5 s on key change; interrupt replaces immediately)
  {
    const g = { allowed: true, force: false, tuning: false, editing: false, dragging: false, key: "start", lastKey: "start" };
    assert(!D.canSay(15000, 6000, 0, "active", g), "active waits 10 s");
    assert(D.canSay(16000, 6000, 0, "active", g), "active ok at 10 s");
    assert(!D.canSay(65000, 6000, 0, "passive", g), "passive waits 60 s");
    assert(D.canSay(66000, 6000, 0, "passive", g), "passive ok at 60 s");
    assert(!D.canSay(13000, 6000, 0, "user", { ...g, key: "poke_eyes", lastKey: "poke_eyes" }), "same user key waits 8 s");
    assert(D.canSay(14000, 6000, 0, "user", { ...g, key: "poke_eyes", lastKey: "poke_eyes" }), "same user key ok at 8 s");
    assert(!D.canSay(7000, 6000, 9500, "user", { ...g, key: "pet", lastKey: "poke_head" }), "new user key waits for talkUntil + 500");
    assert(!D.canSay(7000, 6000, 0, "user", { ...g, key: "pet", lastKey: "poke_head" }), "new user key waits at least 1.5 s");
    assert(D.canSay(10000, 6000, 9500, "user", { ...g, key: "pet", lastKey: "poke_head" }), "new user key allowed after speech + 1.5 s");
    assert(!D.canSay(200000, 0, 199600, "active", g), "talkUntil + 500 gate");
    assert(D.canSay(6500, 6000, 9500, "user", { ...g, interrupt: true }), "interrupt overrides cooldown and talkUntil");
    assert(!D.canSay(6500, 6000, 9500, "user", { ...g, interrupt: true, dragging: true }), "interrupt still respects dragging");
    assert(!D.canSay(6500, 6000, 9500, "user", { ...g, interrupt: true, allowed: false }), "interrupt still respects allowed: false");
    assert(!D.canSay(200000, 0, 0, "active", { ...g, dragging: true }), "dragging blocks speech");
    assert(D.canSay(10000, 9000, 9500, "passive", { ...g, dragging: true, force: true }), "force overrides");
    assert(!D.canSay(10000, 0, 0, "active", { ...g, allowed: false, force: true }), "lines disabled");
  }

  // priority event queue: 3 > 2 > 1, dedup, 1.5 s expiry (4.5 s for prio >= 2 user/world events)
  {
    const Q = D.makeEventQueue();
    D.enqueueEvent(Q, "near", {}, 1, 1000, {});
    D.enqueueEvent(Q, "return_30", {}, 2, 1000, {});
    D.enqueueEvent(Q, "pet", {}, 3, 1000, {});
    D.enqueueEvent(Q, "near", { v: 2 }, 1, 1100, {});
    assert.strictEqual(Q.length, 3, "dedup replaces same event");
    assert.strictEqual(D.popEvent(Q, 1200, (e) => e.prio < 3).name, "return_30", "skips blocked high-prio item");
    assert.strictEqual(D.popEvent(Q, 5200).name, "pet", "prio 3 user item survives 1.5..4.5 s");
    assert.strictEqual(D.popEvent(Q, 5600), null, "prio 2/3 expired after 4500 ms");
    D.enqueueEvent(Q, "near", {}, 1, 6000, {});
    assert.strictEqual(D.popEvent(Q, 7600), null, "prio 1 expires after 1500 ms");
  }
}
console.log("react ok");

// Cursor interest: screen motion renews attention; model drift, owners and a parked cursor cannot.
{
  const {cursorPoint, makeCursorLook, cursorLookStep: step} = globalThis.DSC;
  const mdl = {x: 0, y: 0, width: 1000, height: 2000};
  const H = {x0: 0.4, x1: 0.6, y0: 0.1, y1: 0.3};
  const point = (mx, my, inside = true) => cursorPoint({x: mx, y: my, inside}, mdl, H);
  assert(point(670, 650).inside, "gaze box (+-0.9 hw, chin + 0.3 hw)");
  assert(!point(685, 400).inside && !point(500, 665).inside && !point(500, 190).inside);
  assert(point(620, 620).close && !point(635, 450).close && !point(500, 635).close, "tighter reaction box");
  assert(!point(500, 400, false).inside, "leave/blur cannot use stale mouse coordinates");
  assert.strictEqual(point(670, 650).x, 0.5);
  assert.strictEqual(point(670, 650).y, 0.35);
  const C = makeCursorLook(), p = point(650, 450);
  step(C, 1000, p, true); assert(!C.active, "an owner delays acquisition");
  step(C, 1500, p, false); assert(C.acquired && C.active);
  step(C, 1550, point(350, 450), false); assert.strictEqual(C.x, 0.5, "8 Hz gate");
  step(C, 1625, point(350, 450), false); assert(!C.acquired && C.x === -0.5);
  step(C, 1750, point(351, 450), false); assert.strictEqual(C.x, -0.5, "deadzone");
  // A stationary cursor with a moving model changes the target but never extends the attention timeout.
  for (let t = 1800; t <= 6800; t += 100) step(C, t, {...point(351, 450), x: Math.sin(t) * 0.4}, false);
  assert(C.spent && !C.active && C.readyAt > 6800, "5 s then rest");
  step(C, 40000, point(650, 450), false); assert(!C.active, "cooldown alone never rearms inside");
  step(C, 40100, point(650, 450, false), false);
  step(C, 40200, p, false); assert(C.acquired, "exit plus 25 s cooldown rearm");
  step(C, 40300, p, true); assert(C.released && !C.active, "animation/petting/speech takes ownership");
  step(C, 40400, p, false); assert(!C.active, "no reacquisition under a parked cursor after interruption");
  step(C, 40500, point(650, 450, false), false);
  step(C, 40600, p, false); assert(!C.active, "early reentry obeys cooldown");
  step(C, 70000, p, false); assert(!C.active, "early reentry is not a delayed trigger");
}
console.log("cursor interest ok");

// Exercise the real frame loop too: its ownership gates must actually reach cursorLookStep.
{
  const vm = require("vm"), source = fs.readFileSync(__dirname + "/js/brain.js", "utf8");
  function runtime(block) {
    let now = 1000, curWall = new Date(2025, 0, 1, 14, 0, 0).getTime(), dragging = false;
    const handlers = {}, bubbles = [], exprs = [], props = {};
    let hideCalls = 0;
    class FakeDate extends Date { constructor(...a) { super(...(a.length ? a : [curWall])); } static now() { return curWall; } }
    const c = vm.createContext({performance: {now: () => now}, Date: FakeDate, location: {search: ""}, navigator: {language: "ru-RU"},
      addEventListener(t, f) { handlers[t] = f; }, XMLHttpRequest: class {open() {} send() {}}, DSC: {enabled: true}});
    vm.runInContext(fs.readFileSync(__dirname + "/profiles/deepseek-chan.js", "utf8"), c);
    vm.runInContext(fs.readFileSync(__dirname + "/js/lines.js", "utf8"), c);
    vm.runInContext(source, c);
    const D = c.DSC;
    D.bubble = (text) => bubbles.push(text);
    D.hideBubble = () => { hideCalls++; };
    D.api = {mouse: {x: 700, y: 500, inside: false}, model: {x: 0, y: 0, width: 1000, height: 3000},
      active: [], getPose: () => "rest", setPose() {}, express(list) { if (list) exprs.push(...list); },
      setProp(n, on) { props[n] = !!on; }, getProps: () => props, place() {},
      add(k, v) {assert(Number.isFinite(v), k);}, set(k, v) {assert(Number.isFinite(v), k);}, dragging: () => dragging};
    D.entrance = () => true; D.tuneMood("chill"); D.onParams(now);
    D.api.mouse.inside = true;
    if (block === "forehead" || block === "crown") {
      D.tuning = true; D.api.mouse.y = block === "forehead" ? 3000 * 0.19 : 3000 * 0.135;
    }
    if (block === "tune") D.tuning = true;
    if (block === "drag") dragging = true;
    if (block === "pet") D.state.pet = 1;
    if (block === "speech") { D.talk("а".repeat(200)); }
    if (block === "emotion") D.feel("shy", 10000);
    if (block === "animation") D.preview({name: "owner", keys: [{t: 10000, head: [5, 0, 0]}]});
    for (let i = 0; i < 290; i++) {
      if (block === "forehead" || block === "crown") D.api.mouse.x = 500 + 35 * Math.sin(i / 5);
      now += 1000 / 60; curWall += 1000 / 60; D.onParams(now);
    } // let near's curious reaction finish
    return {D, c, handlers, bubbles, exprs, props, get hideCalls() { return hideCalls; }, tick(dt = 1000 / 60) {now += dt; curWall += dt; D.onParams(now);}};
  }
  const r = runtime(); assert(r.D.cursorLook.active, "idle acquires cursor");
  r.D.play("nod"); r.tick(); assert(!r.D.cursorLook.active, "an animation interrupts cursor interest");
  for (const owner of ["tune", "drag", "pet", "speech", "emotion", "animation"])
    assert(!runtime(owner).D.cursorLook.active, owner + " owns gaze");
  assert.strictEqual(runtime("forehead").D.state.pet, 0, "stroking the forehead is not petting");
  assert(runtime("crown").D.state.pet > 0.6, "stroking the crown still builds petting");

  // pointer re-entry from outside never triggers near_fast; slow near requires 1100 ms dwell in cp.close
  const n = runtime();
  n.D.api.mouse.inside = false; n.D.api.mouse.x = 2000; n.D.api.mouse.y = 500; n.tick();
  n.D.api.mouse.inside = true; n.D.api.mouse.x = 560; n.D.api.mouse.y = 450; n.tick();
  assert(!n.D.lastEvent || n.D.lastEvent.name !== "near_fast", "re-entry jump never fires near_fast");
  for (let ms = 0; ms < 550; ms += 50) n.tick(50);
  assert(!n.D.lastEvent, "550 ms dwell is not enough for near");
  for (let ms = 0; ms < 700; ms += 50) n.tick(50);
  assert(n.D.lastEvent && n.D.lastEvent.name === "near", "1100 ms dwell inside cp.close fires near");

  // repeated head clicks never build S.pet or pile up bubbles; real petting after pat finishes fires poke_then_pet
  const p = runtime();
  p.D.api.mouse.inside = true; p.D.api.mouse.y = 3000 * 0.135; p.D.api.mouse.x = 500;
  p.handlers["dsc-click"]({ detail: "head" });
  for (let i = 0; i < 10; i++) { p.D.api.mouse.x = 500 + (i % 2 ? 2 : 0); p.tick(50); }
  p.handlers["dsc-click"]({ detail: "head" });
  p.tick(50);
  assert.strictEqual(p.D.state.pet, 0, "head clicks do not build S.pet");
  assert.strictEqual(p.bubbles.length, 1, "head clicks keep single poke bubble without piling up");
  assert(p.c.DSC_LINES.ru.poke_head.includes(p.bubbles[0]));
  for (let ms = 0; ms < 4000; ms += 50) p.tick(50);
  for (let i = 0; i < 120; i++) { p.D.api.mouse.x = 500 + 35 * Math.sin(i / 5); p.tick(); }
  assert(p.D.state.pet > 0.6, "petting crosses threshold once pat finishes");
  assert(p.D.lastEvent && p.D.lastEvent.name === "poke_then_pet", "poke then pet fires poke_then_pet: " + (p.D.lastEvent && p.D.lastEvent.name));
  assert.strictEqual(p.bubbles.length, 2, "poke_then_pet shows its own bubble after gap");
  assert(p.c.DSC_LINES.ru.poke_then_pet.includes(p.bubbles[1]), "poke_then_pet bubble line");

  // language switching & speech toggle
  {
    const lg = runtime();
    lg.D.setLang("en");
    lg.handlers["dsc-click"]({ detail: "head" });
    assert(lg.c.DSC_LINES.en.poke_head.includes(lg.bubbles[0]), "en bubble on setLang('en')");
    for (let ms = 0; ms < 5000; ms += 50) lg.tick(50);
    lg.D.setLang("zh");
    lg.handlers["dsc-click"]({ detail: "eyes" });
    assert(lg.c.DSC_LINES.zh.poke_eyes.includes(lg.bubbles[1]), "zh bubble on setLang('zh')");

    const spOff = runtime();
    spOff.D.speech = false;
    spOff.handlers["dsc-click"]({ detail: "head" });
    assert.strictEqual(spOff.D.lastEvent && spOff.D.lastEvent.name, "poke", "reaction plays when speech=false");
    assert.strictEqual(spOff.bubbles.length, 0, "no bubbles when speech=false");
    spOff.D.speech = true;
    for (let ms = 0; ms < 5000; ms += 50) spOff.tick(50);
    spOff.handlers["dsc-click"]({ detail: "eyes" });
    assert.strictEqual(spOff.bubbles.length, 1);
    spOff.D.stopSpeech();
    assert.strictEqual(spOff.hideCalls, 1, "stopSpeech hides active bubble");
  }

  // clicking while an emotion-only spam reaction (chor === null) is active must not crash or overwrite spam
  const sp = runtime();
  sp.D.state.irritation = 0.75;
  for (let i = 0; i < 4; i++) sp.handlers["dsc-click"]({ detail: "face" });
  assert.strictEqual(sp.D.lastEvent && sp.D.lastEvent.name, "spam", "4 irritated clicks fire spam");
  sp.handlers["dsc-click"]({ detail: "face" });
  assert.strictEqual(sp.D.lastEvent && sp.D.lastEvent.name, "spam", "5th click keeps emotion-only spam without crashing");

  // repeat spam within the 120 s grudge window escalates to menacing even after irritation decayed
  const ms2 = runtime();
  for (let i = 0; i < 4; i++) ms2.handlers["dsc-click"]({ detail: "face" });
  assert.strictEqual(ms2.D.lastEvent && ms2.D.lastEvent.name, "spam");
  assert.notStrictEqual(ms2.D.lastEvent.anim, "menacing", "first spam is not menacing");
  for (let i = 0; i < 650; i++) ms2.tick(100);
  assert.strictEqual(ms2.D.state.irritation, 0, "irritation decayed after 65 s");
  for (let i = 0; i < 4; i++) ms2.handlers["dsc-click"]({ detail: "face" });
  assert.strictEqual(ms2.D.lastEvent && ms2.D.lastEvent.name, "spam", "second spam fires after 60 s cooldown");
  assert.strictEqual(ms2.D.lastEvent.anim, "menacing", "repeat spam within grudge escalates to menacing");

  // fast mouse movement never triggers dizzy
  const sh = runtime("tune");
  assert(!("shake" in sh.D.state), "shake state removed");
  for (let i = 0; i < 60; i++) { sh.D.api.mouse.x = i % 2 ? 200 : 800; sh.tick(); }
  assert(!sh.exprs.includes("圈圈眼"), "fast mouse never triggers dizzy");

  // no silent passive animation spam when passive speech is on cooldown
  const ns = runtime();
  ns.D.api.mouse.inside = false; ns.tick(50);
  ns.D.api.mouse.inside = true; ns.D.api.mouse.x = 500; ns.D.api.mouse.y = 550;
  for (let ms = 0; ms < 1250; ms += 50) ns.tick(50);
  assert.strictEqual(ns.D.lastEvent && ns.D.lastEvent.name, "near", "first near fires and speaks");
  ns.D.api.mouse.inside = false; ns.tick(50);
  for (let ms = 0; ms < 95000; ms += 5000) ns.tick(5000);
  ns.handlers["dsc-click"]({ detail: "head" });
  for (let ms = 0; ms < 6000; ms += 500) ns.tick(500);
  const afterPokeAt = ns.D.lastEvent.at;
  ns.D.api.mouse.inside = true; ns.D.api.mouse.x = 500; ns.D.api.mouse.y = 550;
  for (let ms = 0; ms < 1250; ms += 50) ns.tick(50);
  assert.strictEqual(ns.D.lastEvent.at, afterPokeAt, "passive near does not fire silently during speech cooldown");

  // spinner activity wears/unwears spinner and speaks act_spinner_done; poke cancels it cleanly
  const spn = runtime();
  spn.D.startActivity("spinner", 2000);
  assert.strictEqual(spn.props.spinner, true, "spinner wears prop");
  for (let ms = 0; ms < 2100; ms += 50) spn.tick(50);
  assert.strictEqual(spn.props.spinner, false, "spinner unwears prop");
  assert.strictEqual(spn.D.lastEvent && spn.D.lastEvent.name, "act_spinner_done", "spinner finishes with act_spinner_done");
  assert(spn.c.DSC_LINES.ru.act_spinner_done.includes(spn.bubbles[spn.bubbles.length - 1]), "spinner done speaks");
  spn.D.startActivity("spinner", 5000);
  assert.strictEqual(spn.props.spinner, true);
  spn.handlers["dsc-click"]({ detail: "head" });
  assert.strictEqual(spn.props.spinner, false, "poke cancels spinner prop");
  assert.strictEqual(spn.D.activity(), null, "poke clears spinner activity");

  // doze activity + poke wakes her with wake_poke
  const dz = runtime();
  dz.D.startActivity("doze", 10000);
  assert.strictEqual(dz.D.activity(), "doze");
  dz.handlers["dsc-click"]({ detail: "face" });
  assert.strictEqual(dz.D.activity(), null, "poke wakes from doze");
  assert.strictEqual(dz.D.lastEvent && dz.D.lastEvent.name, "wake_poke", "poke during doze fires wake_poke");
  assert(dz.c.DSC_LINES.ru.wake_poke.includes(dz.bubbles[dz.bubbles.length - 1]), "wake_poke speaks");

  // glasses activity wears glasses + fires act_glasses_on, then cleans up after duration
  const gl = runtime();
  gl.D.startActivity("glasses", 3000);
  assert.strictEqual(gl.props.glasses, true, "glasses activity wears glasses");
  assert.strictEqual(gl.D.lastEvent && gl.D.lastEvent.name, "act_glasses_on", "glasses fires act_glasses_on");
  for (let ms = 0; ms < 3500; ms += 50) gl.tick(50);
  assert.strictEqual(gl.props.glasses, false, "glasses unwears after duration");
  assert.strictEqual(gl.D.activity(), null, "glasses activity clears");

  // repeated petting triggers pet then pet_repeat
  const pr = runtime();
  pr.D.api.mouse.inside = true; pr.D.api.mouse.y = 3000 * 0.135;
  for (let i = 0; i < 120; i++) { pr.D.api.mouse.x = 500 + 35 * Math.sin(i / 5); pr.tick(); }
  assert.strictEqual(pr.D.lastEvent && pr.D.lastEvent.name, "pet", "first pet fires pet");
  pr.D.api.mouse.inside = false;
  for (let ms = 0; ms < 40000; ms += 500) pr.tick(500);
  pr.D.api.mouse.inside = true; pr.D.api.mouse.y = 3000 * 0.135;
  for (let i = 0; i < 120; i++) { pr.D.api.mouse.x = 500 + 35 * Math.sin(i / 5); pr.tick(); }
  assert.strictEqual(pr.D.lastEvent && pr.D.lastEvent.name, "pet_repeat", "second pet fires pet_repeat");

  // petting while holding a grudge softens irritation and fires grudge_pet
  const gp = runtime();
  gp.D.state.irritation = 0.75;
  for (let i = 0; i < 4; i++) gp.handlers["dsc-click"]({ detail: "face" });
  gp.D.api.mouse.inside = true; gp.D.api.mouse.y = 3000 * 0.135;
  for (let i = 0; i < 120; i++) { gp.D.api.mouse.x = 500 + 35 * Math.sin(i / 5); gp.tick(); }
  assert.strictEqual(gp.D.lastEvent && gp.D.lastEvent.name, "grudge_pet", "petting after spam fires grudge_pet");
  assert(gp.D.state.irritation <= 0.2, "grudge_pet softens irritation");

  // clicking glasses / bowl triggers prop micro-interactions
  const pg = runtime();
  pg.D.wear("glasses", 10000);
  pg.handlers["dsc-click"]({ detail: "eyes" });
  assert.strictEqual(pg.D.lastEvent && pg.D.lastEvent.name, "prop_glasses", "clicking eyes with glasses fires prop_glasses");
  pg.D.wear("bowl", 10000);
  pg.handlers["dsc-click"]({ detail: "head" });
  assert.strictEqual(pg.D.lastEvent && pg.D.lastEvent.name, "prop_bowl", "clicking head with bowl fires prop_bowl");
  const pb = runtime();
  pb.D.wear("bowl", 10000);
  pb.handlers["dsc-click"]({ detail: "face" });
  assert.strictEqual(pb.D.lastEvent && pb.D.lastEvent.name, "prop_bowl", "clicking face with bowl fires prop_bowl");

  // cross clicks on head, eyes, and face put on the bowl; chest does not
  for (const [z, want] of [["head", true], ["eyes", true], ["face", true], ["chest", false]]) {
    const cb = runtime();
    cb.D.state.irritation = 0.6;
    cb.handlers["dsc-click"]({ detail: z });
    assert.strictEqual(!!cb.D.api.getProps().bowl, want, "cross click on " + z + " bowl=" + want);
  }

  // non-cross chest/legs clicks alternate between flustered (with its loop) and cover
  {
    const cl = runtime();
    cl.handlers["dsc-click"]({ detail: "chest" });
    const a = cl.D.lastEvent && cl.D.lastEvent.anim;
    for (let i = 0; i < 45; i++) cl.tick(100);
    cl.handlers["dsc-click"]({ detail: "legs" });
    const b = cl.D.lastEvent && cl.D.lastEvent.anim;
    for (let i = 0; i < 45; i++) cl.tick(100);
    cl.handlers["dsc-click"]({ detail: "chest" });
    const c = cl.D.lastEvent && cl.D.lastEvent.anim;
    const seen = new Set([a, b]);
    assert(seen.has("flustered") && seen.has("cover"), "chest/legs alternate flustered and cover: " + a + ", " + b);
    assert.strictEqual(c, a, "third click cycles back to " + a);
  }

  // cursor tease detector (pure + runtime)
  const ct = runtime();
  const T = ct.D.makeCursorTease();
  const cpAt = (mx) => ({ inside: true, mx });
  assert(!ct.D.cursorTeaseStep(T, 100, cpAt(500), 240, 400, false));
  assert(!ct.D.cursorTeaseStep(T, 300, cpAt(600), 240, 400, false));
  assert(!ct.D.cursorTeaseStep(T, 500, cpAt(500), 240, 400, false));
  assert(!ct.D.cursorTeaseStep(T, 700, cpAt(600), 240, 400, false));
  assert(ct.D.cursorTeaseStep(T, 900, cpAt(500), 240, 400, false), "3 reversals trigger cursorTeaseStep");
  ct.D.api.mouse.inside = false; ct.tick(50);
  ct.D.api.mouse.inside = true; ct.D.api.mouse.y = 550; ct.D.api.mouse.x = 350; ct.tick(50);
  for (let s = 0; s < 5; s++) for (let k = 0; k < 15; k++) { ct.D.api.mouse.x = s % 2 ? 650 - k * 20 : 350 + k * 20; ct.tick(); }
  ct.tick();
  assert.strictEqual(ct.D.lastEvent && ct.D.lastEvent.name, "cursor_tease", "waving cursor fires cursor_tease");

  // WE Media Integration runtime events: app_video and track_skip while dancing
  {
    const mv = runtime();
    mv.D.onMediaPlayback({ state: 1 });
    mv.D.onMediaProps({ title: "Clip", contentType: "video" });
    mv.tick(50);
    assert.strictEqual(mv.D.lastEvent && mv.D.lastEvent.name, "app_video", "media video triggers app_video");
    assert(mv.c.DSC_LINES.ru.app_video.includes(mv.bubbles[0]), "app_video speaks");
  }
  {
    const ts = runtime();
    ts.D.onMediaPlayback({ state: 1 });
    ts.D.onMediaProps({ title: "T1", artist: "A", albumTitle: "Alb", contentType: "music" });
    for (let ms = 0; ms < 42000; ms += 50) ts.tick(50);
    ts.D.onMediaProps({ title: "T2", artist: "A", albumTitle: "Alb", contentType: "music" });
    ts.D.onMediaProps({ title: "T3", artist: "A", albumTitle: "Alb", contentType: "music" });
    ts.D.onMediaProps({ title: "T4", artist: "A", albumTitle: "Alb", contentType: "music" });
    ts.tick(50);
    assert.strictEqual(ts.D.lastEvent && ts.D.lastEvent.name, "track_skip", "track_skip fires while dancing");
    assert(ts.c.DSC_LINES.ru.track_skip.includes(ts.bubbles[ts.bubbles.length - 1]), "track_skip speaks while dancing");
  }

  // glassesOk pure checks + REACT gate
  {
    const D = globalThis.DSC;
    D.GLASSES_IDLE.forEach((a) => assert(ANIM[a], "GLASSES_IDLE " + a));
    assert.strictEqual(D.glassesOk(1000, null), true);
    assert.strictEqual(D.glassesOk(10000, 9000), false);
    assert.strictEqual(D.glassesOk(10000, -45 * 60 * 1000 + 10000), true, "negative reloaded glassesAt works");
    assert.strictEqual(D.glassesOk(45 * 60 * 1000 + 500, 500), true);

    const g = runtime();
    g.D.wear("glasses", 1000);
    for (let ms = 0; ms < 1500; ms += 50) g.tick(50);
    assert.strictEqual(g.props.glasses, false);
    g.D.tuneMood("thoughtful");
    for (let i = 0; i < 1500 && !(g.D.lastEvent && g.D.lastEvent.name === "silence"); i++) g.tick(1000);
    assert.strictEqual(g.D.lastEvent && g.D.lastEvent.name, "silence", "thoughtful silence fires naturally");
    assert.strictEqual(g.props.glasses, false, "REACT skips glasses within 45 min");
  }

  // pickIdleAnim, pickReact global recent/lastAnim, pickAnim
  {
    const D = globalThis.DSC, r0 = () => 0;
    const pool = ["a", "b", "c", "d"];
    assert.notStrictEqual(D.pickIdleAnim(pool, {}, "a", 1000, 600000, r0), "a", "never picks lastAnim");
    assert.strictEqual(D.pickIdleAnim(["a", "b"], { a: 900, b: 950 }, "a", 1000, 600000, r0), "b", "all recent falls back to non-last");
    assert.strictEqual(D.pickIdleAnim(["a", "b"], { a: 900, b: 950 }, "b", 1000, 600000, r0), "a", "all recent avoids lastAnim");
    assert.strictEqual(D.pickIdleAnim(pool, { a: 1000, b: 2000, c: 3000, d: 4000 }, "a", 700000, 600000, () => 0.99), "c", "stale half limits to oldest half");
    assert.strictEqual(D.pickIdleAnim(pool, { a: 700000, b: 1000, c: 2000, d: 699000 }, "a", 705000, 600000, r0), "b", "skips entries within 10 min");

    // pickReact skips recent fb anim & recent fb emo, falls back when all recent, non-fb still wins unless lastAnim
    const rows = [{ mood: "thoughtful", anim: "sigh" }, { fb: 1, anim: "curious" }, { fb: 1, emo: "smug" }];
    const rec = new Set(["curious"]);
    assert.strictEqual(D.pickReact(rows, [0, 0, 0], { mood: "chill" }, 1000, { recent: (k) => rec.has(k) }), 2, "skips recently played fb anim");
    rec.add("emo:smug");
    assert.strictEqual(D.pickReact(rows, [0, 0, 100], { mood: "chill" }, 2000, { recent: (k) => rec.has(k) }), 1, "falls back to LRU when all fb recent");
    assert.strictEqual(D.pickReact(rows, [0, 0, 0], { mood: "thoughtful" }, 3000, { recent: () => true }), 0, "non-fb wins even if recent");
    assert.strictEqual(D.pickReact(rows, [0, 0, 0], { mood: "thoughtful" }, 4000, { lastAnim: "sigh", recent: () => false }), 1, "defers to fb if only norm would repeat lastAnim");

    // pickReact uses persisted hist beyond RECENT_MS and breaks ties with rnd across reloads
    const rRows = [{ fb: 1, anim: "nod" }, { fb: 1, anim: "wink" }, { fb: 1, emo: "smug" }];
    assert.strictEqual(D.pickReact(rRows, [0, 0, 0], { mood: "chill" }, 900000, {
      hist: { nod: 1000 }, recent: () => false, rnd: () => 0.99
    }), 2, "hist skips older-than-RECENT_MS row and rnd breaks ties among unplayed rows");

    // pickAnim skips lastAnim and recent
    const pA = D.pickAnim("test_k", ["x", "y", "z"], { x: 9000, y: 1000 }, "y", 10000, 5000, r0);
    assert.strictEqual(pA, "z", "pickAnim skips recent x and lastAnim y");
  }

  // histLoad / histPack, pickSayLine, and localStorage reload persistence
  {
    const D = globalThis.DSC, wall = new Date(2026, 5, 15, 14, 0, 0).getTime(), perf = 5000;
    const packed = D.histPack({ nod: 4000, old: -90000000 }, { "hi": 3000 }, 2000, perf, wall, D.HIST_TTL);
    assert.strictEqual(packed.anim.nod, wall - 1000);
    assert.strictEqual(packed.anim.old, undefined, "histPack prunes >24h");
    assert.strictEqual(packed.line.hi, wall - 2000);
    assert.strictEqual(packed.glassesAt, wall - 3000);

    const loaded = D.histLoad(JSON.stringify(packed), 1000, wall + 60000, D.HIST_TTL);
    assert.strictEqual(loaded.anim.nod, 1000 - 61000);
    assert.strictEqual(loaded.line.hi, 1000 - 62000);
    assert.strictEqual(loaded.glassesAt, 1000 - 63000);
    assert.deepStrictEqual(D.histLoad("{bad json", 1000, wall), { anim: {}, line: {}, glassesAt: null }, "corrupt json safe");

    const lines = ["l1", "l2", "l3"];
    assert.strictEqual(D.pickSayLine(lines, { l1: 1000 }, 2000, 3600000, () => 0), "l2", "prefers never-said");
    assert.strictEqual(D.pickSayLine(lines, { l1: 1000, l2: 2000, l3: 3000 }, 10000, 3600000, () => 0.9), "l1", "falls back to oldest when all within 60m");
    assert.strictEqual(D.pickSayLine(lines, { l1: 1000, l2: 9000, l3: 9000 }, 1000 + 3600000, 3600000, () => 0), "l1", "eligible again after 60m");

    // runtime reload, setPaused return_*, and long_session across VM contexts sharing localStorage
    const store = {};
    const ls = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
    function bootVM(wallStart) {
      let now = 1000, curWall = wallStart;
      const wh = {}, dh = {}, props = {}, bubbles = [];
      class FakeDate extends Date { constructor(...a) { super(...(a.length ? a : [curWall])); } static now() { return curWall; } }
      const c = vm.createContext({
        performance: { now: () => now }, Date: FakeDate, location: { search: "" }, navigator: { language: "ru-RU" }, localStorage: ls,
        addEventListener(t, f) { (wh[t] = wh[t] || []).push(f); },
        document: { visibilityState: "visible", addEventListener(t, f) { (dh[t] = dh[t] || []).push(f); } },
        XMLHttpRequest: class { open() {} send() {} }, DSC: { enabled: true }
      });
      vm.runInContext(fs.readFileSync(__dirname + "/profiles/deepseek-chan.js", "utf8"), c);
      vm.runInContext(fs.readFileSync(__dirname + "/js/lines.js", "utf8"), c);
      vm.runInContext(source, c);
      c.DSC.bubble = (txt) => bubbles.push(txt); c.DSC.entrance = () => true;
      c.DSC.api = {
        mouse: { x: 0, y: 0, inside: false }, model: { x: 0, y: 0, width: 1000, height: 3000 },
        active: [], getPose: () => "rest", setPose() {}, express() {},
        setProp(n, on) { props[n] = !!on; }, getProps: () => props, place() {}, add() {}, set() {}, dragging: () => false
      };
      c.DSC.onParams(now);
      return {
        D: c.DSC, c, wh, props, bubbles,
        advance(ms) { now += ms; curWall += ms; c.DSC.onParams(now); },
        jumpWall(ms) { curWall += ms; }
      };
    }
    const r1 = bootVM(wall);
    r1.D.onPause(true);
    assert(store["dsc-history"] === undefined || typeof store["dsc-history"] === "string");
    r1.jumpWall(31 * 60 * 1000);
    r1.D.onPause(false);
    r1.advance(50);
    assert.strictEqual(r1.D.lastEvent && r1.D.lastEvent.name, "return_30", "setPaused unpause after 31m fires return_30");
    assert.strictEqual(r1.bubbles.length, 1);
    r1.D.wear("glasses", 2000);
    r1.advance(2500);
    r1.D.onPause(true);
    assert(store["dsc-history"], "onPause(true) writes dsc-history");

    // reload keeps glassesAt (1m old) and avoids repeating the same return_30 line
    const r2 = bootVM(wall + 32 * 60 * 1000);
    r2.D.tuneMood("thoughtful");
    for (let i = 0; i < 1500 && !(r2.D.lastEvent && r2.D.lastEvent.name === "silence"); i++) r2.advance(1000);
    assert.strictEqual(r2.D.lastEvent && r2.D.lastEvent.name, "silence", "r2 silence fires naturally");
    assert(!r2.props.glasses, "reloaded glassesAt gates REACT glasses after reload");
    r2.advance(6000);
    const beforeRet = r2.bubbles.length;
    r2.D.onPause(true);
    r2.jumpWall(31 * 60 * 1000);
    r2.D.onPause(false);
    r2.advance(50);
    assert.strictEqual(r2.D.lastEvent && r2.D.lastEvent.name, "return_30");
    assert.strictEqual(r2.bubbles.length, beforeRet + 1, "return_30 emits a bubble after pause");
    assert(r2.c.DSC_LINES.ru.return_30.includes(r2.bubbles[r2.bubbles.length - 1]), "return_30 bubble text from return_30 bank");
    assert(r2.bubbles[r2.bubbles.length - 1] !== r1.bubbles[0], "reloaded line history avoids repeating line");

    // 4 rapid clicks emit both initial poke_head and interrupting spam bubble
    const rSpam = bootVM(wall);
    for (let i = 0; i < 4; i++) {
      rSpam.wh["dsc-click"].forEach((f) => f({ detail: "head" }));
      if (i < 3) rSpam.advance(350);
    }
    assert.strictEqual(rSpam.bubbles.length, 2, "rapid spam emits poke_head and spam bubbles");
    assert(rSpam.c.DSC_LINES.ru.poke_head.includes(rSpam.bubbles[0]), "first click shows poke_head");
    assert(rSpam.c.DSC_LINES.ru.spam.includes(rSpam.bubbles[1]), "fourth rapid click interrupts with spam bubble");

    // long_session fires after 2 hours of continuous session (wallGap < 60 s per step)
    const r3 = bootVM(wall);
    let sawLong = false;
    for (let i = 0; i < 180; i++) {
      r3.advance(45000);
      if (r3.D.lastEvent && r3.D.lastEvent.name === "long_session") { sawLong = true; break; }
    }
    assert(sawLong, "long_session fires after 2h");

    // project.json & animations/index.json validation
    const proj = JSON.parse(fs.readFileSync(__dirname + "/project.json", "utf8"));
    const propKeys = Object.keys(proj.general.properties);
    assert.deepStrictEqual(propKeys.sort(), ["dragenabled", "fpslimit", "lang", "particles", "posx", "posy", "schemecolor", "size", "speech"]);
    assert.strictEqual(proj.general.supportsmedia, true);
    assert.strictEqual(proj.general.supportsaudioprocessing, true);
    for (const loc of ["en-us", "ru-ru", "zh-chs"]) {
      const dict = proj.general.localization[loc];
      assert(dict, "localization " + loc);
      for (const [pk, pv] of Object.entries(proj.general.properties)) {
        if (pv.text.startsWith("ui_dsc_")) assert(dict[pv.text], loc + " missing " + pv.text);
        if (pv.options) pv.options.forEach((o) => {
          if (o.label.startsWith("ui_dsc_")) assert(dict[o.label], loc + " missing option " + o.label);
        });
      }
    }
    const animIdx = JSON.parse(fs.readFileSync(__dirname + "/animations/index.json", "utf8"));
    assert(!animIdx.includes("enterance_left"), "no enterance_left typo");
    animIdx.forEach((n) => assert(fs.existsSync(__dirname + "/animations/" + n + ".json"), "missing anim " + n));

    // full shell.js + brain.js + talk.js WE language integration with CEF-like navigator.language = "en-US"
    {
      let now = 1000;
      const wh = {}, props = {}, bubbles = [];
      const noopEl = () => ({ style: {}, textContent: "", classList: { add() {}, remove() {}, contains() { return false; } }, appendChild() {}, getContext: () => ({ createRadialGradient: () => ({ addColorStop() {} }), fillRect() {} }) });
      const wc = vm.createContext({
        window: null,
        document: { readyState: "complete", getElementById: noopEl, head: { appendChild() {} }, body: { appendChild() {} }, createElement: noopEl, addEventListener() {} },
        location: { href: "file:///wallpaper/index.html", search: "" },
        navigator: { language: "en-US", languages: ["en-US"] },
        Intl: { DateTimeFormat: () => ({ resolvedOptions: () => ({ locale: "ru-RU" }) }) },
        performance: { now: () => now }, Date, Math, setTimeout, clearTimeout, requestAnimationFrame: () => {},
        addEventListener(t, f) { (wh[t] = wh[t] || []).push(f); }, removeEventListener() {},
        dispatchEvent(e) { (wh[e.type] || []).forEach((f) => f(e)); },
        XMLHttpRequest: class { open() {} send() {} }, URL, console,
        Event: class { constructor(t) { this.type = t; } },
        CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } },
        PIXI: { Application: class { constructor() { this.stage = { addChildAt() {}, addChild() {} }; this.ticker = { add() {}, maxFPS: 60 }; this.screen = { width: 1920, height: 1080 }; } }, Container: class { addChild() {} }, Sprite: class { constructor() { this.anchor = { set() {} }; this.scale = { set() {} }; this.position = { set() {} }; } }, Texture: { from: () => ({}) }, Ticker: { shared: { stop() {}, start() {} } }, live2d: { Live2DModel: { registerTicker() {}, from: () => new Promise(() => {}) }, MotionPreloadStrategy: { ALL: "ALL" } } },
        Live2DCubismCore: {}, innerWidth: 1920, innerHeight: 1080
      });
      wc.window = wc;
      for (const rel of ["profiles/deepseek-chan.js", "js/lines.js", "js/brain.js", "js/talk.js", "js/shell.js"]) {
        vm.runInContext(fs.readFileSync(__dirname + "/" + rel, "utf8"), wc, { filename: rel });
      }
      wc.DSC.bubble = (txt) => bubbles.push(txt);
      wc.DSC.entrance = () => true;
      wc.DSC.api = { mouse: { x: 0, y: 0, inside: false }, model: { x: 0, y: 0, width: 1000, height: 3000 }, active: [], getPose: () => "rest", setPose() {}, express() {}, setProp(n, on) { props[n] = !!on; }, getProps: () => props, place() {}, add() {}, set() {}, dragging: () => false };
      wc.DSC.onParams(now);
      assert.strictEqual(wc.DSC.getLang(), "ru", "auto resolves via Intl locale even when navigator.language is en-US");
      const pl = wc.wallpaperPropertyListener;
      pl.applyUserProperties({ lang: { value: "en" } });
      assert.strictEqual(wc.DSC.getLang(), "en");
      pl.applyUserProperties({ lang: { value: "zh" } });
      assert.strictEqual(wc.DSC.getLang(), "zh");
      pl.applyUserProperties({ lang: { value: "ru" } });
      assert.strictEqual(wc.DSC.getLang(), "ru");
      pl.applyUserProperties({ lang: { value: "auto" } });
      assert.strictEqual(wc.DSC.getLang(), "ru");
      pl.applyGeneralProperties({ language: "zh-chs" });
      assert.strictEqual(wc.DSC.getLang(), "zh", "applyGeneralProperties language switches auto lang");
      pl.applyUserProperties({ lang: { value: "ru" } });
      assert.strictEqual(wc.DSC.getLang(), "ru", "explicit lang overrides weLang");
      wh["dsc-click"].forEach((f) => f({ detail: "head" }));
      assert(wc.DSC_LINES.ru.poke_head.includes(bubbles[0]), "speaks in ru immediately after switch");
      now += 4000; wc.DSC.onParams(now);
      pl.applyUserProperties({ lang: { value: "zh" } });
      wh["dsc-click"].forEach((f) => f({ detail: "eyes" }));
      assert.strictEqual(bubbles.length, 2, "lang change resets speech cooldown for immediate switch feedback");
      assert(wc.DSC_LINES.zh.poke_eyes.includes(bubbles[1]), "immediate next click speaks in zh");
    }

    // local original model integrity check (when model/ exists)
    if (fs.existsSync(__dirname + "/model/DeepSeek")) {
      const path = require("path");
      const P = globalThis.DSC_PROFILE;
      const modelPath = path.join(__dirname, P.model);
      const modelDir = path.dirname(modelPath);
      assert(fs.existsSync(modelPath), "missing model3.json");
      assert(fs.existsSync(path.join(modelDir, P.idle)), "missing idle motion");
      const exprNames = new Set(Object.values(P.emotions).flat());
      for (const en of exprNames) assert(fs.existsSync(path.join(modelDir, P.expressionFile.replace("%s", en))), "missing expr " + en);
      for (const pose of Object.values(P.poses)) {
        assert(fs.existsSync(path.join(modelDir, pose.enter)), "missing pose enter " + pose.enter);
        assert(fs.existsSync(path.join(modelDir, pose.exit)), "missing pose exit " + pose.exit);
      }
      const mJson = JSON.parse(fs.readFileSync(modelPath, "utf8"));
      for (const tex of mJson.FileReferences.Textures) {
        const tp = path.join(modelDir, tex);
        assert(fs.existsSync(tp), "missing texture " + tex);
        const hdr = fs.readFileSync(tp).slice(0, 4);
        assert.deepStrictEqual([...hdr], [0x89, 0x50, 0x4e, 0x47], tex + " must be genuine PNG, not WebP");
      }
    }

    // regression tests for audio, dt=0, and animation/click edge cases
    {
      // NaN/negative/short audio buffer never poisons Groove or DSC.onParams
      const G = makeGroove();
      G.feed([1, 2], 1000);
      G.feed(new Array(128).fill(NaN), 1000);
      G.feed(new Array(128).fill(-5), 1000);
      G.feed(new Array(128).fill(Infinity), 1000);
      G.feed(new Array(128).fill(0.01), 1033);
      assert(Number.isFinite(G.energy) && Number.isFinite(G.loud) && Number.isFinite(G.frameMs) && G.frameMs >= 5, "Groove stays finite after bad audio");
      assert.strictEqual(D.clamp ? D.clamp(NaN, 0, 1) : 0, 0);

      // dt === 0 frame never turns spd into NaN or breaks petting
      const rDt = runtime();
      rDt.D.api.mouse.inside = true; rDt.D.api.mouse.y = 3000 * 0.135; rDt.D.api.mouse.x = 500;
      rDt.tick(0);
      rDt.D.api.mouse.x = 505;
      rDt.tick(0);
      for (let i = 0; i < 120; i++) { rDt.D.api.mouse.x = 500 + 35 * Math.sin(i / 5); rDt.tick(); }
      assert(Number.isFinite(rDt.D.state.pet) && rDt.D.state.pet > 0.6, "dt === 0 does not poison petting");

      // bubbleUntil blocks premature non-interrupt speech; pause clears stale music & activities cleanly
      assert(!D.canSay(7000, 1000, 2000, "user", { allowed: true, key: "k2", lastKey: "k1", bubbleUntil: 9000 }), "bubbleUntil protects visible bubble");
      assert(D.canSay(9500, 1000, 2000, "user", { allowed: true, key: "k2", lastKey: "k1", bubbleUntil: 9000 }), "allows speech after bubbleUntil");
      const rp = bootVM(wall);
      rp.D.onMediaPlayback({ state: 1 });
      rp.D.onMediaProps({ title: "Track", artist: "Art", albumTitle: "Alb", contentType: "music" });
      for (let ms = 0; ms < 3500; ms += 50) rp.advance(50);
      assert(rp.D.state.music > 0.8, "music built up before pause");
      rp.D.startActivity("glasses", 5000);
      rp.D.onPause(true);
      rp.D.onMediaPlayback({ state: 0 });
      rp.jumpWall(31 * 60 * 1000);
      rp.D.onPause(false);
      rp.advance(50);
      assert.strictEqual(rp.D.state.music, 0, "resume clears stale S.music");
      assert.strictEqual(rp.props.glasses, false, "resume quietly drops expired glasses");
      assert.strictEqual(rp.D.lastEvent && rp.D.lastEvent.name, "return_30", "return_30 fires cleanly without music/act collision");
      for (let i = 0; i < 80; i++) rp.advance(500);
      assert.notStrictEqual(rp.D.lastEvent && rp.D.lastEvent.name, "music_stop", "no delayed music_stop after resume");

      // cursorLook acquires during nearPending; blocked doesn't burn 5s spent timer; cursor_tease wakes spent
      const rn = bootVM(wall);
      rn.D.api.mouse.inside = true; rn.D.api.mouse.x = 550; rn.D.api.mouse.y = 580;
      rn.advance(100);
      assert(rn.D.cursorLook.active, "cursorLook acquires while nearPending waits");
      const C = D.makeCursorLook();
      D.cursorLookStep(C, 1000, { inside: true, x: 0.2, y: 0, mx: 600, my: 450 }, true);
      D.cursorLookStep(C, 7000, { inside: true, x: 0.2, y: 0, mx: 600, my: 450 }, true);
      D.cursorLookStep(C, 7100, { inside: true, x: 0.2, y: 0, mx: 600, my: 450 }, false);
      assert(C.active && !C.spent, "blocked time does not expire cursorLook before acquisition");

      const rt = runtime();
      rt.D.api.mouse.inside = true; rt.D.api.mouse.y = 550; rt.D.api.mouse.x = 500;
      for (let ms = 0; ms < 6000; ms += 100) rt.tick(100);
      assert(rt.D.cursorLook.spent && !rt.D.cursorLook.active, "parked cursor enters spent");
      for (let s = 0; s < 2; s++) for (let k = 0; k < 15; k++) { rt.D.api.mouse.x = s % 2 ? 650 - k * 20 : 350 + k * 20; rt.tick(); }
      assert(!rt.D.cursorLook.spent && rt.D.cursorLook.active, "waving cursor wakes cursorLook out of spent");

      // music interrupts dozing emotion
      const rd = runtime();
      rd.D.startActivity("doze", 120000);
      rd.tick(50);
      assert(rd.exprs.includes("屑屑眼"), "doze sets dozing expr");
      rd.D.tuneDance = true;
      for (let ms = 0; ms < 2000; ms += 50) rd.tick(50);
      assert.strictEqual(rd.D.activity(), null, "music cancels doze activity");
      rd.exprs.length = 0;
      rd.tick(500);
      assert(!rd.exprs.includes("屑屑眼"), "music clears dozing emotion");

      // playAnim(null) drops pose; click during entrance_* is ignored
      const rPose = bootVM(wall);
      let curPose = "rest", setPoseCalls = [];
      rPose.D.api.getPose = () => curPose;
      rPose.D.api.setPose = (p) => { curPose = p; setPoseCalls.push(p); };
      rPose.D.play("point");
      assert.strictEqual(curPose, "point");
      rPose.D.event("poke", { zone: "face" });
      assert.strictEqual(curPose, "rest", "reaction clears active pose");
      rPose.D.play("point");
      rPose.D.feel("happy", 3000);
      rPose.D.preview({ name: "entrance_left", keys: [{ t: 500, move: [-0.5, 0] }] });
      const evBefore = rPose.D.lastEvent;
      rPose.wh["dsc-click"].forEach((f) => f({ detail: "head" }));
      assert.strictEqual(rPose.D.lastEvent, evBefore, "click during entrance_* is ignored");

      // delayed SMTC registration without StatusListener, pause cancellation, lang persistence, shared FPS limit
      let now = 1000;
      const wh = {}, timers = new Map();
      let tid = 0, statusCalls = 0, playbackCalls = 0, propsCalls = 0;
      const storeM = {};
      const lsM = { getItem: (k) => (k in storeM ? storeM[k] : null), setItem: (k, v) => { storeM[k] = String(v); } };
      const noopEl = () => ({ style: {}, textContent: "", classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } }, appendChild() {}, addEventListener() {}, getContext: () => ({ createRadialGradient: () => ({ addColorStop() {} }), fillRect() {} }) });
      const wcM = vm.createContext({
        window: null,
        _dscWE: { gen: { language: "en-US" }, usr: { lang: { value: "zh" }, fpslimit: { value: "30" } }, paused: false },
        document: { readyState: "complete", visibilityState: "visible", getElementById: noopEl, head: { appendChild() {} }, body: { appendChild() {} }, createElement: noopEl, addEventListener() {} },
        location: { href: "file:///wallpaper/index.html", search: "" },
        navigator: { language: "en-US", languages: ["en-US"] }, localStorage: lsM,
        performance: { now: () => now }, Date, Math,
        setTimeout: (fn) => { const id = ++tid; timers.set(id, fn); return id; },
        clearTimeout: (id) => { timers.delete(id); },
        requestAnimationFrame: () => {},
        addEventListener(t, f) { (wh[t] = wh[t] || []).push(f); }, removeEventListener() {},
        dispatchEvent(e) { (wh[e.type] || []).forEach((f) => f(e)); },
        wallpaperRegisterMediaStatusListener() { statusCalls++; },
        wallpaperRegisterMediaPlaybackListener() { playbackCalls++; },
        wallpaperRegisterMediaPropertiesListener() { propsCalls++; },
        XMLHttpRequest: class { open() {} send() {} }, URL, console,
        Event: class { constructor(t) { this.type = t; } },
        CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } },
        PIXI: { Application: class { constructor() { this.stage = { addChildAt() {}, addChild() {} }; this.ticker = { add() {}, maxFPS: 60 }; this.screen = { width: 1920, height: 1080 }; } stop() {} start() {} }, Container: class { addChild() {} }, Sprite: class { constructor() { this.anchor = { set() {} }; this.scale = { set() {} }; this.position = { set() {} }; } }, Texture: { from: () => ({}) }, Ticker: { shared: { stop() {}, start() {}, maxFPS: 60 } }, live2d: { Live2DModel: { registerTicker() {}, from: () => new Promise(() => {}) }, MotionPreloadStrategy: { ALL: "ALL" } } },
        Live2DCubismCore: {}, innerWidth: 1920, innerHeight: 1080
      });
      wcM.window = wcM;
      for (const rel of ["profiles/deepseek-chan.js", "js/lines.js", "js/brain.js", "js/talk.js", "js/shell.js"]) {
        vm.runInContext(fs.readFileSync(__dirname + "/" + rel, "utf8"), wcM, { filename: rel });
      }
      assert.strictEqual(statusCalls + playbackCalls + propsCalls, 0, "no synchronous media registration at parse");
      assert.strictEqual(wcM.DSC.getLang(), "zh", "early _dscWE buffer delivers lang");
      wcM.DSC.setLang(""); wcM.DSC.setLang("invalid");
      assert.strictEqual(wcM.DSC.getLang(), "zh", "empty/invalid lang ignored");
      assert.strictEqual(storeM["dsc-lang"], "zh", "valid lang persisted in localStorage");
      assert.strictEqual(wcM.PIXI.Ticker.shared.maxFPS, 30, "fpslimit updates PIXI.Ticker.shared.maxFPS");
      wcM.dispatchEvent(new wcM.Event("dsc-ready"));
      assert.strictEqual(timers.size, 1, "dsc-ready schedules delayed media hook");
      wcM.wallpaperPropertyListener.setPaused(true);
      assert.strictEqual(timers.size, 0, "setPaused(true) cancels pending media hook");
      wcM.wallpaperPropertyListener.setPaused(false);
      assert.strictEqual(timers.size, 1, "setPaused(false) reschedules media hook");
      for (const fn of [...timers.values()]) fn();
      assert.strictEqual(statusCalls, 0, "StatusListener omitted");
      assert.strictEqual(playbackCalls, 1, "PlaybackListener registered after delay");
      assert.strictEqual(propsCalls, 1, "PropertiesListener registered after delay");
      wcM.wallpaperPropertyListener.setPaused(true);
      wcM.DSC.onMediaProps({ title: "Vid", contentType: "video" });
      assert.strictEqual(wcM.DSC.lastEvent, undefined, "media events ignored while paused");

      // adaptEntrance rescales side entrances to real edges across 16:9, 21:9, 32:9, 9:16, and shifted posx
      const entL = D.prepAnim(JSON.parse(fs.readFileSync(__dirname + "/animations/entrance_left.json", "utf8")));
      const entR = D.prepAnim(JSON.parse(fs.readFileSync(__dirname + "/animations/entrance_right.json", "utf8")));
      const f16 = { sw: 1920, sh: 1080, faceX: 960, faceY: 327 };
      const l16 = D.adaptEntrance(entL, "left", f16), r16 = D.adaptEntrance(entR, "right", f16);
      l16.keys.forEach((k, i) => { assert.strictEqual(k.t, entL.keys[i].t); assert(Math.abs(k.mx - entL.keys[i].mx) < 1e-9); });
      r16.keys.forEach((k, i) => { assert.strictEqual(k.t, entR.keys[i].t); assert(Math.abs(k.mx - entR.keys[i].mx) < 1e-9); });
      const lPeek16 = f16.faceX + l16.keys[1].mx * f16.sw;
      const rPeek16 = (f16.faceX + r16.keys[1].mx * f16.sw) - f16.sw;
      for (const f of [
        { sw: 3440, sh: 1440, faceX: 1720, faceY: 436 },
        { sw: 5120, sh: 1440, faceX: 2560, faceY: 436 },
        { sw: 1080, sh: 1920, faceX: 540, faceY: 580 },
        { sw: 1920, sh: 1080, faceX: 384, faceY: 327 },
        { sw: 1920, sh: 1080, faceX: 1536, faceY: 327 }
      ]) {
        const la = D.adaptEntrance(entL, "left", f), ra = D.adaptEntrance(entR, "right", f);
        assert(f.faceX + la.keys[0].mx * f.sw < -0.9 * f.sh, "left starts hidden off left edge");
        assert(f.faceX + ra.keys[0].mx * f.sw > f.sw + 0.9 * f.sh, "right starts hidden off right edge");
        const lPeek = (f.faceX + la.keys[1].mx * f.sw) / f.sh;
        const rPeek = ((f.faceX + ra.keys[1].mx * f.sw) - f.sw) / f.sh;
        assert(Math.abs(lPeek - lPeek16 / f16.sh) < 1e-6, "left peek preserves edge offset in sh: " + lPeek);
        assert(Math.abs(rPeek - rPeek16 / f16.sh) < 1e-6, "right peek preserves edge offset in sh: " + rPeek);
        assert.strictEqual(la.keys[la.keys.length - 1].mx, 0, "left ends centered");
        assert.strictEqual(ra.keys[ra.keys.length - 1].mx, 0, "right ends centered");
        for (let i = 1; i < la.keys.length; i++) assert(la.keys[i].t > la.keys[i - 1].t && ra.keys[i].t > ra.keys[i - 1].t, "adapted keys sorted");
      }
    }
  }
}
console.log("cursor ownership ok");
