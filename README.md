# dp-live2d-wallpaper

An interactive Live2D wallpaper for [Wallpaper Engine](https://store.steampowered.com/app/431960/Wallpaper_Engine/), built around the free DeepSeek-chan model. She lives on your desktop: she reacts to your cursor and clicks, likes being petted, dances to your music and gets sleepy at night.

<p align="center"><img src="docs/hero.gif" alt="Idle wallpaper preview" width="100%"></p>

**See it live:** [Steam Workshop page](https://steamcommunity.com/sharedfiles/filedetails/?id=3851750553). Subscribe there if you just want to use the wallpaper.

## Features

- **Moods and idle life.** A continuous idle layer with moods that change over time, small idle animations, glasses and a fidget spinner.
- **Reactions.** Follows the cursor with her eyes, reacts differently to clicks on her head, face, chest and legs, and enjoys being patted on the head (unless she's annoyed).
- **Dancing.** Dances on the beat when music plays: tempo tracking on Wallpaper Engine's audio feed, plus Media Integration so videos and voice chat don't count as music.
- **Day rhythm.** Dozes off when you're away, says hi when you come back, and comments on late nights and long sessions.
- **Lines in 3 languages.** Speech bubbles in English, Russian and Chinese.
- **Settings in Wallpaper Engine.** Background color, language, speech bubbles on/off, size, position, mouse drag, background dust, FPS limit.

| Reactions | Beat-synced dance |
| :---: | :---: |
| ![Poke reactions](docs/reactions.gif) | ![Beat-synced dancing](docs/dance.gif) |

## Running it yourself

The repository holds only the code. The model and Live2D Cubism Core belong to their owners and are not included:

1. **Clone the repository:**

```bash
git clone https://github.com/Qartg/dp-live2d-wallpaper.git
cd dp-live2d-wallpaper
```

2. **Fetch Live2D Cubism Core** into `lib/` (use `curl` on macOS/Linux):

```bash
curl.exe -fsSLO --output-dir lib https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js
```

3. **Add the model.** Download the free DeepSeek-chan model from [VGen](https://vgen.co/KAMIYA/product/deepseek-chan-deepseek-free-live2d-model-layered-psd-psd/1c55a71a-2747-4616-819d-2dc0a934089d) and unpack it into `model/DeepSeek/` so that `model/DeepSeek/大肥鱼.model3.json` exists.

Then pick one of these:

- **Wallpaper Engine:** copy the folder into `<wallpaper_engine>/projects/myprojects/` (or open `project.json` in the Wallpaper Editor).
- **Browser:** serve the folder (for example with `python -m http.server 8765`) and open http://localhost:8765. Opening `index.html` straight from disk won't work, because browsers block local file reads.

## For developers

- `profiles/deepseek-chan.js` describes the model: parameter ids, expressions, hand poses, props, click zones and framing. The engine in `js/` only uses the names from the profile.
- `js/brain.js` is the behaviour: moods, emotions, animations, dance and reactions. `js/shell.js` loads and frames the model and talks to Wallpaper Engine. `js/lines.js` holds the line bank.
- Add `?tune` to the URL to open a panel where you can trigger every emotion, animation, event and prop by hand.
- `node test_brain.js` runs the checks. It doesn't need the model.

![Tuning panel (?tune)](docs/tune.png)

## Credits

- Art: 神宫凉子 / kamiya_ryoko ([X](https://x.com/kamiya_ryoko))
- Live2D rig: NeonNeko ([X](https://x.com/NeonNeko_OVO))
- [PixiJS](https://github.com/pixijs/pixijs) (MIT), [pixi-live2d-display](https://github.com/guansss/pixi-live2d-display) (MIT), [Live2D Cubism Core](https://www.live2d.com/en/sdk/license/) (Live2D Proprietary Software License)

This is a fan project with no ties to DeepSeek.

## License

The code is [MIT](LICENSE). The model belongs to its authors and follows their terms on VGen. Cubism Core follows the Live2D license.
