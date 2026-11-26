import {
  confirmCookingRequestSchema,
  type DeductionReview,
} from "@/contracts/cooking";
import { quantitySchema } from "@/contracts/common";

export function buildCookingConfirmation({
  review,
  amounts,
  requestId,
  confirmNoStock,
}: {
  review: DeductionReview;
  amounts: Readonly<Record<string, string>>;
  requestId: string;
  confirmNoStock: boolean;
}) {
  const deductions = review.lines.map(({ item }) => {
    const text = amounts[item.id]?.trim();
    if (!text || !/^\d+(?:\.\d{1,3})?$/.test(text))
      throw new Error(
        `Enter a valid amount for ${item.name}, or enter 0 to skip it.`,
      );
    const amount = quantitySchema.parse(Number(text));
    if (amount > item.quantity)
      throw new Error(
        `${item.name} has only ${item.quantity} ${item.unit} available.`,
      );
    return { itemId: item.id, amount };
  });
  if (!deductions.some((line) => line.amount > 0) && !confirmNoStock)
    throw new Error(
      "Confirm that no pantry ingredients were used, or enter the amounts used.",
    );
  return confirmCookingRequestSchema.parse({
    requestId,
    reviewId: review.id,
    deductions,
  });
}

export function reviewAmounts(review: DeductionReview): Record<string, string> {
  return Object.fromEntries(
    review.lines.map((line) => [line.item.id, String(line.suggestedAmount)]),
  );
}
