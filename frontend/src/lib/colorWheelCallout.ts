export interface FloatingCalloutInput {
  stageW: number;
  stageH: number;
  wheelCx: number;
  wheelCy: number;
  wheelW: number;
  angleRad: number;
  anchorRadiusRatio: number;
  cardW: number;
  cardH: number;
}

export interface FloatingCalloutLayout {
  side: "left" | "right";
  cardX: number;
  cardY: number;
  anchorX: number;
  anchorY: number;
  elbowX: number;
  elbowY: number;
  attachX: number;
  attachY: number;
}

const WHEEL_VIEWBOX_SIZE = 560;
const WHEEL_RIM_VIEWBOX_R = 276;
const CARD_MIN_GAP_PX = 18;
const CARD_TOP_BOTTOM_PAD_PX = 6;
const CARD_SIDE_PAD_PX = 4;
const CARD_ATTACH_PAD_PX = 20;

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.max(min, Math.min(max, value));
}

export function isPointInTriangle(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): boolean {
  if (
    !Number.isFinite(px) ||
    !Number.isFinite(py) ||
    !Number.isFinite(ax) ||
    !Number.isFinite(ay) ||
    !Number.isFinite(bx) ||
    !Number.isFinite(by) ||
    !Number.isFinite(cx) ||
    !Number.isFinite(cy)
  ) {
    return false;
  }

  const area2 = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
  if (Math.abs(area2) < 1e-6) {
    return false;
  }

  const cross = (
    p1x: number,
    p1y: number,
    p2x: number,
    p2y: number,
    p3x: number,
    p3y: number,
  ) => (p1x - p3x) * (p2y - p3y) - (p2x - p3x) * (p1y - p3y);

  const d1 = cross(px, py, ax, ay, bx, by);
  const d2 = cross(px, py, bx, by, cx, cy);
  const d3 = cross(px, py, cx, cy, ax, ay);

  const eps = 1e-6 * Math.abs(area2);
  const hasNeg = d1 < -eps || d2 < -eps || d3 < -eps;
  const hasPos = d1 > eps || d2 > eps || d3 > eps;
  return !(hasNeg && hasPos);
}

export function computeFloatingCalloutLayout(
  input: FloatingCalloutInput,
): FloatingCalloutLayout {
  const stageW = Math.max(0, finiteOr(input.stageW, 0));
  const stageH = Math.max(0, finiteOr(input.stageH, 0));
  const wheelW = Math.max(0, finiteOr(input.wheelW, 0));
  const wheelCx = finiteOr(input.wheelCx, stageW * 0.5);
  const wheelCy = finiteOr(input.wheelCy, stageH * 0.5);
  const angleRad = finiteOr(input.angleRad, 0);
  const anchorRadiusRatio = Math.max(0, finiteOr(input.anchorRadiusRatio, 274 / WHEEL_VIEWBOX_SIZE));
  const cardW = Math.max(0, finiteOr(input.cardW, 0));
  const cardH = Math.max(0, finiteOr(input.cardH, 0));

  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);
  const side: "left" | "right" = cosA >= -0.001 ? "right" : "left";

  const anchorDist = anchorRadiusRatio * wheelW;
  const anchorX = wheelCx + anchorDist * cosA;
  const anchorY = wheelCy + anchorDist * sinA;

  const rimPx = (WHEEL_RIM_VIEWBOX_R / WHEEL_VIEWBOX_SIZE) * wheelW;
  const elbowR = Math.max(anchorDist + 22, rimPx + 20);
  const rawElbowX = wheelCx + elbowR * cosA;
  const rawElbowY = wheelCy + elbowR * sinA;

  const cardY = clamp(
    rawElbowY - cardH * 0.5,
    CARD_TOP_BOTTOM_PAD_PX,
    Math.max(CARD_TOP_BOTTOM_PAD_PX, stageH - cardH - CARD_TOP_BOTTOM_PAD_PX),
  );

  const closestY = clamp(wheelCy, cardY, cardY + cardH);
  const closestDy = Math.abs(wheelCy - closestY);
  const wheelChordX =
    closestDy < rimPx ? Math.sqrt(Math.max(0, rimPx * rimPx - closestDy * closestDy)) : 0;

  const maxCardX = Math.max(CARD_SIDE_PAD_PX, stageW - cardW - CARD_SIDE_PAD_PX);
  const cardX =
    side === "right"
      ? clamp(
          Math.max(wheelCx + wheelChordX + CARD_MIN_GAP_PX, rawElbowX + 10),
          CARD_SIDE_PAD_PX,
          maxCardX,
        )
      : clamp(
          Math.min(wheelCx - wheelChordX - CARD_MIN_GAP_PX - cardW, rawElbowX - 10 - cardW),
          CARD_SIDE_PAD_PX,
          maxCardX,
        );

  const attachX = side === "right" ? cardX : cardX + cardW;
  const attachPad = Math.min(CARD_ATTACH_PAD_PX, cardH * 0.5);
  const attachY = clamp(rawElbowY, cardY + attachPad, cardY + cardH - attachPad);
  const elbowY = attachY;

  let elbowX: number;
  if (side === "right") {
    elbowX =
      attachX - anchorX < 20
        ? (anchorX + attachX) / 2
        : clamp(rawElbowX, anchorX + 10, attachX - 10);
  } else {
    elbowX =
      anchorX - attachX < 20
        ? (anchorX + attachX) / 2
        : clamp(rawElbowX, attachX + 10, anchorX - 10);
  }

  return {
    side,
    cardX,
    cardY,
    anchorX,
    anchorY,
    elbowX,
    elbowY,
    attachX,
    attachY,
  };
}
