const assert = require("node:assert/strict");
const { test } = require("node:test");
const register = require("../pdf.js");

function makePdf() {
  const stream = "BT /F1 12 Tf 10 100 Td (Hello PDF) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  pdf += offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("");
  pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}

async function createNode(config = {}) {
  let PDFNode;
  const RED = {
    nodes: {
      createNode(node) {
        node.on = (event, handler) => {
          assert.equal(event, "input");
          node.input = handler;
        };
        node.send = (msg) => node.messages.push(msg);
        node.error = (error, msg) => node.errors.push({ error, msg });
        node.messages = [];
        node.errors = [];
      },
      registerType(name, constructor) {
        assert.equal(name, "pdf");
        PDFNode = constructor;
      },
    },
  };
  await register(RED);
  return new PDFNode(config);
}

test("reads a Node.js Buffer without changing it", async () => {
  const node = await createNode();
  const pdf = makePdf();
  const data = Buffer.concat([
    Buffer.from("prefix"),
    pdf,
    Buffer.from("suffix"),
  ]).subarray(6, 6 + pdf.length);
  const original = Buffer.from(data);
  const completed = [];
  await node.input({ payload: { data } }, undefined, (error) =>
    completed.push(error),
  );
  assert.deepEqual(completed, [undefined]);
  assert.deepEqual(node.errors, []);
  assert.equal(node.messages[0].payload[0][0].t, "Hello PDF");
  assert.deepEqual(data, original);
});

test("continues to read Uint8Array input", async () => {
  const node = await createNode();
  const completed = [];
  const msg = {
    topic: "document",
    payload: { data: Uint8Array.from(makePdf()) },
    metadata: { source: "test" },
  };
  await node.input(
    msg,
    undefined,
    (error) => completed.push(error),
  );
  assert.deepEqual(completed, [undefined]);
  assert.equal(node.messages[0], msg);
  assert.deepEqual(msg.metadata, { source: "test" });
  assert.equal(msg.topic, "document");
  assert.equal(msg.payload[0][0].t, "Hello PDF");
});

test("reports invalid PDFs and invalid pages through done", async () => {
  for (const [config, data] of [
    [{}, Buffer.from("not a PDF")],
    [{ pages: "2" }, makePdf()],
  ]) {
    const node = await createNode(config);
    const completed = [];
    await node.input({ payload: { data } }, undefined, (error) =>
      completed.push(error),
    );
    assert.equal(completed.length, 1);
    assert.ok(completed[0] instanceof Error);
    assert.deepEqual(node.messages, []);
    assert.deepEqual(node.errors, []);
  }
});

test("reports missing input and supports runtimes without done", async () => {
  const node = await createNode();
  const msg = {};
  await node.input(msg);
  assert.equal(node.errors.length, 1);
  assert.match(String(node.errors[0].error), /Missing payload data/);
  assert.equal(node.errors[0].msg, msg);

  const completed = [];
  await node.input(msg, undefined, (error) => completed.push(error));
  assert.equal(completed.length, 1);
  assert.match(String(completed[0]), /Missing payload data/);

  const invalid = { payload: { data: Buffer.from("not a PDF") } };
  await node.input(invalid);
  assert.equal(node.errors.length, 2);
  assert.ok(node.errors[1].error instanceof Error);
  assert.equal(node.errors[1].msg, invalid);
});
