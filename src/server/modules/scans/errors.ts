import { MAX_SCAN_IMAGE_BYTES, MAX_SCAN_IMAGE_PIXELS } from "@/contracts/scans";

const recognitionMessages = {
  invalid_image:
    `Use a valid, still JPEG, PNG, or WebP image of at most ${MAX_SCAN_IMAGE_BYTES / (1024 * 1024)} MiB and ${MAX_SCAN_IMAGE_PIXELS / 1_000_000} megapixels. Resize or export the image and try again.`,
  authentication:
    "Photo recognition credentials were rejected. Contact the app owner to update the API key, or add items manually.",
  unavailable: "Recognition is temporarily unavailable. Please retry later.",
  timeout: "Recognition timed out. Please retry.",
  incomplete: "Recognition did not finish. Please retry.",
  refused: "This image could not be analyzed. Try another photo.",
  invalid_result:
    "The recognition result could not be validated. Try again or add items manually.",
} as const;

export class ScanRecognitionError extends Error {
  readonly code: keyof typeof recognitionMessages;

  constructor(code: keyof typeof recognitionMessages) {
    super(recognitionMessages[code]);
    this.name = "ScanRecognitionError";
    this.code = code;
  }
}
