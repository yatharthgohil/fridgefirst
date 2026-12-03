import { unitSchema, type Unit } from "@/contracts/common";

type PackageQuantityInput = { packages: string; amountPerPackage: string; unit: string };
type PackageQuantityErrors = Partial<Record<keyof PackageQuantityInput | "total", string>>;
export type PackageQuantityResult =
  | { kind: "success"; quantity: string; unit: Unit }
  | { kind: "error"; errors: PackageQuantityErrors };

function scaledDecimal(value: string): bigint | null {
  const text = value.trim();
  if (!/^(?:\d{1,6}(?:\.\d{1,3})?|\.\d{1,3})$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  const scaled = BigInt(whole || "0") * BigInt(1000) + BigInt(fraction.padEnd(3, "0"));
  return scaled > BigInt(0) && scaled <= BigInt(999999999) ? scaled : null;
}

export function convertPackageQuantity(input: PackageQuantityInput): PackageQuantityResult {
  const packages = scaledDecimal(input.packages);
  const amount = scaledDecimal(input.amountPerPackage);
  const unit = unitSchema.safeParse(input.unit);
  const errors: PackageQuantityErrors = {};
  if (packages === null) errors.packages = "Enter a positive package count with up to three decimal places.";
  if (amount === null) errors.amountPerPackage = "Enter a positive amount per package with up to three decimal places.";
  if (!unit.success) errors.unit = "Choose a contents unit.";
  if (packages === null || amount === null || !unit.success) return { kind: "error", errors };

  const product = packages * amount;
  if (product % BigInt(1000) !== BigInt(0)) {
    return { kind: "error", errors: { total: "The total needs more than three decimal places. Enter the remaining amount directly in Quantity." } };
  }
  const total = product / BigInt(1000);
  if (total > BigInt(999999999)) return { kind: "error", errors: { total: "The total must be 999999.999 or less." } };
  const whole = total / BigInt(1000);
  const fraction = String(total % BigInt(1000)).padStart(3, "0").replace(/0+$/, "");
  return { kind: "success", quantity: `${whole}${fraction ? `.${fraction}` : ""}`, unit: unit.data };
}
