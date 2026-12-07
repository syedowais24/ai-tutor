const HANDS_CDN_BASE = "https://cdn.jsdelivr.net/npm/@mediapipe/hands";
const CAMERA_UTILS_CDN_URL =
  "https://cdn.jsdelivr.net/npm/@mediapipe/camera_utils/camera_utils.js";

const scriptPromises = new Map();

/**
 * Loads an external browser script once and caches the promise.
 */
export function loadScriptOnce(src) {
  if (typeof document === "undefined") {
    return Promise.reject(new Error("Document unavailable"));
  }
  if (scriptPromises.has(src)) {
    return scriptPromises.get(src);
  }

  const existing = document.querySelector(`script[src="${src}"]`);
  if (existing && existing.dataset.loaded === "true") {
    return Promise.resolve();
  }

  const promise = new Promise((resolve, reject) => {
    const script = existing || document.createElement("script");
    if (!existing) {
      script.src = src;
      script.async = true;
      script.crossOrigin = "anonymous";
    }
    const onLoad = () => {
      script.dataset.loaded = "true";
      resolve();
    };
    const onError = () => {
      scriptPromises.delete(src);
      reject(new Error(`Failed to load script: ${src}`));
    };
    script.addEventListener("load", onLoad, { once: true });
    script.addEventListener("error", onError, { once: true });
    if (!existing) {
      document.head.appendChild(script);
    }
  });

  scriptPromises.set(src, promise);
  return promise;
}

/**
 * Loads @mediapipe/hands and @mediapipe/camera_utils from CDN
 * and returns window.Hands and window.Camera constructors.
 */
export async function loadMediaPipeHands() {
  if (typeof window === "undefined") {
    throw new Error("Window unavailable");
  }

  if (!window.Hands) {
    await loadScriptOnce(`${HANDS_CDN_BASE}/hands.js`);
  }
  if (!window.Camera) {
    await loadScriptOnce(CAMERA_UTILS_CDN_URL);
  }

  if (!window.Hands) {
    throw new Error("MediaPipe Hands constructor not available");
  }

  return {
    Hands: window.Hands,
    Camera: window.Camera || null,
    locateFile: (file) => `${HANDS_CDN_BASE}/${file}`
  };
}
