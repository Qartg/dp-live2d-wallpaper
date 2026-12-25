// Model profile: everything the engine needs to know about one Live2D model. Paths are relative to index.html.
// The model files themselves are not part of this project: download them from the author (see credits).
(typeof window !== "undefined" ? window : globalThis).DSC_PROFILE = {
  name: "DeepSeek-chan",
  credits: ["DeepSeek-chan", "art: kamiya_ryoko (神宫凉子)", "Live2D: NeonNeko"],   // one line each
  model: "model/DeepSeek/大肥鱼.model3.json",
  idle: "Animation/IDLE.motion3.json",                 // relative to the model3.json, looped under everything
  expressionFile: "Exp3/%s.exp3.json",                 // %s = expression name used below

  // default framing: character height in % of screen height, her centre in % of screen width,
  // top of her bounds in % of screen height (negative = above the screen edge)
  layout: { size: 356, x: 50, top: -16 },

  // brain channel -> parameter id(s). This rig computes ParamAngle*/ParamBodyAngle* in physics,
  // so the head and body channels drive its physics inputs instead.
  params: {
    head_x: "AngleX", head_y: "AngleY", head_z: "AngleZ",
    body_x: "PositionX", body_y: "PositionY", body_z: "PositionZ", lean: "LeanInput",
    eye_x: "ParamEyeBallX", eye_y: "ParamEyeBallY", eye_l: "ParamEyeLOpen", eye_r: "ParamEyeROpen",
    smile: "ParamMouthForm", mouth: "ParamMouthOpenY", brows: ["ParamBrowLY", "ParamBrowRY"],
    squint: ["LEyeSquint", "REyeSquint"], eye_smile: "EyeSmile", pout: "Mouthpucker", cheeks: "CheeckPuff",
    mouth_o: "MouthFunnel", smirk: ["MouthX", "MouthSmile_L"],  // round "o" mouth; one-sided smirk
    mouth_w: "MouthPuckerWiden", tongue: "TongueOut"           // mouth width (-1 tall/narrow .. 1 wide "D"); tongue
  },

  // brain emotion -> the model's own expressions shown with it; "emotion@phase" = during a loop key with show: "phase"
  // (key art: 脸红 blush, 流泪 tears, 流冷汗 cold sweat, 爱心眼 heart eyes, ＞＜ squeezed eyes, 圈圈眼 blank round eyes,
  //  屑屑眼 flat "- -" eyes, 黑脸 shadow over the face, 兔牙 big teeth, 加载 loading spinner)
  emotions: {
    shy: ["脸红"], flustered: ["脸红", "流冷汗"], annoyed: ["流冷汗"],
    angry: ["脸红"], "angry@shout": ["＞＜", "脸红"], sad: ["流泪"], dizzy: ["圈圈眼"], poked: ["＞＜"],
    laugh: ["＞＜", "脸红"], cry: ["流泪", "脸红"], menacing: ["黑脸"], deadpan: ["屑屑眼"],
    confused: ["圈圈眼", "加载"], dozing: ["屑屑眼"], surprised: ["圈圈眼"], pout: ["脸红"]
  },

  // hand poses used by animations and emotions (chest = hand on chest, point = raised finger, grass = grass stalk):
  // parameter values while held, transition motions in and out
  poses: {
    chest: { params: { Movement2: 1 }, enter: "Animation/默认手切举手.motion3.json", exit: "Animation/举手切默认手.motion3.json" },
    point: { params: { Movement3: 1 }, enter: "Animation/竖手指切出来动画.motion3.json", exit: "Animation/竖手指切回默认.motion3.json" },
    grass: { params: { Movement1: 1 }, enter: "Animation/狗尾草切换出来.motion3.json", exit: "Animation/狗尾草切回默认手.motion3.json" }
  },

  // props and outfits the brain can switch with api.setProp(name, on): parameter id -> value when on (off = the
  // parameter's default). The rig draws the fade itself from the value; the shell eases it ~0.3 s.
  props: {
    bowl: { key10: 1 }, glasses: { key11: 1 }, monocle: { key12: 1 }, spinner: { key8: 1 }, bunny_teeth: { key9: 1 },
    chibi: { Clothes2: 1 },                               // level 0..1; 0.4 is an in-between body
    long_skirt: { Clothes1: 0 }, chest_cloth: { Clothes3: 1 }, barefoot: { Clothes4: 1 }, no_tail: { Clothes5: 0 }
  },
  propsExclusive: [["glasses", "monocle"]],             // at most one of each set on at a time
  // Props the brain may activate autonomously (remaining props/outfits are for ?tune only)
  propsForBrain: ["bowl", "glasses", "monocle", "spinner"],

  // fractions of the model canvas (0 = its top/left edge). Zones split it by height, top to bottom.
  // Calibrated for the bust crop (layout size 356): the visible figure is the top ~0.35 of the canvas.
  zones: [{ id: "head", to: 0.16 }, { id: "eyes", to: 0.20 }, { id: "face", to: 0.23 }, { id: "chest", to: 0.31 }, { id: "legs", to: 0.42 }],
  head: { x0: 0.38, x1: 0.62, y0: 0.09, y1: 0.22 },    // full head box for cursor interest
  pet: { x0: 0.38, x1: 0.62, y0: 0.11, y1: 0.16 },     // cap / crown only; forehead and face are for gaze
  face: { x: 0.5, y: 0.18 },                            // speech bubble and gaze anchor

  // meshes this renderer draws wrong (Cubism 5 multiply/screen colours): nose bar, duplicate tail glow
  hide: [513, 514, 711, 712, 713]
};
