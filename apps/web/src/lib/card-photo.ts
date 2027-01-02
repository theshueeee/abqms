/** Width over height of an ID card (ISO/IEC 7810 ID-1). */
const CARD_RATIO = 85.6 / 53.98;
/** How much of the camera picture the card frame may fill. */
const FRAME_FILL = 0.88;
/** Kept around the frame, because the card is never lined up perfectly. */
const FRAME_MARGIN = 0.04;

type Frame = { left: number; top: number; width: number; height: number };

/** The largest centred card shape that fits in a camera picture, in the picture's pixels. */
export function cardFrame(pictureWidth: number, pictureHeight: number): Frame {
  const width = Math.min(pictureWidth * FRAME_FILL, pictureHeight * FRAME_FILL * CARD_RATIO);
  const height = width / CARD_RATIO;
  return { left: (pictureWidth - width) / 2, top: (pictureHeight - height) / 2, width, height };
}

/** The part of the picture that is kept: the frame and a small margin, without the desk around it. */
function photoArea(pictureWidth: number, pictureHeight: number): Frame {
  const frame = cardFrame(pictureWidth, pictureHeight);
  const margin = frame.width * FRAME_MARGIN;
  const left = Math.max(0, Math.round(frame.left - margin));
  const top = Math.max(0, Math.round(frame.top - margin));
  return {
    left,
    top,
    width: Math.min(pictureWidth - left, Math.round(frame.width + 2 * margin)),
    height: Math.min(pictureHeight - top, Math.round(frame.height + 2 * margin)),
  };
}

/** Photos are compared at this width, so the same limit suits every camera. */
const COMPARED_WIDTH = 1200;
/** Sharp test photos of cards scored 0.48 or more, and ones too soft to read 0.32 or less. */
const SHARP_ENOUGH = 0.35;

/**
 * How much small detail a grey picture has compared with its larger shapes; blur lowers it.
 * Neighbouring pixels are not compared, because camera noise makes a blurred picture look detailed there.
 */
function sharpness(grey: Uint8ClampedArray, width: number, height: number): number {
  const detail = (distance: number) => {
    let total = 0;
    for (let y = 12; y < height - 12; y += 2) {
      for (let x = 12; x < width - 12; x += 2) {
        const at = y * width + x;
        const down = distance * width;
        total += (2 * grey[at] - grey[at - distance] - grey[at + distance]) ** 2;
        total += (2 * grey[at] - grey[at - down] - grey[at + down]) ** 2;
      }
    }
    return total;
  };
  const large = detail(12);
  return large === 0 ? 0 : detail(3) / large;
}

function photoSharpness(photo: HTMLCanvasElement): number {
  const canvas = document.createElement("canvas");
  canvas.width = COMPARED_WIDTH;
  canvas.height = Math.round((photo.height * COMPARED_WIDTH) / photo.width);
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(photo, 0, 0, canvas.width, canvas.height);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  const grey = new Uint8ClampedArray(canvas.width * canvas.height);
  for (let index = 0; index < grey.length; index += 1) {
    grey[index] = 0.299 * data[index * 4] + 0.587 * data[index * 4 + 1] + 0.114 * data[index * 4 + 2];
  }
  return sharpness(grey, canvas.width, canvas.height);
}

/** The API reduces larger photos to this size anyway. */
const MAX_PHOTO_WIDTH = 2400;
const PICTURES_PER_PHOTO = 4;
const PICTURE_GAP_MS = 150;

export type CardPhoto = { file: File; blurry: boolean };

/** Takes a few pictures in a row and keeps the sharpest, because hands and focus move. */
export async function takeCardPhoto(video: HTMLVideoElement): Promise<CardPhoto> {
  let best: { canvas: HTMLCanvasElement; sharpness: number } | null = null;
  for (let picture = 0; picture < PICTURES_PER_PHOTO; picture += 1) {
    if (picture > 0) await new Promise((resolve) => setTimeout(resolve, PICTURE_GAP_MS));
    const area = photoArea(video.videoWidth, video.videoHeight);
    const scale = Math.min(1, MAX_PHOTO_WIDTH / area.width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(area.width * scale);
    canvas.height = Math.round(area.height * scale);
    canvas.getContext("2d")!.drawImage(
      video, area.left, area.top, area.width, area.height, 0, 0, canvas.width, canvas.height,
    );
    const score = photoSharpness(canvas);
    if (!best || score > best.sharpness) best = { canvas, sharpness: score };
  }
  const { canvas, sharpness: score } = best!;
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
  if (!blob) throw new Error("The photo could not be saved.");
  return { file: new File([blob], "Camera photo.jpg", { type: "image/jpeg" }), blurry: score < SHARP_ENOUGH };
}
