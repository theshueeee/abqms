import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { combineReadings, findScannedMyKadNumber, parseMyKad, parseMyKadNumber } from "../src/walkin/mykad";
import { recognizeWithTesseract } from "../src/walkin/ocr";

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
  assert.equal(combineReadings(await recognizeWithTesseract(image)).card.id_number, "950410141234");
});

test("a scanned number without a real birth date is treated as a misread", () => {
  for (const text of ["951310-14-1234", "950431-14-1234", "950400-14-1234", "010229-14-1234"]) {
    assert.equal(findScannedMyKadNumber(text), null);
  }
  for (const text of ["950410-14-1234", "000229-14-1234", "960229-14-1234"]) {
    assert.equal(findScannedMyKadNumber(text), text.replaceAll("-", ""));
  }
});

test("the birth date takes the latest century that is not in the future", () => {
  const today = new Date("2027-01-02T00:00:00.000Z");
  assert.equal(parseMyKad("270102-14-1234", today).date_of_birth, "2027-01-02");
  assert.equal(parseMyKad("270103-14-1234", today).date_of_birth, "1927-01-03");
});

test("the name is the line between the number and the address, without stray characters", () => {
  const name = (lines: string) => parseMyKad(`KAD PENGENALAN\n950410-14-1234 =\n${lines}`).full_name;
  assert.equal(name("~ 3e\nPRIYA CONTOH A/P SAMPLE 3\nNO 12 JALAN CONTOH"), "PRIYA CONTOH A/P SAMPLE");
  assert.equal(name("WARGANEGARA\nTAN SAMPLE LING =|\nLOT 5"), "TAN SAMPLE LING");
  assert.equal(name("NUR CONTOH SAMPLE\nBINTI AHMAD CONTOH\nKAMPUNG BARU"), "NUR CONTOH SAMPLE BINTI AHMAD CONTOH");
  assert.equal(name("NO 12 JALAN CONTOH\nTAMAN SAMPLE"), null);
});

test("the address is split into street, postcode, city and state", () => {
  const address = (lines: string) => {
    const card = parseMyKad(`950410-14-1234\nTAN SAMPLE LING\n${lines}`);
    return [card.home_address, card.home_postcode, card.home_city, card.home_state];
  };
  assert.deepEqual(address("A-12-3 PANGSAPURI CONTOH\nJALAN SS 2/24 =|\n47300 PETALING JAYA Be\nWARGANEGARA\nSELANGOR"),
    ["A-12-3 PANGSAPURI CONTOH, JALAN SS 2/24", "47300", "Petaling Jaya", "Selangor"]);
  assert.deepEqual(address("KAMPUNG SAMPLE\nISLAM\n11900 BAYAN LEPAS\nPULAU PINANG"),
    ["KAMPUNG SAMPLE", "11900", "Bayan Lepas", "Pulau Pinang"]);
  // An unreadable state line falls back to the postcode; a printed state wins over it.
  assert.equal(address("LOT 5\n93350 KUCHING\nS@R4WK")[3], "Sarawak");
  assert.equal(address("LOT 5 JALAN CONTOH\n14290 BANDAR BAHARU\nKEDAH")[3], "Kedah");
  assert.deepEqual(address("LOT 5 JALAN CONTOH\nTAMAN SAMPLE"), [null, null, null, null]);
});

test("only a citizen's card gives a nationality", () => {
  assert.equal(parseMyKad("950410-14-1234\nWARGANEGARA").nationality, "Malaysian");
  assert.equal(parseMyKad("950410-14-1234\nPEMASTAUTIN TETAP").nationality, null);
  assert.equal(parseMyKad("950410-14-1234\nBUKAN WARGANEGARA").nationality, null);
});

