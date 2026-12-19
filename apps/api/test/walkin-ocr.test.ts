import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseMyKadNumber, recognizeWithTesseract } from "../src/walkin/ocr";

test("MyKad numbers are read with dashes, spaces or neither", () => {
  for (const text of ["950410-14-1234", "950410 14 1234", "950410141234", "IC: 950410-14-1234\nNAME"]) {
    assert.equal(parseMyKadNumber(text), "950410141234");
  }
});

test("other digit sequences are not mistaken for a MyKad number", () => {
  for (const text of ["", "no digits", "95041014123", "9504101412345", "950410-14-12345"]) {
    assert.equal(parseMyKadNumber(text), null);
  }
});

test("Tesseract reads the generated sample ID", async () => {
  const image = readFileSync(join(__dirname, "../../../cypress/fixtures/sample-id.png"));
  assert.equal(parseMyKadNumber(await recognizeWithTesseract(image)), "950410141234");
});

test("an unreadable image rejects instead of crashing the process", async () => {
  await assert.rejects(recognizeWithTesseract(Buffer.from("not an image")));
});
