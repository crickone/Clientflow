// Run: npm test -- src/lib/files/officeReader.test.ts
import assert from "node:assert/strict";
import JSZip from "jszip";

import { OfficeReadError, readDocx, readPptx } from "./officeReader";

async function makeDocx(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body>
        <w:p><w:r><w:t>Renova Pricing &amp; Policies</w:t></w:r></w:p>
        <w:p><w:r><w:t>First line</w:t><w:br/><w:t>Second line</w:t></w:r></w:p>
        <w:tbl>
          <w:tr>
            <w:tc><w:p><w:r><w:t>Service</w:t></w:r></w:p></w:tc>
            <w:tc><w:p><w:r><w:t>Price</w:t></w:r></w:p></w:tc>
          </w:tr>
          <w:tr>
            <w:tc><w:p><w:r><w:t>Sports Massage</w:t></w:r></w:p></w:tc>
            <w:tc><w:p><w:r><w:t>EUR 65</w:t></w:r></w:p></w:tc>
          </w:tr>
        </w:tbl>
      </w:body>
    </w:document>`,
  );
  return zip.generateAsync({ type: "nodebuffer" });
}

async function makePptx(): Promise<Buffer> {
  const zip = new JSZip();
  const mkSlide = (lines: string[]) =>
    `<?xml version="1.0" encoding="UTF-8"?>
    <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <p:cSld><p:spTree><p:sp><p:txBody>
        ${lines.map((l) => `<a:p><a:r><a:t>${l}</a:t></a:r></a:p>`).join("")}
      </p:txBody></p:sp></p:spTree></p:cSld>
    </p:sld>`;

  // Deliberately include slide10 alongside slide1 and slide2 to assert numeric ordering.
  zip.file("ppt/slides/slide10.xml", mkSlide(["Closing &amp; Q&amp;A"]));
  zip.file("ppt/slides/slide2.xml", mkSlide(["Q4 Retention Goals", "Reduce churn by 20%"]));
  zip.file("ppt/slides/slide1.xml", mkSlide(["Studio Growth Deck"]));
  zip.file("ppt/notesSlides/notesSlide2.xml", mkSlide(["Mention Tuesday morning slots.", "2"]));
  return zip.generateAsync({ type: "nodebuffer" });
}

(async () => {
  // 1. Word (.docx) extraction: paragraphs, breaks, entities, and tables.
  const docx = await readDocx(await makeDocx());
  assert.equal(docx.truncated, false);
  assert.ok(docx.text.includes("Renova Pricing & Policies"), "decodes XML entities in paragraphs");
  assert.ok(docx.text.includes("First line\nSecond line"), "preserves inline line breaks");
  assert.ok(docx.text.includes("Service | Price"), "renders table header row");
  assert.ok(docx.text.includes("Sports Massage | EUR 65"), "renders table body row");

  // 2. PowerPoint (.pptx) extraction: numeric slide order + speaker notes.
  const pptx = await readPptx(await makePptx());
  assert.equal(pptx.truncated, false);
  const idx1 = pptx.text.indexOf("--- Slide 1 ---");
  const idx2 = pptx.text.indexOf("--- Slide 2 ---");
  const idx10 = pptx.text.indexOf("--- Slide 10 ---");
  assert.ok(idx1 !== -1 && idx2 !== -1 && idx10 !== -1, "all slides included");
  assert.ok(idx1 < idx2 && idx2 < idx10, "slides sorted numerically (1 -> 2 -> 10, not lexicographically)");
  assert.ok(pptx.text.includes("[Speaker notes]\nMention Tuesday morning slots."), "includes speaker notes");
  assert.ok(pptx.text.includes("Closing & Q&A"), "decodes entities in slide text");

  // 3. Truncation cap.
  const capped = await readDocx(await makeDocx(), { maxChars: 20 });
  assert.equal(capped.truncated, true);
  assert.ok(capped.text.length <= 20);

  // 4. Corrupt / invalid files throw OfficeReadError with plain copy.
  await assert.rejects(() => readDocx(Buffer.from("not a zip")), OfficeReadError);
  await assert.rejects(() => readPptx(Buffer.from("not a zip")), OfficeReadError);

  console.log("officeReader.test.ts: all assertions passed");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
