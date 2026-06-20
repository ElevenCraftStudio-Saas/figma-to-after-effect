# 🎬 Figma to After Effects

> Convert your Figma designs into editable After Effects compositions — in one click.

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Figma Plugin](https://img.shields.io/badge/Figma-Plugin-F24E1E?logo=figma&logoColor=white)](https://www.figma.com/community)
[![After Effects](https://img.shields.io/badge/After%20Effects-JSX-9999FF?logo=adobeaftereffects&logoColor=white)](https://www.adobe.com/products/aftereffects.html)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)
[![Stars](https://img.shields.io/github/stars/ElevenCraftStudio-Saas/figma-to-after-effect?style=social)](https://github.com/ElevenCraftStudio-Saas/figma-to-after-effect)

A zero-dependency Figma plugin that reads your selected frames and generates an Adobe After Effects `.jsx` script. Run the script in AE and your design rebuilds itself as native layers, shapes, and text — ready to animate.

---

## ✨ Features

- 🟦 **Shapes** — rectangles, ellipses, vectors, and pen-tool paths (full SVG path parsing with Bézier curves)
- 🔤 **Text** — font family, size, alignment, letter spacing
- 🎨 **Styling** — fills, strokes, opacity, rotation, corner radius
- 🌑 **Effects** — drop shadows and blur
- ⚙️ **Custom comp settings** — composition name, FPS, duration, scale
- 📦 **Zero dependencies** — pure JavaScript, no build step
- 🔒 **No network access** — everything runs locally

## 🎥 Demo

> _Add a screen recording or GIF here showing select → export → run in AE._

![demo placeholder](docs/demo.gif)

## 🚀 Installation

### From source (development)

1. Clone this repo:
   ```bash
   git clone https://github.com/ElevenCraftStudio-Saas/figma-to-after-effect.git
   ```
2. In Figma: **Menu → Plugins → Development → Import plugin from manifest…**
3. Select the `manifest.json` in this folder.

## 📖 Usage

1. Select one or more frames / objects in Figma.
2. Run **Plugins → Figma to After Effects**.
3. Set composition name, FPS, duration, and scale.
4. Click **Download** — a `.jsx` file is saved.
5. In After Effects: **File → Scripts → Run Script File…** and pick the downloaded `.jsx`.
6. Your design appears as a new composition. 🎉

## ✅ Supported

| Feature | Status |
|---|---|
| Rectangles / Ellipses | ✅ |
| Vectors / Pen paths | ✅ |
| Text + font properties | ✅ |
| Fills / Strokes / Opacity | ✅ |
| Rotation / Corner radius | ✅ |
| Drop shadow / Blur | ✅ |
| Gradients | 🚧 Planned |
| Images | 🚧 Planned |
| Auto Layout | 🚧 Planned |
| Masks / Blend modes | 🚧 Planned |
| Animation keyframes | 🚧 Planned |

## 🗺️ Roadmap

- [ ] Gradient fills (linear / radial)
- [ ] Image layer export
- [ ] Font fallback handling when AE lacks the Figma font
- [ ] Animation keyframe support
- [ ] Mask & blend mode support

## 🤝 Contributing

Contributions welcome! See [CONTRIBUTING.md](CONTRIBUTING.md). Open an issue or PR.

If this plugin saves you time, please ⭐ **star the repo** — it helps others find it.

## 📄 License

[MIT](LICENSE) © ElevenCraftStudio
