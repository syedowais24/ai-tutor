import { PREDEFINED_SIGNS } from "../data/predefinedSignsDataset";

/**
 * Standard 21-landmark MediaPipe Hand skeleton connections.
 */
export const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],       // Thumb
  [0, 5], [5, 6], [6, 7], [7, 8],       // Index
  [0, 9], [9, 10], [10, 11], [11, 12],  // Middle
  [0, 13], [13, 14], [14, 15], [15, 16],// Ring
  [0, 17], [17, 18], [18, 19], [19, 20],// Pinky
  [5, 9], [9, 13], [13, 17]             // Palm knuckles
];

function dist3D(a, b) {
  const dx = (a.x || 0) - (b.x || 0);
  const dy = (a.y || 0) - (b.y || 0);
  const dz = (a.z || 0) - (b.z || 0);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function dist2D(a, b) {
  const dx = (a.x || 0) - (b.x || 0);
  const dy = (a.y || 0) - (b.y || 0);
  return Math.sqrt(dx * dx + dy * dy);
}

function jointAngleDeg(a, b, c) {
  const v1 = { x: a.x - b.x, y: a.y - b.y, z: (a.z || 0) - (b.z || 0) };
  const v2 = { x: c.x - b.x, y: c.y - b.y, z: (c.z || 0) - (b.z || 0) };
  const m1 = Math.sqrt(v1.x * v1.x + v1.y * v1.y + v1.z * v1.z);
  const m2 = Math.sqrt(v2.x * v2.x + v2.y * v2.y + v2.z * v2.z);
  if (m1 < 1e-5 || m2 < 1e-5) return 180;
  const cosTheta = Math.max(-1, Math.min(1, (v1.x * v2.x + v1.y * v2.y + v1.z * v2.z) / (m1 * m2)));
  return (Math.acos(cosTheta) * 180) / Math.PI;
}

function computeFingerCurl(lm, mcpIdx, pipIdx, dipIdx, tipIdx) {
  const pipAngle = jointAngleDeg(lm[mcpIdx], lm[pipIdx], lm[dipIdx]);
  const dipAngle = jointAngleDeg(lm[pipIdx], lm[dipIdx], lm[tipIdx]);
  const avgAngle = (pipAngle + dipAngle) / 2;
  // 180 deg = straight (curl ~ 0), 60 deg = curled (curl ~ 1)
  const angleCurl = Math.max(0, Math.min(1, (170 - avgAngle) / 105));

  const wristToMcp = Math.max(dist3D(lm[0], lm[mcpIdx]), 1e-4);
  const wristToTip = dist3D(lm[0], lm[tipIdx]);
  const ratio = wristToTip / wristToMcp;
  // Extended ratio ~ 1.75+, curled ratio ~ 0.8-1.1
  const distCurl = Math.max(0, Math.min(1, (1.72 - ratio) / 0.72));

  const curl = Number((0.65 * angleCurl + 0.35 * distCurl).toFixed(2));
  let state = "ext";
  if (curl >= 0.6) state = "curl";
  else if (curl >= 0.3) state = "curved";

  return {
    curl,
    state,
    extended: curl < 0.36
  };
}

/**
 * Extracts normalized 3D hand geometry from MediaPipe's 21 landmarks.
 */
export function computeHandGeometry(lm, prevLm = null) {
  if (!lm || lm.length < 21) return null;

  const palmScale = Math.max(dist3D(lm[0], lm[9]), 0.04);

  const index = computeFingerCurl(lm, 5, 6, 7, 8);
  const middle = computeFingerCurl(lm, 9, 10, 11, 12);
  const ring = computeFingerCurl(lm, 13, 14, 15, 16);
  const pinky = computeFingerCurl(lm, 17, 18, 19, 20);

  // Thumb geometry
  const thumbOutRatio = dist3D(lm[4], lm[17]) / palmScale;
  const thumbIndexMcpRatio = dist3D(lm[4], lm[5]) / palmScale;
  const thumbIpAngle = jointAngleDeg(lm[2], lm[3], lm[4]);
  const thumbCurl = Number(
    Math.max(0, Math.min(1, 1 - (thumbOutRatio - 0.65) / 0.75)).toFixed(2)
  );
  const thumbExtended = thumbOutRatio > 0.92 && thumbIndexMcpRatio > 0.52 && thumbIpAngle > 130;
  const thumbState = thumbExtended ? "ext" : thumbCurl >= 0.6 ? "curl" : "curved";

  const thumbDy = lm[4].y - lm[2].y;
  const thumbLen2D = Math.max(dist2D(lm[4], lm[2]), 1e-4);
  const thumbVerticalNorm = thumbDy / thumbLen2D;
  let thumbDirection = "side";
  if (thumbVerticalNorm < -0.52) thumbDirection = "up";
  else if (thumbVerticalNorm > 0.52) thumbDirection = "down";

  // Normalized Euclidean pinch & spread distances
  const thumbIndexPinch = Number((dist3D(lm[4], lm[8]) / palmScale).toFixed(2));
  const thumbMiddlePinch = Number((dist3D(lm[4], lm[12]) / palmScale).toFixed(2));
  const thumbRingPinch = Number((dist3D(lm[4], lm[16]) / palmScale).toFixed(2));
  const thumbPinkyPinch = Number((dist3D(lm[4], lm[20]) / palmScale).toFixed(2));
  const indexMiddleSpread = Number((dist3D(lm[8], lm[12]) / palmScale).toFixed(2));

  // Crossed fingers check (Letter R)
  const indexMiddleCrossed =
    index.extended &&
    middle.extended &&
    (lm[8].x - lm[12].x) * (lm[5].x - lm[9].x) < 0;

  // Palm / hand axis orientation (wrist -> middle MCP)
  const axisDx = lm[9].x - lm[0].x;
  const axisDy = lm[9].y - lm[0].y;
  let orientation = "horizontal";
  if (Math.abs(axisDy) >= Math.abs(axisDx) * 1.15) {
    orientation = axisDy < 0 ? "up" : "down";
  }

  // Palm normal Z via cross product of (indexMCP - wrist) x (pinkyMCP - wrist)
  const v1x = lm[5].x - lm[0].x;
  const v1y = lm[5].y - lm[0].y;
  const v2x = lm[17].x - lm[0].x;
  const v2y = lm[17].y - lm[0].y;
  const crossZ = v1x * v2y - v1y * v2x;
  const palmFacing = Math.abs(crossZ) < 0.004 ? "side" : crossZ > 0 ? "camera" : "inward";

  // Inter-frame normalized motion energy
  let motionScore = 0;
  if (prevLm && prevLm.length >= 21) {
    const keyIndices = [0, 4, 8, 12, 16, 20];
    let totalDisp = 0;
    for (const idx of keyIndices) {
      totalDisp += dist3D(lm[idx], prevLm[idx]);
    }
    const avgNormDisp = totalDisp / (keyIndices.length * palmScale);
    motionScore = Number(Math.min(1, avgNormDisp * 4.5).toFixed(2));
  }

  return {
    palmScale: Number(palmScale.toFixed(3)),
    fingers: {
      thumb: { curl: thumbCurl, state: thumbState, extended: thumbExtended },
      index,
      middle,
      ring,
      pinky
    },
    thumbDirection,
    pinch: {
      thumbIndex: thumbIndexPinch,
      thumbMiddle: thumbMiddlePinch,
      thumbRing: thumbRingPinch,
      thumbPinky: thumbPinkyPinch
    },
    indexMiddleSpread,
    indexMiddleCrossed,
    orientation,
    palmFacing,
    motionScore
  };
}

// Reusable base handshape templates
const T_THUMBS_UP = { fingers: ["ext", "curl", "curl", "curl", "curl"], thumbDir: "up" };
const T_THUMBS_DOWN = { fingers: ["ext", "curl", "curl", "curl", "curl"], thumbDir: "down" };
const T_FIST = { fingers: ["curl", "curl", "curl", "curl", "curl"] };
const T_FLAT_B = { fingers: ["any", "ext", "ext", "ext", "ext"], spreadMax: 0.55 };
const T_OPEN_5 = { fingers: ["ext", "ext", "ext", "ext", "ext"] };
const T_CURVED_C = { fingers: ["ext", "curved", "curved", "curved", "curved"] };
const T_INDEX_1 = { fingers: ["curl", "ext", "curl", "curl", "curl"] };
const T_V_SPREAD = { fingers: ["curl", "ext", "ext", "curl", "curl"], spreadMin: 0.28 };
const T_U_TOGETHER = { fingers: ["curl", "ext", "ext", "curl", "curl"], spreadMax: 0.42 };
const T_W_3 = { fingers: ["curl", "ext", "ext", "ext", "curl"] };
const T_L_SHAPE = { fingers: ["ext", "ext", "curl", "curl", "curl"] };
const T_Y_SHAPE = { fingers: ["ext", "curl", "curl", "curl", "ext"] };
const T_O_PINCH = { fingers: ["any", "curved", "curved", "curved", "curved"], pinchTI: 0.55 };
const T_F_RING = { fingers: ["any", "curved", "ext", "ext", "ext"], pinchTI: 0.48 };
const T_PINKY_I = { fingers: ["curl", "curl", "curl", "curl", "ext"] };
const T_HOOK_X = { fingers: ["curl", "curved", "curl", "curl", "curl"] };

/**
 * Geometric target profiles for all 96 predefined signs (+ lesson aliases).
 * finger tuple order: [thumb, index, middle, ring, pinky]
 */
export const SIGN_GEOMETRY_PROFILES = {
  // 1. Social & Emotions
  thumbs_up: { ...T_THUMBS_UP },
  thumbs_down: { ...T_THUMBS_DOWN },
  fist_nod: { ...T_FIST, needsMotion: true },
  pinch_close: { fingers: ["ext", "ext", "ext", "curl", "curl"], pinchTM: 0.65, needsMotion: true },
  palm_circle: { ...T_FLAT_B, needsMotion: true },
  chin_forward: { ...T_FLAT_B, orientation: "up", needsMotion: true },
  open_wave: { ...T_OPEN_5, orientation: "up", needsMotion: true },
  wave_goodbye: { ...T_OPEN_5, needsMotion: true },
  upward_sweep: { ...T_OPEN_5, needsMotion: true },
  face_downward: { ...T_CURVED_C, needsMotion: true },
  arms_cross: { ...T_FIST },
  interlock_hooks: { ...T_HOOK_X, needsMotion: true },
  fist_circle: { ...T_FIST, needsMotion: true },
  pinch_pull: { fingers: ["any", "ext", "curved", "ext", "ext"], pinchTM: 0.65, needsMotion: true },
  pinch_drop: { fingers: ["any", "ext", "curved", "ext", "ext"], needsMotion: true },

  // 2. Communication & Classroom
  palm_lift: { ...T_THUMBS_UP, needsMotion: true },
  palm_chop: { ...T_FLAT_B, needsMotion: true },
  forehead_flick: { ...T_INDEX_1, orientation: "up", needsMotion: true },
  palms_shrug: { ...T_OPEN_5, needsMotion: true },
  forehead_y_pull: { ...T_Y_SHAPE, needsMotion: true },
  index_wag: { ...T_INDEX_1, orientation: "up", needsMotion: true },
  chin_circle: { ...T_L_SHAPE, needsMotion: true },
  rolling_knuckles: { fingers: ["any", "curved", "curved", "curved", "curved"], needsMotion: true },
  curved_arc: { ...T_CURVED_C, needsMotion: true },
  palm_glide: { ...T_FLAT_B, needsMotion: true },
  wiggle_fingers: { ...T_OPEN_5, needsMotion: true },
  flick_out: { ...T_OPEN_5, needsMotion: true },
  v_from_eyes: { ...T_V_SPREAD, needsMotion: true },
  cup_ear: { ...T_CURVED_C, orientation: "up" },
  palm_to_forehead: { ...T_O_PINCH, needsMotion: true },

  // 3. Daily Life & Actions
  mouth_tap: { ...T_O_PINCH, needsMotion: true },
  cup_tilt: { ...T_CURVED_C, needsMotion: true },
  w_chin: { ...T_W_3, orientation: "up" },
  face_close: { ...T_O_PINCH, needsMotion: true },
  index_forward: { ...T_INDEX_1, needsMotion: true },
  index_inward: { ...T_INDEX_1, needsMotion: true },
  v_scan: { ...T_V_SPREAD, orientation: "down", needsMotion: true },
  pen_palm: { ...T_O_PINCH, needsMotion: true },
  y_twist: { ...T_Y_SHAPE, needsMotion: true },
  f_circle: { ...T_F_RING, needsMotion: true },
  chin_thumb_tap: { ...T_OPEN_5 },
  forehead_thumb_tap: { ...T_OPEN_5 },
  roof_walls: { ...T_FLAT_B },
  open_book: { ...T_FLAT_B, needsMotion: true },
  wrist_tap: { ...T_INDEX_1, needsMotion: true },

  // 4. Science & Nature
  sun_circle_rays: { ...T_OPEN_5, needsMotion: true },
  crescent_hand: { ...T_CURVED_C },
  alternate_point: { ...T_INDEX_1, orientation: "up", needsMotion: true },
  rain_drops: { ...T_CURVED_C, needsMotion: true },
  claw_from_mouth: { ...T_CURVED_C, needsMotion: true },
  shiver_fists: { ...T_FIST, needsMotion: true },
  tree_branch: { ...T_OPEN_5, orientation: "up", needsMotion: true },
  flower_bloom: { ...T_O_PINCH, needsMotion: true },
  axis_rock: { fingers: ["any", "ext", "curved", "ext", "ext"], pinchTM: 0.65, needsMotion: true },
  fire_flames: { ...T_OPEN_5, orientation: "up", needsMotion: true },
  expand_l: { ...T_L_SHAPE, needsMotion: true },
  squeeze_palms: { ...T_FLAT_B, needsMotion: true },
  flick_chin_light: { fingers: ["any", "ext", "curved", "ext", "ext"], pinchTM: 0.65, needsMotion: true },
  cross_face_dark: { ...T_FLAT_B, needsMotion: true },
  index_snap: { ...T_L_SHAPE, needsMotion: true },

  // Lesson-specific aliases from SignSupportViewer
  solid_tap: { ...T_FIST, needsMotion: true },
  rising_steam: { ...T_OPEN_5, needsMotion: true },
  default: { ...T_OPEN_5 },

  // 5. Numbers 1-10
  num_1: { ...T_INDEX_1, orientation: "up" },
  num_2: { ...T_V_SPREAD, orientation: "up" },
  num_3: { fingers: ["ext", "ext", "ext", "curl", "curl"], orientation: "up" },
  num_4: { ...T_FLAT_B, orientation: "up" },
  num_5: { ...T_OPEN_5, orientation: "up" },
  num_6: { fingers: ["any", "ext", "ext", "ext", "curved"], pinchTP: 0.55, orientation: "up" },
  num_7: { fingers: ["any", "ext", "ext", "curved", "ext"], pinchTR: 0.55, orientation: "up" },
  num_8: { fingers: ["any", "ext", "curved", "ext", "ext"], pinchTM: 0.55, orientation: "up" },
  num_9: { ...T_F_RING, orientation: "up" },
  num_10: { ...T_THUMBS_UP, needsMotion: true },

  // 6. Manual Alphabet A-Z
  alpha_a: { fingers: ["ext", "curl", "curl", "curl", "curl"], orientation: "up" },
  alpha_b: { ...T_FLAT_B, orientation: "up" },
  alpha_c: { ...T_CURVED_C },
  alpha_d: { fingers: ["any", "ext", "curved", "curved", "curved"], pinchTM: 0.6, orientation: "up" },
  alpha_e: { fingers: ["curl", "curved", "curved", "curved", "curved"], orientation: "up" },
  alpha_f: { ...T_F_RING, orientation: "up" },
  alpha_g: { ...T_L_SHAPE, orientation: "horizontal" },
  alpha_h: { ...T_U_TOGETHER, orientation: "horizontal" },
  alpha_i: { ...T_PINKY_I, orientation: "up" },
  alpha_j: { ...T_PINKY_I, needsMotion: true },
  alpha_k: { fingers: ["ext", "ext", "ext", "curl", "curl"], orientation: "up" },
  alpha_l: { ...T_L_SHAPE, orientation: "up" },
  alpha_m: { ...T_FIST, orientation: "up" },
  alpha_n: { ...T_FIST, orientation: "up" },
  alpha_o: { ...T_O_PINCH, orientation: "up" },
  alpha_p: { fingers: ["ext", "ext", "ext", "curl", "curl"], orientation: "down" },
  alpha_q: { ...T_L_SHAPE, orientation: "down" },
  alpha_r: { fingers: ["curl", "ext", "ext", "curl", "curl"], crossed: true, orientation: "up" },
  alpha_s: { ...T_FIST, orientation: "up" },
  alpha_t: { ...T_FIST, orientation: "up" },
  alpha_u: { ...T_U_TOGETHER, orientation: "up" },
  alpha_v: { ...T_V_SPREAD, orientation: "up" },
  alpha_w: { ...T_W_3, orientation: "up" },
  alpha_x: { ...T_HOOK_X, orientation: "up" },
  alpha_y: { ...T_Y_SHAPE, orientation: "up" },
  alpha_z: { ...T_INDEX_1, needsMotion: true }
};

/**
 * Resolves the best dataset sign & target geometric profile for any currentSign object.
 */
export function resolveSignProfile(currentSign) {
  const directType = (currentSign?.svgType || "").toLowerCase().trim();
  if (directType && SIGN_GEOMETRY_PROFILES[directType]) {
    return {
      svgType: directType,
      profile: SIGN_GEOMETRY_PROFILES[directType],
      matchedSign: currentSign
    };
  }

  const termLower = (currentSign?.term || "").toLowerCase().trim();
  const matched = PREDEFINED_SIGNS.find(
    (s) =>
      s.term.toLowerCase() === termLower ||
      (termLower && s.term.toLowerCase().includes(termLower)) ||
      (termLower && termLower.includes(s.term.toLowerCase()))
  );

  if (matched && SIGN_GEOMETRY_PROFILES[matched.svgType]) {
    return {
      svgType: matched.svgType,
      profile: SIGN_GEOMETRY_PROFILES[matched.svgType],
      matchedSign: matched
    };
  }

  // Keyword inference fallback for custom open-domain lesson sign cards
  const hint = `${termLower} ${(currentSign?.handshape || "").toLowerCase()}`;
  let inferredType = "default";
  if (hint.includes("water") || hint.includes("liquid")) inferredType = "w_chin";
  else if (hint.includes("solid") || hint.includes("fist")) inferredType = "fist_nod";
  else if (hint.includes("sun") || hint.includes("light")) inferredType = "sun_circle_rays";
  else if (hint.includes("plant") || hint.includes("tree") || hint.includes("grow")) inferredType = "tree_branch";
  else if (hint.includes("thumb")) inferredType = "thumbs_up";
  else if (hint.includes("index") || hint.includes("point")) inferredType = "num_1";
  else if (hint.includes("v-hand") || hint.includes("two")) inferredType = "num_2";
  else if (hint.includes("pinch") || hint.includes("o-hand")) inferredType = "alpha_o";

  return {
    svgType: inferredType,
    profile: SIGN_GEOMETRY_PROFILES[inferredType] || SIGN_GEOMETRY_PROFILES.default,
    matchedSign: currentSign
  };
}

function scoreFingerMatch(actualState, expected) {
  if (!expected || expected === "any") return 1.0;
  if (actualState === expected) return 1.0;
  if (expected === "curved" && (actualState === "ext" || actualState === "curl")) return 0.55;
  if (expected === "ext" && actualState === "curved") return 0.5;
  if (expected === "curl" && actualState === "curved") return 0.5;
  return 0.0;
}

/**
 * Evaluates how closely the detected 21-landmark hand geometry matches the active sign.
 */
export function evaluateHandshapeMatch(geometry, currentSign) {
  const resolved = resolveSignProfile(currentSign);
  if (!geometry) {
    return {
      score: 0,
      isMatched: false,
      svgType: resolved.svgType,
      hint: "Place your hand clearly inside the camera frame.",
      checks: []
    };
  }

  const profile = resolved.profile;
  const fingerKeys = ["thumb", "index", "middle", "ring", "pinky"];
  const fingerLabels = ["Thumb", "Index", "Middle", "Ring", "Pinky"];

  let totalWeight = 0;
  let weightedScore = 0;
  const mismatchedFingers = [];

  fingerKeys.forEach((key, idx) => {
    const expected = profile.fingers?.[idx] || "any";
    if (expected === "any") return;
    const weight = 1.0;
    const s = scoreFingerMatch(geometry.fingers[key].state, expected);
    totalWeight += weight;
    weightedScore += weight * s;
    if (s < 0.7) {
      const actionVerb =
        expected === "ext" ? "Extend" : expected === "curl" ? "Curl" : "Curve";
      mismatchedFingers.push(`${actionVerb} ${fingerLabels[idx]}`);
    }
  });

  const checks = [];

  // Thumb direction constraint (thumbs_up / thumbs_down / num_10)
  if (profile.thumbDir) {
    const dirOk = geometry.thumbDirection === profile.thumbDir;
    totalWeight += 1.4;
    weightedScore += dirOk ? 1.4 : 0.15;
    checks.push({ label: `Thumb ${profile.thumbDir}`, ok: dirOk });
  }

  // Pinch Euclidean distance constraints
  if (profile.pinchTI !== undefined) {
    const ok = geometry.pinch.thumbIndex <= profile.pinchTI;
    const closeness = ok ? 1 : Math.max(0, 1 - (geometry.pinch.thumbIndex - profile.pinchTI) / 0.8);
    totalWeight += 1.5;
    weightedScore += 1.5 * closeness;
    checks.push({ label: "Thumb–Index Pinch", ok });
  }
  if (profile.pinchTM !== undefined) {
    const ok = geometry.pinch.thumbMiddle <= profile.pinchTM;
    const closeness = ok ? 1 : Math.max(0, 1 - (geometry.pinch.thumbMiddle - profile.pinchTM) / 0.8);
    totalWeight += 1.4;
    weightedScore += 1.4 * closeness;
    checks.push({ label: "Thumb–Middle Pinch", ok });
  }
  if (profile.pinchTR !== undefined) {
    const ok = geometry.pinch.thumbRing <= profile.pinchTR;
    const closeness = ok ? 1 : Math.max(0, 1 - (geometry.pinch.thumbRing - profile.pinchTR) / 0.8);
    totalWeight += 1.4;
    weightedScore += 1.4 * closeness;
    checks.push({ label: "Thumb–Ring Pinch", ok });
  }
  if (profile.pinchTP !== undefined) {
    const ok = geometry.pinch.thumbPinky <= profile.pinchTP;
    const closeness = ok ? 1 : Math.max(0, 1 - (geometry.pinch.thumbPinky - profile.pinchTP) / 0.8);
    totalWeight += 1.4;
    weightedScore += 1.4 * closeness;
    checks.push({ label: "Thumb–Pinky Pinch", ok });
  }

  // Index-Middle spread or together
  if (profile.spreadMin !== undefined) {
    const ok = geometry.indexMiddleSpread >= profile.spreadMin;
    totalWeight += 1.0;
    weightedScore += ok ? 1.0 : 0.35;
    checks.push({ label: "Spread V-Fingers", ok });
  }
  if (profile.spreadMax !== undefined) {
    const ok = geometry.indexMiddleSpread <= profile.spreadMax;
    totalWeight += 0.9;
    weightedScore += ok ? 0.9 : 0.35;
    checks.push({ label: "Fingers Together", ok });
  }

  // Crossed fingers (Letter R)
  if (profile.crossed) {
    const ok = geometry.indexMiddleCrossed || geometry.indexMiddleSpread < 0.28;
    totalWeight += 1.1;
    weightedScore += ok ? 1.1 : 0.2;
    checks.push({ label: "Cross Index & Middle", ok });
  }

  // Palm/axis orientation
  if (profile.orientation && profile.orientation !== "any") {
    const ok = geometry.orientation === profile.orientation;
    totalWeight += 0.9;
    weightedScore += ok ? 0.9 : 0.25;
    checks.push({ label: `Hand ${profile.orientation}`, ok });
  }

  // Dynamic motion bonus
  if (profile.needsMotion) {
    const hasMotion = geometry.motionScore >= 0.12;
    totalWeight += 0.6;
    weightedScore += hasMotion ? 0.6 : 0.25;
  }

  const rawPct = totalWeight > 0 ? Math.round((weightedScore / totalWeight) * 100) : 0;
  const score = Math.max(0, Math.min(100, rawPct));
  const isMatched = score >= 72;

  let hint = "Great handshape alignment! Hold steady or click Recognize.";
  if (!isMatched) {
    if (mismatchedFingers.length > 0) {
      hint = `Adjust fingers: ${mismatchedFingers.slice(0, 2).join(", ")}.`;
    } else if (checks.some((c) => !c.ok)) {
      const failed = checks.find((c) => !c.ok);
      hint = `Refine posture: ${failed.label}.`;
    } else {
      hint = "Center your palm in view and keep fingers clearly visible.";
    }
  }

  return {
    score,
    isMatched,
    svgType: resolved.svgType,
    matchedSign: resolved.matchedSign,
    hint,
    checks
  };
}
