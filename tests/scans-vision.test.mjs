import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import "./helpers/register-ts-paths.mjs";
const { prepareScanImage } = await import(
  "../src/server/modules/scans/images.ts"
);
const { ScanRecognitionError } = await import(
  "../src/server/modules/scans/errors.ts"
);
const { createVisionAnalyzer } = await import(
  "../src/server/modules/scans/vision-client.ts"
);

const image = "data:image/jpeg;base64,aGVsbG8=";
const item = {
  name: "Milk",
  quantity: null,
  unit: null,
  storageLocation: "Fridge",
  confidence: "low",
  imageIndex: 0,
  warnings: ["Check amount"],
};
const response = (body, status = "completed") =>
  Response.json({
    status,
    output: [
      {
        type: "message",
        content: [{ type: "output_text", text: JSON.stringify(body) }],
      },
    ],
  });

test("image preparation decodes each supported format and strips metadata", async () => {
  for (const [format, contentType] of [
    ["png", "image/png"],
    ["jpeg", "image/jpeg"],
    ["webp", "image/webp"],
  ]) {
    const bytes = await sharp({
      create: { width: 30, height: 20, channels: 3, background: "green" },
    })
      .toFormat(format)
      .toBuffer();
    const { dataUrl } = await prepareScanImage(bytes, contentType);
    const metadata = await sharp(
      Buffer.from(dataUrl.split(",")[1], "base64"),
    ).metadata();
    assert.equal(metadata.format, "jpeg");
    assert.equal(metadata.width, 30);
    assert.equal(metadata.exif, undefined);
  }
});

test("image preparation accepts a 46.8 megapixel JPEG under 5 MiB and bounds its output", async () => {
  const bytes = await sharp({
    create: { width: 7618, height: 6144, channels: 3, background: "white" },
  }).jpeg().toBuffer();
  assert.ok(bytes.byteLength < 5 * 1024 * 1024);
  const { dataUrl } = await prepareScanImage(bytes, "image/jpeg");
  const metadata = await sharp(Buffer.from(dataUrl.split(",")[1], "base64")).metadata();
  assert.equal(metadata.format, "jpeg");
  assert.equal(metadata.width, 2048);
  assert.ok(metadata.height <= 2048);
  assert.equal(metadata.exif, undefined);
});

test("image preparation accepts the exact 64 megapixel boundary", async () => {
  const bytes = await sharp({
    create: { width: 8000, height: 8000, channels: 3, background: "white" },
  }).jpeg().toBuffer();
  assert.ok(bytes.byteLength < 5 * 1024 * 1024);
  const { dataUrl } = await prepareScanImage(bytes, "image/jpeg");
  const metadata = await sharp(Buffer.from(dataUrl.split(",")[1], "base64")).metadata();
  assert.equal(metadata.width, 2048);
  assert.equal(metadata.height, 2048);
});

test("image preparation rejects corrupt, mislabeled, oversized and high-pixel images safely", async () => {
  const invalidImage = (error) => {
    assert.ok(error instanceof ScanRecognitionError);
    assert.equal(error.code, "invalid_image");
    assert.match(error.message, /5 MiB/);
    assert.match(error.message, /64 megapixels/);
    assert.doesNotMatch(error.message, /sharp|Vips|Input buffer|ZodError/);
    return true;
  };
  await assert.rejects(prepareScanImage(new Uint8Array(), "image/png"), invalidImage);
  await assert.rejects(
    prepareScanImage(Buffer.from("not an image"), "image/png"),
    invalidImage,
  );
  await assert.rejects(
    prepareScanImage(Buffer.alloc(5 * 1024 * 1024 + 1), "image/jpeg"),
    invalidImage,
  );
  const png = await sharp({
    create: { width: 10, height: 10, channels: 3, background: "red" },
  })
    .png()
    .toBuffer();
  await assert.rejects(prepareScanImage(png, "image/jpeg"), invalidImage);
  await assert.rejects(prepareScanImage(png, "image/heic"), invalidImage);
  const giant = await sharp({
    create: { width: 8001, height: 8000, channels: 3, background: "white" },
  })
    .png()
    .toBuffer();
  assert.ok(giant.byteLength < 5 * 1024 * 1024);
  await assert.rejects(prepareScanImage(giant, "image/png"), invalidImage);
  await assert.rejects(prepareScanImage(png.subarray(0, 40), "image/png"), invalidImage);
});

test("provider sends bounded structured image extraction without retaining the response", async () => {
  let request;
  const analyze = createVisionAnalyzer({
    apiKey: "test-key",
    model: "test-model",
    fetchImpl: async (url, init) => {
      assert.equal(url, "https://api.openai.com/v1/responses");
      request = JSON.parse(init.body);
      return response({ items: [item] });
    },
  });
  assert.deepEqual(await analyze([image], "grocery_photo"), { items: [item] });
  assert.equal(request.store, false);
  assert.equal(request.text.format.strict, true);
  assert.equal(request.text.format.schema.additionalProperties, false);
  assert.equal(request.input[0].content[0].type, "input_image");
  assert.ok(request.max_output_tokens <= 8000);
});

test("provider accepts no detections and rejects invalid, refused, incomplete, foreign-image or oversized output", async () => {
  const results = [
    () => response({ items: [] }),
    () => response({ items: [{ ...item, quantity: -2 }] }),
    () =>
      Response.json({
        status: "completed",
        output: [{ type: "message", content: [{ type: "refusal" }] }],
      }),
    () => response({ items: [] }, "incomplete"),
    () => response({ items: [{ ...item, imageIndex: 2 }] }),
    () => new Response("x".repeat(262145)),
    () => response({ items: [{ ...item, expirationDate: "2099-01-01" }] }),
    () => new Response("private provider diagnostic", { status: 500 }),
  ];
  for (let i = 0; i < results.length; i++) {
    const analyze = createVisionAnalyzer({
      apiKey: "test",
      model: "test",
      fetchImpl: async () => results[i](),
    });
    if (i === 0)
      assert.deepEqual(await analyze([image], "grocery_photo"), { items: [] });
    else
      await assert.rejects(
        analyze([image], "grocery_photo"),
        (error) => !error.message.includes("private provider diagnostic"),
      );
  }
});

test("provider timeout aborts the request without an automatic paid retry", async () => {
  let calls = 0;
  const analyze = createVisionAnalyzer({
    apiKey: "test",
    model: "test",
    timeoutMs: 5,
    fetchImpl: async (_url, init) => {
      calls++;
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener(
          "abort",
          () => reject(new Error("aborted")),
          { once: true },
        );
        setTimeout(() => reject(new Error("test deadline")), 100);
      });
    },
  });
  await assert.rejects(analyze([image], "grocery_photo"), /timed out/);
  assert.equal(calls, 1);
});

test("rejected provider credentials explain the configuration problem without exposing diagnostics", async () => {
  const analyze = createVisionAnalyzer({
    apiKey: "test-key",
    model: "test-model",
    fetchImpl: async () => Response.json(
      { error: { code: "invalid_api_key", message: "private provider diagnostic" } },
      { status: 401 },
    ),
  });
  await assert.rejects(analyze([image], "receipt"), (error) => {
    assert.match(error.message, /credentials were rejected/i);
    assert.doesNotMatch(error.message, /private provider diagnostic|test-key/);
    return true;
  });
});
