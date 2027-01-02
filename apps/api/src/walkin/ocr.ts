import sharp from "sharp";
import { createWorker, PSM, Worker, WorkerParams } from "tesseract.js";
import { findScannedMyKadNumber, parseMyKadNumber } from "./mykad";

const OCR_TIMEOUT_MS = 30_000;
/** Names and addresses mix English and Malay. The language files are in apps/api; a missing one would be downloaded. */
const OCR_LANGUAGES = ["eng", "msa"];
const MAX_IMAGE_SIZE = 2400;
/** The ID number is looked for at a small size, which is fast, then placed exactly at a larger one. */
const QUICK_SIZE = 900;
const EXACT_SIZE = 1600;
const WAYS_UP = [0, 90, 270, 180];
/** Tried in order until a number is found. The last, slow searches are for cards that are small in the photo. */
const SEARCHES = [
  ...[...WAYS_UP, 8, -8, 16, -16, 82, 98, 262, 278].map((angle) => ({ angle, size: QUICK_SIZE })),
  ...WAYS_UP.map((angle) => ({ angle, size: EXACT_SIZE })),
];
/** The ID number is enlarged or reduced to this width before the card's details are read. */
const NUMBER_WIDTH = 750;
/** One reading is made per smoothing level: sharp photos suit the first, soft or noisy ones the last. */
const READING_BLURS = [1, 2, 3];

/** Turns an uploaded ID image into text, as one or more readings of the card. Tests replace it with a stub. */
export type IdTextRecognizer = (image: Buffer) => Promise<string[]>;

type Box = { left: number; top: number; width: number; height: number };

/**
 * Where a MyKad prints its text, from the number's top left corner, in units of the number's width.
 * Large print needs wider surroundings (in pixels) to compare with than the small, tightly spaced address.
 */
const CARD_AREAS: (Box & { surroundings: number })[] = [
  { left: -0.08, top: -0.06, width: 1.2, height: 0.24, surroundings: 37 }, // ID number
  { left: -0.08, top: 0.7, width: 1.93, height: 0.95, surroundings: 15 }, // Name and address
  { left: 2.1, top: 1.26, width: 0.85, height: 0.24, surroundings: 15 }, // Citizenship and gender
];

/** How flattened pixels are drawn. Grey keeps faint numbers findable; white reads small print best. */
const GREY = { background: 170, contrast: 340, border: 0 };
const WHITE = { background: 255, contrast: 510, border: 20 };

/** Dark text on a plain background: each pixel is compared with its surroundings, which removes the card's colours and shadows. */
async function flattenBackground(image: Buffer, blur: number, surroundings: number, tone: typeof GREY): Promise<Buffer> {
  const pixels = (sigma: number) =>
    sharp(image).grayscale().blur(sigma).toColourspace("b-w").raw().toBuffer({ resolveWithObject: true });
  const [text, background] = await Promise.all([pixels(blur), pixels(surroundings)]);
  const { width, height, channels } = text.info;
  const flat = Buffer.alloc(width * height);
  for (let index = 0; index < flat.length; index += 1) {
    const ratio = text.data[index * channels] / Math.max(1, background.data[index * channels]);
    flat[index] = Math.max(0, Math.min(255, tone.background + (ratio - 1) * tone.contrast));
  }
  return sharp(flat, { raw: { width, height, channels: 1 } })
    .extend({ top: tone.border, bottom: tone.border, left: tone.border, right: tone.border, background: "white" })
    .png()
    .toBuffer();
}

const rotate = (image: Buffer, angle: number) =>
  angle === 0 ? image : sharp(image).rotate(angle, { background: "#808080" }).png().toBuffer();

/** rightText is what the search already read to the right of the number, such as the citizenship. */
type FoundNumber = { text: string; rightText: string; box: Box; tilt: number };

/**
 * Looks for the ID number and returns its place in the image, which fixes where everything else is printed.
 * A misread digit does not matter here, because the number is read again at a better size.
 */
