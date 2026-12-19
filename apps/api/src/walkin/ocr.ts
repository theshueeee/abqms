import { createWorker } from "tesseract.js";

const OCR_TIMEOUT_MS = 30_000;

/** Turns an uploaded ID image into raw text. Tests replace it with a stub. */
export type IdTextRecognizer = (image: Buffer) => Promise<string>;

/** Finds a MyKad number, printed as 950410-14-1234, and returns its 12 digits. */
export function parseMyKadNumber(text: string): string | null {
  const match = text.match(/(?<!\d)(\d{6})[-\s]?(\d{2})[-\s]?(\d{4})(?!\d)/);
  return match ? match.slice(1).join("") : null;
}

export const recognizeWithTesseract: IdTextRecognizer = async (image) => {
  let timer: NodeJS.Timeout | undefined;
  const workerPromise = createWorker("eng", undefined, {
    // Without a handler Tesseract.js rethrows worker errors outside the promise,
    // so one unreadable image would stop the whole API process.
    errorHandler: () => undefined,
  });
  try {
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error("OCR timed out")), OCR_TIMEOUT_MS);
    });
    const recognition = workerPromise.then((worker) => worker.recognize(image));
    return (await Promise.race([recognition, timeout])).data.text;
  } finally {
    clearTimeout(timer);
    void workerPromise.then((worker) => worker.terminate()).catch(() => undefined);
  }
};
