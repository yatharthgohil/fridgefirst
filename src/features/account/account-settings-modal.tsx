"use client";

import React, { useState } from "react";
import { Modal, Button, Icon } from "@/components";
import { UserProfile } from "./types";
import { PrivacyControls } from "./privacy-controls";

export interface AccountSettingsModalProps {
  isOpen: boolean;
  profile: UserProfile;
  onClose: () => void;
  onEditProfileClick: () => void;
  onSaveNotice?: (msg: string) => void;
  monthlyGoalKg?: number;
  onGoalChange?: (goalKg: number) => void;
  measurementUnit?: "Metric" | "US customary";
  onMeasurementUnitChange?: (unit: "Metric" | "US customary") => void;
  onRetakeOnboarding?: () => void;
}

export function AccountSettingsModal({
  isOpen,
  profile,
  onClose,
  onEditProfileClick,
  onSaveNotice,
  monthlyGoalKg = 5.0,
  onGoalChange,
  measurementUnit = "Metric",
  onMeasurementUnitChange,
  onRetakeOnboarding,
}: AccountSettingsModalProps) {
  const [unitDraft, setUnitDraft] = useState<"Metric" | "US customary" | null>(
    null,
  );
  const currentUnit = unitDraft ?? measurementUnit;
  const [goalDraft, setGoalDraft] = useState<number | null>(null);
  const selectedGoal = goalDraft ?? monthlyGoalKg;

  const profileInitials = profile.name
    .split(" ")
    .map((word) => word[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const handleSave = () => {
    onGoalChange?.(selectedGoal);
    if (unitDraft !== null) {
      onMeasurementUnitChange?.(unitDraft);
    }
    setGoalDraft(null);
    setUnitDraft(null);
    onSaveNotice?.("Settings saved");
    onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      className="settings-modal"
      titleId="settings-title"
    >
      <header className="settings-header">
        <div>
          <span className="review-step">
            <Icon name="settings" size={15} /> Account preferences
          </span>
          <h2 id="settings-title">Settings</h2>
          <p>Manage your account, display preferences, and private uploads.</p>
        </div>
        <Button variant="icon" onClick={onClose} aria-label="Close settings">
          <Icon name="close" />
        </Button>
      </header>

      <div className="settings-scroll">
        <PrivacyControls />
        <section className="settings-section account-settings-card">
          <div className="settings-section-heading">
            <span className="settings-section-icon">
              <Icon name="users" size={18} />
            </span>
            <div>
              <strong>Account</strong>
              <p>Your profile and sign-in information.</p>
            </div>
          </div>
          <div className="account-settings-row">
            <div className="avatar">{profileInitials}</div>
            <div>
              <strong>{profile.name}</strong>
              <span>{profile.email}</span>
            </div>
            <Button variant="secondary" onClick={onEditProfileClick}>
              Edit profile
            </Button>
          </div>
        </section>

        <section className="settings-section">
          <div className="settings-section-heading">
            <span className="settings-section-icon">
              <Icon name="pantry" size={18} />
            </span>
            <div>
              <strong>Pantry preferences</strong>
              <p>Defaults used throughout your inventory.</p>
            </div>
          </div>
          <div className="settings-select-grid">
            <label>
              <span>Measurement system</span>
              <select
                value={currentUnit}
                onChange={(e) => {
                  const value = e.target.value;
                  if (value === "Metric" || value === "US customary")
                    setUnitDraft(value);
                }}
              >
                <option value="Metric">Metric</option>
                <option value="US customary">US customary</option>
              </select>
            </label>
          </div>
        </section>

        <section className="settings-section">
          <div className="settings-section-heading">
            <span className="settings-section-icon">
              <Icon name="sparkle" size={18} />
            </span>
            <div>
              <strong>Monthly waste reduction goal</strong>
              <p>
                Set a target for how much food you aim to keep out of the bin
                each month.
              </p>
            </div>
          </div>
          <div className="settings-select-grid">
            <label>
              <span>Monthly target</span>
              <select
                value={selectedGoal}
                onChange={(e) => setGoalDraft(Number(e.target.value))}
              >
                <option value={3}>
                  {currentUnit === "US customary"
                    ? "7 lbs / 3.0 kg (A gentle start · ~6 meals)"
                    : "3.0 kg (A gentle start · ~6 meals)"}
                </option>
                <option value={5}>
                  {currentUnit === "US customary"
                    ? "11 lbs / 5.0 kg (Build a habit · ~10 meals)"
                    : "5.0 kg (Build a habit · ~10 meals)"}
                </option>
                <option value={6}>
                  {currentUnit === "US customary"
                    ? "13 lbs / 6.0 kg (Balanced · ~12 meals)"
                    : "6.0 kg (Balanced · ~12 meals)"}
                </option>
                <option value={10}>
                  {currentUnit === "US customary"
                    ? "22 lbs / 10.0 kg (Waste less champion · ~20 meals)"
                    : "10.0 kg (Waste less champion · ~20 meals)"}
                </option>
              </select>
            </label>
          </div>
        </section>

        {onRetakeOnboarding && (
          <section className="settings-section">
            <div className="settings-section-heading">
              <span className="settings-section-icon">
                <Icon name="recipes" size={18} />
              </span>
              <div>
                <strong>Setup &amp; onboarding</strong>
                <p>
                  Re-run the setup wizard to update your diet, equipment, and
                  savings goal.
                </p>
              </div>
            </div>
            <div>
              <Button
                variant="secondary"
                type="button"
                onClick={() => {
                  onClose();
                  onRetakeOnboarding();
                }}
              >
                Restart onboarding wizard
              </Button>
            </div>
          </section>
        )}
      </div>

      <footer className="settings-footer">
        <div>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleSave}>Save settings</Button>
        </div>
      </footer>
    </Modal>
  );
}
