"use client";

import React, { useState } from "react";
import { Button, Icon, Modal } from "@/components";
import { UserProfile } from "./types";
import { updateProfile } from "./profile";

export interface ProfileEditModalProps {
  isOpen: boolean;
  profile: UserProfile;
  onClose: () => void;
  onSave: (updatedProfile: UserProfile) => void | Promise<void>;
}

export function ProfileEditModal(props: ProfileEditModalProps) {
  if (!props.isOpen) return null;
  return <ProfileEditor {...props} />;
}

function ProfileEditor({
  profile,
  onClose,
  onSave,
}: ProfileEditModalProps) {
  const [name, setName] = useState(profile.name);
  const [email, setEmail] = useState(profile.email);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      const result = await updateProfile({ name, email: email.trim() });
      setNotice(result.notice);
      await onSave(result.profile);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Profile could not be saved. Try again.");
    } finally { setPending(false); }
  };

  return (
    <Modal isOpen onClose={pending ? () => {} : onClose} backdropClassName="profile-edit-backdrop" titleId="profile-edit-title">
      <form
        className="profile-edit-modal"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
      >
        <header className="profile-edit-header">
          <div>
            <span className="review-step">
              <Icon name="users" size={15} /> Account details
            </span>
            <h2 id="profile-edit-title">Edit profile</h2>
            <p>Update the details you use to access FridgeFirst.</p>
          </div>
          <Button
            type="button"
            variant="icon"
            onClick={onClose}
            aria-label="Close profile editor"
            disabled={pending}
          >
            <Icon name="close" />
          </Button>
        </header>

        <div className="profile-edit-fields">
          <label>
            <span>Full name</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="name"
              required
              autoFocus
            />
          </label>
          <label>
            <span>Email address</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              required
            />
          </label>
          <p><a href="/forgot-password">Reset your password by email</a></p>
          {error && <p role="alert">{error}</p>}
          {notice && <p role="status">{notice}</p>}
        </div>

        <footer className="profile-edit-footer">
          <Button type="button" variant="secondary" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending}>
            <Icon name="check" size={16} /> Save profile
          </Button>
        </footer>
      </form>
    </Modal>
  );
}