async function findNumberAtSize(worker: Worker, image: Buffer, size: number): Promise<FoundNumber | null> {
  const { width = 0, height = 0 } = await sharp(image).metadata();
  const scale = Math.min(1, size / Math.max(width, height));
  const small = await sharp(image).resize(Math.round(width * scale)).png().toBuffer();
  await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
  const { data } = await worker.recognize(await flattenBackground(small, 1, size / 50, GREY), {}, { text: true, blocks: true });
  const lines = (data.blocks ?? []).flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines));
  for (const line of lines) {
    if (!parseMyKadNumber(line.text)) continue;
    const words = line.words.filter((word) => /\d/.test(word.text));
    const left = Math.min(...words.map((word) => word.bbox.x0));
    const right = Math.max(...words.map((word) => word.bbox.x1));
    const top = Math.min(...words.map((word) => word.bbox.y0));
    const bottom = Math.max(...words.map((word) => word.bbox.y1));
    const { x0, y0, x1, y1 } = line.baseline;
    return {
      text: line.text.trim(),
      rightText: lines.filter((other) => other.bbox.x0 > right && other.bbox.y0 > bottom)
        .map((other) => other.text.trim()).join("\n"),
      box: {
        left: left / scale,
        top: top / scale,
        width: (right - left) / scale,
        height: (bottom - top) / scale,
      },
      tilt: (Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI,
    };
  }
  return null;
}

async function readAreas(worker: Worker, image: Buffer, number: Box, rightText: string): Promise<string[]> {
  const { width = 0, height = 0 } = await sharp(image).metadata();
  const crops: { crop: Buffer; surroundings: number }[] = [];
  for (const area of CARD_AREAS) {
    const left = Math.max(0, Math.round(number.left + area.left * number.width));
    const top = Math.max(0, Math.round(number.top + area.top * number.width));
    const cropWidth = Math.min(width - left, Math.round(area.width * number.width));
    const cropHeight = Math.min(height - top, Math.round(area.height * number.width));
    if (cropWidth < 20 || cropHeight < 10) continue; // This part of the card is outside the photo.
    const crop = await sharp(image)
      .extract({ left, top, width: cropWidth, height: cropHeight })
      .resize(Math.round((cropWidth * NUMBER_WIDTH) / number.width))
      .png()
      .toBuffer();
    crops.push({ crop, surroundings: area.surroundings });
  }
  await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
  const readings: string[] = [];
  for (const blur of READING_BLURS) {
    const texts: string[] = [];
    for (const { crop, surroundings } of crops) {
      texts.push((await worker.recognize(await flattenBackground(crop, blur, surroundings, WHITE))).data.text);
    }
    readings.push([...texts, rightText].join("\n"));
  }
  return readings;
}

async function readCard(worker: Worker, image: Buffer): Promise<string[]> {
  // Sends the engine's notes on every reading nowhere, instead of to the terminal.
  await worker.setParameters({ debug_file: "/dev/null" } as Partial<WorkerParams>);
  let unconfirmed: string[] = [];
  for (const { angle, size } of SEARCHES) {
    let turned = await rotate(image, angle);
    let number = await findNumberAtSize(worker, turned, size);
    if (!number) continue;
    const tilted = Math.abs(number.tilt) > 0.5;
    if (tilted || size !== EXACT_SIZE) {
      const straight = tilted ? await rotate(image, angle - number.tilt) : turned;
      const exact = (await findNumberAtSize(worker, straight, EXACT_SIZE)) ??
        (tilted ? await findNumberAtSize(worker, straight, QUICK_SIZE) : null);
      if (exact) [turned, number] = [straight, exact];
    }
    const readings = await readAreas(worker, turned, number.box, number.rightText);
    if (readings.some((text) => findScannedMyKadNumber(text))) return readings;
    if (unconfirmed.length === 0 && findScannedMyKadNumber(number.text)) unconfirmed = [number.text];
  }
  return unconfirmed;
}

export const recognizeWithTesseract: IdTextRecognizer = async (image) => {
  const prepared = await sharp(image)
    .rotate() // Applies the orientation tag that phones store in the photo.
    .resize(MAX_IMAGE_SIZE, MAX_IMAGE_SIZE, { fit: "inside", withoutEnlargement: true })
    .grayscale()
    .png()
    .toBuffer();
  let timer: NodeJS.Timeout | undefined;
  const workerPromise = createWorker(OCR_LANGUAGES, undefined, {
    // Without a handler Tesseract.js rethrows worker errors outside the promise,
    // so one unreadable image would stop the whole API process.
    errorHandler: () => undefined,
  });
  try {
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error("OCR timed out")), OCR_TIMEOUT_MS);
    });
    return await Promise.race([workerPromise.then((worker) => readCard(worker, prepared)), timeout]);
  } finally {
    clearTimeout(timer);
    void workerPromise.then((worker) => worker.terminate()).catch(() => undefined);
  }
};