test("readings that disagree are combined, and the fields in doubt are reported", () => {
  const reading = (number: string, name: string, town = "47300 PETALING JAYA") =>
    `${number}\n${name}\nNO 5 JALAN CONTOH\n${town}\nSELANGOR\nWARGANEGARA`;
  const good = reading("950410-14-1233", "TAN SAMPLE LING");
  assert.deepEqual(combineReadings([good, good, good]).unsure, []);
  assert.deepEqual(combineReadings([good]).unsure.includes("id_number"), true);

  const mixed = combineReadings([good, good, reading("950410-14-1238", "TAM SAMPLE LING", "47800 PETALING JAYA")]);
  assert.equal(mixed.card.id_number, "950410141233");
  assert.equal(mixed.card.gender, "Male");
  assert.equal(mixed.card.full_name, "TAN SAMPLE LING");
  assert.equal(mixed.card.home_postcode, "47300");
  assert.deepEqual([...mixed.unsure].sort(),
    ["full_name", "home_address", "home_city", "home_postcode", "home_state", "id_number"]);
  assert.equal(combineReadings(["nothing", ""]).card.id_number, null);
});

test("an unclear A/L is repaired only when another reading shows it", () => {
  const name = (...middles: string[]) => combineReadings(
    middles.map((middle) => `950410-14-1233\nRAVI CONTOH ${middle} SAMPLE\nNO 5 JALAN CONTOH`),
  ).card.full_name;
  assert.equal(name("AL", "A.", "AM."), "RAVI CONTOH A/L SAMPLE");
  assert.equal(name("AL", "AL", "AL"), "RAVI CONTOH AL SAMPLE");
  assert.equal(name("A.", "A.", "A."), "RAVI CONTOH A. SAMPLE");
});

test("a postcode from another state is reported even when every reading agrees", () => {
  const reading = (postcode: string) =>
    `950410-14-1234\nTAN SAMPLE LING\nNO 5 JALAN CONTOH\n${postcode} KUALA LUMPUR\nV. PERSEKUTUAN(KL)\nWARGANEGARA`;
  const wrong = combineReadings(Array(3).fill(reading("20603")));
  assert.equal(wrong.card.home_state, "Kuala Lumpur");
  assert.deepEqual([...wrong.unsure].sort(), ["home_address", "home_city", "home_postcode", "home_state"]);
  assert.deepEqual(combineReadings(Array(3).fill(reading("50603"))).unsure, []);
});

test("common misreadings on a real card are repaired", () => {
  const card = parseMyKad("950410- 14-1233\nRAVI CONTOH AR. SAMPLE\nTAMAM CONTOH\n42700 BANTING\nSLLANGOR\nWARGANFOARA\nLELAKI");
  assert.equal(card.full_name, "RAVI CONTOH A/L SAMPLE");
  assert.equal(card.home_address, "TAMAN CONTOH");
  assert.equal(card.home_state, "Selangor");
  assert.equal(card.nationality, "Malaysian");
  // The gender, LELAKI, looks like the state MELAKA.
  assert.equal(parseMyKad("950410-14-1233\nTAN SAMPLE LING\nLOT 5\n42700 BANTING\nLELAKI").home_state, "Selangor");
});

// Made-up cards on a patterned background, photographed on a desk.
for (const photo of ["photo", "tilted", "sideways", "pale"]) {
  test(`Tesseract reads a phone photo of a sample card: ${photo}`, async () => {
    const image = readFileSync(join(__dirname, `../../../cypress/fixtures/sample-id-${photo}.jpg`));
    assert.deepEqual(combineReadings(await recognizeWithTesseract(image)).card, {
      id_number: "950410141234",
      full_name: "AHMAD CONTOH BIN SAMPLE",
      date_of_birth: "1995-04-10",
      gender: "Female",
      nationality: "Malaysian",
      home_address: "NO 12 JALAN CONTOH 3/4, TAMAN SAMPLE",
      home_postcode: "50603",
      home_city: "Kuala Lumpur",
      home_state: "Kuala Lumpur",
    });
  });
}

test("an unreadable image rejects instead of crashing the process", async () => {
  await assert.rejects(recognizeWithTesseract(Buffer.from("not an image")));
});
