import React, { useState, useRef, useEffect, useMemo } from "react";
import {
  Camera,
  CameraOff,
  Hand,
  CheckCircle,
  RefreshCw,
  Sparkles,
  Activity,
  ListChecks,
  AlertCircle
} from "lucide-react";
import {
  HAND_CONNECTIONS,
  computeHandGeometry,
  evaluateHandshapeMatch,
  resolveSignProfile
} from "../utils/handGestureGeometry";
import { loadMediaPipeHands } from "../utils/mediapipeLoader";

const INITIAL_TELEMETRY = {
  fps: 0,
  detectionConfidence: 0,
  matchScore: 0,
  isMatched: false,
  handDetected: false,
  hint: "Show your hand in front of the camera to begin live landmark tracking.",
  geometry: null,
  checks: []
};

export default function SignGesturePractice({ currentSign, learnerId, onPracticeSuccess }) {
  const [isCameraActive, setIsCameraActive] = useState(false);
  const [mediapipeStatus, setMediapipeStatus] = useState("idle"); // idle | loading | ready | fallback
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [recognitionResult, setRecognitionResult] = useState(null);
  const [cameraFallbackNotice, setCameraFallbackNotice] = useState(null);
  const [manualPracticeOpen, setManualPracticeOpen] = useState(false);
  const [completedSteps, setCompletedSteps] = useState({});
  const [telemetry, setTelemetry] = useState(INITIAL_TELEMETRY);

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const mpCameraRef = useRef(null);
  const handsRef = useRef(null);
  const rafRef = useRef(null);
  const prevLandmarksRef = useRef(null);
  const currentSignRef = useRef(currentSign);
  const telemetryRef = useRef(INITIAL_TELEMETRY);
  const fpsWindowRef = useRef({ frames: 0, lastTs: 0, fps: 0 });
  const lastUiSyncRef = useRef(0);
  const isSendingFrameRef = useRef(false);
  const mountedRef = useRef(true);

  const signTerm = currentSign?.term || "Plant";
  const signGloss = currentSign?.gloss || "PLANT-GROW";

  const resolvedInfo = useMemo(() => resolveSignProfile(currentSign), [currentSign]);

  const practiceSteps = useMemo(() => {
    if (Array.isArray(currentSign?.steps) && currentSign.steps.length > 0) {
      return currentSign.steps;
    }
    if (
      Array.isArray(resolvedInfo?.matchedSign?.steps) &&
      resolvedInfo.matchedSign.steps.length > 0
    ) {
      return resolvedInfo.matchedSign.steps;
    }
    return [
      `Form handshape: ${currentSign?.handshape || "Open 5-handshape"}`,
      `Perform movement: ${currentSign?.movement || "Steady forward hold"}`,
      `Hold clearly at ${currentSign?.location || "chest level"} for 2 seconds`
    ];
  }, [currentSign, resolvedInfo]);

  useEffect(() => {
    currentSignRef.current = currentSign;
    setRecognitionResult(null);
    setCompletedSteps({});
  }, [currentSign?.term, currentSign?.gloss, currentSign?.svgType]);

  const drawLandmarksOverlay = (landmarks, isMatched) => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video) return;

    const width = video.videoWidth || 640;
    const height = video.videoHeight || 480;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);

    if (!landmarks || landmarks.length < 21) return;

    const strokeColor = isMatched ? "#10b981" : "#818cf8";
    const jointColor = isMatched ? "#34d399" : "#c7d2fe";
    const tipColor = isMatched ? "#ecfdf5" : "#fbbf24";

    // Mirror X coordinates to match -scale-x-100 video element
    const toPx = (pt) => ({
      x: (1 - pt.x) * width,
      y: pt.y * height
    });

    ctx.lineWidth = 3;
    ctx.strokeStyle = strokeColor;
    ctx.lineCap = "round";

    for (const [startIdx, endIdx] of HAND_CONNECTIONS) {
      const a = toPx(landmarks[startIdx]);
      const b = toPx(landmarks[endIdx]);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }

    const tipSet = new Set([4, 8, 12, 16, 20]);
    landmarks.forEach((pt, idx) => {
      const p = toPx(pt);
      const isTip = tipSet.has(idx);
      ctx.beginPath();
      ctx.arc(p.x, p.y, isTip ? 5.5 : 3.5, 0, Math.PI * 2);
      ctx.fillStyle = isTip ? tipColor : jointColor;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "#0f172a";
      ctx.stroke();
    });
  };

  const handleMediaPipeResults = (results) => {
    if (!mountedRef.current) return;

    const now = performance.now();
    const fpsState = fpsWindowRef.current;
    if (!fpsState.lastTs) fpsState.lastTs = now;
    fpsState.frames += 1;
    const elapsed = now - fpsState.lastTs;
    if (elapsed >= 500) {
      fpsState.fps = Number(((fpsState.frames * 1000) / elapsed).toFixed(1));
      fpsState.frames = 0;
      fpsState.lastTs = now;
    }

    const landmarks = results?.multiHandLandmarks?.[0] || null;
    const handednessScore = results?.multiHandedness?.[0]?.score;

    let nextTelemetry;
    if (landmarks) {
      const geometry = computeHandGeometry(landmarks, prevLandmarksRef.current);
      prevLandmarksRef.current = landmarks;
      const evaluation = evaluateHandshapeMatch(geometry, currentSignRef.current);
      drawLandmarksOverlay(landmarks, evaluation.isMatched);

      nextTelemetry = {
        fps: fpsState.fps,
        detectionConfidence:
          typeof handednessScore === "number" ? Math.round(handednessScore * 100) : 90,
        matchScore: evaluation.score,
        isMatched: evaluation.isMatched,
        handDetected: true,
        hint: evaluation.hint,
        geometry,
        checks: evaluation.checks
      };
    } else {
      prevLandmarksRef.current = null;
      drawLandmarksOverlay(null, false);
      nextTelemetry = {
        fps: fpsState.fps,
        detectionConfidence: 0,
        matchScore: 0,
        isMatched: false,
        handDetected: false,
        hint: "No hand detected. Center your hand clearly inside the frame.",
        geometry: null,
        checks: []
      };
    }

    telemetryRef.current = nextTelemetry;
    if (now - lastUiSyncRef.current >= 90) {
      lastUiSyncRef.current = now;
      setTelemetry(nextTelemetry);
    }
  };

  const cleanupTracking = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (mpCameraRef.current) {
      try {
        mpCameraRef.current.stop();
      } catch (_) {
        // Ignore camera stop errors during cleanup
      }
      mpCameraRef.current = null;
    }
    if (handsRef.current) {
      try {
        handsRef.current.close();
      } catch (_) {
        // Ignore MediaPipe close errors during cleanup
      }
      handsRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch (_) {
          // Ignore track stop errors
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (canvasRef.current) {
      const ctx = canvasRef.current.getContext("2d");
      if (ctx) ctx.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
    }
    prevLandmarksRef.current = null;
    isSendingFrameRef.current = false;
  };

  const stopCamera = () => {
    cleanupTracking();
    setIsCameraActive(false);
    setMediapipeStatus("idle");
    setTelemetry(INITIAL_TELEMETRY);
    telemetryRef.current = INITIAL_TELEMETRY;
    setRecognitionResult(null);
  };

  const startCamera = async () => {
    setCameraFallbackNotice(null);
    setRecognitionResult(null);

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      setCameraFallbackNotice(
        "Webcam API is unavailable in this browser context. Switched to manual step-by-step practice."
      );
      setIsCameraActive(false);
      setManualPracticeOpen(true);
      setMediapipeStatus("fallback");
      return;
    }

    let stream = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" }
      });
    } catch (err) {
      const reason =
        err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError"
          ? "Camera permission was denied."
          : err?.name === "NotFoundError" || err?.name === "DevicesNotFoundError"
          ? "No webcam device detected."
          : "Camera is currently unavailable.";
      setCameraFallbackNotice(
        `${reason} Switched cleanly to manual step-by-step sign practice.`
      );
      setIsCameraActive(false);
      setManualPracticeOpen(true);
      setMediapipeStatus("fallback");
      return;
    }

    if (!mountedRef.current) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    streamRef.current = stream;
    setIsCameraActive(true);
    setManualPracticeOpen(false);
    setMediapipeStatus("loading");

    // Wait one tick so <video ref={videoRef}> is mounted
    requestAnimationFrame(async () => {
      if (!mountedRef.current || !videoRef.current) return;
      try {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      } catch (_) {
        // Ignore autoplay interruption
      }

      try {
        const { Hands, Camera: MPCamera, locateFile } = await loadMediaPipeHands();
        if (!mountedRef.current || !videoRef.current) return;

        const hands = new Hands({ locateFile });
        hands.setOptions({
          maxNumHands: 1,
          modelComplexity: 1,
          minDetectionConfidence: 0.6,
          minTrackingConfidence: 0.55
        });
        hands.onResults(handleMediaPipeResults);
        handsRef.current = hands;

        if (MPCamera) {
          const mpCam = new MPCamera(videoRef.current, {
            onFrame: async () => {
              if (!handsRef.current || !videoRef.current || isSendingFrameRef.current) return;
              if (videoRef.current.readyState < 2) return;
              isSendingFrameRef.current = true;
              try {
                await handsRef.current.send({ image: videoRef.current });
              } catch (_) {
                // Swallow transient frame errors gracefully
              } finally {
                isSendingFrameRef.current = false;
              }
            },
            width: 640,
            height: 480
          });
          mpCameraRef.current = mpCam;
          await mpCam.start();
        } else {
          const pumpFrame = async () => {
            if (!mountedRef.current || !handsRef.current || !videoRef.current) return;
            if (!isSendingFrameRef.current && videoRef.current.readyState >= 2) {
              isSendingFrameRef.current = true;
              try {
                await handsRef.current.send({ image: videoRef.current });
              } catch (_) {
                // Ignore transient send errors
              } finally {
                isSendingFrameRef.current = false;
              }
            }
            rafRef.current = requestAnimationFrame(pumpFrame);
          };
          rafRef.current = requestAnimationFrame(pumpFrame);
        }

        if (mountedRef.current) {
          setMediapipeStatus("ready");
        }
      } catch (_) {
        if (mountedRef.current) {
          setMediapipeStatus("fallback");
          setCameraFallbackNotice(
            "MediaPipe Hands model could not be loaded (offline or CDN blocked). Live camera preview remains active alongside manual step-by-step practice."
          );
          setManualPracticeOpen(true);
        }
      }
    });
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cleanupTracking();
    };
  }, []);

  const submitGesturePractice = async ({
    motionScore,
    hasDetectedHand,
    matchScore,
    detectionConfidence,
    fps
  }) => {
    setIsAnalyzing(true);
    setRecognitionResult(null);

    try {
      const apiBase =
        typeof window !== "undefined" && window.location.origin.includes(":8000")
          ? window.location.origin + "/api"
          : "http://127.0.0.1:8000/api";

      const response = await fetch(`${apiBase}/multimodal/gesture`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          learner_id: learnerId,
          target_sign: signTerm,
          motion_score: Number(motionScore.toFixed(2)),
          has_detected_hand: hasDetectedHand,
          match_score: matchScore,
          detection_confidence: detectionConfidence,
          fps
        })
      });
      const data = await response.json();
      setRecognitionResult(data);
      if (data?.is_matched && typeof onPracticeSuccess === "function") {
        onPracticeSuccess(currentSign);
      }
    } catch (_) {
      setRecognitionResult({
        target_sign: signTerm,
        is_matched: matchScore >= 70,
        confidence: Number((matchScore / 100).toFixed(2)),
        feedback:
          matchScore >= 70
            ? `Client-side MediaPipe geometry matched '${signTerm}' at ${matchScore}%!`
            : `Keep practicing '${signTerm}' (${matchScore}% geometric alignment).`,
        architecture_note: "Client-side 21-landmark MediaPipe Hands evaluator."
      });
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleCaptureAndRecognize = async () => {
    const t = telemetryRef.current;
    const normalizedScore = t.handDetected
      ? Math.max(t.matchScore / 100, t.geometry?.motionScore || 0)
      : 0.25;
    await submitGesturePractice({
      motionScore: normalizedScore,
      hasDetectedHand: t.handDetected,
      matchScore: t.matchScore,
      detectionConfidence: t.detectionConfidence,
      fps: t.fps
    });
  };

  const toggleManualStep = (idx) => {
    setCompletedSteps((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  const allManualStepsDone =
    practiceSteps.length > 0 && practiceSteps.every((_, i) => Boolean(completedSteps[i]));

  const handleCompleteManualPractice = async () => {
    await submitGesturePractice({
      motionScore: 0.78,
      hasDetectedHand: true,
      matchScore: 100,
      detectionConfidence: 100,
      fps: 0
    });
  };

  return (
    <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 mt-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <div className="p-2 bg-indigo-50 text-indigo-700 rounded-lg">
            <Hand size={20} />
          </div>
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-indigo-700 bg-indigo-50 px-2.5 py-0.5 rounded-full">
              Phase 11: MediaPipe 21-Landmark Gesture Studio
            </span>
            <h3 className="text-lg font-bold text-slate-900">
              Interactive Sign Practice Studio
            </h3>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setManualPracticeOpen((v) => !v)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-bold text-xs bg-slate-100 text-slate-700 hover:bg-slate-200 transition"
          >
            <ListChecks size={14} /> Step-by-Step Guide
          </button>

          <button
            type="button"
            onClick={isCameraActive ? stopCamera : startCamera}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-xl font-bold text-xs transition ${
              isCameraActive
                ? "bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100"
                : "bg-indigo-600 text-white hover:bg-indigo-700 shadow-sm"
            }`}
          >
            {isCameraActive ? (
              <>
                <CameraOff size={15} /> Turn Off Camera
              </>
            ) : (
              <>
                <Camera size={15} /> Open Camera to Practice Sign
              </>
            )}
          </button>
        </div>
      </div>

      {cameraFallbackNotice && (
        <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 mb-3 font-medium flex items-start gap-2">
          <AlertCircle size={15} className="text-amber-600 shrink-0 mt-0.5" />
          <span>{cameraFallbackNotice}</span>
        </div>
      )}

      {/* Camera / Interactive Video Canvas View */}
      {isCameraActive ? (
        <div className="space-y-3">
          <div className="relative rounded-2xl overflow-hidden bg-slate-950 aspect-video max-h-80 flex items-center justify-center border border-slate-300">
            <video
              ref={videoRef}
              playsInline
              muted
              className="w-full h-full object-cover transform -scale-x-100"
            />
            <canvas
              ref={canvasRef}
              className="absolute inset-0 w-full h-full object-cover pointer-events-none"
            />

            {/* Target Gesture Overlay Box */}
            <div className="absolute top-3 left-3 bg-slate-900/85 backdrop-blur-md px-3 py-1.5 rounded-xl text-white text-xs border border-white/20 max-w-[75%]">
              Target Sign: <strong>{signTerm}</strong> ({signGloss}){" "}
              <span className="text-[10px] text-amber-300 ml-1">
                • placeholder glosses, not verified ISL/ASL
              </span>
            </div>

            {/* Live Match Badge */}
            <div
              className={`absolute top-3 right-3 px-2.5 py-1 rounded-xl text-xs font-extrabold border backdrop-blur-md ${
                telemetry.isMatched
                  ? "bg-emerald-600/90 text-white border-emerald-300"
                  : telemetry.handDetected
                  ? "bg-indigo-600/85 text-white border-indigo-300"
                  : "bg-slate-800/80 text-slate-200 border-slate-600"
              }`}
            >
              {mediapipeStatus === "loading"
                ? "Loading MediaPipe..."
                : telemetry.handDetected
                ? `Match ${telemetry.matchScore}%`
                : "Waiting for Hand"}
            </div>
          </div>

          {/* Lightweight Diagnostic Telemetry Panel (IEEE Benchmarks) */}
          <div className="bg-slate-900 text-slate-100 rounded-xl p-3.5 border border-slate-700 space-y-2.5">
            <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-slate-400 font-bold">
              <span className="flex items-center gap-1.5 text-indigo-300">
                <Activity size={13} /> MediaPipe Hands Telemetry (Client-Side 21-Landmark)
              </span>
              <span className="font-mono text-slate-300">
                {mediapipeStatus === "ready"
                  ? "MODEL: ACTIVE"
                  : mediapipeStatus === "loading"
                  ? "MODEL: LOADING"
                  : "MODEL: FALLBACK"}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="bg-slate-800/90 rounded-lg p-2 border border-slate-700">
                <span className="text-[10px] text-slate-400 block uppercase">Live FPS</span>
                <span className="text-base font-black font-mono text-sky-400">
                  {telemetry.fps.toFixed(1)}
                </span>
              </div>
              <div className="bg-slate-800/90 rounded-lg p-2 border border-slate-700">
                <span className="text-[10px] text-slate-400 block uppercase">
                  Hand Confidence
                </span>
                <span className="text-base font-black font-mono text-indigo-300">
                  {telemetry.detectionConfidence}%
                </span>
              </div>
              <div className="bg-slate-800/90 rounded-lg p-2 border border-slate-700">
                <span className="text-[10px] text-slate-400 block uppercase">
                  Handshape Match
                </span>
                <span
                  className={`text-base font-black font-mono ${
                    telemetry.isMatched ? "text-emerald-400" : "text-amber-300"
                  }`}
                >
                  {telemetry.matchScore}%
                </span>
              </div>
            </div>

            {/* Live Match Progress Bar */}
            <div className="w-full h-2 bg-slate-800 rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-150 ${
                  telemetry.isMatched ? "bg-emerald-400" : "bg-indigo-400"
                }`}
                style={{ width: `${telemetry.matchScore}%` }}
              />
            </div>

            {/* Finger Extension & Euclidean Distance Readout */}
            {telemetry.geometry ? (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-1">
                <div className="flex flex-wrap gap-1">
                  {["thumb", "index", "middle", "ring", "pinky"].map((f) => {
                    const st = telemetry.geometry.fingers[f].state;
                    return (
                      <span
                        key={f}
                        className={`px-1.5 py-0.5 rounded font-mono uppercase ${
                          st === "ext"
                            ? "bg-emerald-900/70 text-emerald-300 border border-emerald-700"
                            : st === "curved"
                            ? "bg-amber-900/70 text-amber-300 border border-amber-700"
                            : "bg-slate-800 text-slate-300 border border-slate-700"
                        }`}
                      >
                        {f[0].toUpperCase()}:{st}
                      </span>
                    );
                  })}
                </div>
                <span className="font-mono text-slate-300">
                  Pinch(T-I): {telemetry.geometry.pinch.thumbIndex} • Axis:{" "}
                  {telemetry.geometry.orientation.toUpperCase()}
                </span>
              </div>
            ) : null}

            <p className="text-xs text-slate-300 font-medium">{telemetry.hint}</p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-500 font-medium">
              Perform the <strong>{signTerm}</strong> handshape in front of the lens.
            </p>
            <button
              type="button"
              onClick={handleCaptureAndRecognize}
              disabled={isAnalyzing}
              className="flex items-center gap-2 px-5 py-2 rounded-xl bg-indigo-600 text-white font-bold text-xs hover:bg-indigo-700 transition shadow-sm disabled:opacity-50"
            >
              {isAnalyzing ? (
                <>
                  <RefreshCw size={14} className="animate-spin" /> Evaluating Landmark Match...
                </>
              ) : (
                <>
                  <Sparkles size={14} /> Recognize My Sign
                </>
              )}
            </button>
          </div>
        </div>
      ) : (
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
          <div className="space-y-1 text-center sm:text-left">
            <p className="font-bold text-slate-800">
              Practice Sign: <span className="text-indigo-700">{signTerm}</span> ({signGloss}){" "}
              <span className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded ml-1 font-medium">
                placeholder glosses, not verified ISL/ASL
              </span>
            </p>
            <p className="text-slate-500">
              Open your camera for real-time 21-landmark MediaPipe handshape matching, or use the
              step-by-step practice guide.
            </p>
          </div>
          <button
            type="button"
            onClick={startCamera}
            className="flex items-center gap-1.5 px-4 py-2 bg-indigo-600 text-white font-bold rounded-xl hover:bg-indigo-700 transition shrink-0"
          >
            <Camera size={15} /> Start Practice
          </button>
        </div>
      )}

      {/* Manual Step-by-Step Practice Fallback / Guide */}
      {manualPracticeOpen && (
        <div className="mt-3 p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
              <ListChecks size={15} className="text-indigo-600" />
              Manual Step-by-Step Practice: {signTerm}
            </h4>
            <span className="text-[10px] text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded font-medium">
              placeholder glosses, not verified ISL/ASL
            </span>
          </div>

          <div className="space-y-2">
            {practiceSteps.map((stepText, idx) => {
              const checked = Boolean(completedSteps[idx]);
              return (
                <label
                  key={idx}
                  className={`flex items-start gap-2.5 p-2.5 rounded-lg border text-xs cursor-pointer transition ${
                    checked
                      ? "bg-emerald-50 border-emerald-300 text-emerald-950"
                      : "bg-white border-slate-200 text-slate-700 hover:border-indigo-300"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleManualStep(idx)}
                    className="mt-0.5 accent-emerald-600"
                  />
                  <span className="font-medium leading-relaxed">
                    <strong>Step {idx + 1}:</strong> {stepText}
                  </span>
                </label>
              );
            })}
          </div>

          <div className="flex items-center justify-between pt-1">
            <span className="text-[11px] text-slate-500">
              Check off each formation step as you practice.
            </span>
            <button
              type="button"
              onClick={handleCompleteManualPractice}
              disabled={!allManualStepsDone || isAnalyzing}
              className="px-4 py-1.5 rounded-xl bg-emerald-600 text-white font-bold text-xs hover:bg-emerald-700 transition disabled:opacity-45"
            >
              Complete Manual Practice
            </button>
          </div>
        </div>
      )}

      {/* Recognition Outcome Card */}
      {recognitionResult && (
        <div
          className={`mt-4 p-4 rounded-xl border-2 transition-all ${
            recognitionResult.is_matched
              ? "bg-emerald-50 border-emerald-400 text-emerald-950"
              : "bg-amber-50 border-amber-400 text-amber-950"
          }`}
        >
          <div className="flex items-start gap-2.5">
            <CheckCircle
              size={22}
              className={
                recognitionResult.is_matched
                  ? "text-emerald-600 shrink-0 mt-0.5"
                  : "text-amber-600 shrink-0 mt-0.5"
              }
            />
            <div className="space-y-1">
              <h4 className="font-extrabold text-sm">
                Gesture Analysis: {recognitionResult.target_sign}
              </h4>
              <p className="text-xs font-medium leading-relaxed">
                {recognitionResult.feedback}
              </p>
              <div className="text-[11px] text-slate-500 pt-1">
                Match Confidence: <strong>{Math.round((recognitionResult.confidence || 0) * 100)}%</strong> •{" "}
                {recognitionResult.architecture_note}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
