import sharp from "sharp";
import {
  MAX_SCAN_IMAGE_BYTES,
  MAX_SCAN_IMAGE_PIXELS,
  scanImageTypeSchema,
} from "@/contracts/scans";
import { ScanRecognitionError } from "./errors";

export async function prepareScanImage(
  bytes: Uint8Array,
  declaredType: string,
): Promise<{ dataUrl: string }> {
  try {
    const contentType = scanImageTypeSchema.parse(declaredType);
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_SCAN_IMAGE_BYTES) {
      throw new ScanRecognitionError("invalid_image");
    }
    const image = sharp(Buffer.from(bytes), {
      limitInputPixels: MAX_SCAN_IMAGE_PIXELS,
      failOn: "warning",
    });
    const metadata = await image.metadata();
    const expectedFormat = {
      "image/jpeg": "jpeg",
      "image/png": "png",
      "image/webp": "webp",
    }[contentType];
    if (metadata.format !== expectedFormat || (metadata.pages ?? 1) !== 1) {
      throw new Error("Unsupported image format.");
    }
    const normalized = await image
      .rotate()
      .resize(2048, 2048, { fit: "inside", withoutEnlargement: true })
      .flatten({ background: "white" })
      .jpeg({ quality: 85 })
      .toBuffer();
    return {
      dataUrl: `data:image/jpeg;base64,${normalized.toString("base64")}`,
    };
  } catch {
    throw new ScanRecognitionError("invalid_image");
  }
}
