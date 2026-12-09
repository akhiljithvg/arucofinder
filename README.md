# ArucoFinder

A lightweight, real-time **ArUco marker ID and orientation detector** built with pure HTML, CSS, and JavaScript. Designed for mobile rear cameras (`facingMode: environment`) and desktop webcams, with zero build steps required.

---

## Features

- **Real-Time ArUco Detection**: Detects marker IDs and 2D in-plane orientation (`°`) directly in the browser using `js-aruco2`.
- **Multiple Dictionaries**: Supports `4x4 (1000)`, `5x5 (1000)`, `6x6 (1000)`, `7x7 (1000)`, `ARUCO_MIP_36h12`, and `ARUCO (Original)`.
- **3D Axes Overlay**: Projects X (Red), Y (Green), and Z (Blue) axes onto detected markers via `POS.Posit` (toggleable).
- **False-Positive Filtering**: Validates marker geometry (convexity, minimum side length, aspect ratio) and requires 2-frame confirmation to ignore background noise.
- **Mobile-First & Responsive**: Dark green/black UI with touch-friendly controls, camera switch icon, and continuous autofocus support.

---

## Project Structure

```text
Arucofinder/
├── index.html   # App layout, controls, and js-aruco2 CDN scripts
├── styles.css   # Green & black responsive theme (desktop + mobile)
├── app.js       # Camera streaming, ArUco detection, and canvas overlay
└── README.md
```

---

## Running Locally

> **Note:** Browsers require a secure context (**HTTPS** or `localhost`) for `navigator.mediaDevices.getUserMedia` to access the camera.

Start any static server in the project directory:

```bash
python3 -m http.server 8765
```

Then open `http://localhost:8765` in your browser.

---

## Deploying Online

Because it is a static site, you can deploy it directly to **GitHub Pages**, **Netlify**, or **Vercel** (all provide HTTPS out of the box for mobile rear-camera access).
