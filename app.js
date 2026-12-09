(() => {
  'use strict';

  const video = document.getElementById('video');
  const overlay = document.getElementById('overlay');
  const ctx = overlay.getContext('2d', { willReadFrequently: true });

  const startOverlay = document.getElementById('startOverlay');
  const startBtn = document.getElementById('startBtn');
  const stopBtn = document.getElementById('stopBtn');
  const toggleAxesBtn = document.getElementById('toggleAxesBtn');
  const dictionarySelect = document.getElementById('dictionarySelect');
  const markerSizeInput = document.getElementById('markerSizeInput');
  const cameraSelect = document.getElementById('cameraSelect');

  const cameraStatus = document.getElementById('cameraStatus');
  const fpsBadge = document.getElementById('fpsBadge');
  const markerCount = document.getElementById('markerCount');
  const markerList = document.getElementById('markerList');
  const errorBanner = document.getElementById('errorBanner');

  // Offscreen canvas for detection (downscaled for faster, more reliable thresholding)
  const captureCanvas = document.createElement('canvas');
  const captureCtx = captureCanvas.getContext('2d', { willReadFrequently: true });
  const MAX_DETECT_WIDTH = 640;
  const PERSISTENCE_MS = 250;
  const MIN_CONFIRM_HITS = 2;
  const MIN_MARKER_SIDE_PX = 20;

  let stream = null;
  let rafId = null;
  let detector = null;
  let posit = null;
  let showAxes = true;
  let detectScale = 1;
  const lastSeenMarkers = new Map();

  // FPS tracking
  let frameCount = 0;
  let lastFpsTime = performance.now();

  function setStatus(state, text) {
    cameraStatus.className = `status-pill status-${state}`;
    cameraStatus.querySelector('.status-text').textContent = text;
  }

  function showError(message) {
    errorBanner.textContent = message;
    errorBanner.classList.remove('hidden');
  }

  function clearError() {
    errorBanner.textContent = '';
    errorBanner.classList.add('hidden');
  }

  function initDetector() {
    const dictName = dictionarySelect.value;
    detector = new AR.Detector({ dictionaryName: dictName });
  }

  function initPosit(width) {
    const markerSize = Math.max(10, Number(markerSizeInput.value) || 50);
    posit = new POS.Posit(markerSize, width);
  }

  async function populateCameras(activeDeviceId) {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const devices = await navigator.mediaDevices.enumerateDevices();
    const videoInputs = devices.filter((d) => d.kind === 'videoinput');

    cameraSelect.innerHTML = '';
    if (videoInputs.length === 0) {
      cameraSelect.innerHTML = '<option value="">No camera found</option>';
      cameraSelect.disabled = true;
      return;
    }

    videoInputs.forEach((device, idx) => {
      const opt = document.createElement('option');
      opt.value = device.deviceId;
      opt.textContent = device.label || `Camera ${idx + 1}`;
      if (device.deviceId === activeDeviceId) opt.selected = true;
      cameraSelect.appendChild(opt);
    });
    cameraSelect.disabled = false;
  }

  async function startCamera(deviceId = null) {
    clearError();
    stopCamera();

    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('error', 'Unsupported');
      showError('Camera API is unavailable. Please open this site over HTTPS or localhost.');
      return;
    }

    const videoConstraints = deviceId
      ? {
          deviceId: { exact: deviceId },
          width: { ideal: 1280 },
          height: { ideal: 720 },
          advanced: [{ focusMode: 'continuous' }],
        }
      : {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
          advanced: [{ focusMode: 'continuous' }],
        };

    try {
      setStatus('idle', 'Starting...');
      stream = await navigator.mediaDevices.getUserMedia({
        video: videoConstraints,
        audio: false,
      });

      video.srcObject = stream;
      await video.play();

      const track = stream.getVideoTracks()[0];
      const settings = track.getSettings();
      await populateCameras(settings.deviceId);

      overlay.width = video.videoWidth || 1280;
      overlay.height = video.videoHeight || 720;
      detectScale = overlay.width > MAX_DETECT_WIDTH ? MAX_DETECT_WIDTH / overlay.width : 1;
      captureCanvas.width = Math.round(overlay.width * detectScale);
      captureCanvas.height = Math.round(overlay.height * detectScale);

      initDetector();
      initPosit(overlay.width);

      startOverlay.classList.add('hidden');
      stopBtn.disabled = false;
      setStatus('active', 'Live');

      lastFpsTime = performance.now();
      frameCount = 0;
      rafId = requestAnimationFrame(processFrame);
    } catch (err) {
      setStatus('error', 'Camera Error');
      showError(`Could not access camera: ${err.message || err.name}`);
    }
  }

  function stopCamera() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
    video.srcObject = null;
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    stopBtn.disabled = true;
    startOverlay.classList.remove('hidden');
    fpsBadge.textContent = '0 FPS';
    setStatus('idle', 'Camera Idle');
    renderMarkerList([]);
  }

  function rotationMatrixToEuler(r) {
    // r is a 3x3 rotation matrix from POS.Posit
    const sy = Math.sqrt(r[0][0] * r[0][0] + r[1][0] * r[1][0]);
    const singular = sy < 1e-6;
    let x, y, z;

    if (!singular) {
      x = Math.atan2(r[2][1], r[2][2]);
      y = Math.atan2(-r[2][0], sy);
      z = Math.atan2(r[1][0], r[0][0]);
    } else {
      x = Math.atan2(-r[1][2], r[1][1]);
      y = Math.atan2(-r[2][0], sy);
      z = 0;
    }

    const toDeg = 180 / Math.PI;
    return {
      roll: x * toDeg,
      pitch: y * toDeg,
      yaw: z * toDeg,
    };
  }

  function projectPoint(point3D, rotation, translation, focalLength, width, height) {
    const x =
      rotation[0][0] * point3D[0] +
      rotation[0][1] * point3D[1] +
      rotation[0][2] * point3D[2] +
      translation[0];
    const y =
      rotation[1][0] * point3D[0] +
      rotation[1][1] * point3D[1] +
      rotation[1][2] * point3D[2] +
      translation[1];
    const z =
      rotation[2][0] * point3D[0] +
      rotation[2][1] * point3D[1] +
      rotation[2][2] * point3D[2] +
      translation[2];

    if (z <= 0) return null;
    return {
      x: (x * focalLength) / z + width / 2,
      y: height / 2 - (y * focalLength) / z,
    };
  }

  function draw3DAxes(pose, markerSize) {
    const axisLen = markerSize * 0.75;
    const rot = pose.bestRotation;
    const trans = pose.bestTranslation;
    const f = overlay.width;

    const origin = projectPoint([0, 0, 0], rot, trans, f, overlay.width, overlay.height);
    const xEnd = projectPoint([axisLen, 0, 0], rot, trans, f, overlay.width, overlay.height);
    const yEnd = projectPoint([0, axisLen, 0], rot, trans, f, overlay.width, overlay.height);
    const zEnd = projectPoint([0, 0, axisLen], rot, trans, f, overlay.width, overlay.height);

    if (!origin) return;

    const axes = [
      { end: xEnd, color: '#ef4444' }, // X - Red
      { end: yEnd, color: '#22c55e' }, // Y - Green
      { end: zEnd, color: '#3b82f6' }, // Z - Blue
    ];

    ctx.lineWidth = 3;
    axes.forEach(({ end, color }) => {
      if (!end) return;
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.moveTo(origin.x, origin.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();
    });
  }

  function drawMarkerOverlay(marker, euler, headingDeg) {
    const corners = marker.corners;

    // Bounding polygon
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#38bdf8';
    ctx.beginPath();
    corners.forEach((c, idx) => {
      if (idx === 0) ctx.moveTo(c.x, c.y);
      else ctx.lineTo(c.x, c.y);
    });
    ctx.closePath();
    ctx.stroke();

    // Corner 0 indicator (top-left reference corner)
    ctx.fillStyle = '#f59e0b';
    ctx.beginPath();
    ctx.arc(corners[0].x, corners[0].y, 5, 0, Math.PI * 2);
    ctx.fill();

    // Label badge
    const cx = corners.reduce((s, c) => s + c.x, 0) / 4;
    const cy = corners.reduce((s, c) => s + c.y, 0) / 4;
    const label = `ID ${marker.id} (${headingDeg.toFixed(0)}°)`;

    ctx.font = '600 14px "JetBrains Mono", monospace';
    const textWidth = ctx.measureText(label).width;
    ctx.fillStyle = 'rgba(11, 15, 23, 0.85)';
    ctx.fillRect(cx - textWidth / 2 - 8, cy - 28, textWidth + 16, 24);
    ctx.fillStyle = '#38bdf8';
    ctx.fillText(label, cx - textWidth / 2, cy - 11);
  }

  function renderMarkerList(items) {
    markerCount.textContent = String(items.length);

    if (items.length === 0) {
      markerList.innerHTML = `
        <div class="empty-state">
          <p>No markers detected yet.</p>
          <span>Hold an ArUco marker steady in front of the camera.</span>
        </div>`;
      return;
    }

    markerList.innerHTML = items
      .map(
        ({ id, headingDeg, euler }) => `
        <div class="marker-card">
          <div class="marker-card-header">
            <span class="marker-id">ID #${id}</span>
            <span class="marker-heading">2D: ${headingDeg.toFixed(1)}°</span>
          </div>
          <div class="orientation-grid">
            <div class="angle-box">
              <div class="angle-label">Roll</div>
              <div class="angle-value">${euler.roll.toFixed(1)}°</div>
            </div>
            <div class="angle-box">
              <div class="angle-label">Pitch</div>
              <div class="angle-value">${euler.pitch.toFixed(1)}°</div>
            </div>
            <div class="angle-box">
              <div class="angle-label">Yaw</div>
              <div class="angle-value">${euler.yaw.toFixed(1)}°</div>
            </div>
          </div>
        </div>`
      )
      .join('');
  }

  function isValidMarkerGeometry(corners) {
    if (!corners || corners.length !== 4) return false;
    const sides = [];
    for (let i = 0; i < 4; i++) {
      const a = corners[i];
      const b = corners[(i + 1) % 4];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < MIN_MARKER_SIDE_PX) return false;
      sides.push(len);
    }
    const minSide = Math.min(...sides);
    const maxSide = Math.max(...sides);
    if (maxSide / minSide > 2.5) return false;

    // Ensure convex quad with consistent winding
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      const p0 = corners[i];
      const p1 = corners[(i + 1) % 4];
      const p2 = corners[(i + 2) % 4];
      const cross = (p1.x - p0.x) * (p2.y - p1.y) - (p1.y - p0.y) * (p2.x - p1.x);
      if (Math.abs(cross) < 1e-3) return false;
      const curSign = Math.sign(cross);
      if (sign === 0) sign = curSign;
      else if (curSign !== sign) return false;
    }
    return true;
  }

  function processFrame() {
    if (!stream || video.readyState < 2) {
      rafId = requestAnimationFrame(processFrame);
      return;
    }

    captureCtx.drawImage(video, 0, 0, captureCanvas.width, captureCanvas.height);
    const imageData = captureCtx.getImageData(0, 0, captureCanvas.width, captureCanvas.height);
    const markers = detector.detect(imageData);

    ctx.clearRect(0, 0, overlay.width, overlay.height);

    const markerSize = Math.max(10, Number(markerSizeInput.value) || 50);
    const nowMs = performance.now();

    for (const marker of markers) {
      // Scale corners back up to overlay resolution
      const corners = marker.corners.map((c) => ({
        x: c.x / detectScale,
        y: c.y / detectScale,
      }));
      if (!isValidMarkerGeometry(corners)) continue;

      const scaledMarker = { id: marker.id, corners };

      // 2D in-plane heading from corner 0 to corner 1
      const dx = corners[1].x - corners[0].x;
      const dy = corners[1].y - corners[0].y;
      const headingDeg = (Math.atan2(dy, dx) * 180) / Math.PI;

      // Center-origin coordinates for POSIT
      const centeredCorners = corners.map((c) => ({
        x: c.x - overlay.width / 2,
        y: overlay.height / 2 - c.y,
      }));

      const pose = posit.pose(centeredCorners);
      const euler = rotationMatrixToEuler(pose.bestRotation);

      const prev = lastSeenMarkers.get(marker.id);
      const hits = prev && nowMs - prev.timestamp <= PERSISTENCE_MS ? prev.hits + 1 : 1;

      lastSeenMarkers.set(marker.id, {
        id: marker.id,
        marker: scaledMarker,
        pose,
        headingDeg,
        euler,
        hits,
        timestamp: nowMs,
      });
    }

    const detectedItems = [];
    for (const [id, entry] of lastSeenMarkers.entries()) {
      if (nowMs - entry.timestamp > PERSISTENCE_MS) {
        lastSeenMarkers.delete(id);
        continue;
      }
      if (entry.hits < MIN_CONFIRM_HITS) continue;
      drawMarkerOverlay(entry.marker, entry.euler, entry.headingDeg);
      if (showAxes) {
        draw3DAxes(entry.pose, markerSize);
      }
      detectedItems.push({ id: entry.id, headingDeg: entry.headingDeg, euler: entry.euler });
    }

    renderMarkerList(detectedItems);

    // Update FPS every 500ms
    frameCount += 1;
    const now = performance.now();
    if (now - lastFpsTime >= 500) {
      const fps = Math.round((frameCount * 1000) / (now - lastFpsTime));
      fpsBadge.textContent = `${fps} FPS`;
      frameCount = 0;
      lastFpsTime = now;
    }

    rafId = requestAnimationFrame(processFrame);
  }

  // Event Listeners
  startBtn.addEventListener('click', () => startCamera());
  stopBtn.addEventListener('click', stopCamera);

  dictionarySelect.addEventListener('change', () => {
    if (detector) initDetector();
  });

  markerSizeInput.addEventListener('change', () => {
    if (overlay.width) initPosit(overlay.width);
  });

  cameraSelect.addEventListener('change', () => {
    if (cameraSelect.value) startCamera(cameraSelect.value);
  });

  toggleAxesBtn.addEventListener('click', () => {
    showAxes = !showAxes;
    toggleAxesBtn.classList.toggle('active', showAxes);
  });
})();
