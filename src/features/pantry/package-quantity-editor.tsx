"use client";

import React, { useId, useState } from "react";
import { Button } from "@/components";
import { unitSchema } from "@/contracts/common";
import { convertPackageQuantity, type PackageQuantityResult } from "./package-quantity-core";
import { formatUnit } from "./types";
import "./package-quantity-editor.css";

export function PackageQuantityEditor({ disabled = false, onApply }: {
  disabled?: boolean;
  onApply: (total: Extract<PackageQuantityResult, { kind: "success" }>) => void;
}) {
  const id = useId();
  const [packages, setPackages] = useState("1");
  const [amountPerPackage, setAmountPerPackage] = useState("");
  const [unit, setUnit] = useState("item");
  const [attempted, setAttempted] = useState(false);
  const result = convertPackageQuantity({ packages, amountPerPackage, unit });
  const errors = result.kind === "error" && attempted ? result.errors : {};
  return (
    <details className="package-quantity-editor">
      <summary>Enter package contents</summary>
      <p>Use the amount left inside each package. For a carton of 12 eggs, enter 1 package and 12 items.</p>
      <fieldset disabled={disabled}>
        <legend className="sr-only">Package contents</legend>
        <label htmlFor={`${id}-packages`}>Packages remaining</label>
        <input id={`${id}-packages`} inputMode="decimal" value={packages}
          onChange={(event) => setPackages(event.target.value)}
          aria-invalid={Boolean(errors.packages)} aria-describedby={errors.packages ? `${id}-packages-error` : undefined} />
        {errors.packages && <p id={`${id}-packages-error`} role="alert">{errors.packages}</p>}
        <label htmlFor={`${id}-amount`}>Amount per package</label>
        <input id={`${id}-amount`} inputMode="decimal" value={amountPerPackage}
          onChange={(event) => setAmountPerPackage(event.target.value)}
          aria-invalid={Boolean(errors.amountPerPackage)} aria-describedby={errors.amountPerPackage ? `${id}-amount-error` : undefined} />
        {errors.amountPerPackage && <p id={`${id}-amount-error`} role="alert">{errors.amountPerPackage}</p>}
        <label htmlFor={`${id}-unit`}>Contents unit</label>
        <select id={`${id}-unit`} value={unit} onChange={(event) => setUnit(event.target.value)}>
          {unitSchema.options.map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
        <p role="status" aria-live="polite">
          {result.kind === "success" ? `Total: ${result.quantity} ${formatUnit(result.unit, result.quantity)}. Apply to update Quantity and Unit, then save normally.` : "Enter package contents to calculate the total."}
        </p>
        {errors.total && <p role="alert">{errors.total}</p>}
        <Button type="button" variant="secondary" disabled={disabled} onClick={() => {
          if (disabled) return;
          setAttempted(true);
          if (result.kind !== "success") return;
          onApply(result);
          setPackages("1");
          setAmountPerPackage("");
          setAttempted(false);
        }}>Apply total</Button>
      </fieldset>
    </details>
  );
}
