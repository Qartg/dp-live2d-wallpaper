// Character brain: drives the Live2D model from a state simulation, reactions, and WE audio/media.
// Layers, bottom to top: mood -> emotion -> authored animation.
(function (root) {
  "use strict";
  var clamp = function (v, a, b) { return !(v === v) ? a : v < a ? a : v > b ? b : v; };

  // ---------------------------------------------------------------- face channels
  // smile -1..1, brows -1..1, eyes (open x, 1 = normal), squint, eye_smile, pout, cheeks, wink, mouth 0..1,
  // mouth_o (round "o" shape) 0..1, smirk (one-sided) 0..1, mouth_w (-1 tall narrow "a" .. 1 wide "D"), tongue 0..1.
  // Mouth shapes: smile 1 + open 0.9 + w 1 = laughing "D"; w -1 = tall "a";
  // smile -1 + open 0.6 = upset/sobbing; smile -1 + open 1 + w 1 = shouting "o"; tongue = blep; pout + cheeks = "3".
  var FK = ["smile", "brows", "eyes", "squint", "eye_smile", "pout", "cheeks", "wink", "mouth", "mouth_o", "smirk", "mouth_w", "tongue"];
  var FDEF = { eyes: 1 };
  function face(o) { var r = {}; for (var i = 0; i < FK.length; i++) { var k = FK[i]; r[k] = o && typeof o[k] === "number" ? o[k] : (FDEF[k] || 0); } return r; }

  // ---------------------------------------------------------------- moods (minutes)
  // face = resting face, idle = what she does on her own (5-7 animations per mood so accents don't repeat),
  // speed = how lively she moves. states = weights of the living idle layer's states (IDLE below).
  var MOODS = {
    chill:      { face: { smile: 0.3 }, speed: 1,
                  idle: ["hum", "look_around", "stare_off", "tilt_cute", "curious", "grass"],
                  states: { sway: 0.3, relaxed: 0.4, attentive: 0.3 } },
    cheerful:   { face: { smile: 0.8, eye_smile: 0.3, brows: 0.3 }, speed: 1.3,
                  idle: ["hum", "bounce", "giggle", "tilt_cute", "wink", "proud"],
                  states: { sway: 0.5, attentive: 0.4, relaxed: 0.1 } },
    smug:       { face: { smile: 0.45, squint: 0.35, brows: -0.2 }, speed: 0.95,
                  idle: ["stare_off", "proud", "wink", "eye_roll", "hand_chest", "shrug"],
                  states: { relaxed: 0.5, attentive: 0.3, sway: 0.2 } },
    grumpy:     { face: { smile: -0.35, brows: -0.6, pout: 0.4 }, speed: 0.85,
                  idle: ["sigh", "look_around", "huff", "eye_roll", "suspicious"],
                  states: { relaxed: 0.4, bored: 0.4, attentive: 0.2 } },
    thoughtful: { face: { brows: 0.25, smile: 0.1 }, speed: 0.8,
                  idle: ["stare_off", "look_around", "think", "curious", "tilt_cute", "sigh"],
                  states: { relaxed: 0.4, attentive: 0.3, bored: 0.3 } },
    sleepy:     { face: { eyes: 0.5, brows: 0.3 }, speed: 0.6,
                  idle: ["yawn", "sleepy_nod", "sigh", "stare_off", "look_around", "grass"],
                  states: { sleepy: 1 } }
  };

  // ---------------------------------------------------------------- living idle
  // Continuous drift layer under everything; states (sway / relaxed / attentive / bored / sleepy) blend over ~3 s.
  var IDLE = {
    sway:      { a: [6, 4, 10, 6, 6, 3, 0.07, 0.055],    b: [0, 0, 0, 0, 0, 0, 0, 0],      sw: 9, ev: 2.5, bev: 5 },
    relaxed:   { a: [6, 4, 8, 4, 5, 2, 0.055, 0.04],     b: [0, 0, 3, 0, 3, 0, 0.02, 0],   sw: 4, ev: 3.2, bev: 6 },
    attentive: { a: [4, 4, 6, 3, 3, 2, 0.035, 0.03],     b: [0, 2, 0, 0, 0, -4, 0, 0],     sw: 2.5, ev: 2.6, bev: 6 },
    bored:     { a: [7, 4, 9, 4, 5, 3, 0.055, 0.04],     b: [0, -6, 4, 0, 3, 3, 0, 0.03],  sw: 3, ev: 3.5, bev: 6 },
    sleepy:    { a: [4, 4, 7, 4, 5, 2, 0.04, 0.03],      b: [0, -3, 5, 0, 0, 0, 0, 0.02],  sw: 5, ev: 4, bev: 7 }   // (the energy already droops the head and lean)
  };




  var IDLE_K = { gain: 1.5, px: 0.8, py: 0.35 };   // px / py: idle drift in space; DSC.IDLE_K.gain scales all channels
  var IDLE_W = [2.1, 2.1, 2.0, 1.4, 1.4, 1.4, 1.2, 1.2], IDLE_Z = 0.62;       // spring per channel: head quicker than the torso
  function makeIdle(rnd) {
    var L = { name: "", until: 0, t: 0, a: IDLE.relaxed.a.slice(), b: IDLE.relaxed.b.slice(), sw: 1.5, ev: 5, bev: 11, side: 1,
              x: [0, 0, 0, 0, 0, 0, 0, 0], v: [0, 0, 0, 0, 0, 0, 0, 0], tg: [0, 0, 0, 0, 0, 0, 0, 0], nx: [], ph: rnd() * 6.28, per: 7, perT: 7, rnd: rnd, out: {} };
    for (var i = 0; i < 8; i++) L.nx[i] = rnd() * 4;
    return L;
  }
  // dt s, speed = the mood's liveliness, weights = {state: weight}; returns {hx, hy, hz, bx, bz, bl, px, py}
  function idleStep(L, dt, speed, weights) {
    var i, r = L.rnd, d = dt * speed, k = 1 - Math.exp(-d), T, n, tot = 0, x;
    L.t += d;
    if (L.t > L.until || !(weights[L.name] > 0)) {                     // a new state (weighted pick); a mood change leaves the old one
      for (n in weights) tot += weights[n];
      x = r() * tot; for (n in weights) { L.name = n; x -= weights[n]; if (x <= 0) break; }
      L.until = L.t + 20 + r() * 40; L.side = r() < 0.5 ? -1 : 1;       // (relaxed: the weight goes to the other leg)
    }
    T = IDLE[L.name];
    for (i = 0; i < 8; i++) { L.a[i] += (T.a[i] - L.a[i]) * k; L.b[i] += (T.b[i] - L.b[i]) * k; }
    L.sw += (T.sw - L.sw) * k; L.ev += (T.ev - L.ev) * k; L.bev += (T.bev - L.bev) * k;
    for (i = 0; i < 8; i++) if (L.t > L.nx[i]) {
      L.nx[i] = L.t + (i < 3 ? L.ev : L.bev) * (0.5 + r());
      L.tg[i] = L.b[i] * (i === 2 || i === 4 || i === 6 ? L.side : 1) + (r() * 2 - 1) * L.a[i];
    }
    var steps = Math.max(1, Math.ceil(d / 0.0167)), dd = d / steps, w;
    for (var s = 0; s < steps; s++) for (i = 0; i < 8; i++) {
      w = IDLE_W[i]; L.v[i] += (w * w * (L.tg[i] - L.x[i]) - 2 * IDLE_Z * w * L.v[i]) * dd; L.x[i] += L.v[i] * dd;
    }
    L.per += (L.perT - L.per) * Math.min(1, d * 0.3);
    if (r() < d * 0.08) L.perT = 5 + r() * 4;
    L.ph += d * 6.2832 / L.per;
    var sw = Math.sin(L.ph) * L.sw, o = L.out;
    o.hx = L.x[0]; o.hy = L.x[1]; o.hz = L.x[2] - 0.4 * sw; o.bx = L.x[3]; o.bz = L.x[4] + sw; o.bl = L.x[5]; o.px = L.x[6] + sw * 0.005; o.py = L.x[7];
    // a little never-settling drift on top (two incommensurate sines, ~4-8 s), so the holds between events still move
    var q = L.t; o.px += 0.01 * (Math.sin(q * 0.84) + 0.6 * Math.sin(q * 1.31 + 1)); o.py += 0.008 * (Math.sin(q * 0.97 + 2) + 0.6 * Math.sin(q * 0.61));
    o.hz += 1.2 * (Math.sin(q * 0.73 + 0.5) + 0.6 * Math.sin(q * 1.19 + 2)); o.hy += 0.8 * Math.sin(q * 0.91);
    for (i in o) o[i] *= IDLE_K.gain;
    return o;
  }

  // ---------------------------------------------------------------- emotions (seconds)
  // Held face/body offset plus an optional cyclic loop; model-specific expressions live in DSC_PROFILE.emotions.
  var EMO = {
    calm:      { face: { smile: 0.3 } },
    happy:     { face: { smile: 0.9, eye_smile: 0.5, brows: 0.3, mouth: 0.25 }, head: [0, 3, 6], lean: 3 },
    smug:      { face: { smile: 0.6, squint: 0.5, brows: -0.25, smirk: 0.8 }, head: [6, 6, -8] },
    deadpan:   { face: { eyes: 0.9, smile: 0, mouth: 0 }, still: 0 },
    // >< eyes (the art only shows with the eye params open). Whole-body laugh: leans back, head swings side to side
    // and bobs on each swing (~6 bobs/s) with the shoulders, alternating mouth width, then a short closed-mouth breather.
    laugh:     { face: { smile: 1, eyes: 1, eye_smile: 0 }, still: 0.3, loop: [
                 { t: 0, head: [6, 12, 18], body: [0, 0, 3], lean: -6, face: { mouth: 0.9, mouth_w: 1 } },
                 { t: 160, head: [5, 5, 16], body: [0, 0, 0], lean: -4 },
                 { t: 320, head: [4, 12, 15], body: [0, 0, 3], lean: -6 },
                 { t: 480, head: [2, 5, 10], body: [0, 0, 0], lean: -4 },
                 { t: 650, head: [-6, 12, -18], body: [0, 0, 3], lean: -6, face: { mouth: 0.9, mouth_w: -0.6 } },
                 { t: 810, head: [-5, 5, -16], body: [0, 0, 0], lean: -4 },
                 { t: 970, head: [-4, 12, -15], body: [0, 0, 3], lean: -6 },
                 { t: 1130, head: [-2, 5, -10], body: [0, 0, 0], lean: -4 },
                 { t: 1300, head: [6, 12, 18], body: [0, 0, 3], lean: -6, face: { mouth: 0.9, mouth_w: 1 } },
                 { t: 1460, head: [5, 5, 16], body: [0, 0, 0], lean: -4 },
                 { t: 1620, head: [4, 11, 13], body: [0, 0, 3], lean: -6 },
                 { t: 1950, head: [0, 3, 4], body: [0, 0, 1], lean: 0, face: { mouth: 0, mouth_w: 0 } },
                 { t: 2500, head: [2, 5, 8], body: [0, 0, 1], lean: -2 },
                 { t: 2800, head: [6, 12, 18], body: [0, 0, 3], lean: -6, face: { mouth: 0.9, mouth_w: 1 } }] },
    // lowered head leaning in, eyes up at you, swaying side to side; mouth moves between closed and soft "a".
    shy:       { face: { smile: 0.45, eye_smile: 0.2 }, lean: 10, still: 0.4, loop: [
                 { t: 0, head: [-4, -8, 13], look: [0, 0.35], face: { mouth: 0, mouth_w: 0, eyes: 1, eye_smile: 0.2 } },
                 { t: 1200, head: [-2, -7, 6], look: [0, 0.35] },
                 { t: 1500, head: [0, -5, 2], face: { eyes: 0, eye_smile: 1, mouth: 0.5, mouth_w: -0.5 } },
                 { t: 2300, head: [2, -4, -4] },
                 { t: 3100, head: [3, -6, -9], face: { eyes: 0, eye_smile: 1, mouth: 0.5, mouth_w: -0.5 } },
                 { t: 3500, head: [3, -8, -12], look: [0, 0.35], face: { eyes: 1, eye_smile: 0.2, mouth: 0, mouth_w: 0 } },
                 { t: 4700, head: [1, -7, -5], look: [0, 0.35] },
                 { t: 5500, head: [-4, -8, 13], look: [0, 0.35], face: { mouth: 0, mouth_w: 0, eyes: 1, eye_smile: 0.2 } }] },
    // the classic reaction: blank round eyes (profile), jolt back, a big shouting "o", then a held stare
    surprised: { face: { eyes: 1, brows: 0.9, mouth: 0.9, mouth_w: 0.8, smile: -1 }, once: true, loop: [
                 { t: 0, head: [0, 0, 0] },
                 { t: 150, head: [0, 12, 0], lean: -14 },
                 { t: 600, head: [0, 7, 4], lean: -9 },
                 { t: 1650, head: [0, 6, 5], lean: -8, face: { mouth: 0.9 } },
                 { t: 1900, head: [0, 5, 6], lean: -7, face: { mouth: 0.5, mouth_w: 0 } }] },
    // quick nervous glances left and right, mouth going "ah-", sweat
    flustered: { face: { smile: -1, brows: 0.5, mouth: 0.55, mouth_w: -0.3 }, still: 0.3, loop: [
                 { t: 0, head: [14, -2, 7], look: [0.6, 0] },
                 { t: 250, head: [15, -2, 8], look: [0.6, 0] },
                 { t: 500, head: [-13, -1, -7], look: [-0.6, 0.1] },
                 { t: 800, head: [-14, -2, -8], look: [-0.6, 0.1] },
                 { t: 1000, head: [0, -5, 0], look: [0, 0], face: { mouth: 0.35 } },
                 { t: 1600, head: [14, -2, 7], look: [0.6, 0], face: { mouth: 0.55 } }] },
    // half-lidded, turned a little away, an eye roll every few seconds
    annoyed:   { face: { brows: -0.6, pout: 0.5, smile: -0.3, eyes: 0.7 }, still: 0.5, loop: [
                 { t: 0, head: [-10, 0, -7], look: [0.4, 0] },
                 { t: 1800, head: [-11, 0, -8], look: [0.4, 0] },
                 { t: 2100, head: [-7, 7, -3], look: [-0.3, 0.6], face: { eyes: 0.55 } },
                 { t: 2600, head: [-10, 0, -7], look: [0.4, 0], face: { eyes: 0.7 } },
                 { t: 3500, head: [-10, 0, -7], look: [0.4, 0] }] },
    // sulking: head tilted hard and turned away, chin down, eyes sideways, tiny pursed mouth; turns away then peeks back.
    pout:      { face: { pout: 0.9, cheeks: 0.5, smile: -0.5, mouth: 0, mouth_o: 0.35, eyes: 1.05 }, still: 0.3, loop: [
                 { t: 0, head: [-12, -5, -19], look: [0.6, 0.15] },
                 { t: 1200, head: [-13, -6, -20], look: [0.6, 0.15] },
                 { t: 1500, head: [-24, 0, -22], body: [-4, -3], look: [-0.4, 0], face: { cheeks: 1, eyes: 0.6 } },
                 { t: 2300, head: [-23, -1, -21], body: [-4, -3], look: [-0.4, 0] },
                 { t: 2700, head: [-11, -6, -17], look: [0.7, 0.2], face: { cheeks: 0.5, eyes: 1.05 } },
                 { t: 3600, head: [-12, -5, -18], look: [0.65, 0.15] },
                 { t: 4200, head: [-12, -5, -19], look: [0.6, 0.15] }] },
    // fuming: a sharp glare up from a lowered head, cheeks puffed, a pouty "3", blush; then she snaps "hey!" (jabs toward
    // you, >< eyes, a big shouting mouth), shakes her head "mou~", and goes back to glaring. (Half-lidded read as sleepy.)
    angry:     { face: { brows: -1, smile: -1, eyes: 1 }, still: 0.3, loop: [
                 { t: 0, show: "", head: [-4, -9, -6], lean: 4, look: [0, 0.4], face: { squint: 0.25, pout: 1, cheeks: 1, mouth: 0, mouth_w: 0 } },
                 { t: 1300, head: [-5, -10, -7], lean: 5, look: [0, 0.4] },
                 { t: 1500, show: "shout", head: [0, -4, 0], lean: 16, face: { squint: 0, pout: 0, cheeks: 0, mouth: 1, mouth_w: 1 } },
                 { t: 1700, head: [0, -7, 2], lean: 18 },
                 { t: 1850, head: [0, -4, -2], lean: 17 },
                 { t: 2300, head: [0, -6, 0], lean: 14, face: { mouth: 1, mouth_w: 1 } },
                 { t: 2550, head: [10, -6, 6], lean: 8, face: { mouth: 0, pout: 1, cheeks: 1 } },
                 { t: 2800, head: [-10, -6, -6], lean: 7 },
                 { t: 3050, head: [8, -7, 4], lean: 6 },
                 { t: 3400, show: "", head: [-3, -9, -5], lean: 5, face: { squint: 0.25 } },
                 { t: 4600, head: [-4, -9, -6], lean: 4, look: [0, 0.4], face: { squint: 0.25, pout: 1, cheeks: 1, mouth: 0, mouth_w: 0 } }] },
    // shadow over the face, half-lidded glare, narrow toothy grin; then the grin drops and she stares. grin: keep teeth row.
    menacing:  { face: { smirk: 0.4, eyes: 0.6, squint: 0.3, eye_smile: 0, brows: -0.6 }, lean: 5, grin: true,
                 still: 0.5, loop: [
                 { t: 0, head: [3, -10, 12], look: [0, 0.45], face: { smile: 1, mouth: 0.12 } },
                 { t: 1800, head: [-4, -11, 6], body: [-2, 0], look: [0, 0.45], face: { smile: 1, mouth: 0.14 } },
                 { t: 2300, head: [-2, -9, 3], look: [0, 0.35], face: { smile: 0, mouth: 0 } },
                 { t: 3600, head: [1, -9, 8], look: [0, 0.4], face: { smile: 0, mouth: 0 } },
                 { t: 4100, head: [3, -10, 12], look: [0, 0.45], face: { smile: 1, mouth: 0.12 } }] },
    // no tears: chin down, eyes up, slow sway
    sad:       { face: { brows: 0.7, smile: -0.6, eyes: 0.75, mouth_o: 0.15 }, still: 0.5, loop: [
                 { t: 0, head: [0, -10, 8], look: [0, 0.3] },
                 { t: 2000, head: [-4, -11, 3], look: [0, 0.3] },
                 { t: 4000, head: [0, -10, 8], look: [0, 0.3] }] },
    // tears + blush: wet eyes looking up, squeezed shut, sobbing "o", open again; slow head tilts. No trembling.
    cry:       { face: { brows: 0.8, smile: -0.5 }, still: 0.4, loop: [
                 { t: 0, head: [0, -5, 8], look: [0, 0.35], face: { eyes: 0.9, squint: 0, smile: -0.5, mouth: 0, mouth_o: 0.35, mouth_w: 0 } },
                 { t: 1400, head: [-2, -8, 10], face: { eyes: 0.05, squint: 0.7, mouth: 0, mouth_o: 0.35 } },
                 { t: 2200, head: [-3, -9, 9], body: [0, 0, 1.5], face: { eyes: 0.05, smile: -1, mouth: 0.65, mouth_o: 0, mouth_w: -0.3 } },
                 { t: 2900, head: [2, -5, -3], look: [0, 0.4], face: { eyes: 0.9, squint: 0, smile: -0.5, mouth: 0, mouth_o: 0.35, mouth_w: 0 } },
                 { t: 4200, head: [1, -5, 3], look: [0, 0.35] },
                 { t: 5000, head: [0, -5, 8], look: [0, 0.35], face: { eyes: 0.9, squint: 0, smile: -0.5, mouth: 0, mouth_o: 0.35, mouth_w: 0 } }] },
    // half-lidded, head propped to one side, looks off now and then
    bored:     { face: { eyes: 0.6, pout: 0.3 }, still: 0.5, loop: [
                 { t: 0, head: [0, -4, 13] },
                 { t: 2500, head: [-6, -5, 15], look: [-0.5, 0] },
                 { t: 3800, head: [0, -4, 13] },
                 { t: 5000, head: [0, -4, 13] }] },
    // heavy lids, the head slowly sinks, then jerks up with the eyes opening a bit
    sleepy:    { face: { eyes: 0.45, brows: 0.3 }, still: 0.4, loop: [
                 { t: 0, head: [0, -7, 5] },
                 { t: 2400, head: [0, -16, 8], face: { eyes: 0.25 } },
                 { t: 2700, head: [0, -3, 2], face: { eyes: 0.75 } },
                 { t: 4000, head: [0, -7, 5], face: { eyes: 0.45 } }] },
    // flat eyes, small "o": slow side-to-side sway, dipping through the middle.
    dozing:    { face: { eyes: 0.65, mouth: 0.45, mouth_o: 0.8, smile: -0.2 }, still: 0.3, loop: [
                 { t: 0, head: [0, -8, 21], body: [0, 10, 0] },
                 { t: 850, head: [0, -15, 0], body: [0, 0, -1.5] },
                 { t: 1700, head: [0, -8, -21], body: [0, -10, 0] },
                 { t: 2550, head: [0, -15, 0], body: [0, 0, -1.5] },
                 { t: 3400, head: [0, -8, 21], body: [0, 10, 0] }] },
    // blank round eyes, the head circling
    dizzy:     { face: { smile: -0.3, mouth_o: 0.6, mouth: 0.4 }, still: 0.3, loop: [
                 { t: 0, head: [10, 0, 15] }, { t: 300, head: [0, 8, 0] }, { t: 600, head: [-10, 0, -15] },
                 { t: 900, head: [0, -8, 0] }, { t: 1200, head: [10, 0, 15] }] },
    // blank round eyes, tiny closed smile, big held tilt with a small bob.
    confused:  { face: { mouth: 0, mouth_o: 0, smile: 0.3 }, still: 0.3, loop: [
                 { t: 0, head: [9, 1, 25] },
                 { t: 1400, head: [10, 0, 27] },
                 { t: 1700, head: [7, 3, 21] },
                 { t: 3000, head: [9, 1, 25] }] },
    // a flinch with a squint, then she recovers to a wary look
    poked:     { face: { brows: -0.3, smile: -0.2 }, once: true, loop: [
                 { t: 0, head: [0, 0, 0], face: { squint: 0, eyes: 1 } },
                 { t: 100, head: [-6, 8, -12], lean: -12, face: { squint: 0.8, eyes: 0.3 } },
                 { t: 600, head: [-3, 4, -6], lean: -5, face: { squint: 0.4, eyes: 0.9 } }] }
  };
  var BODY_CH = ["hx", "hy", "hz", "bx", "bz", "by", "lean", "ex", "ey"];

  // click zone (ids from DSC_PROFILE.zones) -> [emotion, animation, prop?]; grumpy / irritated variants
  var CLICK = {
    head:  { ok: ["shy", "pat"], cross: ["annoyed", "huff", "bowl"] },    // cross: a bowl on her head against the pokes
    eyes:  { ok: ["poked", "flinch"], cross: ["angry", "flinch", "bowl"] },
    face:  { ok: ["poked", "flinch"], cross: ["angry", "shake_no", "bowl"] },
    chest: { ok: ["flustered", "cover"], cross: ["angry", "shake_no"] },
    legs:  { ok: ["flustered", "cover"], cross: ["angry", "shake_no"] }
  };
  var CHEST_OK = [{ fb: 1, emo: "flustered" }, { fb: 1, anim: "cover" }];

  // ---------------------------------------------------------------- reactions
  // Matches pick the stalest row (LRU); `fb: 1` rows act as fallbacks when no conditional row matches.
  var REACT = {
    // one owner per row: an emotion (face + its loop) or an animation (a gesture with its own face), never both.
    // Poke does not use this table: its reaction is the old CLICK pair (one animation per zone) and only the line
    // varies (POKE_SAY below). Rows with equal conditions alternate via LRU.
    near: [
      { mood: "grumpy", emo: "annoyed", say: "near" },
      { mood: "grumpy", anim: "suspicious", say: "near" },
      { mood: "cheerful", anim: "wink", say: "near" },
      { mood: "thoughtful", emo: "confused", say: "near" },
      { fb: 1, anim: "curious", say: "near" },
      { fb: 1, anim: "tilt_cute", say: "near" }
    ],
    near_fast: [
      { fb: 1, emo: "surprised", say: "near_fast" },
      { fb: 1, anim: "double_take", say: "near_fast" }
    ],
    start: [
      { night: true, emo: "sleepy", say: "night" },
      { fb: 1, anim: "wink", say: "start" },
      { fb: 1, anim: "nod", say: "start" },
      { fb: 1, anim: "tilt_cute", say: "start" },
      { fb: 1, anim: "curious", say: "start" }
    ],
    spam: [
      { irrit: 0.7, emo: "menacing", say: "spam" },
      { mood: "smug", emo: "deadpan", say: "spam" },
      { fb: 1, anim: "scold", say: "spam" },
      { fb: 1, anim: "point", say: "spam" },
      { fb: 1, emo: "cry", say: "spam" }
    ],
    spam_end: [
      { fb: 1, anim: "proud", say: "spam_end" },
      { fb: 1, emo: "smug", say: "spam_end" }
    ],
    pet: [
      { fb: 1, emo: "laugh", say: "pet" },
      { fb: 1, anim: "giggle", say: "pet" },
      { fb: 1, emo: "shy", say: "pet" }
    ],
    pet_end: [
      { mood: "cheerful", emo: "happy", say: "pet_end" },
      { fb: 1, emo: "pout", say: "pet_end" },
      { fb: 1, anim: "bashful", say: "pet_end" },
      { fb: 1, anim: "hand_chest", say: "pet_end" }
    ],
    return_30: [
      { mood: "cheerful", emo: "happy", say: "return_30" },
      { fb: 1, anim: "nod", say: "return_30" },
      { fb: 1, anim: "wink", say: "return_30" }
    ],
    return_120: [
      { mood: "cheerful", emo: "happy", say: "return_120" },
      { fb: 1, anim: "hand_chest", say: "return_120" },
      { fb: 1, emo: "pout", say: "return_120" }
    ],
    return_240: [
      { mood: "cheerful", emo: "happy", say: "return_240" },
      { fb: 1, anim: "whisper", say: "return_240" },
      { fb: 1, anim: "hand_chest", say: "return_240" },
      { fb: 1, emo: "pout", say: "return_240" },
      { fb: 1, emo: "cry", say: "return_240" }
    ],
    leave: [
      { night: true, emo: "dozing" },
      { mood: "sleepy", emo: "dozing" },
      { mood: "cheerful", anim: "shrug" },
      { fb: 1, emo: "bored" },
      { fb: 1, emo: "sad" }
    ],
    music_start: [
      { mood: "cheerful", anim: "giggle", say: "music_start" },
      { fb: 1, anim: "bounce", say: "music_start" },
      { fb: 1, emo: "happy", say: "music_start" }
    ],
    music_stop: [
      { mood: "cheerful", emo: "pout", say: "music_stop" },
      { mood: "thoughtful", emo: "confused", say: "music_stop" },
      { fb: 1, anim: "shrug", say: "music_stop" },
      { fb: 1, emo: "confused", say: "music_stop" }
    ],
    night: [
      { energy: [0, 0.5], emo: "dozing", say: "night" },
      { mood: "sleepy", emo: "sleepy", say: "night" },
      { fb: 1, anim: "whisper", say: "night" },
      { fb: 1, anim: "point", prop: "glasses", say: "night" },
      { fb: 1, emo: "sleepy", say: "night" }
    ],
    silence: [
      { mood: "grumpy", emo: "deadpan", say: "silence" },
      { mood: "thoughtful", anim: "stare_off", prop: "glasses", say: "silence" },
      { fb: 1, emo: "bored", say: "silence" },
      { fb: 1, anim: "shrug", say: "silence" },
      { fb: 1, anim: "whisper", say: "silence" }
    ],
    bored_deep: [
      { mood: "sleepy", emo: "sleepy", say: "bored_deep" },
      { fb: 1, emo: "bored", say: "bored_deep" },
      { fb: 1, emo: "confused", say: "bored_deep" },
      { fb: 1, emo: "deadpan", say: "bored_deep" }
    ],
    app_video: [
      { fb: 1, emo: "bored", say: "app_video" },
      { fb: 1, anim: "curious", say: "app_video" },
      { fb: 1, anim: "hum", say: "app_video" }
    ],
    act_glasses_on: [
      { fb: 1, anim: "think", say: "act_glasses_on" },
      { fb: 1, anim: "point", say: "act_glasses_on" },
      { fb: 1, emo: "smug", say: "act_glasses_on" }
    ],
    act_glasses_off: [
      { fb: 1, anim: "sigh", say: "act_glasses_off" },
      { fb: 1, anim: "shrug", say: "act_glasses_off" },
      { fb: 1, emo: "calm", say: "act_glasses_off" }
    ],
    act_spinner_done: [
      { fb: 1, anim: "shrug", say: "act_spinner_done" },
      { fb: 1, anim: "tilt_cute", say: "act_spinner_done" },
      { fb: 1, emo: "confused", say: "act_spinner_done" }
    ],
    wake_poke: [
      { fb: 1, anim: "flinch", say: "wake_poke" },
      { fb: 1, emo: "surprised", say: "wake_poke" },
      { fb: 1, emo: "pout", say: "wake_poke" }
    ],
    idle_thought: [
      { mood: "smug", emo: "smug", say: "idle_thought" },
      { mood: "thoughtful", anim: ["stare_off", "look_around", "sigh"], say: "idle_thought" },
      { fb: 1, anim: ["curious", "whisper"], say: "idle_thought" },
      { fb: 1, anim: ["tilt_cute", "hum"], say: "idle_thought" },
      { fb: 1, emo: "calm", say: "idle_thought" }
    ],
    poke_then_pet: [
      { fb: 1, anim: "tilt_cute", say: "poke_then_pet" },
      { fb: 1, emo: "smug", say: "poke_then_pet" },
      { fb: 1, emo: "shy", say: "poke_then_pet" }
    ],
    pet_repeat: [
      { fb: 1, anim: "giggle", say: "pet_repeat" },
      { fb: 1, emo: "smug", say: "pet_repeat" },
      { fb: 1, emo: "happy", say: "pet_repeat" }
    ],
    grudge_pet: [
      { fb: 1, anim: "sigh", say: "grudge_pet" },
      { fb: 1, emo: "pout", say: "grudge_pet" },
      { fb: 1, emo: "shy", say: "grudge_pet" }
    ],
    prop_glasses: [
      { fb: 1, anim: "flinch", say: "prop_glasses" },
      { fb: 1, emo: "annoyed", say: "prop_glasses" },
      { fb: 1, emo: "surprised", say: "prop_glasses" }
    ],
    prop_bowl: [
      { fb: 1, anim: "flinch", say: "prop_bowl" },
      { fb: 1, emo: "pout", say: "prop_bowl" },
      { fb: 1, emo: "smug", say: "prop_bowl" }
    ],
    cursor_tease: [
      { fb: 1, anim: "suspicious", say: "cursor_tease" },
      { fb: 1, emo: "annoyed", say: "cursor_tease" },
      { fb: 1, emo: "deadpan", say: "cursor_tease" }
    ],
    long_session: [
      { fb: 1, anim: "point", prop: "glasses", say: "long_session" },
      { fb: 1, anim: "sigh", say: "long_session" },
      { fb: 1, emo: "deadpan", say: "long_session" }
    ],
    track_skip: [
      { fb: 1, anim: "shrug", say: "track_skip" },
      { fb: 1, emo: "confused", say: "track_skip" },
      { fb: 1, emo: "smug", say: "track_skip" }
    ]
  };
  // Passive events wait 60 s, active 10 s, user 8 s (1.5 s if key changed, after speech); interrupt replaces immediately.
  var PASSIVE_SAY = { near: 1, near_fast: 1, music_stop: 1, silence: 1, bored_deep: 1 };
  function canSay(now, lineAt, talkUntil, tier, gates) {
    if (!gates || !gates.allowed) return false;
    if (gates.force) return true;
    if (gates.tuning || gates.editing || gates.dragging) return false;
    if (gates.interrupt) return true;
    if (now < Math.max(talkUntil + 500, gates.bubbleUntil || 0)) return false;
    if (tier === "user" && gates.key && gates.key !== gates.lastKey) return now - lineAt >= 1500;
    return now - lineAt >= (tier === "passive" ? 60000 : tier === "user" ? 8000 : 10000);
  }
  // Poke line: the first matching row picks the bank key; the bank varies the words itself (last 3 skipped).
  // The reaction stays the old CLICK pair, one animation per zone, as before the table.
  var POKE_SAY = [
    { irrit: 0.45, say: "spam" },
    { mood: "sleepy", say: "poke_sleepy" },
    { mood: "grumpy", say: "poke_grumpy" },
    { zone: "head", say: "poke_head" },
    { zone: "eyes", say: "poke_eyes" },
    { zone: "face", say: "poke_face" },
    { zone: ["chest", "legs"], say: null },
    { fb: 1, say: "poke_face" }
  ];
  function pickLine(rows, c) {
    for (var i = 0; i < rows.length; i++) if (reactMatch(rows[i], c)) return rows[i].say;
    return null;
  }
  function reactMatch(r, c) {
    var m;
    if (r.mood != null) { m = typeof r.mood === "string" ? [r.mood] : r.mood; if (m.indexOf(c.mood) < 0) return false; }
    if (r.zone != null) { m = typeof r.zone === "string" ? [r.zone] : r.zone; if (m.indexOf(c.zone) < 0) return false; }
    if (r.away != null && !(c.away >= r.away)) return false;
    if (r.energy && (c.energy < r.energy[0] || c.energy > r.energy[1])) return false;
    if (r.irrit != null && !(c.irrit >= r.irrit)) return false;
    if (r.music != null && r.music !== c.music) return false;
    if (r.night != null && r.night !== c.night) return false;
    return true;
  }
  var RECENT_MS = 10 * 60 * 1000;
  function pickIdleAnim(pool, hist, lastAnim, now, recentMs, rnd) {
    if (!pool || !pool.length) return null;
    recentMs = recentMs == null ? RECENT_MS : recentMs;
    rnd = rnd || Math.random;
    var fresh = pool.filter(function (n) {
      return n !== lastAnim && (hist[n] == null || now - hist[n] >= recentMs);
    });
    if (fresh.length) {
      var never = fresh.filter(function (n) { return hist[n] == null; });
      if (never.length >= 2) return never[Math.floor(rnd() * never.length)];
      fresh.sort(function (a, b) {
        var ta = hist[a] == null ? -Infinity : hist[a];
        var tb = hist[b] == null ? -Infinity : hist[b];
        return ta - tb;
      });
      var k = Math.min(fresh.length, Math.max(2, Math.ceil(fresh.length / 2)));
      return fresh[Math.floor(rnd() * k)];
    }
    var nonLast = pool.filter(function (n) { return n !== lastAnim; });
    var cand = nonLast.length ? nonLast : pool;
    var best = cand[0], bt = hist[best] == null ? -Infinity : hist[best], i, t;
    for (i = 1; i < cand.length; i++) {
      t = hist[cand[i]] == null ? -Infinity : hist[cand[i]];
      if (t < bt) { bt = t; best = cand[i]; }
    }
    return best;
  }
  // pure: rows, per-row last-played times, context -> row index (or null); writes the chosen time into `last`
  function pickReact(rows, last, c, now, opt) {
    var i, r, norm = [], fbs = [];
    var lastAnim = opt && opt.lastAnim, recent = opt && opt.recent;
    var hist = opt && opt.hist, rnd = opt && opt.rnd;
    function isLast(row) {
      return !!(lastAnim && typeof row.anim === "string" && row.anim === lastAnim);
    }
    function isRecent(row) {
      if (!recent) return false;
      if (typeof row.anim === "string") return !!recent(row.anim);
      if (Array.isArray(row.anim)) return row.anim.every(function (n) { return recent(n); });
      return row.emo ? !!recent("emo:" + row.emo) : false;
    }
    function histAt(row) {
      if (!hist) return -Infinity;
      if (typeof row.anim === "string") return hist[row.anim] != null ? hist[row.anim] : -Infinity;
      if (Array.isArray(row.anim)) {
        var m = Infinity, k, t;
        for (k = 0; k < row.anim.length; k++) { t = hist[row.anim[k]] != null ? hist[row.anim[k]] : -Infinity; if (t < m) m = t; }
        return m;
      }
      return row.emo && hist["emo:" + row.emo] != null ? hist["emo:" + row.emo] : -Infinity;
    }
    function lru(list) {
      var bt = Infinity, bh = Infinity, ties = [], j, idx, tt, ht;
      for (j = 0; j < list.length; j++) {
        idx = list[j]; tt = last[idx] || 0; ht = histAt(rows[idx]);
        if (tt < bt || (tt === bt && ht < bh)) { bt = tt; bh = ht; ties = [idx]; }
        else if (tt === bt && ht === bh) ties.push(idx);
      }
      if (!ties.length) return -1;
      return rnd && ties.length > 1 ? ties[Math.floor(rnd() * ties.length)] : ties[0];
    }
    for (i = 0; i < rows.length; i++) {
      r = rows[i]; if (!reactMatch(r, c)) continue;
      if (r.fb) fbs.push(i); else norm.push(i);
    }
    var normSafe = norm.filter(function (idx) { return !isLast(rows[idx]); });
    var fbFresh = fbs.filter(function (idx) { return !isLast(rows[idx]) && !isRecent(rows[idx]); });
    var fbSafe = fbs.filter(function (idx) { return !isLast(rows[idx]); });
    if (normSafe.length) i = lru(normSafe);
    else if (norm.length && fbFresh.length) i = lru(fbFresh);
    else if (norm.length && fbSafe.length) i = lru(fbSafe);
    else if (norm.length) i = lru(norm);
    else if (fbFresh.length) i = lru(fbFresh);
    else if (fbSafe.length) i = lru(fbSafe);
    else i = lru(fbs);
    if (i < 0) return null;
    last[i] = now;
    return i;
  }
  var RLAST = {}, APLAY = {}, EV_AT = {};                       // per-row / per-list play history, event rate limits
  function eventReady(name, now, ms) { return !EV_AT[name] || now - EV_AT[name] >= ms; }
  function pickAnim(key, a, hist, lastAnim, now, recentMs, rnd) {
    if (!a) return null;
    if (typeof a === "string") return a;
    rnd = rnd || Math.random;
    recentMs = recentMs == null ? RECENT_MS : recentMs;
    var prev = APLAY[key] || [];
    var fresh = hist ? a.filter(function (n) {
      return n !== lastAnim && (hist[n] == null || now - hist[n] >= recentMs);
    }) : a.filter(function (n) { return n !== lastAnim; });
    var c = (fresh.length ? fresh : a.filter(function (n) { return n !== lastAnim; })).filter(function (n) {
      return prev.indexOf(n) < 0;
    });
    if (!c.length) c = fresh.length ? fresh : a.filter(function (n) { return n !== lastAnim; });
    if (!c.length) c = a;
    var v = c[Math.floor(rnd() * c.length)];
    APLAY[key] = prev.concat([v]).slice(-3);
    return v;
  }
  function nightNow() { var h = new Date().getHours(); return h >= 23 || h < 5; }

  // Cursor interest changes the existing look target, never adds another head/eye layer.
  // `inside` is the gaze box (+-0.9 hw, crown to chin + 0.3 hw); `close` is tighter (+-0.65 hw, +0.15 hw) for near/near_fast.
  function cursorPoint(m, mdl, H) {
    var hw = mdl.width * (H.x1 - H.x0), hh = mdl.height * (H.y1 - H.y0);
    var x = mdl.x + mdl.width * (H.x0 + H.x1) / 2, y = mdl.y + mdl.height * (H.y0 + H.y1) / 2;
    var dx = Math.abs(m.x - x), top = mdl.y + mdl.height * H.y0, bot = mdl.y + mdl.height * H.y1;
    var inBase = !!m.inside && hw > 0 && hh > 0 && m.y > top;
    return { inside: inBase && dx < 0.9 * hw && m.y < bot + 0.3 * hw,
             close: inBase && dx < 0.65 * hw && m.y < bot + 0.15 * hw,
             x: clamp((m.x - x) / Math.max(1, hw * 0.9), -0.5, 0.5),
             y: clamp((m.y - y) / Math.max(1, hh + 0.3 * hw), -0.35, 0.35), mx: m.x, my: m.y };
  }
  function makeCursorLook() {
    return { inside: false, active: false, spent: false, readyAt: 0, movedAt: 0, next: 0, x: 0, y: 0 };
  }
  // Mutates C; acquired/released are one-frame edges. Motion is measured in screen pixels so the model's own
  // drift under a parked cursor cannot keep her interested forever. Owners may delay initial acquisition.
  function cursorLookStep(C, now, p, blocked) {
    C.acquired = C.released = false;
    if (!p.inside) {
      if (C.active) { C.readyAt = now + 25000; C.released = true; }
      C.inside = C.active = C.spent = false;
      return C;
    }
    if (!C.inside) {
      C.inside = true; C.spent = now < C.readyAt; C.movedAt = now; C.mx = p.mx; C.my = p.my;
    } else if (Math.hypot(p.mx - C.mx, p.my - C.my) >= 2) {
      C.movedAt = now; C.mx = p.mx; C.my = p.my;
    }
    if (blocked && !C.active && !C.spent) C.movedAt = now;
    if (now - C.movedAt >= 5000 || (blocked && C.active)) {
      if (!C.spent) C.readyAt = now + 25000;
      C.spent = true; C.released = C.active; C.active = false;
    }
    if (blocked || C.spent) return C;
    if (!C.active) {
      C.active = C.acquired = true; C.x = p.x; C.y = p.y; C.next = now + 125;
    } else if (now >= C.next) {
      C.next = now + 125;
      if (Math.hypot(p.x - C.x, p.y - C.y) >= 0.05) { C.x = p.x; C.y = p.y; }
    }
    return C;
  }
  function makeCursorTease() {
    return { dir: 0, flips: 0, anchor: 0, lastFlip: 0, inside: false };
  }
  // Detects intentional back-and-forth cursor waving across the face box (3 reversals within 2.2 s, ignoring wild flicks).
  function cursorTeaseStep(T, now, cp, hw, spd, blocked) {
    if (!cp.inside || blocked || hw <= 0) { T.inside = false; T.dir = 0; T.flips = 0; return false; }
    if (!T.inside) { T.inside = true; T.anchor = cp.mx; T.dir = 0; T.flips = 0; T.lastFlip = now; return false; }
    if (now - T.lastFlip > 2200) { T.flips = 0; T.dir = 0; T.anchor = cp.mx; T.lastFlip = now; }
    if (spd > 2500) { T.flips = 0; T.dir = 0; T.anchor = cp.mx; return false; }
    var minSwing = Math.max(20, hw * 0.22), dx = cp.mx - T.anchor;
    if (T.dir === 0) {
      if (Math.abs(dx) >= minSwing && spd >= 40) { T.dir = dx > 0 ? 1 : -1; T.anchor = cp.mx; T.lastFlip = now; }
    } else if (dx * T.dir > 0) {
      T.anchor = cp.mx;
    } else if (Math.abs(dx) >= minSwing && spd >= 40) {
      T.dir = -T.dir; T.anchor = cp.mx; T.flips++; T.lastFlip = now;
    }
    if (T.flips >= 3) { T.flips = 0; T.dir = 0; return true; }
    return false;
  }

  // Background mood drifts randomly every 10-20 min among BG_MOODS; urgent overrides still take priority.
  var BG_MOODS = ["chill", "cheerful", "smug", "thoughtful"];
  function nextBgMood(cur, rnd) {
    var pool = BG_MOODS.filter(function (m) { return m !== cur; });
    return pool[Math.floor((rnd || Math.random)() * pool.length)];
  }
  function pickMood(cur, S, localMood, tuneMood, bgMood) {
    if (tuneMood) return tuneMood;
    if (S.energy < 0.4 || (cur === "sleepy" && S.energy <= 0.5)) return "sleepy";
    if (localMood) return localMood;
    if (S.irritation >= 0.55 || (cur === "grumpy" && S.irritation >= 0.35)) return "grumpy";
    if (S.music > 0.3 || (S.pet > 0.5 && S.irritation <= 0.45)) return "cheerful";
    return MOODS[bgMood] ? bgMood : "chill";
  }

  function matchLang(tag) {
    var n = String(tag || "").trim().toLowerCase();
    if (n === "ru" || n.indexOf("ru-") === 0 || n.indexOf("ru_") === 0) return "ru";
    if (n === "zh" || n.indexOf("zh-") === 0 || n.indexOf("zh_") === 0) return "zh";
    if (n === "en" || n.indexOf("en-") === 0 || n.indexOf("en_") === 0) return "en";
    return null;
  }
  function resolveLang(pref, hints, weLang) {
    var direct = matchLang(pref);
    if (direct) return direct;
    var sys = matchLang(weLang);
    if (sys) return sys;
    var list = Array.isArray(hints) ? hints : [hints];
    // Scan all system hints for RU/ZH: WE's CEF often leaves navigator.language as "en-US" on non-English Windows.
    for (var i = 0; i < list.length; i++) {
      var m = matchLang(list[i]);
      if (m === "ru" || m === "zh") return m;
    }
    return "en";
  }
  function linesFor(bank, lang, key) {
    if (!bank) return null;
    if (bank[lang] && bank[lang][key]) return bank[lang][key];
    if (bank.en && bank.en[key]) return bank.en[key];
    if (bank.ru && bank.ru[key]) return bank.ru[key];
    return bank[key] || null;
  }
  function returnEventFor(awaySec) {
    return awaySec >= 10800 ? "return_240" : awaySec >= 7200 ? "return_120" : awaySec >= 1800 ? "return_30" : null;
  }

  // Wallpaper Engine Media Integration (SMTC) state machine: pure helpers for testing + runtime listeners.
  function makeMediaState() {
    return { enabled: true, playing: false, title: "", artist: "", album: "", hasAlbum: false, type: "", skips: [], videoFired: false, wasMusic: false };
  }
  function mediaOnStatus(M, ev) {
    M.enabled = !!(ev && ev.enabled);
    if (!M.enabled) { M.playing = false; M.skips.length = 0; M.videoFired = false; M.wasMusic = false; }
  }
  function mediaOnPlayback(M, ev, playingConst) {
    M.playing = M.enabled && !!(ev && ev.state === playingConst);
    if (!M.playing) { M.videoFired = false; M.wasMusic = false; }
    if (M.playing && M.type === "video" && !M.videoFired) { M.videoFired = true; return "app_video"; }
    return null;
  }
  function mediaOnProps(M, ev, now) {
    ev = ev || {};
    var title = typeof ev.title === "string" ? ev.title.trim() : "";
    var artist = typeof ev.artist === "string" ? ev.artist.trim() : "";
    var album = typeof ev.albumTitle === "string" ? ev.albumTitle.trim() : "";
    var albumArtist = typeof ev.albumArtist === "string" ? ev.albumArtist.trim() : "";
    var genres = typeof ev.genres === "string" ? ev.genres.trim() : "";
    var hasAlbum = !!(album || albumArtist || genres);
    var type = typeof ev.contentType === "string" ? ev.contentType.toLowerCase() : "";
    var evOut = null;
    if (M.enabled && M.playing && title && M.title && title !== M.title && type !== "video" && type !== "image" && M.type !== "video" &&
        (hasAlbum || M.hasAlbum || M.wasMusic)) {
      M.skips.push(now);
      M.skips = M.skips.filter(function (t) { return now - t <= 25000; });
      if (M.skips.length >= 3) { M.skips.length = 0; evOut = "track_skip"; }
    }
    if (title !== M.title && !hasAlbum) M.wasMusic = false;
    if (title || !M.playing) M.title = title;
    M.artist = artist; M.album = album; M.hasAlbum = hasAlbum; M.type = type;
    if (type !== "video") M.videoFired = false;
    else if (M.playing && !M.videoFired) { M.videoFired = true; evOut = "app_video"; }
    return evOut;
  }
  function mediaIsMusic(M, musicStrict) {
    if (!M.enabled || !M.playing) return false;
    if (M.type === "video" || M.type === "image") return false;
    // Chrome/Edge hardcode contentType="music" for all tabs (including talking YouTube videos) with empty album fields.
    // Dedicated music apps (Spotify, YTM, Yandex, etc.) set album/genre metadata; untagged browser tabs require strict musical audio.
    var ok = M.hasAlbum ? true : !!(M.artist && musicStrict);
    if (ok) M.wasMusic = true;
    return ok;
  }

  // Priority event queue: 3 user > 2 world > 1 opportunity; user/world items wait up to 4.5 s, opportunity 1.5 s.
  function makeEventQueue() { return []; }
  function enqueueEvent(Q, name, data, prio, now, opts) {
    for (var i = Q.length - 1; i >= 0; i--) if (Q[i].name === name) Q.splice(i, 1);
    Q.push({ name: name, data: data || {}, prio: prio || 1, at: now, expires: now + (prio >= 2 ? 4500 : 1500), opts: opts || {} });
  }
  function popEvent(Q, now, canRun) {
    var best = -1, i, e, b;
    for (i = Q.length - 1; i >= 0; i--) if (now > Q[i].expires) Q.splice(i, 1);
    for (i = 0; i < Q.length; i++) {
      e = Q[i];
      if (canRun && !canRun(e)) continue;
      if (best < 0 || (b = Q[best], e.prio > b.prio || (e.prio === b.prio && e.at < b.at))) best = i;
    }
    if (best < 0) return null;
    return Q.splice(best, 1)[0];
  }
  function reactPick(name, data, now) {                          // table choice + anim list + the current state
    var rows = REACT[name]; if (!rows) return null;
    var c = { mood: moodName, energy: S.energy, irrit: S.irritation, music: S.music > 0.05 ? 1 : 0,
              night: nightNow(), zone: data && data.zone, away: data && data.away };
    var i = pickReact(rows, RLAST[name] || (RLAST[name] = []), c, now, {
      lastAnim: lastAnimName,
      recent: function (k) { return HIST[k] != null && now - HIST[k] < RECENT_MS; },
      hist: HIST, rnd: Math.random
    });
    if (i == null) return null;
    var r = rows[i];
    return { row: i, emo: r.emo || null, anim: pickAnim(name + ":" + i, r.anim, HIST, lastAnimName, now, RECENT_MS),
             prop: r.prop, pose: r.pose, look: r.look, say: r.say, ms: r.ms };
  }

  // Doze off late at night when idle; stay awake during the day.
  function energyTarget(hour, idleSec) {
    var night = hour < 6 || hour >= 23;
    return night && idleSec > 180 ? 0.1 : 0.85;
  }

  // ---------------------------------------------------------------- groove: audio -> smooth dance clock
  // WE sends ~30 spectra/s, 64 bands per channel, with tiny levels (~0.01 for normal music), so everything is relative.
  // 1) onset strength = spectral flux over all bands (log), minus its running mean;
  // 2) tempo = autocorrelation of the last 12 s (60-200 bpm, prior around 120), sticky: double/half time counts as the
  //    same tempo, a different one must win several votes and be clearly stronger;
  // 3) phase = comb filter: the offset whose beat grid collects the most onset strength over the last ~4 s; the clock
  //    is pulled toward it gently, so the dance never jumps. Tuned on real tracks in a bench vs an offline DP beat
  //    tracker (Ellis 2007): ~60% of beats within 0.12 beat, median error ~0.08 beat (frame size is 0.07 beat at 120 bpm).
  var GROOVE = { sub: 0.5, maxBend: 0.15, fmK: 0.1, prior: 550, sigma: 1.0, lockK: 0.25, conf: 1.3, win: 12000, comb: 4000, votes: 12, take: 1.15 };
  function makeGroove() {
    var o = GROOVE;
    var G = { n: 0, energy: 0, loud: 0, peak: 1e-4, period: 500, target: 500, phase: 0, corr: 0, conf: 0, lastFeed: -1e9, frameMs: 33,
              prev: null, env: [], tms: [], fm: 0, votes: 0, voteFor: 0, totE: 0, bassE: 0, gapE: 0, musicLike: false, musicStrict: false };
    function prior(p) { return Math.exp(-0.5 * Math.pow(Math.log2(p / o.prior) / o.sigma, 2)); }
    function envAt(t) {                                   // onset strength at time t, interpolated between frames
      var e = G.env, n = e.length; if (!n) return 0;
      var i = n - 1 - (G.tms[n - 1] - t) / G.frameMs, i0 = Math.floor(i);
      return i0 < 0 || i0 >= n - 1 ? 0 : e[i0] + (e[i0 + 1] - e[i0]) * (i - i0);
    }
    function ac(lag) {                                    // autocorrelation at a fractional lag (frames)
      var e = G.env, s = 0, l0 = Math.floor(lag), fr = lag - l0;
      for (var i = l0 + 1; i < e.length; i++) s += e[i] * (e[i - l0] * (1 - fr) + e[i - l0 - 1] * fr);
      return s / Math.max(1, e.length - l0);
    }
    // a real beat also repeats at 2 beats and has strong half-beats (8ths); a dotted/triplet lag (1.5 beats) doesn't
    function tscore(lag) { return (ac(lag) + 0.5 * (lag * 2 < G.env.length / 2 ? ac(lag * 2) : 0) + o.sub * ac(lag / 2)) * prior(lag * G.frameMs); }
    G.tempo = function () {
      var best = -1, bl = 0;
      for (var lag = Math.floor(300 / G.frameMs); lag <= Math.ceil(1000 / G.frameMs); lag += 0.25) {
        var sc = tscore(lag); if (sc > best) { best = sc; bl = lag; }
      }
      if (!bl) return;
      var cand = bl * G.frameMs;
      if (G.n < 300) { G.target += (cand - G.target) * 0.5; return; }           // first ~10 s: follow freely
      var r = cand / G.target, fam = [1, 2, 0.5].filter(function (m) { return Math.abs(r / m - 1) < 0.07; })[0];
      if (fam) { G.votes = 0; G.target += (cand / fam - G.target) * 0.15; return; }
      G.votes = G.voteFor && Math.abs(cand / G.voteFor - 1) < 0.07 ? G.votes + 1 : 1; G.voteFor = cand;
      if (G.votes >= o.votes && best > o.take * tscore(G.period / G.frameMs)) { G.target = cand; G.votes = 0; }
    };
    G.lock = function (now) {
      var P = G.period, best = -1, bphi = 0, sum = 0, cnt = 0, K = Math.max(2, Math.floor(o.comb / P));
      for (var phi = 0; phi < P; phi += G.frameMs / 3) {
        var s = 0;
        for (var k = 0, w = 1; k < K; k++, w *= 0.85) s += w * envAt(now - phi - k * P);
        sum += s; cnt++;
        if (s > best) { best = s; bphi = phi; }
      }
      G.conf = best / (sum / cnt || 1);
      if (G.conf < o.conf) return;                        // no clear beat (quiet part, ambient): keep running freely
      var err = bphi / P - (G.phase - Math.floor(G.phase));
      err -= Math.round(err);
      G.corr += err * o.lockK;
    };
    G.feed = function (a, now) {
      if (!a || a.length < 128) return;
      var i, lo = 0, all = 0, f = 0, bass = 0, cur = [];
      for (i = 0; i < 64; i++) {
        var lv = a[i], rv = a[64 + i];
        lv = lv > 0 && isFinite(lv) ? lv : 0; rv = rv > 0 && isFinite(rv) ? rv : 0;
        var v = (lv + rv) / 2; all += v; if (i < 12) lo += v; if (i < 6) bass += v;
        cur.push(Math.log(1 + 1000 * v));
      }
      if (G.prev) for (i = 0; i < 64; i++) f += Math.max(0, cur[i] - G.prev[i]);
      G.prev = cur;
      if (G.lastFeed > 0) G.frameMs += (Math.max(5, Math.min(100, now - G.lastFeed)) - G.frameMs) * 0.05;
      G.lastFeed = now; G.n++;
      G.energy += (all / 64 - G.energy) * 0.05;
      // music vs speech (Discord etc.), measured live in WE: music has bass share 0.20-0.37 and no gaps;
      // speech has bass share ~0.05 and 12-27% near-silent frames between words. Averaged over ~2 s. Volume-independent.
      G.totE += (all - G.totE) * 0.015;
      G.bassE += (bass - G.bassE) * 0.015;
      G.gapE += ((all < 0.3 * G.totE ? 1 : 0) - G.gapE) * 0.015;
      G.musicLike = G.gapE < 0.08 && (G.bassE > 0.11 * G.totE || G.conf > 3);   // bass-light riffs: a clear steady beat counts too
      // Stricter gate for untagged browser media (YouTube/Twitch): rejects speech and speech+quiet BGM, passes real songs.
      G.musicStrict = G.gapE < 0.05 && G.bassE > 0.17 * G.totE && G.conf >= 1.5;
      G.peak = Math.max(lo / 12, G.peak * 0.998, 1e-4);
      G.loud += (lo / 12 / G.peak - G.loud) * 0.03;      // 0..1, auto-gained bass loudness (slow: steady dance size)
      G.fm += (f - G.fm) * o.fmK;
      G.env.push(Math.max(0, f - G.fm)); G.tms.push(now);
      var keep = Math.round(o.win / G.frameMs);
      if (G.env.length > keep) { G.env.splice(0, G.env.length - keep); G.tms.splice(0, G.tms.length - keep); }
      if (G.n % 15 === 0 && G.env.length > 90) G.tempo();
      if (G.n % 5 === 0 && G.env.length > 90) G.lock(now);
    };
    // the clock never visibly changes speed: tempo glides to its target over ~2 s, and phase corrections are spread
    // over a beat and capped at +-o.maxBend of the current speed
    G.step = function (dtMs) {
      G.period += (G.target - G.period) * Math.min(1, dtMs / 2000);
      var base = dtMs / G.period, cap = base * o.maxBend;
      var k = Math.max(-cap, Math.min(cap, G.corr * Math.min(1, dtMs / Math.max(300, G.period))));
      G.phase += base + k; G.corr -= k;
    };
    // Dance only when a verified music source plays (WE Media Integration or dev audio); raw audio heuristics false-trigger on games and speech.
    G.playing = function (now, hasTrack) {
      if (!hasTrack) return false;
      if (G.lastFeed > 0 && (now - G.lastFeed > 500 || G.energy < 0.0001)) return false;
      return true;
    };
    G.reset = function () {
      G.n = 0; G.votes = 0; G.voteFor = 0; G.conf = 0; G.musicStrict = false; G.musicLike = false;
      G.energy = 0; G.loud = 0; G.peak = 1e-4; G.totE = 0; G.bassE = 0; G.gapE = 0; G.fm = 0; G.prev = null;
      G.env.length = 0; G.tms.length = 0; G.corr = 0;
    };
    return G;
  }

  // ---------------------------------------------------------------- dance
  // Smooth sinusoids locked to the beat clock.
  // q = beat phase: one side per beat (full sway cycle = 2 beats), a soft nod/bounce peaking on each beat.
  function danceAt(q) {
    var sway = Math.cos(Math.PI * q), bob = 0.5 + 0.5 * Math.cos(2 * Math.PI * q);
    return { x: sway * 6, y: -bob * 7, z: sway * 9, px: sway * 8, py: -bob * 4, pz: 0, lean: bob * 3 };
  }

  // Smile with mouth slightly open (0.05-0.35) exposes a clenched teeth row; ease smile off while crossing that zone.
  function grinFix(mouth, k) { return 1 - (k || 0.75) * clamp(1 - Math.abs(mouth - 0.18) / 0.2, 0, 1); }

  // Match bubble typing timing so mouth rests closed on punctuation pauses and alternates a/o/e for CJK.
  var END_P = ".!?…。！？", MID_P = ",;:—，、；：";
  var PUNCT_RE = /[\s.,!?…:;—\-"'«»()“”‘’「」『』《》【】。！？，、；：]/;
  var NON_PUNCT_RE = /[^\s.,!?…:;—\-"'«»()“”‘’「」『』《》【】。！？，、；：]/;
  function typeDelay(ch) {
    return END_P.indexOf(ch) >= 0 ? 380 : MID_P.indexOf(ch) >= 0 ? 200 : /[\u3400-\u9fff]/.test(ch) ? 75 : 45;
  }
  var VIS = { a: [0.75, 0, -0.5], o: [0.45, 0.8, 0], e: [0.55, 0, 0.35], c: [0.4, 0, 0], _: [0, 0, 0] };
  function visemeOf(ch, i) {
    ch = (ch || " ").toLowerCase();
    if ("aаяá".indexOf(ch) >= 0) return "a";
    if ("oоuуюёwы".indexOf(ch) >= 0) return "o";
    if ("eеэиiyй".indexOf(ch) >= 0) return "e";
    if (PUNCT_RE.test(ch)) return "_";
    if (/[a-zа-яё0-9]/.test(ch)) return "c";
    return "aoe"[i % 3];
  }
  function typeTimes(text) { var t = [], s = 0; for (var i = 0; i < text.length; i++) { s += typeDelay(text[i]); t.push(s); } return t; }
  function talkBeats(text, times) {
    var ev = [], start = function (i) { return i ? times[i - 1] : 0; }, side = 1, ph0 = 0, lastNod = -1e9, wordFirst = true;
    function add(i, d, o) { o.t = start(i); o.d = d; ev.push(o); }
    for (var i = 0; i < text.length; i++) {
      var ch = text[i], word = NON_PUNCT_RE.test(ch) && (i === 0 || PUNCT_RE.test(text[i - 1]));
      if (word) {
        var L = 0; while (i + L < text.length && NON_PUNCT_RE.test(text[i + L])) L++;
        if ((L >= 6 || wordFirst) && start(i) - lastNod > 350) { add(i, 200, { hy: -4, by: -2 }); lastNod = start(i); }
        wordFirst = false;
      }
      var end = END_P.indexOf(ch) >= 0 && (i + 1 >= text.length || END_P.indexOf(text[i + 1]) < 0);
      if (ch === "," || ch === "，" || ch === "、") add(i + 1, 200, { hy: -1.5 });
      if (end) {
        var ph = text.slice(ph0, i + 1);
        if (ch === "?" || ch === "？" || ((ph.indexOf("?") >= 0 || ph.indexOf("？") >= 0) && ch !== "!" && ch !== "！")) {
          add(i, 600, { hz: 6 * side, hy: 3, hx: 2 * side });
        } else {
          add(i, 380, { hy: -3.5, by: -2.5 });
        }
        add(ph0, Math.max(200, start(i + 1) - start(ph0)), { hx: 3 * side, hz: 3.5 * side, bz: 3.5 * side });
        side = -side; ph0 = i + 1; wordFirst = true;
      }
    }
    if (ph0 < text.length) add(ph0, Math.max(200, start(text.length) - start(ph0)), { hx: 3 * side, hz: 3.5 * side, bz: 3.5 * side });
    return ev;
  }
  function visemeAt(text, times, el) {
    var i = 0; while (i < times.length - 1 && times[i] <= el) i++;
    var v = VIS[visemeOf(text[i], i)];
    // Only >= 200 ms punctuation pauses rest closed; CJK chars use 75 ms.
    return { mouth: v[0], o: v[1], w: v[2], rest: typeDelay(text[i]) >= 200 ? 1 : 0 };
  }

  // damped spring toward (tx, ty): w = natural frequency (rad/s), z = damping (0.7: ~5% overshoot, then settles).
  // Semi-implicit Euler: stable while w*dt < 2 (dt is capped at 0.1 s, w stays under ~12).
  function spring(s, tx, ty, w, z, dt) {
    s.vx += (w * w * (tx - s.x) - 2 * z * w * s.vx) * dt; s.x += s.vx * dt;
    s.vy += (w * w * (ty - s.y) - 2 * z * w * s.vy) * dt; s.y += s.vy * dt;
  }

  // ---------------------------------------------------------------- tuning
  // anim: {name: {speed, size}}
  var TUNE = { anim: {}, minSide: 560 };   // minSide: shortest time per dance side, ms
  function tuned(name, key) { var t = TUNE.anim[name]; return t && typeof t[key] === "number" ? t[key] : 1; }

  // ---------------------------------------------------------------- keyframes
  // key: {t: ms, head: [yaw, pitch, roll], body: [sway, turn, bounce], lean: n, look: [x, y], face: {...}}
  // face on a key (optional): face channels from that moment on, until a later key changes them
  // move: [x, y] the whole figure off her place (x in screen widths, y in screen heights), for entrances and walks
  var CH = ["hx", "hy", "hz", "bx", "bz", "by", "lean", "ex", "ey", "mx", "my"];
  function flatKey(k) {
    var h = k.head || [], b = k.body || [], l = k.look || [], m = k.move || [];
    return { t: +k.t || 0, hx: +h[0] || 0, hy: +h[1] || 0, hz: +h[2] || 0, bx: +b[0] || 0, bz: +b[1] || 0, by: +b[2] || 0,
             lean: +k.lean || 0, ex: +l[0] || 0, ey: +l[1] || 0, mx: +m[0] || 0, my: +m[1] || 0, face: k.face, show: k.show };
  }
  // an authored animation file ({keys: [{t, head, body, lean, look, move, face, show}], face, pose,
  // scan}) -> the brain's form (flat keys, sorted by time)
  function prepAnim(J) {
    var A = Object.assign({}, J);
    A.keys = (J.keys || []).slice().sort(function (a, b) { return a.t - b.t; }).map(flatKey);
    return A;
  }
  // an animation as a one-shot loop for loopAt: from where she is now (t 0) through its keys and back to neutral
  // 700 ms after the last one. The same spline as the emotions: the head moves through keys instead of stopping at each,
  // a repeated key holds (with a little drift/overshoot), and the face snaps to each key's face ~0.16 s before it.
  // keys: the speed/size-scaled flat keys; from: the channels she has right now.
  function animTrack(A, keys, from) {
    var f = { t: 0 }, end = { t: keys[keys.length - 1].t + 700 }, i;
    for (i = 0; i < CH.length; i++) { f[CH[i]] = (from && from[CH[i]]) || 0; end[CH[i]] = 0; }
    var all = [f].concat(keys.map(function (k, j) { return Object.assign({}, k, { face: A.keys[j].face, show: A.keys[j].show }); }), [end]);
    if (all[1].t <= 0) all.splice(0, 1);                         // a key at t 0 replaces the start
    return { keys: all, track: faceTrack({ face: A.face, keys: all }, all), dur: end.t, once: true };
  }

  // face track of an animation: its face, changed by keys that carry one (each key holds everything set so far).
  // times: the (speed-scaled) keys, for their t
  function faceTrack(A, times) {
    var cur = {}, used = {}, keys = [], f;
    for (f in A.face) cur[f] = used[f] = A.face[f];
    A.keys.forEach(function (k, i) {
      for (f in k.face) cur[f] = used[f] = k.face[f];
      keys.push({ t: times[i].t, f: Object.assign({}, cur) });
    });
    return { keys: keys, used: used };
  }
  // ---------------------------------------------------------------- animation library
  // keys: head [yaw (+ = viewer right), pitch (+ = up), roll], body [sway, turn, bounce (+ = up)], lean (+ = toward screen), look [x, y]
  // face: held while the animation plays (eased in/out). pose: one of the model's hand poses for the duration.
  var ANIM = {
    nod:           { face: { smile: 0.6, eye_smile: 0.3 }, keys: [
                     { t: 130, head: [0, 5, 0], body: [0, 0, 4] },
                     { t: 340, head: [0, -18, 3], body: [0, 3, -9], lean: 6, face: { eyes: 0, eye_smile: 1 } },
                     { t: 540, head: [0, 3, 1], body: [0, 1, 2], lean: 1 },
                     { t: 730, head: [0, -11, 2], body: [0, 2, -6], lean: 4, face: { eyes: 1, eye_smile: 0.3 } },
                     { t: 950, head: [0, 1, 0], body: [0, 0, 1] },
                     { t: 1200, head: [0, 0, 0] }] },
    // even swings 280 ms apart that die out, like a damped sine (uneven 160-270 ms swings and a full first swing read jerky)
    shake_no:      { face: { pout: 0.5, smile: -0.3 }, keys: [
                     { t: 250, head: [-13, -3, -3], body: [-6, -7, -4], face: { eyes: 0 } },
                     { t: 530, head: [14, -3, 3], body: [6, 7, -5] },
                     { t: 810, head: [-10, -3, -2], body: [-5, -5, -4] },
                     { t: 1090, head: [6, -2, 1], body: [3, 3, -3] },
                     { t: 1370, head: [-2, -1, 0], body: [-1, -1, -1], face: { eyes: 1 } },
                     { t: 1700, head: [0, 0, 0] }] },
    tilt_cute:     { face: { smile: 0.8, eye_smile: 0.3 }, keys: [
                     { t: 150, head: [-2, 2, -4], body: [-2, -3, 2] },
                     { t: 500, show: "shy", head: [6, 3, 21], body: [8, 17, -9], face: { eyes: 0, eye_smile: 1, smile: 1, mouth: 0.5, mouth_w: 0.3 } },
                     { t: 800, head: [6, 3, 18], body: [6, 12, -5] },
                     { t: 1300, head: [7, 4, 21], body: [7, 14, -7] },
                     { t: 1700, head: [6, 3, 19], body: [5, 11, -5], face: { eyes: 1, eye_smile: 0.3, smile: 0.8, mouth: 0 } },
                     { t: 2400, head: [7, 3, 20], body: [6, 12, -6] }] },
    curious:       { scan: 0.6, face: { brows: 0.4 }, keys: [
                     { t: 300, head: [0, 3, -3], body: [0, -2, 2] },
                     { t: 700, head: [4, -3, 12], body: [4, 10, 4], lean: 20, face: { eyes: 1.2, mouth: 0.4, mouth_o: 0.6 } },
                     { t: 1400, head: [5, -3, 13], body: [5, 11, 4], lean: 21, face: { mouth: 0, mouth_o: 0 } },
                     { t: 2000, head: [14, -3, 22], body: [14, 22, -8], lean: 10, look: [-0.4, 0], face: { eye_smile: 0.5, smile: 0.6 } },
                     { t: 2700, head: [15, -3, 22], body: [14, 22, -8], lean: 10, look: [-0.4, 0] },
                     { t: 3100, head: [-2, 1, -3], body: [-3, -4, 1], lean: 2, look: [0, 0], face: { eyes: 1, eye_smile: 0 } },
                     { t: 3500, head: [0, 0, 0], body: [0, 0, 0] }] },
    // "psst...": a quick glance over her shoulder, then she leans in close and to the side (cheek toward you, the body
    // swaying in with it), eyes sideways on you, a sly squint, and whispers "shh-shh"; then a
    // "fufu" ^^ as she leans back. Mouth: a round "shh" (0.45 + mouth_o) <-> pursed lips, each held ~0.45 s: the face
    // smoothing (~0.15 s) can't follow faster chatter, which then hangs in the teeth zone (0.1-0.35). (The slow version with two long glances didn't read as a whisper.)
    whisper:       { face: { smile: 0.4 }, keys: [
                     { t: 300, head: [12, 1, 5], look: [0.9, 0] },
                     { t: 550, head: [13, 1, 5], look: [0.9, 0] },
                     { t: 1000, head: [-12, -7, -14], body: [-9, -4, -2], lean: 22, look: [0.5, 0.1], face: { squint: 0.4, smile: 0.2 } },
                     { t: 1150, head: [-13, -7, -15], body: [-10, -4, -2], lean: 23, look: [0.5, 0.1], face: { mouth: 0.45, mouth_o: 0.9, smile: 0 } },
                     { t: 1650, head: [-12, -8, -14], body: [-10, -4, -2], lean: 23, look: [0.5, 0.1], face: { mouth: 0, mouth_o: 0, pout: 0.8 } },
                     { t: 2000, head: [-13, -7, -15], body: [-10, -4, -2], lean: 23, look: [0.5, 0.1], face: { mouth: 0.45, mouth_o: 0.9, pout: 0 } },
                     { t: 2450, head: [-13, -8, -15], body: [-10, -4, -2], lean: 23, look: [0.5, 0.1], face: { mouth: 0, mouth_o: 0, pout: 0.5 } },
                     { t: 2900, head: [-5, -2, -8], body: [-4, -2], lean: 8, look: [0, 0], face: { eyes: 0, eye_smile: 1, squint: 0, pout: 0, smile: 0.9 } },
                     { t: 3450, head: [-4, -2, -7], body: [-3, -1], lean: 6, face: { eyes: 1, eye_smile: 0.3 } }] },
    double_take:   { scan: 0.6, keys: [
                     { t: 400, head: [22, -2, 6], body: [11, 6, 0], look: [0.8, 0], face: { eyes: 0.8 } },
                     { t: 1000, head: [23, -3, 7], body: [12, 7, 0], look: [0.8, 0] },
                     { t: 1230, show: "surprised", head: [-2, 6, -2], body: [-3, -3, 11], lean: -11, look: [0, 0], face: { eyes: 1.2, mouth: 0.45, mouth_o: 0.8, smile: -0.3 } },
                     { t: 1450, head: [1, 5, 1], body: [0, 1, 5], lean: -9 },
                     { t: 1700, head: [0, 5, 0], body: [0, 0, 7], lean: -9 },
                     { t: 2400, head: [0, 4, 0], body: [0, 0, 4], lean: -7 }] },
    // Half-lids + upward pupils read as rolled; head sweeps left -> up -> right, then flat "- -" stare.
    eye_roll:      { face: { smile: -0.2 }, keys: [
                     { t: 350, head: [-7, 5, -7], body: [-3, -7, 1], look: [-0.8, 0.6], face: { eyes: 0.45 } },
                     { t: 750, head: [0, 13, -2], body: [0, -2, 5], look: [0, 1] },
                     { t: 1150, head: [8, 9, 8], body: [4, 8, 3], look: [0.8, 0.7] },
                     { t: 1450, head: [9, 8, 9], body: [4, 9, 3], look: [0.8, 0.7] },
                     { t: 1850, show: "deadpan", head: [4, -4, 6], body: [2, 5, -7], look: [0, 0], face: { eyes: 1, pout: 0.6 } },
                     { t: 2900, head: [4, -5, 6], body: [2, 5, -7], look: [0, 0] }] },
    think:         { scan: 0.7, prop: "spinner", propP: 0.35, face: { pout: 0.5, brows: 0.3 }, keys: [
                     { t: 500, head: [-10, 10, -10], body: [-4, -8, 3], lean: -4, look: [-0.5, 0.8], face: { eyes: 0.9 } },
                     { t: 1500, head: [-11, 11, -12], body: [-4, -9, 3], lean: -5, look: [-0.5, 0.8] },
                     { t: 2300, head: [-3, 12, 7], body: [-1, 5, 3], lean: -5, look: [0.3, 0.9] },
                     { t: 3200, head: [-2, 13, 9], body: [-1, 6, 3], lean: -5, look: [0.3, 0.9] },
                     { t: 3600, head: [-3, -3, 4], body: [-1, 3, -5], lean: -2, look: [0, 0] },
                     { t: 4000, head: [-2, 0, 3], body: [-1, 2, -1], look: [0, 0] }] },
    // "haaa...": a big breath in (shoulders and chin up, eyes shut), a long breath out (a round "o" puff, shoulders
    // and head sink, a sweat drop), then tired half-lids looking off to the side. Pitch barely shows at the bust crop,
    // so the shoulders (body bounce), the closed eyes, the "o" and the sweat carry it.
    sigh:          { face: { smile: -0.3, brows: 0.5 }, keys: [
                     { t: 600, head: [0, 10, 3], body: [0, 0, 12], lean: -8, face: { eyes: 0, mouth: 0 } },
                     { t: 1000, head: [0, 11, 3], body: [0, 0, 13], lean: -8 },
                     { t: 1600, show: "annoyed", head: [-3, -12, 10], body: [0, 0, -10], lean: 5, face: { mouth: 0.5, mouth_o: 1 } },
                     { t: 2100, head: [-4, -13, 11], body: [2, 6, -12], lean: 4, face: { mouth: 0, mouth_o: 0 } },
                     { t: 2700, head: [-5, -12, 12], body: [4, 10, -14], lean: 2, look: [-0.5, 0.1], face: { eyes: 0.5 } },
                     { t: 3600, head: [-5, -12, 12], body: [4, 11, -14], lean: 2, look: [-0.5, 0.1] }] },
    giggle:        { face: { smile: 1, mouth: 0, eyes: 1 }, keys: [
                     { t: 120, show: "laugh", head: [0, -4, 6], body: [1, 6, 6] },
                     { t: 260, head: [2, -1, 2], body: [2, 2, -2] },
                     { t: 400, head: [0, -4, 7], body: [1, 7, 6] },
                     { t: 540, head: [-2, -1, 3], body: [-1, 2, -2] },
                     { t: 680, head: [0, -4, 6], body: [1, 6, 5] },
                     { t: 850, head: [0, -2, 4], body: [0, 4, 0] },
                     { t: 1300, show: "", head: [0, -1, 3], body: [0, 2, 0], face: { eye_smile: 0.4 } }] },
    // a small dip, then the nose goes up in one sweep with the eyes closing, a drifting hold; then she eases down a bit
    // and looks down her nose at you with a smirk. (A 250 ms throw of 20 deg + an extra settle key read as a jerk.)
    proud:         { prop: "monocle", propP: 0.4, face: { smile: 0.9 }, keys: [
                     { t: 200, head: [2, -2, 0], body: [1, 1, -3] },
                     { t: 600, head: [-13, 18, -8], body: [-5, -8, 9], lean: -12, face: { eyes: 0, eye_smile: 1 } },
                     { t: 1600, head: [-14, 19, -8], body: [-5, -9, 10], lean: -12 },
                     { t: 2100, head: [-8, 15, -5], body: [-3, -5, 5], lean: -10, look: [0, -0.6], face: { eyes: 0.5, eye_smile: 0, squint: 0.3, smile: 0.6, smirk: 0.8 } },
                     { t: 3000, head: [-8, 14, -5], body: [-3, -5, 5], lean: -10, look: [0, -0.6] }] },
    suspicious:    { scan: 0.5, prop: "monocle", propP: 0.5, face: { brows: -0.8, smile: -0.3, pout: 0.3 }, keys: [
                     { t: 300, head: [3, 0, 2], body: [1, 2, 0] },
                     { t: 700, head: [12, -4, -6], body: [9, -9, -3], lean: 14, look: [-0.6, 0], face: { squint: 1, eyes: 0.6 } },
                     { t: 1600, head: [14, -5, -7], body: [10, -10, -4], lean: 17, look: [-0.6, 0] },
                     { t: 2000, head: [10, -4, -5], body: [7, -7, -3], lean: 16, look: [-0.5, 0] },
                     { t: 2800, head: [11, -4, -6], body: [8, -8, -3], lean: 18, look: [-0.5, 0] }] },
    sleepy_nod:    { keys: [
                     { t: 900, head: [0, -10, 6], body: [0, 4, -6], lean: 4, face: { eyes: 0.3 } },
                     { t: 1800, head: [0, -18, 10], body: [0, 7, -11], lean: 7, face: { eyes: 0 } },
                     { t: 2100, head: [0, -20, 11], body: [0, 8, -12], lean: 7 },
                     { t: 2350, head: [0, 5, -2], body: [0, -2, 8], lean: -6, face: { eyes: 1.1 } },
                     { t: 2800, head: [0, 1, 0], body: [0, 0, 2], lean: -2, face: { eyes: 0.8 } },
                     { t: 3400, head: [0, -2, 1], body: [0, 0, 0], face: { eyes: 0.7 } }] },
    scold:         { face: { brows: -1, smile: 0, eyes: 1 }, keys: [
                     { t: 150, show: "angry", head: [0, 5, 0], body: [0, 0, 5], lean: -3, face: { squint: 0.25 } },
                     { t: 350, show: "angry@shout", head: [0, -5, 0], body: [0, 0, 9], lean: 18, face: { squint: 0, mouth: 0.8, mouth_w: 0.9 } },
                     { t: 560, head: [-8, -5, -5], body: [-5, -8, 6], lean: 18, face: { mouth: 0.45, mouth_w: 0.5 } },
                     { t: 760, head: [8, -6, 5], body: [5, 8, 8], lean: 18, face: { mouth: 0.8, mouth_w: 0.9 } },
                     { t: 960, head: [-8, -5, -5], body: [-5, -8, 6], lean: 17, face: { mouth: 0.45, mouth_w: 0.5 } },
                     { t: 1160, head: [6, -6, 4], body: [4, 6, 7], lean: 16, face: { mouth: 0.8, mouth_w: 0.9 } },
                     { t: 1500, show: "angry", head: [-3, -9, -5], body: [-3, -6, 1], lean: 12, look: [0, 0.4], face: { mouth: 0, mouth_w: 0, smile: -1, squint: 0.25, pout: 1, cheeks: 1 } },
                     { t: 2400, head: [-4, -9, -6], body: [-3, -7, 1], lean: 12, look: [0, 0.4] }] },
    // Full-body swing on wink: body roll/sink leads and swings slightly past center on return.
    wink:          { face: { smile: 0.9 }, keys: [
                     { t: 120, head: [-1, 1, -3], body: [-2, -3, 2] },
                     { t: 380, head: [5, -3, 17], body: [9, 22, -13], face: { wink: 1, smile: 1, mouth: 0.5, mouth_w: 0.4 } },
                     { t: 600, head: [4, -2, 14], body: [7, 17, -9] },
                     { t: 1250, head: [5, -2, 15], body: [8, 18, -10] },
                     { t: 1650, head: [-1, 1, -3], body: [-2, -4, 2], face: { wink: 0, mouth: 0 } },
                     { t: 1950, head: [0, 0, 1], body: [0, 1, 0] }] },
    shrug:         { face: { smile: 0.4, mouth: 0 }, keys: [
                     { t: 150, body: [0, -2, -3] },
                     { t: 450, show: "annoyed", head: [-6, 4, 18], body: [-3, 11, 16], lean: -8, face: { eyes: 0, eye_smile: 0.6 } },
                     { t: 1300, head: [-7, 5, 19], body: [-3, 12, 16], lean: -8 },
                     { t: 1600, head: [-3, 0, 8], body: [0, 2, -6], face: { eyes: 0.8, eye_smile: 0.2 } },
                     { t: 2000, head: [-2, 0, 5], body: [0, 1, 0] }] },
    // hand poses (DSC_PROFILE.poses; a model without them just does the head part)
    hand_chest:    { pose: "chest", keys: [{ t: 400, head: [0, 4, 6] }, { t: 2200, head: [0, 4, 6] }], face: { smile: 1, eye_smile: 0.5 } },
    point:         { pose: "point", keys: [{ t: 400, head: [-6, 6, -6] }, { t: 2200, head: [-6, 6, -6] }], face: { eyes: 0.8, smile: 0.6 } },
    grass:         { pose: "grass", face: { pout: 0.4, eyes: 0.8 }, keys: [
                     { t: 600, head: [8, -6, 10], body: [4, 8, -4], look: [0.4, -0.4] },
                     { t: 2000, head: [10, -7, 13], body: [5, 10, -5], look: [0.4, -0.4] },
                     { t: 3200, head: [6, -5, 7], body: [3, 6, -3], look: [0.3, -0.4], face: { eyes: 0.7 } },
                     { t: 4400, head: [9, -6, 11], body: [4, 9, -4], look: [0.4, -0.4], face: { eyes: 0.8 } },
                     { t: 5200, head: [8, -6, 10], body: [4, 8, -4], look: [0.4, -0.4] }] },
    // everyday bits
    yawn:          { face: { brows: 0.6, smile: -0.3 }, keys: [
                     { t: 500, head: [0, 4, 2], body: [0, 0, 4], face: { eyes: 0.6, mouth: 0.45, mouth_w: -0.6 } },
                     { t: 1100, head: [0, 12, 6], body: [0, 3, 12], lean: -8, face: { eyes: 0, mouth: 0.95, mouth_w: -0.8 } },
                     { t: 2000, head: [0, 13, 7], body: [0, 4, 13], lean: -9 },
                     { t: 2600, head: [0, -4, 3], body: [0, 1, -6], face: { mouth: 0, mouth_w: 0, eyes: 0.6 } },
                     { t: 3200, head: [0, -2, 2], body: [0, 0, -2], face: { eyes: 1 } }] },
    hum:           { face: { smile: 0.7, mouth: 0 }, keys: [
                     { t: 600, head: [3, 2, 10], body: [4, 12, -3], face: { eyes: 0, eye_smile: 1 } },
                     { t: 1400, head: [-3, 2, -10], body: [-4, -12, -3] },
                     { t: 2200, head: [3, 2, 10], body: [4, 12, -3] },
                     { t: 3000, head: [-3, 2, -10], body: [-4, -12, -3] },
                     { t: 3700, head: [0, 1, 2], body: [0, 2, 0], face: { eyes: 1, eye_smile: 0.4 } }] },
    look_around:   { scan: 1, face: { eyes: 1.1 }, keys: [
                     { t: 500, head: [-22, 1, -6], body: [-12, -8, 0], look: [-0.8, 0] },
                     { t: 1300, head: [-23, 2, -7], body: [-12, -9, 0], look: [-0.8, 0] },
                     { t: 2000, head: [22, 1, 6], body: [12, 8, 0], look: [0.8, 0] },
                     { t: 2800, head: [23, 2, 7], body: [12, 9, 0], look: [0.8, 0] },
                     { t: 3400, head: [0, 0, 0], body: [0, 0, 0], look: [0, 0] }] },
    // body-heavy
    bounce:        { face: { smile: 0.9, eye_smile: 0.4 }, keys: [
                     { t: 200, head: [0, -4, 0], body: [0, 0, -8] },
                     { t: 450, head: [0, 6, 6], body: [0, 4, 14], lean: -4, face: { eyes: 0, eye_smile: 1, smile: 1, mouth: 0.6, mouth_w: 0.6 } },
                     { t: 700, head: [0, -2, 2], body: [0, 0, -6] },
                     { t: 950, head: [0, 6, -6], body: [0, -4, 13], lean: -4 },
                     { t: 1200, head: [0, -2, -2], body: [0, 0, -5] },
                     { t: 1500, head: [0, 3, 0], body: [0, 0, 6], face: { mouth: 0, mouth_w: 0, eyes: 1, eye_smile: 0.4 } },
                     { t: 1900, head: [0, 0, 0], body: [0, 0, 0] }] },
    huff:          { face: { brows: -0.7, smile: -0.3 }, keys: [
                     { t: 200, head: [0, 6, 0], body: [0, 0, 8], face: { cheeks: 0.4 } },
                     { t: 450, show: "pout", head: [-24, 8, -10], body: [-14, -12, 2], look: [-0.5, 0], face: { eyes: 0, cheeks: 1, pout: 1 } },
                     { t: 1600, head: [-25, 9, -11], body: [-15, -13, 2], look: [-0.5, 0] },
                     { t: 1900, head: [-20, 4, -8], body: [-11, -9, 0], look: [0.7, 0], face: { eyes: 0.8 } },
                     { t: 2600, head: [-21, 5, -9], body: [-12, -10, 0], look: [0.7, 0] }] },
    stare_off:     { face: { smile: 0 }, keys: [
                     { t: 900, head: [14, 7, 4], body: [6, 5, -2], lean: -10, look: [0.7, 0.3], face: { eyes: 0.8 } },
                     { t: 2400, head: [16, 8, 6], body: [6, 6, -3], lean: -12, look: [0.7, 0.3] },
                     { t: 3400, head: [15, 7, 5], body: [6, 6, -5], lean: -12, look: [0.7, 0.3], face: { eyes: 0.65 } },
                     { t: 3850, head: [2, 2, 0], body: [0, 0, 3], lean: -2, look: [0, 0], face: { eyes: 1.05 } },
                     { t: 4400, head: [0, 1, 0], body: [0, 0, 0], face: { eyes: 1 } }] },
    // reactions
    pat:           { face: { eyes: 0, eye_smile: 1, smile: 0.8 }, keys: [
                     { t: 200, show: "shy", head: [0, -10, 4], body: [0, 2, -9] },
                     { t: 700, head: [0, -12, 10], body: [0, 9, -11] },
                     { t: 1300, head: [0, -11, -6], body: [0, -7, -11] },
                     { t: 1900, head: [0, -12, 8], body: [0, 8, -11] },
                     { t: 2400, head: [0, -9, 2], body: [0, 1, -5], face: { eyes: 1, eye_smile: 0.4 } }] },
    // a quick (130 ms, not 70: that read as a teleport) jerk back, a short hold that drifts, one long easy recovery
    flinch:        { face: { brows: -0.4, smile: -0.3, mouth: 0 }, keys: [
                     { t: 130, show: "poked", head: [-10, 12, -14], body: [-6, -9, 12], lean: -26, face: { eyes: 1, squint: 0 } },
                     { t: 480, head: [-8, 10, -12], body: [-5, -7, 9], lean: -22 },
                     { t: 900, show: "", head: [-4, 5, -6], body: [-2, -3, 3], lean: -11, face: { eyes: 0.85, squint: 0.3 } },
                     { t: 1500, head: [-1, 1, -1], lean: -3 }] },
    cover:         { face: { brows: 0.6, smile: -0.2 }, keys: [
                     { t: 80, head: [4, 4, 2] },
                     { t: 250, show: "flustered", head: [22, -10, 10], body: [10, 10, 6], lean: -12, look: [0.6, -0.3], face: { eyes: 0, squint: 0.6, mouth: 0.4, mouth_w: -0.4 } },
                     { t: 1200, head: [23, -11, 11], body: [10, 10, 6], lean: -12, look: [0.6, -0.3] },
                     { t: 1500, head: [18, -8, 8], body: [8, 8, 4], lean: -10, look: [-0.6, 0.2], face: { eyes: 0.9, squint: 0, mouth: 0 } },
                     { t: 2200, head: [19, -9, 9], body: [8, 8, 4], lean: -10, look: [-0.6, 0.2] }] },
    // anticipation before the move, big head tilt with the body following, face changing mid-move, end overshoot
    bashful:       { keys: [
                     { t: 250, head: [-4, 4, -4], body: [0, 0, 2], face: { smile: 0.4 } },
                     { t: 650, head: [12, -2, 20], body: [6, 8, -1], lean: 4, look: [0.2, -0.1], face: { eyes: 0, eye_smile: 1, smile: 1, mouth: 0.45 } },
                     { t: 1300, head: [14, -4, 22], body: [7, 9, -2], lean: 6 },
                     { t: 1700, head: [-6, 2, -8], body: [-3, -4, 1], face: { eyes: 1.1, eye_smile: 0.3, smile: 0.9, mouth: 0.45 } },
                     { t: 2400, head: [-4, -14, 6], body: [0, 2, -5], lean: 16, look: [0, 0.5], face: { eyes: 0.9, eye_smile: 0.5, smile: 0.5, mouth: 0, brows: 0.4 } },
                     { t: 3000, head: [-5, -15, 8], body: [0, 3, -6], lean: 18 },
                     { t: 3500, head: [0, 3, 0], body: [0, 0, 1], lean: -2, face: { eyes: 1, eye_smile: 0.2, smile: 0.5, mouth: 0, brows: 0 } }] }
  };
  for (var an in ANIM) ANIM[an].keys = ANIM[an].keys.map(flatKey);
  // emotion loops: flattened keys + face track, ready for loopAt
  for (var en in EMO) {
    var lp = EMO[en].loop;
    if (!lp) continue;
    var lk = lp.map(flatKey);
    EMO[en].loop = { keys: lk, track: faceTrack({ keys: lk }, lk), dur: lk[lk.length - 1].t, once: !!EMO[en].once };
  }
  // an emotion loop at el ms since the emotion started: {body: channels, face: channels it sets}
  // Body: a cubic spline through the keys (Catmull-Rom tangents), so the head keeps moving through a key instead of
  // stopping at every one (smoothstep per segment made loops jerky). A key equal to its neighbour still holds.
  // Face: holds each key's face and switches to the next one quickly (~0.16 s) right before it, the way the reference
  // snaps the mouth open or shut, instead of slowly gaping across the whole segment.
  function loopAt(L, el) {
    var k = L.keys, n = L.once ? k.length : k.length - 1, dur = L.dur;   // looped: the last key is the first again
    var le = L.once ? Math.min(el, dur) : el % dur, i = 0, j;
    while (i < k.length - 2 && k[i + 1].t <= le) i++;
    function P(m) {                                             // key m, wrapping around the loop (time shifted)
      if (L.once) { m = Math.max(0, Math.min(k.length - 1, m)); return { k: k[m], t: k[m].t }; }
      var w = Math.floor(m / n); return { k: k[m - w * n], t: k[m - w * n].t + w * dur };
    }
    var p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2), h = Math.max(1, p2.t - p1.t), u = clamp((le - p1.t) / h, 0, 1);
    var u2 = u * u, u3 = u2 * u, body = {};
    for (j = 0; j < CH.length; j++) {
      var c = CH[j], a1 = p1.k[c] || 0, a2 = p2.k[c] || 0;
      var m1 = p1.t === p0.t ? 0 : ((a2 - (p0.k[c] || 0)) / Math.max(1, p2.t - p0.t)) * h;
      var m2 = p3.t === p2.t ? 0 : (((p3.k[c] || 0) - a1) / Math.max(1, p3.t - p1.t)) * h;
      body[c] = (2 * u3 - 3 * u2 + 1) * a1 + (u3 - 2 * u2 + u) * m1 + (-2 * u3 + 3 * u2) * a2 + (u3 - u2) * m2;
    }
    var fk = L.track.keys, fa = fk[i], fb = fk[Math.min(i + 1, fk.length - 1)], T = Math.min(160, h);
    var q = clamp((le - (p2.t - T)) / T, 0, 1), face = {}, fw = {}, f;
    q = q * q * (3 - 2 * q);
    for (f in L.track.used) {
      // a channel no key has set yet: hold the value it is coming to, but with weight fw = 0 (so the face under it,
      // mood or emotion, stays) and blend it in over the switch before its key. (It used to jump to that value at the
      // start of the previous segment: proud shut her eyes at 150 ms instead of 400.)
      if (!(f in fa.f)) { if (f in fb.f) { face[f] = fb.f[f]; fw[f] = q; } continue; }
      var va = fa.f[f], vb = f in fb.f ? fb.f[f] : va;
      face[f] = va + (vb - va) * q;
    }
    // show: the expression phase of the latest key that names one (profile "emotion@phase", e.g. angry@shout)
    var show = "";
    for (j = 0; j < k.length * 2; j++) { var kk = P(i - j).k; if (kk.show !== undefined) { show = kk.show; break; } }
    return { body: body, face: face, fw: fw, show: show };
  }

  var GLASSES_GAP = 45 * 60 * 1000;
  var GLASSES_IDLE = ["think", "stare_off", "curious", "sigh", "tilt_cute"];
  function glassesOk(now, glassesAt, gap) {
    return glassesAt == null || now - glassesAt >= (gap == null ? GLASSES_GAP : gap);
  }
  var HIST_TTL = 24 * 60 * 60 * 1000, LINE_GAP = 60 * 60 * 1000;
  function histLoad(raw, nowPerf, nowWall, ttl) {
    ttl = ttl == null ? HIST_TTL : ttl;
    var out = { anim: {}, line: {}, glassesAt: null }, d = raw;
    try { if (typeof raw === "string") d = JSON.parse(raw); } catch (e) { return out; }
    if (!d || typeof d !== "object") return out;
    function toPage(wallMs) {
      if (typeof wallMs !== "number" || !isFinite(wallMs)) return null;
      var age = nowWall - wallMs;
      if (age < -60000 || age > ttl) return null;
      return nowPerf - Math.max(0, age);
    }
    var k, t;
    if (d.anim && typeof d.anim === "object") for (k in d.anim) { t = toPage(d.anim[k]); if (t != null) out.anim[k] = t; }
    if (d.line && typeof d.line === "object") for (k in d.line) { t = toPage(d.line[k]); if (t != null) out.line[k] = t; }
    if (d.glassesAt != null) out.glassesAt = toPage(d.glassesAt);
    return out;
  }
  function histPack(anim, line, glassesAt, nowPerf, nowWall, ttl) {
    ttl = ttl == null ? HIST_TTL : ttl;
    function toWall(pageT) {
      if (typeof pageT !== "number" || !isFinite(pageT)) return null;
      var age = nowPerf - pageT;
      if (age < -60000 || age > ttl) return null;
      return Math.round(nowWall - Math.max(0, age));
    }
    var out = { anim: {}, line: {}, glassesAt: toWall(glassesAt) }, k, t;
    for (k in anim) { t = toWall(anim[k]); if (t != null) out.anim[k] = t; }
    for (k in line) { t = toWall(line[k]); if (t != null) out.line[k] = t; }
    return out;
  }
  function pickSayLine(list, lineHist, now, gapMs, rnd) {
    if (!list || !list.length) return null;
    gapMs = gapMs == null ? LINE_GAP : gapMs;
    rnd = rnd || Math.random;
    var fresh = list.filter(function (s) { return lineHist[s] == null || now - lineHist[s] >= gapMs; });
    if (fresh.length) {
      var never = fresh.filter(function (s) { return lineHist[s] == null; });
      var pool = never.length ? never : fresh;
      return pool[Math.floor(rnd() * pool.length)];
    }
    var best = list[0], bt = lineHist[best] == null ? -Infinity : lineHist[best], i, t;
    for (i = 1; i < list.length; i++) {
      t = lineHist[list[i]] == null ? -Infinity : lineHist[list[i]];
      if (t < bt) { bt = t; best = list[i]; }
    }
    return best;
  }

  var DSC = root.DSC = root.DSC || {};
  DSC.enabled = true;
  DSC.GLASSES_GAP = GLASSES_GAP; DSC.GLASSES_IDLE = GLASSES_IDLE; DSC.glassesOk = glassesOk;
  DSC.HIST_TTL = HIST_TTL; DSC.LINE_GAP = LINE_GAP; DSC.histLoad = histLoad; DSC.histPack = histPack; DSC.pickSayLine = pickSayLine;
  DSC.RECENT_MS = RECENT_MS; DSC.pickIdleAnim = pickIdleAnim; DSC.pickAnim = pickAnim;
  DSC.IDLE_K = IDLE_K; DSC.makeIdle = makeIdle; DSC.idleStep = idleStep; DSC.IDLE = IDLE;
  DSC.flatKey = flatKey; DSC.animTrack = animTrack; DSC.ANIM = ANIM; DSC.MOODS = MOODS; DSC.EMO = EMO; DSC.CLICK = CLICK;
  DSC.REACT = REACT; DSC.PASSIVE_SAY = PASSIVE_SAY; DSC.canSay = canSay;
  DSC.pickReact = pickReact; DSC.reactMatch = reactMatch;
  DSC.POKE_SAY = POKE_SAY; DSC.pickLine = pickLine;
  DSC.cursorPoint = cursorPoint; DSC.makeCursorLook = makeCursorLook; DSC.cursorLookStep = cursorLookStep;
  DSC.makeCursorTease = makeCursorTease; DSC.cursorTeaseStep = cursorTeaseStep;
  DSC.BG_MOODS = BG_MOODS; DSC.nextBgMood = nextBgMood; DSC.pickMood = pickMood;
  DSC.resolveLang = resolveLang; DSC.linesFor = linesFor; DSC.returnEventFor = returnEventFor;
  DSC.makeMediaState = makeMediaState; DSC.mediaOnStatus = mediaOnStatus;
  DSC.mediaOnPlayback = mediaOnPlayback; DSC.mediaOnProps = mediaOnProps; DSC.mediaIsMusic = mediaIsMusic;
  DSC.makeEventQueue = makeEventQueue; DSC.enqueueEvent = enqueueEvent; DSC.popEvent = popEvent;
  DSC.faceTrack = faceTrack; DSC.spring = spring; DSC.loopAt = loopAt; DSC.prepAnim = prepAnim;
  DSC.animAt = function (J, ms) { var A = prepAnim(J); return loopAt(animTrack(A, A.keys, null), ms).body; };
  // Rescale horizontal move keys of side entrances from 16:9 screen-width fractions to real edge + sh units.
  function adaptEntrance(A, side, f) {
    if (!A || !f || !(f.sh > 0) || !(f.sw > 0) || (side !== "left" && side !== "right")) return A;
    var s = side === "left" ? -1 : 1, edge = s > 0 ? f.sw : 0;
    var edgeH = (edge - f.faceX) / f.sh, refH = 16 / 9;
    var extra = Math.max(0, Math.abs(edgeH) - refH / 2), extraMs = Math.min(450, Math.round(extra * 450));
    var keys = A.keys.map(function (k) {
      var d = k.mx * s, offH, nt = k.t;
      if (d >= 0.45) offH = edgeH + (k.mx - 0.5 * s) * refH;
      else if (d <= 0.05) { offH = k.mx * refH; nt = k.t + extraMs; }
      else { offH = (d / 0.5) * edgeH; nt = k.t + Math.round(extraMs * 0.5); }
      return Object.assign({}, k, { t: nt, mx: offH * f.sh / f.sw });
    });
    return Object.assign({}, A, { keys: keys });
  }
  DSC.typeDelay = typeDelay; DSC.typeTimes = typeTimes; DSC.visemeAt = visemeAt; DSC.talkBeats = talkBeats;
  DSC.adaptEntrance = adaptEntrance;
  DSC.entranceOffset = function (side, f, el) { var o = loopAt(entrance(side, f).off, el).body; return [o.hx / 1000, o.hy / 1000]; };
  DSC.danceAt = danceAt; DSC.TUNE = TUNE; DSC.energyTarget = energyTarget; DSC.makeGroove = makeGroove; DSC.GROOVE = GROOVE; DSC.face = face;
  if (!root.addEventListener) return;            // node self-check stops here

  // ---------------------------------------------------------------- state
  var S = DSC.state = { energy: 0.8, pet: 0, music: 0, irritation: 0 };
  var lastInput = performance.now(), lastReactAt = lastInput, reactAt = -1e9, clicks = [];
  var lastActiveWall = Date.now(), lastFrameWall = Date.now(), sessionStartWall = Date.now(), pauseWall = 0, maxAway = 0, leftTold = false;
  var spamActive = false, spamLastClick = 0, petEndedAt = 0, startDone = false, entEndAt = 0;
  var lastPokeAt = -1e9, petCount = 0, petCountAt = -1e9, grudgeUntil = 0;
  var cursorTease = makeCursorTease();
  var EVQ = makeEventQueue();
  DSC.debug = typeof location !== "undefined" && /[?&]debug/.test(location.search);
  function systemLangHints() {
    var out = [];
    if (typeof navigator !== "undefined") {
      if (navigator.language) out.push(navigator.language);
      if (navigator.languages && navigator.languages.length) {
        for (var i = 0; i < navigator.languages.length; i++) out.push(navigator.languages[i]);
      }
    }
    try {
      if (typeof Intl !== "undefined" && Intl.DateTimeFormat) {
        var loc = Intl.DateTimeFormat().resolvedOptions().locale;
        if (loc) out.push(loc);
      }
    } catch (e) {}
    return out;
  }
  var LANG_LS = "dsc-lang", VALID_LANG = { auto: 1, en: 1, ru: 1, zh: 1 }, savedLang = null;
  try { var sl = root.localStorage && root.localStorage.getItem(LANG_LS); if (sl && VALID_LANG[sl]) savedLang = sl; } catch (e) {}
  var qLang = typeof location !== "undefined" && /[?&]lang=(en|ru|zh)\b/.exec(location.search);
  var langPref = qLang ? qLang[1] : (savedLang || "auto"), weLang = "";
  var lang = resolveLang(langPref, systemLangHints(), weLang);
  var lineAt = -1e9, lastSayKey = "";
  function applyLang() {
    var next = resolveLang(langPref, systemLangHints(), weLang);
    if (next !== lang) { lang = next; lineAt = -1e9; lastSayKey = ""; talkUntil = 0; bubbleUntil = 0; }
  }
  DSC.setLang = function (l) {
    var v = String(l || "").trim().toLowerCase();
    if (!VALID_LANG[v]) return;
    langPref = v;
    try { if (root.localStorage) root.localStorage.setItem(LANG_LS, v); } catch (e) {}
    applyLang();
  };
  DSC.setSystemLang = function (l) { weLang = l || ""; applyLang(); };
  DSC.getLang = function () { return lang; };
  DSC.speech = DSC.speech !== false;
  var AL = DSC.animLog = [], T0 = performance.now(); AL.lines = 0; AL.lineAnims = 0; AL.dropped = 0; AL.limited = 0;
  function logAnim(name, src, now, A) {
    var k = A.keys; if (AL.length >= 500) AL.shift(); AL.push({ t: now, name: name, src: src, dur: k[k.length - 1].t });
  }
  DSC.animStats = function (from) {
    var now = performance.now(), t0 = from || T0, L = AL.filter(function (a) { return a.t >= t0; }), by = {}, busy = 0, gaps = [];
    L.forEach(function (a, i) {
      by[a.src] = (by[a.src] || 0) + 1;
      busy += Math.min(a.dur, (L[i + 1] ? L[i + 1].t : now) - a.t);
      if (i) gaps.push((a.t - L[i - 1].t) / 1000);
    });
    var sec = (now - t0) / 1000, mean = gaps.length ? gaps.reduce(function (x, y) { return x + y; }, 0) / gaps.length : 0;
    return { sec: Math.round(sec), total: L.length, perMin: +(L.length / sec * 60).toFixed(1), bySrc: by, meanGap: +mean.toFixed(1),
             maxGap: +Math.max.apply(null, gaps.concat(0)).toFixed(1), busyPct: Math.round(busy / 10 / sec),
             lines: AL.lines, lineAnims: AL.lineAnims, droppedByClick: AL.dropped, limited: AL.limited,
             seq: L.map(function (a) { return Math.round((a.t - t0) / 1000) + "s " + a.src + ":" + a.name; }) };
  };

  // ---------------------------------------------------------------- layers
  var moodName = "chill", moodSince = performance.now(), moodF = face(MOODS.chill.face), localMood = null, localMoodUntil = 0, tuneMood = null;
  var bgMood = "chill", bgMoodAt = performance.now() + 600000 + Math.random() * 600000;
  var emo = null, emoUntil = 0, emoW = 0, emoF = face();         // current emotion face + weight
  var chor = null, idleAt = performance.now() + 45000 + Math.random() * 45000, talkUntil = 0, bubbleUntil = 0, talkT0 = 0, talkText = "", talkTimes = [], talkEv = [], lastC = {};
  var HIST_LS = "dsc-history", HIST = {}, LINE_HIST = {}, lastAnimName = "", glassesAt = null, histDirty = false, histSavedAt = performance.now();
  try {
    var h0 = root.localStorage && root.localStorage.getItem(HIST_LS);
    if (h0) {
      var loaded = histLoad(h0, performance.now(), Date.now(), HIST_TTL);
      HIST = loaded.anim; LINE_HIST = loaded.line; glassesAt = loaded.glassesAt;
    }
  } catch (e) {}
  function saveHist(force) {
    if (!histDirty) return;
    var now = performance.now();
    if (!force && now - histSavedAt < 60000) return;
    histDirty = false; histSavedAt = now;
    try {
      if (root.localStorage) root.localStorage.setItem(HIST_LS, JSON.stringify(histPack(HIST, LINE_HIST, glassesAt, now, Date.now(), HIST_TTL)));
    } catch (e) {}
  }
  if (typeof document !== "undefined" && document.addEventListener) {
    document.addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden") saveHist(true); });
  }
  root.addEventListener("beforeunload", function () { saveHist(true); });
  var act = null, actAt = performance.now() + 180000 + Math.random() * 120000, lastAct = "";
  var TB1 = { x: 0, y: 0, vx: 0, vy: 0 }, TB2 = { x: 0, y: 0, vx: 0, vy: 0 }, TB3 = { x: 0, y: 0, vx: 0, vy: 0 };   // talking body springs
  var TV = { mouth: 0, o: 0, w: 0, rest: 0, on: 0 }, VIS_OFF = { mouth: 0, o: 0, w: 0, rest: 0 };   // talking mouth, smoothed
  var poseUntil = 0;
  var tail = null, TAIL_SKIP = { mouth: 1, mouth_o: 1, mouth_w: 1, tongue: 1 };   // animation end face held after it finishes
  var emoTau = 0.25, emoSwitch = false, emoCarry = {}, lastE = null, emoMotion = true;   // fade time; blending a switch of emotion
  var emoB = {}, emoLoop = null, emoT0 = 0, emoStill = 1, emoPose = false, emoGrin = false, emoShow = "", lastEx = "";

  // the model's expressions for an emotion; a loop key's `show: "phase"` switches to the profile's "emotion@phase" list
  function showExpr(name, phase) {
    var em = root.DSC_PROFILE.emotions || {};
    DSC.api.express(name && ((phase && em[name + "@" + phase]) || em[name]));
  }
  function setEmotion(name, ms, motion) {
    var e = EMO[name] || EMO.calm, now = performance.now();
    HIST["emo:" + name] = now; histDirty = true;
    motion = motion !== false;
    emoTau = 0.25; if ((name !== emo || motion !== emoMotion) && emoW > 0.01) emoSwitch = true;   // the body blends over (onParams)
    emoMotion = motion;
    if (name !== emo) { emoLoop = e.loop || null; emoT0 = now; }   // the same emotion again keeps its loop running
    emo = name; emoUntil = now + ms; emoF = face(e.face);
    emoB = flatKey(e); emoStill = e.still == null ? 1 : e.still; emoGrin = !!e.grin;
    if (emoPose && !poseUntil) DSC.api.setPose("rest");
    emoPose = !!(e.pose && !poseUntil);                         // an animation's own hand pose wins
    if (emoPose) DSC.api.setPose(e.pose);
    emoShow = "";
  }
  // body part of the current emotion (held offset + its loop at this moment), weighted by w
  function emoBody(L, w) {
    var o = {}, i, k;
    for (i = 0; i < BODY_CH.length; i++) { k = BODY_CH[i]; o[k] = ((emoB[k] || 0) + (L ? L.body[k] : 0)) * w; }
    return o;
  }
  function playAnim(name, now, own, src) {                      // own: an animation not in ANIM (the entrance); src: who asked (the ?debug log)
    var A = own || ANIM[name];
    if (ANIM[name]) { HIST[name] = now; lastAnimName = name; histDirty = true; }
    if (ANIM[name] || own) logAnim(name, src || "?", now, A);
    if (tail && !tail.cut) tail.cut = now;
    if (!A) { chor = null; if (poseUntil) { poseUntil = 0; if (DSC.api) DSC.api.setPose("rest"); } return; }
    var sp = tuned(name, "speed"), sz = tuned(name, "size");
    var keys = A.keys.map(function (k) { var o = { t: k.t / sp }; for (var i = 0; i < CH.length; i++) o[CH[i]] = k[CH[i]] * (CH[i][0] === "m" ? 1 : sz); return o; });
    chor = { name: name, t0: now, L: animTrack(A, keys, lastC), face: null, scan: A.scan || 0,
             look: A.keys.some(function (k) { return k.ex || k.ey; }), dur: keys[keys.length - 1].t + 700 };
    // blink into a big head move, unless the animation shuts the eyes itself soon (shake_no blinked, half-opened and
    // shut again: "two animations fighting over the eyes")
    var shuts = A.keys.some(function (k) { return k.t < 900 && k.face && k.face.eyes < 0.5; }) || (A.face && A.face.eyes < 0.5);
    if (!shuts && Math.abs(keys[0].hx - (lastC.hx || 0)) > 12) blinkAt = Math.min(blinkAt, now + 80);
    if (shuts) eyesBusy = now + 1500;                            // and no random blink right before she shuts them
    if (A.prop && Math.random() < (A.propP == null ? 1 : A.propP)) wear(A.prop, chor.dur + 300);
    if (A.pose) { DSC.api.setPose(A.pose); poseUntil = now + chor.dur - 400; }
    else if (poseUntil) { poseUntil = 0; DSC.api.setPose("rest"); }
  }
  // `long` = intentional multi-minute wear (e.g. glasses activity): short wears of exclusive props won't knock it off.
  var propUntil = {}, longUntil = {};
  function wear(name, ms, long) {
    var api = DSC.api, now = performance.now(), P = root.DSC_PROFILE;
    if (!api || !api.setProp || (P.propsForBrain || Object.keys(P.props || {})).indexOf(name) < 0) return;
    if ((P.propsExclusive || []).some(function (g) { return g.indexOf(name) >= 0 && g.some(function (o) { return o !== name && longUntil[o] > now; }); })) return;
    if (name === "glasses") { glassesAt = now; histDirty = true; }
    api.setProp(name, true);
    if (long) propUntil[name] = longUntil[name] = now + ms; else propUntil[name] = Math.max(propUntil[name] || 0, now + ms);
  }
  function unwear(name) { if (DSC.api) DSC.api.setProp(name, false); delete propUntil[name]; delete longUntil[name]; }
  DSC.wear = wear; DSC.unwear = unwear;
  function react(name, anim, ms, motion) {
    var now = performance.now();
    if (name) setEmotion(name, ms, motion); else if (emo) emoUntil = now;   // one owner: a gesture keeps its own face
    playAnim(anim || null, now, null, "click");                     // null also cuts the previous animation
    idleAt = Math.max(idleAt, now + ms + 6000);
  }
  function cancelActivity(reason) {
    if (!act) return;
    if (act.name === "spinner") {
      unwear("spinner");
      if (chor && chor.name === "think") chor = null;
      act = null;
    } else if (act.name === "glasses") {
      if (reason === "glasses_off") { unwear("glasses"); act = null; }
    } else if (act.name === "doze") {
      if (emo === "dozing") { emo = null; emoUntil = 0; }
      act = null;
    } else {
      act = null;
    }
  }
  function startActivity(name, now, durOverride) {
    if (act) cancelActivity("replace");
    if (name === "glasses") {
      var gDur = durOverride || (60000 + Math.random() * 90000);
      act = { name: "glasses", t0: now, dur: gDur };
      wear("glasses", gDur + 2000, true);
      fireReact("act_glasses_on", {}, now, !!durOverride, { opp: true });
      idleAt = Math.max(idleAt, now + 15000);
    } else if (name === "spinner") {
      var sDur = durOverride || (12000 + Math.random() * 6000);
      act = { name: "spinner", t0: now, dur: sDur };
      wear("spinner", sDur + 300);
      playAnim("think", now, null, "act");
      idleAt = Math.max(idleAt, now + sDur + 15000);
    } else if (name === "doze") {
      var dDur = durOverride || (120000 + Math.random() * 120000);
      act = { name: "doze", t0: now, dur: dDur };
      setEmotion("dozing", dDur);
      idleAt = Math.max(idleAt, now + dDur + 10000);
    }
  }
  function propOn(name, now) {
    if (DSC.api && DSC.api.getProps) {
      var gp = DSC.api.getProps();
      if (name in gp) return !!gp[name];
    }
    return propUntil[name] > now;
  }
  DSC.activity = function () { return act ? act.name : null; };
  DSC.startActivity = function (name, dur) { return startActivity(name, performance.now(), dur); };
  // Poke: zone reaction (CLICK pair) + a line from POKE_SAY.
  function poke(zone, now, force) {
    if (act && act.name === "doze") {
      act = null;
      fireReact("wake_poke", { zone: zone }, now, force, { replace: true, user: true, react: true, interrupt: true });
      return;
    }
    if (act && act.name === "spinner") cancelActivity("poke");
    if ((zone === "head" || zone === "eyes" || zone === "face") && propOn("bowl", now) && eventReady("prop_bowl", now, 8000)) {
      wear("bowl", 4500);
      fireReact("prop_bowl", { zone: zone }, now, force, { replace: true, user: true, react: true, interrupt: true });
      return;
    }
    if (force || !(spamActive && clicks.length >= 4)) {
      if ((zone === "eyes" || zone === "face") && propOn("glasses", now) && eventReady("prop_glasses", now, 8000)) {
        fireReact("prop_glasses", { zone: zone }, now, force, { replace: true, user: true, react: true, interrupt: true });
        return;
      }
    }
    var cross = S.irritation > 0.45 || moodName === "grumpy";
    var z = CLICK[zone] || CLICK.face, def = cross ? z.cross : z.ok;
    var rms = (ANIM[def[1]] ? ANIM[def[1]].keys[ANIM[def[1]].keys.length - 1].t : 3500) + 900;
    // Do not restart an active poke reaction on rapid clicks; just extend the emotion.
    var busy = (chor && chor.react && now - chor.t0 < chor.dur) ||
               (!force && !cross && emo === "flustered" && now < emoUntil) ||
               (!force && spamActive && (emo || chor) && now - (EV_AT.spam || 0) < 2500);
    if (busy && !(cross && chor && chor.react && !chor.cross)) {
      if (emo) emoUntil = Math.max(emoUntil, now + rms);
      idleAt = Math.max(idleAt, now + rms + 6000);
    } else {
      var pEmo = def[0], pAnim = def[1];
      if (def[0] === "flustered" && def[1] === "cover") {
        // Alternate emotion-only flustered (with its look loop) and cover.
        var ci = pickReact(CHEST_OK, RLAST.chest_ok || (RLAST.chest_ok = []), {}, now, {
          recent: function (k) { return HIST[k] != null && now - HIST[k] < RECENT_MS; },
          hist: HIST, rnd: Math.random
        });
        var cr = CHEST_OK[ci];
        pEmo = cr.emo || null; pAnim = cr.anim || null;
        if (pEmo && !pAnim) rms = 3500;
      }
      react(pEmo, pAnim, rms);
      if (chor) { chor.react = true; chor.cross = cross; }
      if (def[2]) wear(def[2], 6000);
      var key = pickLine(POKE_SAY, { mood: moodName, irrit: S.irritation, zone: zone });
      if (key) say(key, now, force, "user");
      DSC.lastEvent = { name: "poke", row: key || "-", anim: pAnim || pEmo, say: key || "", at: now };
    }
  }
  function talk(text, now) {
    talkText = text; talkTimes = typeTimes(text); talkT0 = now;
    talkUntil = now + (talkTimes[talkTimes.length - 1] || 0);
    talkEv = talkBeats(text, talkTimes);
  }
  DSC.talk = function (text) { talk(text, performance.now()); };
  DSC.stopSpeech = function () {
    talkUntil = 0; bubbleUntil = 0; talkText = ""; talkTimes = []; talkEv = [];
    if (DSC.hideBubble) DSC.hideBubble();
  };
  function say(key, now, force, tier, interrupt) {
    var L = linesFor(root.DSC_LINES, lang, key), api = DSC.api;
    if (!L || !L.length || !DSC.bubble) return false;
    if (!canSay(now, lineAt, talkUntil, tier || "active", {
      allowed: DSC.speech !== false,
      force: !!force, tuning: !!DSC.tuning, editing: !!DSC.editing,
      dragging: !!(api && api.dragging && api.dragging()),
      key: key, lastKey: lastSayKey, interrupt: !!interrupt, bubbleUntil: bubbleUntil
    })) return false;
    var text = pickSayLine(L, LINE_HIST, now, LINE_GAP, Math.random);
    LINE_HIST[text] = now; histDirty = true; lineAt = now; lastSayKey = key;
    talk(text, now);
    var bms = Math.max(3000 + text.length * 75, (talkTimes[talkTimes.length - 1] || 0) + 2800);
    bubbleUntil = now + bms;
    DSC.bubble(text, bms);
    return true;
  }
  function canFireReact(name, now, opts) {
    opts = opts || {};
    if (!REACT[name]) return false;
    if (!opts.replace && chor) return false;
    if (!opts.allowEmo && !opts.replace && emo) return false;
    if (!opts.allowDance && danceS > 0.05) return false;
    if (!opts.user && now - reactAt < 5000) return false;
    return true;
  }
  function fireReact(name, data, now, force, opts) {
    opts = opts || {};
    if (!REACT[name]) return false;
    if (!force && !canFireReact(name, now, opts)) return false;
    if (!force && PASSIVE_SAY[name] && DSC.speech !== false) {
      var api = DSC.api;
      if (!canSay(now, lineAt, talkUntil, "passive", {
        allowed: true, force: false, tuning: !!DSC.tuning, editing: !!DSC.editing,
        dragging: !!(api && api.dragging && api.dragging())
      })) return false;
    }
    var p = reactPick(name, data || {}, now);
    if (!p) return false;
    var ms = p.ms || (p.anim && ANIM[p.anim] ? ANIM[p.anim].keys[ANIM[p.anim].keys.length - 1].t : 3500) + 900;
    react(p.emo, p.anim, ms);
    if (opts.react && chor) { chor.react = true; chor.cross = true; }
    if (p.prop && (p.prop !== "glasses" || force || glassesOk(now, glassesAt))) wear(p.prop, ms + 1500);
    if (p.pose && DSC.api) { DSC.api.setPose(p.pose); poseUntil = now + ms - 400; }
    if (p.look && DSC.lookTo) DSC.lookTo(p.look[0], p.look[1], ms);
    var tier = PASSIVE_SAY[name] ? "passive" : opts.user ? "user" : "active";
    if (p.say) say(p.say, now, force, tier, opts.interrupt);
    EV_AT[name === "near_fast" ? "near" : name === "pet_repeat" ? "pet" : name] = now;
    reactAt = lastReactAt = now;
    if (opts.opp) idleAt = Math.max(idleAt, now + ms + 15000);
    DSC.lastEvent = { name: name, row: p.row, anim: p.anim || p.emo, say: p.say || "", at: now };
    return true;
  }
  // Dev hooks for ?tune.
  DSC.play = function (name) { var now = performance.now(); playAnim(name, now, null, "tune"); idleAt = now + 60000; };
  DSC.event = function (name, data) {
    var now = performance.now();
    if (name === "poke") { poke((data && data.zone) || "face", now, true); return true; }
    return fireReact(name, data || {}, now, true);
  };
  DSC.tuneMood = function (m) { tuneMood = MOODS[m] ? m : null; };
  DSC.preview = function (J, ms) {
    var now = performance.now(); lastC = {};
    playAnim(J.name || "edit", now, prepAnim(J), "tune"); idleAt = now + 60000;
    if (chor && ms != null) chor.hold = Math.min(ms, chor.dur);
  };
  DSC.stopPreview = function () { chor = null; };

  // Authored animations listed in animations/index.json join ANIM ("entrance_<side>" overrides built-in entrance).
  DSC.animSrc = {};
  function getJSON(url, ok) {
    var x = new XMLHttpRequest(); x.open("GET", url);
    x.onload = function () { if (x.status && x.status !== 200) return; try { ok(JSON.parse(x.responseText)); } catch (e) {} };
    x.send();
  }
  DSC.addAnim = function (name, J) { DSC.animSrc[name] = J; ANIM[name] = prepAnim(J); };
  getJSON("animations/index.json", function (names) {
    (names || []).forEach(function (n) {
      getJSON("animations/" + n + ".json", function (J) {
        DSC.addAnim(n, J); root.dispatchEvent(new CustomEvent("dsc-anim", { detail: n }));
      });
    });
  });

  // ---------------------------------------------------------------- entrance (on start)
  // She comes in from off screen: from the bottom (peeks up over the edge, looks around, then pops up with a little
  // "ta-da") or from a side (leans in around the edge with her head first, looks at you, then slides in with a bob
  // and an overshoot). The whole figure is moved by an offset track (screen heights, the same spline as animations);
  // her head/body/face play as an animation on top. f: DSC.api.frame() (where she stands without any offset).
  function entrance(side, f) {
    var sh = f.sh, s = side === "left" ? -1 : 1, out, peek, A, off;
    if (side === "bottom") {
      out = (f.sh - f.faceY) / sh + 0.5; peek = (0.86 * sh - f.faceY) / sh;
      off = [[0, 0, out], [700, 0, peek], [2400, 0, peek + 0.01], [2750, 0, peek + 0.05], [3150, 0, -0.035], [3500, 0, 0.012], [3900, 0, 0]];
      A = { scan: 0.7, face: { smile: 0.5 }, keys: [
        { t: 700, head: [0, 8, 0], body: [0, 0, 4], look: [0, 0.3], face: { eyes: 1.15 } },
        { t: 1350, head: [-16, 8, -6], body: [-6, -6, 4], look: [-0.8, 0.2] },
        { t: 2050, head: [16, 8, 6], body: [6, 6, 4], look: [0.8, 0.2] },
        { t: 2500, head: [0, 4, 0], body: [0, 0, 2], look: [0, 0] },
        { t: 2750, head: [0, -4, 0], body: [0, 0, -8], look: [0, 0] },
        { t: 3150, head: [0, 10, 6], body: [0, 4, 14], lean: -6, face: { eyes: 0, eye_smile: 1, smile: 1, mouth: 0.6, mouth_w: 0.6 } },
        { t: 3500, head: [0, 0, 2], body: [0, 1, -4] },
        { t: 3900, head: [0, 1, 0], body: [0, 0, 1], face: { eyes: 1, eye_smile: 0.4, smile: 0.7, mouth: 0, mouth_w: 0 } }] };
    } else {
      // f.faceX + x*sh = where her face ends up; hidden ~0.65 screen heights past the edge, peeking ~0.12 inside it
      var edge = s > 0 ? f.sw : 0;
      out = (edge - f.faceX) / sh + 0.65 * s; peek = (edge - f.faceX) / sh - 0.13 * s;
      off = [[0, out, 0], [800, peek, 0.01], [1900, peek + 0.01 * s, 0.01], [2200, peek + 0.05 * s, 0.015],
             [2700, peek * 0.45, -0.012], [3150, -0.03 * s, 0.006], [3550, 0.008 * s, 0], [3950, 0, 0]];
      A = { scan: 0.6, face: { smile: 0.5 }, keys: [
        { t: 800, head: [-8 * s, 2, -18 * s], body: [-8 * s, -20 * s, -4], look: [-0.4 * s, 0], face: { eyes: 1.15 } },
        { t: 1500, head: [-6 * s, 3, -20 * s], body: [-8 * s, -21 * s, -4], look: [0, 0], face: { eye_smile: 0.5, smile: 0.8 } },
        { t: 1900, head: [-7 * s, 2, -19 * s], body: [-8 * s, -20 * s, -4], look: [0, 0] },
        { t: 2200, head: [-4 * s, 0, -14 * s], body: [-6 * s, -15 * s, -7] },
        { t: 2700, head: [2 * s, 4, 6 * s], body: [2 * s, 8 * s, 8] },
        { t: 3150, head: [3 * s, 2, 9 * s], body: [3 * s, 11 * s, -3], face: { eyes: 0, eye_smile: 1, smile: 1 } },
        { t: 3550, head: [-1 * s, 1, -2 * s], body: [-1 * s, -3 * s, 2] },
        { t: 3950, head: [0, 1, 0], body: [0, 0, 0], face: { eyes: 1, eye_smile: 0.4, smile: 0.7 } }] };
    }
    A.keys = A.keys.map(flatKey);
    var ok = off.map(function (o) { return flatKey({ t: o[0], head: [o[1] * 1000, o[2] * 1000, 0] }); });
    return { anim: A, off: { keys: ok, track: faceTrack({ keys: ok }, ok), dur: ok[ok.length - 1].t, once: true } };
  }
  var ent = null;                                                // the running entrance: {off, t0}
  DSC.entrance = function (side) {
    var f = DSC.api && DSC.api.frame && DSC.api.frame(); if (!f || !(f.sh > 0)) return false;
    side = side || ["bottom", "left", "right"][Math.floor(Math.random() * 3)];
    var now = performance.now();
    if (ANIM["entrance_" + side]) {                              // authored animation with its own move keys
      var EA = adaptEntrance(ANIM["entrance_" + side], side, f);
      lastC = {}; playAnim("entrance_" + side, now, EA, "entrance");
      var b0 = loopAt(chor.L, 0).body; DSC.api.place(b0.mx * f.sw / f.sh, b0.my, 0);
      idleAt = Math.max(idleAt, now + chor.dur + 5000); lookAt = now + chor.dur;
      DSC.lastEntrance = { side: side, t: now };
      return side;
    }
    var E = entrance(side, f);
    playAnim("entrance", now, E.anim, "entrance"); ent = { off: E.off, t0: now };
    var o0 = loopAt(E.off, 0).body; DSC.api.place(PS.x + o0.hx / 1000, PS.y + o0.hy / 1000, PSs);   // off screen right away
    idleAt = Math.max(idleAt, now + 9000); lookAt = now + 5000;
    DSC.lastEntrance = { side: side, t: now };
    return side;
  };

  // a built-in entrance exported as an authored animation (offset track sampled into move keys)
  DSC.entranceDraft = function (side) {
    var f = DSC.api.frame(), E = entrance(side, f), A = E.anim, L = animTrack(A, A.keys, null), r = function (v, d) { return Math.round(v * d) / d; };
    var ts = A.keys.map(function (k) { return k.t; }).concat(E.off.keys.map(function (k) { return k.t; }));
    ts = ts.filter(function (t, i) { return ts.indexOf(t) === i; }).sort(function (a, b) { return a - b; });
    var keys = ts.map(function (t) {
      var b = loopAt(L, t).body, o = loopAt(E.off, t).body, k = A.keys.filter(function (q) { return q.t === t; })[0];
      var K = { t: t, head: [r(b.hx, 10), r(b.hy, 10), r(b.hz, 10)], body: [r(b.bx, 10), r(b.bz, 10), r(b.by, 10)], lean: r(b.lean, 10),
                look: [r(b.ex, 100), r(b.ey, 100)], move: [r(o.hx / 1000 * f.sh / f.sw, 1000), r(o.hy / 1000, 1000)] };
      if (k && k.face) K.face = k.face;
      return K;
    });
    return { name: "entrance_" + side, scan: A.scan, face: A.face, keys: keys };
  };

  // tuning/testing: show an emotion for ms (default 6 s)
  DSC.feel = function (name, ms) { setEmotion(name, ms || 6000); idleAt = performance.now() + (ms || 6000) + 3000; };
  // tuning/testing: look somewhere now (x -1 left..1 right, y -0.4 up..0.6 down) and hold it for ms
  DSC.lookTo = function (x, y, ms) { lookX = x; lookY = y; lookAt = performance.now() + (ms || 4000); };

  // ---------------------------------------------------------------- inputs
  function markActive() {
    var w = Date.now(), g = (w - lastActiveWall) / 1000;
    if (g > maxAway) maxAway = g;
    if (g >= 900) sessionStartWall = w;
    lastActiveWall = w;
  }
  var PET_EV = { pet: 1, pet_repeat: 1, poke_then_pet: 1, pet_end: 1, grudge_pet: 1 };
  root.addEventListener("dsc-click", function (ev) {
    if (!started || ent || (chor && chor.name.indexOf("entrance") === 0)) return;
    markActive();
    var now = performance.now();
    clicks.push(now); lastInput = now; lastPokeAt = now; jolt = 1;
    lastReactAt = now;
    S.pet = 0; petTravel = 0; petTold = false; petEndedAt = 0;
    for (var qi = EVQ.length - 1; qi >= 0; qi--) if (PET_EV[EVQ[qi].name]) EVQ.splice(qi, 1);
    clicks = clicks.filter(function (c) { return now - c < 4000; });
    if (clicks.length >= 4) {
      S.irritation = clamp(S.irritation + 0.3, 0, 1);
    }
    if (S.irritation > 0.8) {
      grudgeUntil = now + 120000;
      if (!localMood) { localMood = "grumpy"; localMoodUntil = now + 90000; }
    }
    if (clicks.length >= 4 && !spamActive && eventReady("spam", now, 60000) && !DSC.tuning && !DSC.editing) {
      // Repeat spam while still holding a grudge escalates straight to menacing.
      if (now < grudgeUntil) S.irritation = Math.max(S.irritation, 0.75);
      spamActive = true; spamLastClick = now; grudgeUntil = now + 120000;
      fireReact("spam", { zone: ev.detail }, now, false, { replace: true, user: true, react: true, interrupt: true });
      return;
    }
    if (spamActive) spamLastClick = now;
    poke(ev.detail, now);
  });
  root.addEventListener("pointermove", function () { markActive(); lastInput = performance.now(); });
  root.addEventListener("pointerdown", function () { markActive(); lastInput = performance.now(); });
  // WE audio listener (~30 Hz, 128 bins) and WE Media Integration (SMTC) registered immediately.
  var GR = DSC.groove = makeGroove();
  function onAudio(a) { GR.feed(a, performance.now()); }
  function hookAudio() { if (!root.wallpaperRegisterAudioListener) return false; root.wallpaperRegisterAudioListener(onAudio); return true; }
  if (!hookAudio()) root.addEventListener("load", hookAudio);

  var MEDIA = DSC.media = makeMediaState();
  function playingState() {
    var mi = root.wallpaperMediaIntegration;
    if (!mi) return 1;
    return mi.PLAYBACK_PLAYING != null ? mi.PLAYBACK_PLAYING : mi.playback && mi.playback.PLAYING != null ? mi.playback.PLAYING : 1;
  }
  function handleMediaEvent(evName, now) {
    if (!evName || DSC.tuning || DSC.editing || pauseWall || DSC.paused) return;
    if (evName === "track_skip" && eventReady("track_skip", now, 120000)) {
      enqueueEvent(EVQ, "track_skip", {}, 2, now, { allowDance: true, user: true });
    } else if (evName === "app_video" && eventReady("app_video", now, 1800000)) {
      enqueueEvent(EVQ, "app_video", {}, 2, now, { user: true });
    }
  }
  DSC.onMediaStatus = function (ev) { mediaOnStatus(MEDIA, ev); };
  DSC.onMediaPlayback = function (ev) {
    handleMediaEvent(mediaOnPlayback(MEDIA, ev, playingState()), performance.now());
  };
  DSC.onMediaProps = function (ev) {
    var now = performance.now(), prevTitle = MEDIA.title;
    handleMediaEvent(mediaOnProps(MEDIA, ev, now), now);
    if (MEDIA.title !== prevTitle && !MEDIA.hasAlbum) { GR.conf = 0; GR.musicStrict = false; }
  };
  // Delay SMTC subscription ~1.5 s after dsc-ready and skip StatusListener so brief desktop flashes don't hit WE's WebWallpaper::Destroy UAF.
  var mediaHooked = { p: false, m: false }, mediaHookTimer = 0;
  function hookMedia() {
    if (!mediaHooked.p && root.wallpaperRegisterMediaPlaybackListener) { mediaHooked.p = true; root.wallpaperRegisterMediaPlaybackListener(DSC.onMediaPlayback); }
    if (!mediaHooked.m && root.wallpaperRegisterMediaPropertiesListener) { mediaHooked.m = true; root.wallpaperRegisterMediaPropertiesListener(DSC.onMediaProps); }
    return mediaHooked.p && mediaHooked.m;
  }
  function cancelMediaHook() { if (mediaHookTimer) { clearTimeout(mediaHookTimer); mediaHookTimer = 0; } }
  function scheduleMediaHook() {
    if (mediaHookTimer || (mediaHooked.p && mediaHooked.m) || pauseWall || DSC.paused) return;
    if (!root.wallpaperRegisterMediaPlaybackListener && !root.wallpaperRegisterMediaPropertiesListener) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    if (typeof setTimeout !== "function") return;
    mediaHookTimer = setTimeout(function () {
      mediaHookTimer = 0;
      if (pauseWall || DSC.paused || (typeof document !== "undefined" && document.visibilityState === "hidden")) return;
      hookMedia();
    }, 1500);
  }
  root.addEventListener("dsc-ready", scheduleMediaHook);
  root.addEventListener("pagehide", cancelMediaHook);
  root.addEventListener("beforeunload", cancelMediaHook);
  if (typeof document !== "undefined" && document.addEventListener) {
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "hidden") cancelMediaHook(); else scheduleMediaHook();
    });
  }

  function onResumeGap(awaySec, now, nowWall) {
    if (awaySec >= 30) {
      S.music = 0; danceS = 0; musicTold = false; quietSince = now; GR.reset();
      lastReactAt = lastInput = now; reactAt = now - 5000; lastActiveWall = nowWall; leftTold = false;
      EVQ.length = 0; nearPending = false; petEndedAt = 0; spamActive = false;
      var awayMs = awaySec * 1000;
      if (act) {
        if ((now - act.t0) + awayMs >= act.dur) {
          if (act.name === "glasses") unwear("glasses");
          else if (act.name === "spinner") { unwear("spinner"); if (chor && chor.name === "think") chor = null; }
          else if (act.name === "doze" && emo === "dozing") { emo = null; emoUntil = 0; }
          act = null;
        } else {
          act.t0 -= awayMs;
        }
      }
      for (var pk in propUntil) {
        propUntil[pk] -= awayMs;
        if (propUntil[pk] <= now) { if (DSC.api) DSC.api.setProp(pk, false); delete propUntil[pk]; }
      }
      for (var lk in longUntil) {
        longUntil[lk] -= awayMs;
        if (longUntil[lk] <= now) delete longUntil[lk];
      }
      actAt = Math.max(actAt, now + 20000);
      idleAt = Math.max(idleAt, now + 15000);
    }
    if (awaySec >= 60) DSC.stopSpeech();
    if (awaySec >= 900) sessionStartWall = nowWall;
    if (awaySec >= 1800) {
      if (awaySec > maxAway) maxAway = awaySec;
      lineAt = -1e9;
    }
  }
  DSC.onPause = function (paused) {
    if (paused) {
      if (!pauseWall) pauseWall = Date.now();
      cancelMediaHook();
      DSC.stopSpeech();
      EVQ.length = 0; nearPending = false; petEndedAt = 0; spamActive = false;
      saveHist(true);
    } else {
      var nowWall = Date.now(), awaySec = pauseWall ? (nowWall - pauseWall) / 1000 : 0;
      pauseWall = 0; lastT = 0; lastFrameWall = nowWall;
      scheduleMediaHook();
      onResumeGap(awaySec, performance.now(), nowWall);
    }
  };

  // Dev helper: ?music=<path> feeds local audio file in browser.
  var devMusic = typeof location !== "undefined" && /[?&]music=([^&]+)/.exec(location.search);
  if (devMusic) root.addEventListener("pointerdown", function startDev() {
    root.removeEventListener("pointerdown", startDev);
    var el = new Audio(decodeURIComponent(devMusic[1])), ac = new AudioContext(), an = ac.createAnalyser();
    an.fftSize = 2048; an.smoothingTimeConstant = 0; ac.createMediaElementSource(el).connect(an); an.connect(ac.destination); el.loop = true; el.play(); DSC.devAudio = { el: el, ac: ac };
    var db = new Float32Array(1024), hz = ac.sampleRate / 2048, mean = 1e-3, frame = new Array(128);
    setInterval(function () {
      an.getFloatFrequencyData(db);
      var sum = 0;
      for (var b = 0; b < 64; b++) {
        var i0 = Math.floor(40 * Math.pow(400, b / 64) / hz), i1 = Math.max(i0 + 1, Math.ceil(40 * Math.pow(400, (b + 1) / 64) / hz)), v = 0;
        for (var i = i0; i < i1; i++) v += Math.pow(10, db[i] / 20);
        frame[b] = v / (i1 - i0); sum += frame[b];
      }
      mean += (sum / 64 - mean) * 0.01;
      for (b = 0; b < 64; b++) frame[64 + b] = frame[b] = frame[b] * 0.003 / mean;
      onAudio(frame);
    }, 33);
  });

  // ---------------------------------------------------------------- loop
  var gx = 0, gy = 0, lastT = 0, px = 0, py = 0, spd = 0, danceS = 0, jolt = 0, joltS = 0;
  var blinkAt = 0, blinkEnd = 0, eyesBusy = 0, eyesPrev = 1, lookAt = 0, lookX = 0, lookY = 0, lx = 0, ly = 0, dbgAt = 0, dbgEl = null;
  var nearPrev = false, nearSince = 0, nearPending = false, nearFast = false, wasInside = false;
  var cursorLook = DSC.cursorLook = makeCursorLook();           // inspectable with ?debug
  var musicTold = false, quietSince = 0, petTold = false, petX = 0, petTravel = 0;
  var nt = 0, chW = 0, perSide = 1, qBase = 0, pBase = 0;
  var IL = makeIdle(Math.random);
  var Fs = {}, fol = { x: 0, y: 0, z: 0 };                         // smoothed face; lagged head the torso follows
  var LS = { x: 0, y: 0, vx: 0, vy: 0 }, antUntil = 0, antX = 0, antY = 0;   // look-around spring + anticipation
  // in-space movement: x/y = how far the whole figure goes with her head roll+turn / sinking, s = scale when leaning
  // in fully, w/z = spring (lower w = later, lower z = more overshoot)
  var SPACE = { x: 0.7, y: 1, s: 0.01, w: 5, z: 0.55, lx: 0.11, ly: 0.065 }, PS = { x: 0, y: 0, vx: 0, vy: 0 }, PSs = 0;   // tuned in ?tune
  DSC.SPACE = SPACE;
  var started = false;                                          // the entrance played
  var HW = 0, EW = 0, AE = { x: 0, y: 0 }, SC = { x: 0, y: 0 }, sacAt = 0, sacX = 0, sacY = 0, lkPrev = { x: 0, y: 0 };   // animation-owned eyes, saccades   // nt: mood-scaled time for the idle noise

  DSC.onParams = function (now) {
    var api = DSC.api;
    if (!api || !DSC.enabled) return;
    if (!lastT && api.getPose() !== "rest") { poseUntil = 0; api.setPose("rest"); }    // start with hands down; poses come from animations
    var dt = lastT ? Math.max(0.001, Math.min(0.1, (now - lastT) / 1000)) : 0.016; lastT = now;
    var t = now / 1000, m = api.mouse, mdl = api.model;

    // mouse speed (px/s, smoothed) and petting = slow movement over the head
    // Reset velocity when the pointer is outside or just re-entered so crossing monitor/window edges never spikes speed.
    var d = 0;
    if (!m.inside) { px = py = 0; spd = 0; }
    else if (!wasInside) { px = m.x; py = m.y; spd = 0; }
    else {
      d = Math.hypot(m.x - px, m.y - py); px = m.x; py = m.y;
      spd += (d / dt - spd) * 0.1;
    }
    var H = root.DSC_PROFILE.head, P = root.DSC_PROFILE.pet || H;
    var hx = mdl.x + mdl.width * (P.x0 + P.x1) / 2, hw = mdl.width * (P.x1 - P.x0);
    var head = m.inside && Math.abs(m.x - hx) < hw / 2 && m.y > mdl.y + mdl.height * P.y0 && m.y < mdl.y + mdl.height * P.y1;
    if (!head) petTravel = 0;
    else if (wasInside) petTravel += d;
    var petting = head && petTravel >= 45 && spd > 20 && spd < 2500 && !(chor && chor.react);
    // where the hand is over her head, -1 (left) .. 1 (right); the head follows it while she's being petted
    // (it froze where the hand left, mid-swing, so the head stopped dead: now it eases back to the middle instead,
    // and follows a bit slower so long strokes don't wag it)
    var petT = petting ? clamp((m.x - hx) / (hw * 0.42), -1, 1) : 0;
    petX += (petT - petX) * (1 - Math.exp(-dt / (petting ? 0.3 : 1.2)));

    // Tighter face-reaction box (cp.close); slow entry requires 1100 ms dwell, near_fast requires wasInside, shared 90 s gate.
    var cp = cursorPoint(m, mdl, H), nearNow = cp.close;
    if (nearNow && !nearPrev) { nearSince = now; nearPending = true; nearFast = wasInside && spd > 2800; }
    if (!nearNow || now - nearSince > 2500 || !eventReady("near", now, 90000)) nearPending = false;
    if (nearPending && !petting && S.pet <= 0.25 && !DSC.tuning && !DSC.editing && started && !ent && now > talkUntil + 600 &&
        !(api.dragging && api.dragging())) {
      var evName = nearFast ? "near_fast" : "near";
      if ((nearFast || now - nearSince >= 1100) && eventReady("near", now, 90000)) {
        enqueueEvent(EVQ, evName, {}, 1, now, { opp: true });
        nearPending = false;
      }
    }
    nearPrev = nearNow; wasInside = !!m.inside;
    var teaseBlocked = !!(petting || S.pet > 0.25 || chor || ent || !started || DSC.tuning || DSC.editing || now < talkUntil + 600 ||
      danceS > 0.05 || (api.dragging && api.dragging()));
    var teased = cursorTeaseStep(cursorTease, now, cp, hw, spd, teaseBlocked);
    if (cursorTease.flips >= 1) { nearPending = false; cursorLook.spent = false; cursorLook.readyAt = 0; }
    if (teased && eventReady("cursor_tease", now, 90000)) {
      enqueueEvent(EVQ, "cursor_tease", {}, 3, now, { user: true });
    }

    // ---- state
    var idleSec = (now - lastInput) / 1000;
    var wallNow = Date.now(), wallGap = (wallNow - lastFrameWall) / 1000;
    lastFrameWall = wallNow;
    if (wallGap > 60) {
      onResumeGap(wallGap, now, wallNow);
      idleSec = (now - lastInput) / 1000;
    }
    S.pet += ((petting ? 1 : 0) - S.pet) * dt * (petting ? 0.6 : 0.25);
    S.irritation = clamp(S.irritation - 0.03 * dt, 0, 1);
    var hasMusic = !!DSC.tuneDance || !!DSC.devAudio || mediaIsMusic(MEDIA, GR.musicStrict);
    var playing = !!DSC.tuneDance || GR.playing(now, hasMusic);
    if (playing && S.music === 0) GR.reset();
    S.music = clamp(S.music + (playing ? dt * 0.6 : -dt * 0.1), 0, 1);
    if (!petTold && S.pet > 0.6) {
      petTold = true; petEndedAt = 0; lastReactAt = now;
      if (!DSC.tuning && !DSC.editing) {
        if (now < grudgeUntil || moodName === "grumpy") {
          if (eventReady("grudge_pet", now, 45000)) {
            grudgeUntil = 0; lastPokeAt = -1e9;
            if (localMood === "grumpy") localMood = null;
            S.irritation = Math.min(S.irritation, 0.2);
            enqueueEvent(EVQ, "grudge_pet", {}, 3, now, { replace: true, user: true, allowEmo: true, allowDance: true, interrupt: true });
          }
        } else if (now - lastPokeAt < 25000 && eventReady("poke_then_pet", now, 45000)) {
          lastPokeAt = -1e9;
          enqueueEvent(EVQ, "poke_then_pet", {}, 3, now, { replace: true, user: true, allowEmo: true, allowDance: true, interrupt: true });
        } else {
          if (now - petCountAt > 180000) petCount = 0;
          petCount++; petCountAt = now;
          if (eventReady("pet", now, 35000)) {
            enqueueEvent(EVQ, petCount >= 2 ? "pet_repeat" : "pet", {}, 3, now, { replace: true, user: true, allowEmo: true, allowDance: true });
          }
        }
      }
    } else if (petTold && S.pet < 0.2) { petTold = false; petEndedAt = now; }
    if (petEndedAt && now - petEndedAt >= 2000 && S.pet < 0.25) {
      petEndedAt = 0;
      if (eventReady("pet_end", now, 60000) && !DSC.tuning && !DSC.editing) {
        enqueueEvent(EVQ, "pet_end", {}, 3, now, { user: true });
      }
    }
    if (spamActive && now - spamLastClick >= 10000) {
      spamActive = false;
      if (eventReady("spam_end", now, 60000) && !DSC.tuning && !DSC.editing) {
        enqueueEvent(EVQ, "spam_end", {}, 3, now, { user: true });
      }
    }
    // Debounce music_stop so gaps between tracks do not end the dance session.
    if (S.music > 0.05) quietSince = now;
    if (!musicTold && S.music > 0.9 && !DSC.tuneDance) {
      musicTold = true; lastReactAt = now;
      if (eventReady("music_start", now, 120000) && !DSC.tuning && !DSC.editing) {
        enqueueEvent(EVQ, "music_start", {}, 2, now, { allowDance: true, user: true });
      }
    } else if (musicTold && now - quietSince > 25000) {
      musicTold = false;
      if (eventReady("music_stop", now, 300000) && !DSC.tuning && !DSC.editing) {
        enqueueEvent(EVQ, "music_stop", {}, 2, now, {});
      }
    }
    if (idleSec < 10) {
      leftTold = false;
      var retEv = returnEventFor(maxAway);
      if (retEv && started && !ent && !DSC.tuning && !DSC.editing) {
        enqueueEvent(EVQ, retEv, { away: Math.round(maxAway) }, 2, now, { replace: true, allowEmo: true, allowDance: true });
        maxAway = 0;
      } else if (maxAway > 0 && !retEv) maxAway = 0;
    }
    if (idleSec >= 480 && !leftTold && started && !ent && !DSC.tuning && !DSC.editing && eventReady("leave", now, 120000)) {
      leftTold = true; enqueueEvent(EVQ, "leave", {}, 2, now, {});
    }
    if (started && !ent && !DSC.tuning && !DSC.editing && !(api.dragging && api.dragging())) {
      if (!startDone && DSC.lastEntrance && !chor) {
        if (!entEndAt) entEndAt = now;
        if (now - entEndAt >= 900) { startDone = true; enqueueEvent(EVQ, "start", {}, 1, now, { opp: true }); }
      }
      if (!chor && !emo && danceS < 0.05 && now > talkUntil + 1000) {
        if (nightNow() && now - T0 > 60000 && eventReady("night", now, 1200000)) {
          enqueueEvent(EVQ, "night", {}, 1, now, { opp: true });
        }
        if (wallNow - sessionStartWall >= 7200000 && eventReady("long_session", now, 7200000)) {
          enqueueEvent(EVQ, "long_session", {}, 1, now, { opp: true });
        }
        if (S.music < 0.05 && now - lastReactAt >= 480000 && eventReady("silence", now, 600000) && (DSC.speech === false || now - lineAt >= 60000)) {
          enqueueEvent(EVQ, "silence", {}, 1, now, { opp: true });
        }
        if (S.music < 0.05 && now - lastReactAt >= 1800000 && eventReady("bored_deep", now, 1200000) && (DSC.speech === false || now - lineAt >= 60000)) {
          enqueueEvent(EVQ, "bored_deep", {}, 1, now, { opp: true });
        }
      }
    }
    var eT = clamp(energyTarget(new Date().getHours(), idleSec) + S.music * 0.3, 0, 1);
    S.energy += (eT - S.energy) * dt * (eT > S.energy ? 1.5 : 1 / 40);

    // ---- mood: sleep -> grudge -> music/pet -> random bg drift
    if (localMood && now > localMoodUntil) localMood = null;
    if (now >= bgMoodAt) { bgMood = nextBgMood(bgMood, Math.random); bgMoodAt = now + 600000 + Math.random() * 600000; }
    var want = pickMood(moodName, S, localMood, tuneMood, bgMood);
    if (want !== moodName) { moodName = want; moodSince = now; }
    var M = MOODS[moodName], mf = face(M.face), k;
    var km = 1 - Math.exp(-dt / 2);
    for (k in mf) moodF[k] += (mf[k] - moodF[k]) * km;

    // ---- emotion: holds for its time, then fades back to the mood
    if (emo && now > emoUntil) { emo = null; if (emoPose && !poseUntil) DSC.api.setPose("rest"); emoPose = false; }
    if (petting && S.pet > 0.5) {
      var pe = S.irritation > 0.45 ? "annoyed" : "shy";
      if (!emo && !chor) { setEmotion(pe, 1500); emoTau = 0.7; } else if (emo === pe) emoUntil = Math.max(emoUntil, now + 1500);
    }
    var queued = popEvent(EVQ, now, function (e) {
      if (DSC.tuning || DSC.editing || !started || ent) return false;
      if (api.dragging && api.dragging()) return false;
      return canFireReact(e.name, now, e.opts);
    });
    if (queued) fireReact(queued.name, queued.data, now, false, queued.opts);
    emoW += ((emo ? 1 : 0) - emoW) * (1 - Math.exp(-dt / emoTau));

    if (poseUntil && now > poseUntil) { poseUntil = 0; api.setPose("rest"); }
    for (k in propUntil) if (now > propUntil[k]) { api.setProp(k, false); delete propUntil[k]; }

    // ---- activities (glasses, spinner, doze) & idle thoughts
    if (act && (act.name === "spinner" || act.name === "doze") && (S.pet > 0.5 || S.music > 0.3)) {
      cancelActivity("interrupt");
    }
    if (act && now - act.t0 >= act.dur) {
      var doneAct = act.name; act = null;
      if (doneAct === "spinner") {
        unwear("spinner");
        if (chor && chor.name === "think") chor = null;
        fireReact("act_spinner_done", {}, now, false, { opp: true });
      } else if (doneAct === "glasses") {
        unwear("glasses");
        if (!chor && !emo && danceS < 0.05 && now > talkUntil + 1000) fireReact("act_glasses_off", {}, now, false, { opp: true });
      }
    }
    if (!act && !chor && !emo && S.music < 0.05 && danceS < 0.05 && now > actAt && now > talkUntil + 1500 &&
        started && !ent && !DSC.tuning && !DSC.editing && !(api.dragging && api.dragging())) {
      var ap = [];
      if (lastAnimName !== "think" && (HIST.think == null || now - HIST.think >= 6 * RECENT_MS)) ap.push("spinner");
      if (idleSec < 60 && glassesOk(now, glassesAt)) ap.push("glasses");
      if (S.energy > 0.5 && eventReady("idle_thought", now, 15 * 60 * 1000) &&
          canSay(now, lineAt, talkUntil, "active", { allowed: DSC.speech !== false, force: false, tuning: false, editing: false, dragging: false })) ap.push("thought");
      if (nightNow() || S.energy < 0.5) ap.push("doze");
      var ac = ap.filter(function (x) { return x !== lastAct; });
      if (ac.length && !(ac.length === 1 && ac[0] === "spinner" && Math.random() < 0.5)) {
        var pickAct = ac[Math.floor(Math.random() * ac.length)];
        if (pickAct === "thought") fireReact("idle_thought", {}, now, false, { opp: true });
        else startActivity(pickAct, now);
        lastAct = pickAct;
      } else {
        lastAct = "";
      }
      actAt = now + (act ? act.dur : 0) + 240000 + Math.random() * 180000;
    }

    // ---- idle bits from the mood's pool (not while dancing, talking or reacting)
    nt += dt * M.speed;
    if (!chor && !emo && S.music < 0.05 && danceS < 0.05 && now > idleAt && !DSC.tuning) {   // ?tune: no random bits
      idleAt = now + (120000 + Math.random() * 120000) / M.speed;     // one accent per ~2-4 min: lively in background without repeating <10 min
      var basePool = act && act.name === "glasses" ? GLASSES_IDLE : M.idle;
      var pickA = pickIdleAnim(basePool, HIST, lastAnimName, now, RECENT_MS, Math.random);
      playAnim(pickA, now, null, "idle");
    }

    // ---- face = mood -> emotion -> animation
    if (chor && chor.hold != null) chor.t0 = now - chor.hold;      // hold at one moment for preview
    var el = chor ? now - chor.t0 : 0, fe = 0, F = {}, CL = chor ? loopAt(chor.L, el) : null;
    if (chor) { fe = clamp(el / 300, 0, 1); chor.face = CL.face; chor.fw = CL.fw; chor.lastShow = CL.show; }
    // tail: an animation's end face (eye_roll's deadpan, shake_no's pout...) stays ~2.5 s after it ends and then fades
    // (it used to fade out with the animation, so the point of it showed for a second). Not the mouth.
    var tw = 0;
    if (tail) {
      tw = clamp(1 - (now - tail.t0 - 2500) / 800, 0, 1) * (tail.cut ? clamp(1 - (now - tail.cut) / 300, 0, 1) : 1);
      if (!tw) tail = null;
    }
    var EL = emoLoop && emoW > 0.001 ? loopAt(emoLoop, now - emoT0) : null;   // the emotion's loop right now
    if (emo && EL) emoShow = EL.show;
    // the model's expressions: an animation key's `show: "<emotion>"` (blush, ><, sweat...) wins while it plays,
    // otherwise the emotion's (with its loop phase)
    var aShow = chor && CL.show ? CL.show : tail && tail.show && tw > 0.3 ? tail.show : "", exKey = aShow ? "a:" + aShow : emo ? emo + "@" + emoShow : "";
    if (exKey !== lastEx) { lastEx = exKey; if (aShow) showExpr(aShow); else showExpr(emo, emoShow); }
    var kfs = 1 - Math.exp(-dt / 0.12);                                // the face never snaps, even when an animation is cut off
    for (var i = 0; i < FK.length; i++) {
      k = FK[i];
      var ef = EL && typeof EL.face[k] === "number" ? emoF[k] + (EL.face[k] - emoF[k]) * (k in EL.fw ? EL.fw[k] : 1) : emoF[k];
      var v = moodF[k] + (ef - moodF[k]) * emoW;
      if (fe && typeof chor.face[k] === "number") v += (chor.face[k] - v) * fe * (k in CL.fw ? CL.fw[k] : 1);
      else if (tw && typeof tail.face[k] === "number" && !TAIL_SKIP[k]) v += (tail.face[k] - v) * tw * (k in tail.fw ? tail.fw[k] : 1);
      // the mouth crosses the rig's teeth zone (0.08-0.38) fast when it opens or closes, instead of lingering there
      // in the smoothing tail (a teeth flash on every open: bounce, yawn)
      var kk3 = k === "mouth" && Fs[k] > 0.08 && Fs[k] < 0.38 && Math.abs(v - Fs[k]) > 0.1 ? 1 - Math.exp(-dt / 0.035) : kfs;
      Fs[k] = Fs[k] === undefined || Fs[k] !== Fs[k] ? v : Fs[k] + (v - Fs[k]) * kk3;   // (x !== x: NaN never sticks)
      F[k] = Fs[k];
    }

    // ---- petting: eyes close happily (or a glare when she's cross), stepped aside while an animation owns the face
    var petOk = S.irritation <= 0.45, pw = clamp(S.pet * 2, 0, 1) * (1 - HW);
    if (petOk) { F.eyes += (0 - F.eyes) * pw; F.eye_smile += (1 - F.eye_smile) * pw; F.smile += (0.7 - F.smile) * pw; }

    // ---- dance: on the beat clock; size eases in/out with the music and follows bass loudness
    GR.step(dt * 1000);
    danceS += (S.music * (0.55 + 0.45 * clamp(GR.loud, 0, 1)) - danceS) * dt * 1.5;
    // fast tracks: one side per 2 (or 4) beats, so a side never takes less than TUNE.minSide ms (the original tracker
    // stopped at 140 bpm = 430 ms). Switch only at a side's extreme, so the dance stays continuous and on the beat.
    var q = qBase + (GR.phase - pBase) / perSide, wantSide = perSide;
    if (GR.period * perSide < TUNE.minSide) wantSide = perSide * 2;
    else if (perSide > 1 && GR.period * perSide / 2 > TUNE.minSide * 1.15) wantSide = perSide / 2;
    if (wantSide !== perSide && Math.abs(q - Math.round(q)) < 0.1) { qBase = q = Math.round(q); pBase = GR.phase; perSide = wantSide; }
    var D = danceAt(q);
    for (k in D) D[k] *= danceS;

    // ---- where she looks: the viewer, or a short glance around
    // an animation owns the head and the eyes while it plays: no look-around (it used to wander on top of it)
    var ox = lookX, oy = lookY;
    var emotionLook = !!(emo && emoMotion && emoW > 0.05 && (emoB.ex || emoB.ey ||
      (emoLoop && emoLoop.keys.some(function (k) { return k.ex || k.ey; }))));
    cursorLookStep(cursorLook, now, cp, !!(chor || ent || !started || DSC.tuning || DSC.editing ||
      emotionLook || petting || S.pet > 0.25 || now < talkUntil + 600 ||
      danceS > 0.05 || (api.dragging && api.dragging())));
    if (cursorLook.released) { lookX = lookY = 0; lookAt = now + 4000 + Math.random() * 5000; }
    if (chor) { lookX = 0; lookY = 0; lookAt = Math.max(lookAt, now + 600); }
    else if (cursorLook.active) { lookX = cursorLook.x; lookY = cursorLook.y; lookAt = now + 1500; }
    else if (DSC.tuning) { if (now > lookAt) { lookX = 0; lookY = 0; } }   // ?tune: only the panel moves her gaze
    else if (now > lookAt) {
      var r = Math.random(), away = !(lookX === 0 && lookY === 0) ? false : r < 0.4;
      if (!away) { lookX = 0; lookY = 0; lookAt = now + (4000 + Math.random() * 5000) / M.speed; }
      else {
        lookX = Math.random() * 1.4 - 0.7; lookY = Math.random() * 0.8 - 0.3;
        lookAt = now + (1500 + Math.random() * 2000) / M.speed;
      }
    }
    // a new look target: the head dips slightly the other way (anticipation, ~0.13 s), then an underdamped spring overshoots slightly
    if (!chor && (cursorLook.acquired || (!cursorLook.active && (lookX !== ox || lookY !== oy)))) {
      antUntil = now + 130; antX = lx - (lookX - lx) * 0.12; antY = ly - (lookY - ly) * 0.12;
      if ((cursorLook.acquired || Math.abs(lookX - ox) > 0.5) && now - blinkEnd > 600) blinkAt = Math.min(blinkAt, now + 50);
    }
    var ant = now < antUntil, w = 6 * Math.sqrt(M.speed);
    spring(LS, ant ? antX : lookX, ant ? antY : lookY, w, 0.7, dt);
    lx = LS.x; ly = LS.y;
    var ke = 1 - Math.exp(-dt / 0.18);
    gx += (lookX - gx) * ke; gy += (lookY - gy) * ke;

    // ---- body. Channels map to the model's parameters in DSC_PROFILE.params.
    // "add" channels go back to default every frame (shell.js), so adds never pile up; "set" ones are just set.
    var I = idleStep(IL, dt, M.speed, M.states);                    // the living idle layer (IDLE): replaces the old slow sines
    jolt = Math.max(0, jolt - dt * 3);
    joltS += (jolt - joltS) * (1 - Math.exp(-dt / 0.05));           // smoothed: a click no longer steps her head
    var sleepy = 1 - S.energy, calmD = 1 - danceS * 0.6;
    chW += ((chor ? 1 : 0) - chW) * (1 - Math.exp(-dt / 0.3));      // a line/reaction while dancing: dance steps back to half
    for (k in D) D[k] *= 1 - 0.5 * chW;
    var c = chor && el <= chor.dur ? CL.body : null;
    if (chor && !c) { if (chor.hold == null) tail = { face: chor.face || {}, fw: chor.fw || {}, show: chor.lastShow || "", t0: now }; chor = null; }
    c = c || { hx: 0, hy: 0, hz: 0, bx: 0, bz: 0, by: 0, lean: 0, ex: 0, ey: 0, mx: 0, my: 0 };
    lastC = c;
    // head (without the dance, which moves the body itself). Looking to a side is not just yaw: the head also rolls
    // toward that side and dips a little. Petting: head ducks under the hand and rolls with it (away when cross).
    // An animation is authored relative to "facing the viewer", so while one plays the slow idle drift and the
    // look-around fade out (0.3 s); otherwise wherever she happened to be turned skews the whole animation.
    HW += ((chor ? 1 : 0) - HW) * (1 - Math.exp(-dt / 0.3));
    var still = 1 - (1 - emoStill) * emoW;                            // emotions like deadpan stop the idle drift too
    var idleW = (1 - 0.85 * HW) * still, lookW = (1 - HW) * still;
    var E = emoBody(EL, emoMotion ? emoW : 0);                       // the emotion's held pose + its loop (the CLICK pairs
                                                                    // are authored as emotion + animation together)
    if (emoSwitch && lastE) { for (k in E) emoCarry[k] = (emoCarry[k] || 0) + lastE[k] - E[k]; }   // start from where she was
    emoSwitch = false;
    var kc = Math.exp(-dt / 0.25);
    for (k in E) { emoCarry[k] = (emoCarry[k] || 0) * kc; E[k] += emoCarry[k]; }
    lastE = E;
    var pdir = petOk ? 1 : -1;
    // talking body (talkBeats): the active beats summed, through springs (a bit of overshoot), weaker under an animation
    var tbT = { hx: 0, hy: 0, hz: 0, bz: 0, by: 0, lean: 0 }, tel = now - talkT0;
    if (now < talkUntil + 600) for (var ti = 0; ti < talkEv.length; ti++) {
      var tv = talkEv[ti]; if (tel < tv.t || tel > tv.t + tv.d) continue;
      for (var tk in tbT) if (tv[tk]) tbT[tk] += tv[tk];
    }
    spring(TB1, tbT.hy, tbT.hz, 8, 0.7, dt); spring(TB2, tbT.hx, tbT.bz, 5, 0.75, dt); spring(TB3, tbT.by, tbT.lean, 8, 0.7, dt);
    var tbw = chor ? (chor.react ? 0 : 0.4) : 1;                    // a poke reaction owns the body; its line moves only the mouth
    var hx = (I.hx * idleW + lx * 22 * lookW) * calmD + c.hx + E.hx + petX * 8 * pw * pdir + TB2.x * tbw;
    var hy = (-ly * 20 - Math.abs(lx) * 3) * lookW * calmD + I.hy * idleW * calmD - sleepy * 12 + joltS * 8 + c.hy + E.hy - 10 * pw + TB1.x * tbw;
    var hz = (I.hz * idleW + lx * 6 * lookW) * calmD + Math.sin(t * 25) * joltS * 6 + c.hz + E.hz - petX * 12 * pw * pdir + TB1.y * tbw;
    // follow: the torso turns and tilts after the head, ~0.15 s late, so the head leads every move
    var kf = 1 - Math.exp(-dt / 0.15);
    fol.x += (hx - fol.x) * kf; fol.y += (hy - fol.y) * kf; fol.z += (hz - fol.z) * kf;
    api.add("head_x", hx + D.x);
    api.add("head_y", hy + D.y);
    api.add("head_z", hz + D.z);
    // eyes: look-around leads the head (faster than the head spring); during an animation they follow its look keys,
    // or by default stay on the viewer by countering the head. Tiny saccades in holds keep them from going glassy.
    if (chor) {
      if (chor.look) { AE.x = c.ex; AE.y = c.ey; }
      else { AE.x = clamp(-hx / 35, -1, 1); AE.y = clamp(-hy / 35, -1, 1); }
    }
    EW += ((chor ? 1 : 0) - EW) * (1 - Math.exp(-dt / 0.15));
    // scanning (ANIM `scan`: 0..1, only where she is looking at something): while the look holds, the eyes jump to a
    // new nearby point every 0.3-0.9 s, the way people's eyes never rest on one spot; while the look itself travels
    // they just follow it, and pick a new point shortly after it lands
    var scan = chor && chor.scan ? chor.scan : 0, lookV = chor ? Math.hypot(c.ex - lkPrev.x, c.ey - lkPrev.y) / Math.max(dt, 0.001) : 0;
    lkPrev.x = c.ex; lkPrev.y = c.ey;
    if (scan && lookV > 0.6) { sacX = 0; sacY = 0; sacAt = now + 120 + Math.random() * 200; }
    else if (now > sacAt) {
      var sa = 1 + scan * 2.5;
      sacAt = now + (scan ? 300 + Math.random() * 600 : 600 + Math.random() * 1400);
      sacX = (Math.random() - 0.5) * 0.16 * sa; sacY = (Math.random() - 0.5) * 0.1 * sa;
    }
    var ks = 1 - Math.exp(-dt / 0.03);
    SC.x += (sacX - SC.x) * ks; SC.y += (sacY - SC.y) * ks;
    api.add("eye_x", gx * 0.75 * (1 - EW) + AE.x * EW + SC.x + E.ex);
    api.add("eye_y", -gy * 0.6 * (1 - EW) + AE.y * EW + SC.y + E.ey);
    // body: its own slow weight shift + the follow + dance + animation + emotion; breathing on body_y (~4.5 s cycle)
    var bX = I.bx * idleW * calmD + fol.x * 0.45 + D.px + c.bx + E.bx;
    var bY = Math.sin(t * 1.4) * 2.5 + D.py + c.by + E.by - sleepy * 3 + TB3.x * tbw;
    var bZ = I.bz * idleW * calmD + fol.z * 0.55 + D.pz + c.bz + E.bz + TB2.y * tbw;
    var bL = I.bl * idleW - sleepy * 10 + joltS * 10 - D.lean - c.lean - E.lean + fol.y * 0.25 - TB3.y * tbw;    // <0 leans toward the viewer
    api.add("body_x", bX); api.set("body_y", bY); api.set("body_z", bZ); api.add("lean", bL);

    // ---- in space: the whole figure isn't pinned to one spot (like a tracked VTuber). She moves the way she leans her
    // head: a head roll / turn to a side carries her that side (head_z +20 moves the rig's head ~62 px at 854), sinking
    // (body_y down), leaning in and dipping the head take her down; a bit late and with a soft overshoot (spring), plus
    // a slow sway of her own. Leaning toward the viewer brings her a little closer (scale around the face).
    // (Following the rig's own head shift instead cancelled out: torso roll and head roll move the head opposite ways.)
    var pTx = SPACE.x / 854 * (3.1 * (hz + D.z) + 0.8 * (hx + D.x)) + (Math.sin(nt * 0.19 + 0.4) * 0.006 + I.px * IDLE_K.px) * idleW * calmD;
    var pTy = SPACE.y / 854 * (-2 * bY + 0.5 * Math.max(0, -bL) - 0.4 * (hy + D.y)) + I.py * IDLE_K.py * idleW * calmD;
    var pTs = SPACE.s * clamp(-bL / 20, -0.5, 1);
    // soft limit (screen heights): small drift passes as is (0.03 -> 0.029), the far tails fold in smoothly
    // (measured: idle up to 0.17, tilt_cute / shake_no 0.15 -> ~0.1); the spring's overshoot stays on top
    pTx = SPACE.lx * Math.tanh(pTx / SPACE.lx); pTy = SPACE.ly * Math.tanh(pTy / SPACE.ly);
    spring(PS, pTx, pTy, SPACE.w, SPACE.z, dt);
    PSs += (pTs - PSs) * (1 - Math.exp(-dt / 0.2));
    if (!started) started = !!DSC.editing || !!DSC.entrance();   // first frame: enter from off screen
    var fr = api.frame && api.frame(), eo = [fr && fr.sh > 0 ? c.mx * fr.sw / fr.sh : 0, c.my];   // the animation's own move
    if (ent) { var eb = loopAt(ent.off, now - ent.t0).body; eo[0] += eb.hx / 1000; eo[1] += eb.hy / 1000; if (now - ent.t0 > ent.off.dur) ent = null; }
    if (api.place) api.place(PS.x + eo[0], PS.y + eo[1], PSs);

    // ---- face params (set: not reset per frame)
    // talking: the mouth snaps to each letter's shape (~40 ms), the emotion's mouth shows through at 40%,
    // and in the pauses after punctuation it rests on the ω (closed + a little smile)
    var talking = now < talkUntil, V = talking ? visemeAt(talkText, talkTimes, now - talkT0) : VIS_OFF;
    var kv = 1 - Math.exp(-dt / (V.mouth > TV.mouth ? 0.06 : 0.045));   // opens softly, closes a bit quicker
    TV.on += ((talking ? 1 : 0) - TV.on) * (1 - Math.exp(-dt / 0.08));
    TV.mouth += (V.mouth - TV.mouth) * kv; TV.o += (V.o - TV.o) * kv; TV.w += (V.w - TV.w) * kv;
    TV.rest += (V.rest - TV.rest) * (1 - Math.exp(-dt / 0.1));
    var ttw = TV.on;
    // Keep talking targets out of the rig's clenched-teeth zone (0.1-0.35).
    var mo = F.mouth + (TV.mouth - F.mouth) * ttw;
    var sm = F.smile + Math.min(0.4, 1 - F.smile) * ttw * TV.rest;
    if (sm < -0.5) sm += (-0.5 - sm) * ttw;                         // frown squeezes open mouth to a dot
    var animMouth = chor && fe > 0 && chor.face && typeof chor.face.mouth === "number";   // an animation moving the mouth
    api.set("smile", sm * (ttw > 0.05 || animMouth || (EL && !emoGrin) ? grinFix(mo) : 1));   // no accidental teeth row
    api.set("brows", F.brows * 0.6);
    api.set("squint", F.squint);
    api.set("eye_smile", F.eye_smile);
    api.set("pout", F.pout * (1 - ttw));                   // pursed lips would keep the talking mouth tiny
    api.set("cheeks", F.cheeks);
    api.set("mouth_o", F.mouth_o + (Math.max(TV.o, F.mouth_o) - F.mouth_o) * ttw);
    api.set("smirk", F.smirk);
    api.set("mouth_w", F.mouth_w + ((TV.w * 0.7 + F.mouth_w * 0.3) - F.mouth_w) * ttw);
    api.set("tongue", F.tongue);
    api.set("mouth", mo);

    // blink: smooth, time-based (close 70ms, open 130ms) so it looks the same at any fps
    // no blink while the face itself moves the lids (an animation shutting or opening the eyes, ^^,
    // half-lids) and for 0.6 s after: a blink on top read as the eyes fighting
    if (Math.abs(F.eyes - eyesPrev) > dt * 0.5) eyesBusy = now + 600;          // (not on the level: sleepy half-lids still blink)
    eyesPrev = F.eyes;
    if (chor && now > blinkAt - 50) {                           // ...or the animation shuts them within 0.7 s
      for (var bk = 0; bk < chor.L.keys.length; bk++) {
        var kk2 = chor.L.keys[bk];
        if (kk2.face && kk2.face.eyes < 0.5 && kk2.t > el && kk2.t - el < 700) { eyesBusy = Math.max(eyesBusy, now + (kk2.t - el)); break; }
      }
    }
    if (now > blinkAt) {
      if (now < eyesBusy && now > blinkEnd) blinkAt = eyesBusy + Math.random() * 1500;
      else { blinkEnd = now + 200; blinkAt = now + 2500 + Math.random() * 4000; }
    }
    var bl = blinkEnd - now, close = bl <= 0 ? 0 : bl > 130 ? (200 - bl) / 70 : bl / 130;
    var lid = (1 - close) * Math.min(F.eyes, S.energy > 0.5 ? 9 : 0.35 + 1.3 * S.energy);
    api.set("eye_l", lid * (1 - F.wink)); api.set("eye_r", lid);
    saveHist(false);

    if (DSC.debug && now > dbgAt) {
      dbgAt = now + 250;
      if (!dbgEl) { dbgEl = document.createElement("pre"); dbgEl.style.cssText = "position:fixed;left:8px;bottom:70px;margin:0;z-index:99;color:#fff;background:rgba(0,0,0,.55);font:12px monospace;padding:6px;pointer-events:none"; document.body.appendChild(dbgEl); }
      dbgEl.style.display = "block";
      dbgEl.textContent = "mood " + moodName + "  lang " + lang + "  emotion " + (emo || "-") + "  anim " + (chor ? chor.name : "-") + "  pose " + api.getPose() + "  act " + (act ? act.name : "-") +
        "\ncursor " + (cursorLook.active ? "look " + cursorLook.x.toFixed(2) + "," + cursorLook.y.toFixed(2) : cursorLook.spent ? "rest" : "-") +
        "\nenergy " + S.energy.toFixed(2) + "  idle " + Math.round(idleSec) + "s  pet " + S.pet.toFixed(2) + "  irritation " + S.irritation.toFixed(2) +
        "\nmusic " + S.music.toFixed(2) + " media " + (MEDIA.playing ? (MEDIA.type || "?") + (MEDIA.hasAlbum ? ":alb" : "") : "-") + " dance " + danceS.toFixed(2) + " beats/side " + perSide + " bpm " + Math.round(60000 / GR.period) + " loud " + GR.loud.toFixed(2) +
        " musicLike " + (GR.musicLike ? 1 : 0) + " musicStrict " + (GR.musicStrict ? 1 : 0) + " bass% " + (GR.totE ? GR.bassE / GR.totE * 100 : 0).toFixed(0) + " gaps% " + (GR.gapE * 100).toFixed(0) +
        "\nexpr: " + api.active.join(", ") +
        "\nevent " + (DSC.lastEvent ? DSC.lastEvent.name + " row " + DSC.lastEvent.row + " " + (DSC.lastEvent.anim || "-") +
          " say " + (DSC.lastEvent.say || "-") + " " + Math.round((now - DSC.lastEvent.at) / 1000) + "s ago" : "-") +
        "\n" + animDbg();
    } else if (!DSC.debug && dbgEl) dbgEl.style.display = "none";
  };
  function animDbg() {
    var st = DSC.animStats(), a = AL[AL.length - 1], s = [];
    for (var k in st.bySrc) s.push(k + " " + st.bySrc[k]);
    return "anims " + st.total + " in " + st.sec + "s (" + st.perMin + "/min; " + (s.join(", ") || "-") + ")  gap avg " + st.meanGap + "s max " + st.maxGap + "s  busy " + st.busyPct + "%  lines " + st.lines + " (anim " + st.lineAnims + ")" +
      (a ? "\nlast " + a.src + ":" + a.name + " " + Math.round((performance.now() - a.t) / 1000) + "s ago" : "");
  }
  DSC.mood = function () { return moodName; };
})(typeof window !== "undefined" ? window : globalThis);
