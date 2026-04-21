# SousSpecs

SousSpecs is an AR menu assistant for Snap Spectacles. Point at a physical menu, scan a dish with a hand gesture, and instantly see the dish name, a brief description, and a real photo of it floating in your field of view — all powered by GPT-4o vision and a live image search backend.

> **NOTE**: This project will only work on the Spectacles platform. Extended Permissions mode must be enabled on device.

---

## Features

- **Menu scanning** — Pinch and drag your right hand over any menu item to draw a crop region. On release, the image is sent to GPT-4o which identifies the dish and returns its name and a short description.
- **Live dish photos** — After identifying the dish, SousSpecs fetches a real photo via a Google Images backend and displays it in AR alongside the caption.
- **Hold to enlarge** — Hold your right pinch on a visible dish image to zoom in for a closer look. Release to return to normal size.
- **Save items** — Double tap your right pinch to save a dish card to your field of view. Up to 4 items can be saved at once, stacking in your FOV.
- **Left hand dismiss** — Hold your left pinch to remove the most recently saved card. The X button on the card grows as you hold to confirm the action.
- **Full-stack error messaging** — If all 4 save slots are full, a message appears prompting you to dismiss an item before saving another.
- **Tutorial overlay** — An onboarding message appears on launch. Double tap your left pinch to toggle it on or off.

---

## Gesture Reference

| Gesture | Action |
|---|---|
| Right pinch + drag | Scan a menu item |
| Hold right pinch | Enlarge dish image |
| Double tap right pinch | Save item to FOV |
| Hold left pinch | Dismiss most recent saved item |
| Double tap left pinch | Toggle tutorial overlay |

---

## Requirements

- **Lens Studio** v5.15.0+
- **Spectacles OS** v5.64+
- **Spectacles App iOS/Android** v0.64+
- **Node.js** v18+
- A **SerpApi** API key (for image search)
- An **OpenAI** API key (configured via Snap's Remote Service Gateway)

---

## Getting Started

This project uses Git LFS for binary assets. Make sure you have Git LFS installed before cloning:

```bash
git lfs install
git clone https://github.com/jamesswinehart/SousSpecs.git
```

---

## Lens Studio Setup

1. Open **Lens Studio v5.15.0** or later
2. Go to **File → Open Project** and select `SousSpecs_v4.esproj`
3. Enable **Experimental APIs** — see [Experimental APIs](https://developers.snap.com/spectacles/about-spectacles-features/apis/experimental-apis)
4. Enable **Extended Permissions** on your Spectacles device — see [Extended Permissions](https://developers.snap.com/spectacles/permission-privacy/extended-permissions)

### Remote Service Gateway

1. Install the **Remote Service Gateway Token Generator** plugin from the Asset Browser
2. Go to **Window → Remote Service Gateway Token**
3. Click **Generate Token**
4. Paste the token into the `RemoteServiceGatewayCredentials` object in the Inspector

### Inspector Configuration

On the **`SavedCardManager`** component:
- `savedCards` — assign the 4 `SavedCard` scene objects
- `cameraObj` — assign the main camera scene object
- `debugTextObj` — assign the `DebugText` scene object (tutorial overlay)

On each **`SavedCardBehavior`** component:
- Assign `tileObj`, `textObj`, `dishImageObj`, `dishImageMaterial`, and `dismissButton`

On the **`ChatGPT`** component:
- Set `imageSearchBackendUrl` to your running backend URL (e.g. `http://localhost:8787/api/image-search`)

---

## Image Search Backend

The backend fetches dish photos via SerpApi's Google Images engine and proxies them to the Spectacles device.

### 1. Install dependencies

```bash
cd menu-image-backend
npm install
```

### 2. Configure environment variables

Create a `.env` file inside `menu-image-backend/`:

```
SERPAPI_KEY=your_serpapi_key_here
PORT=8787
```

### 3. Start the server

```bash
node server.js
```

You should see:

```
Image backend listening on 0.0.0.0:8787
Local URL: http://localhost:8787
```

### 4. Connect to Lens Studio

Set the `imageSearchBackendUrl` field on the `ChatGPT` component in the Inspector to:

```
http://localhost:8787/api/image-search
```

If deploying to a remote server, replace `localhost` with your server's public URL.

---

## OpenAI Disclaimer

Ensure that you comply with [OpenAI's usage policies](https://openai.com/policies/usage-policies) and [Snap's terms of service](https://snap.com/en-US/terms) when deploying this project.

---

## Support

Questions or feedback? Open an issue on [GitHub](https://github.com/jamesswinehart/SousSpecs/issues).
