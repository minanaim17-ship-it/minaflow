"use client";

import { useEffect, useRef, useState } from "react";
import Avatar from "@/components/Avatar";
import SocialNotificationsSettings from "@/components/SocialNotificationsSettings";
import NudgeSettings from "@/components/NudgeSettings";
import PrivatePairSoundSettings from "@/components/PrivatePairSoundSettings";
import PetSoundSettings from "@/components/PetSoundSettings";
import { EngineeringThemeSwitcher } from "@/components/EngineeringThemeProvider";
import {
  BUNDOQ_PIXEL_PET_ID,
  MY_DOG_PET_ID,
  PET_OPTIONS,
  PetAvatar,
  isBundoqPixelPet,
  isMyDogPet,
} from "@/components/CompanionPet";
import { EditIcon, LockIcon, TrashIcon, XIcon } from "@/components/Icons";
import { GearLoader } from "@/components/MechSuite";
import { supabaseBrowser } from "@/lib/supabase/client";
import {
  closeProfileModal,
  refreshGamificationFromServer,
  resetPoints,
  saveProfile,
  showNoticeToast,
  useGamification,
} from "@/lib/gamification";
import type { PetDisplayMode } from "@/lib/gamification";
import {
  notifySocialUpdated,
  scheduleSocialSync,
  suppressNextStatsAutoSync,
} from "@/lib/social";
import {
  changePassphrase,
  disableE2EE,
  enableE2EE,
  encryptExistingData,
  lockE2EE,
  unlockE2EE,
  useE2EE,
  validatePassphrase,
} from "@/lib/e2ee";

const EMOJI_PRESETS = ["⭐", "🔥", "💎", "⚡", "🪙", "🏆"];
const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const PET_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

function isAllowedPetImage(file: File) {
  if (file.type && file.type !== "application/octet-stream") {
    return PET_IMAGE_TYPES.has(file.type);
  }
  return /\.(png|jpe?g|webp|gif)$/i.test(file.name);
}

function CameraIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.2a1 1 0 0 0 .83-.45l.74-1.1A1 1 0 0 1 10.1 4h3.8a1 1 0 0 1 .83.45l.74 1.1a1 1 0 0 0 .83.45h1.2A2.5 2.5 0 0 1 20 8.5v8A2.5 2.5 0 0 1 17.5 19h-11A2.5 2.5 0 0 1 4 16.5z" />
      <circle cx="12" cy="12.5" r="3.2" />
    </svg>
  );
}

function fileExtension(file: File) {
  const fromName = file.name.split(".").pop()?.toLowerCase();
  if (fromName && /^[a-z0-9]{2,5}$/.test(fromName)) return fromName;
  if (file.type === "image/png") return "png";
  if (file.type === "image/jpeg") return "jpg";
  if (file.type === "image/webp") return "webp";
  if (file.type === "image/gif") return "gif";
  return "jpg";
}

export default function ProfileModal() {
  const state = useGamification();
  const e2ee = useE2EE();
  const [name, setName] = useState(state.name);
  const [emoji, setEmoji] = useState(state.currencyEmoji);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [removeAvatar, setRemoveAvatar] = useState(false);
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverPreviewUrl, setCoverPreviewUrl] = useState<string | null>(null);
  const [removeCover, setRemoveCover] = useState(false);
  const [petType, setPetType] = useState(state.petType);
  const [petName, setPetName] = useState(state.petName);
  const [petFile, setPetFile] = useState<File | null>(null);
  const [petPreviewUrl, setPetPreviewUrl] = useState<string | null>(null);
  const [removePetImage, setRemovePetImage] = useState(false);
  const [petDisplayMode, setPetDisplayMode] = useState<PetDisplayMode>(state.petDisplayMode);
  const [companionVisible, setCompanionVisible] = useState(state.companionVisible);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [privacyPass, setPrivacyPass] = useState("");
  const [privacyConfirm, setPrivacyConfirm] = useState("");
  const [privacyRemember, setPrivacyRemember] = useState(true);
  const [privacyCurrent, setPrivacyCurrent] = useState("");
  const [privacyNew, setPrivacyNew] = useState("");
  const [privacyNewConfirm, setPrivacyNewConfirm] = useState("");
  const [privacyBusy, setPrivacyBusy] = useState(false);
  const [encryptExistingBusy, setEncryptExistingBusy] = useState(false);
  const [privacyError, setPrivacyError] = useState<string | null>(null);
  const [privacyNotice, setPrivacyNotice] = useState<string | null>(null);
  const [showChangePass, setShowChangePass] = useState(false);
  const [showDisable, setShowDisable] = useState(false);
  const [disablePass, setDisablePass] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const coverInputRef = useRef<HTMLInputElement | null>(null);
  const petInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!state.modalOpen) return;
    void refreshGamificationFromServer();
  }, [state.modalOpen]);

  useEffect(() => {
    if (!state.modalOpen) return;
    setName(state.name);
    setEmoji(state.currencyEmoji);
    setFile(null);
    setPreviewUrl(null);
    setRemoveAvatar(false);
    setCoverFile(null);
    setCoverPreviewUrl(null);
    setRemoveCover(false);
    setPetType(state.petType);
    setPetName(state.petName);
    setPetFile(null);
    setPetPreviewUrl(null);
    setRemovePetImage(false);
    setPetDisplayMode(state.petDisplayMode);
    setCompanionVisible(state.companionVisible);
    setError(null);
    setSaving(false);
    setConfirmReset(false);
    setResetting(false);
    setResetError(null);
    setPrivacyPass("");
    setPrivacyConfirm("");
    setPrivacyRemember(true);
    setPrivacyCurrent("");
    setPrivacyNew("");
    setPrivacyNewConfirm("");
    setPrivacyBusy(false);
    setEncryptExistingBusy(false);
    setPrivacyError(null);
    setPrivacyNotice(null);
    setShowChangePass(false);
    setShowDisable(false);
    setDisablePass("");
  }, [
    state.modalOpen,
    state.name,
    state.currencyEmoji,
    state.coverUrl,
    state.petType,
    state.petName,
    state.petImageUrl,
    state.petDisplayMode,
    state.companionVisible,
  ]);

  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    if (!coverFile) {
      setCoverPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(coverFile);
    setCoverPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [coverFile]);

  useEffect(() => {
    if (!petFile) {
      setPetPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(petFile);
    setPetPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [petFile]);

  useEffect(() => {
    if (!state.modalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || saving || resetting || privacyBusy) return;
      if (confirmReset) setConfirmReset(false);
      else closeProfileModal();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state.modalOpen, saving, resetting, privacyBusy, confirmReset]);

  if (!state.modalOpen) return null;

  function pickFile(next: File | null) {
    setError(null);
    if (!next) return;
    if (!next.type.startsWith("image/")) {
      setError("Please choose an image file (PNG, JPG, WebP or GIF).");
      return;
    }
    if (next.size > MAX_AVATAR_BYTES) {
      setError("Image is too large. Please pick a photo under 5 MB.");
      return;
    }
    setRemoveAvatar(false);
    setFile(next);
  }

  function clearPhoto() {
    setFile(null);
    setRemoveAvatar(true);
    setError(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function pickCoverFile(next: File | null) {
    setError(null);
    if (!next) return;
    if (!next.type.startsWith("image/")) {
      setError("Please choose an image file (PNG, JPG, WebP or GIF) for your cover.");
      return;
    }
    if (next.size > MAX_AVATAR_BYTES) {
      setError("Cover image is too large. Please pick a photo under 5 MB.");
      return;
    }
    setRemoveCover(false);
    setCoverFile(next);
  }

  function clearCover() {
    setCoverFile(null);
    setRemoveCover(true);
    setError(null);
    if (coverInputRef.current) coverInputRef.current.value = "";
  }

  function pickPetFile(next: File | null) {
    setError(null);
    if (!next) return;
    if (!isAllowedPetImage(next)) {
      setError("Please choose a PNG, JPG, WebP or GIF image for your pet.");
      return;
    }
    if (next.size > MAX_AVATAR_BYTES) {
      setError("Pet photo is too large. Please pick a photo or GIF under 5 MB.");
      return;
    }
    setRemovePetImage(false);
    setPetFile(next);
    setPetDisplayMode("photo");
  }

  function clearPetImage() {
    setPetFile(null);
    setRemovePetImage(true);
    setPetDisplayMode("animated");
    setError(null);
    if (petInputRef.current) petInputRef.current.value = "";
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Display name is required.");
      return;
    }
    setSaving(true);
    setError(null);

    let nextAvatarUrl: string | null = removeAvatar ? null : state.avatarUrl;
    let nextCoverUrl: string | null = removeCover ? null : state.coverUrl;
    let nextPetImageUrl: string | null = removePetImage ? null : state.petImageUrl;
    let nextPetDisplayMode: PetDisplayMode = petDisplayMode;

    if (file) {
      try {
        const sb = supabaseBrowser();
        const { data: authData, error: authError } = await sb.auth.getUser();
        if (authError || !authData.user) {
          setError("Your session expired. Please sign in again and retry.");
          setSaving(false);
          return;
        }
        const ext = fileExtension(file);
        const path = `${authData.user.id}/avatar-${Date.now()}.${ext}`;
        const { error: uploadError } = await sb.storage.from("avatars").upload(path, file, {
          upsert: true,
          cacheControl: "3600",
          contentType: file.type || undefined,
        });
        if (uploadError) {
          console.error("[ProfileModal] Avatar upload failed:", uploadError);
          const msg = uploadError.message || "Upload failed";
          const lower = msg.toLowerCase();
          const needsBucketSetup =
            lower.includes("bucket") || lower.includes("policy") || lower.includes("row-level") || lower.includes("not found");
          setError(
            needsBucketSetup
              ? "Could not upload avatar. Make sure the public 'avatars' storage bucket and its policies are created in Supabase."
              : `Could not upload avatar: ${msg}`
          );
          setSaving(false);
          return;
        }
        const { data: publicData } = sb.storage.from("avatars").getPublicUrl(path);
        if (!publicData?.publicUrl) {
          setError("Upload succeeded but no public URL was returned for the avatar.");
          setSaving(false);
          return;
        }
        nextAvatarUrl = `${publicData.publicUrl}?v=${Date.now()}`;
      } catch (err) {
        console.error("[ProfileModal] Avatar upload failed:", err);
        setError(err instanceof Error ? err.message : "Could not upload avatar.");
        setSaving(false);
        return;
      }
    }

    if (coverFile) {
      try {
        const sb = supabaseBrowser();
        const { data: authData, error: authError } = await sb.auth.getUser();
        if (authError || !authData.user) {
          setError("Your session expired. Please sign in again and retry.");
          setSaving(false);
          return;
        }
        const ext = fileExtension(coverFile);
        const path = `${authData.user.id}/cover-${Date.now()}.${ext}`;
        const { error: uploadError } = await sb.storage.from("avatars").upload(path, coverFile, {
          upsert: true,
          cacheControl: "3600",
          contentType: coverFile.type || undefined,
        });
        if (uploadError) {
          console.error("[ProfileModal] Cover upload failed:", uploadError);
          const msg = uploadError.message || "Upload failed";
          const lower = msg.toLowerCase();
          const needsBucketSetup =
            lower.includes("bucket") || lower.includes("policy") || lower.includes("row-level") || lower.includes("not found");
          setError(
            needsBucketSetup
              ? "Could not upload cover photo. Make sure the public 'avatars' storage bucket and its policies are created in Supabase."
              : `Could not upload cover photo: ${msg}`
          );
          setSaving(false);
          return;
        }
        const { data: publicData } = sb.storage.from("avatars").getPublicUrl(path);
        if (!publicData?.publicUrl) {
          setError("Upload succeeded but no public URL was returned for the cover photo.");
          setSaving(false);
          return;
        }
        nextCoverUrl = `${publicData.publicUrl}?v=${Date.now()}`;
      } catch (err) {
        console.error("[ProfileModal] Cover upload failed:", err);
        setError(err instanceof Error ? err.message : "Could not upload cover photo.");
        setSaving(false);
        return;
      }
    }

    if (petFile) {
      try {
        const sb = supabaseBrowser();
        const { data: authData, error: authError } = await sb.auth.getUser();
        if (authError || !authData.user) {
          setError("Your session expired. Please sign in again and retry.");
          setSaving(false);
          return;
        }
        const ext = fileExtension(petFile);
        const path = `${authData.user.id}/pet-${Date.now()}.${ext}`;
        const { error: uploadError } = await sb.storage.from("avatars").upload(path, petFile, {
          upsert: true,
          cacheControl: "3600",
          contentType: petFile.type || undefined,
        });
        if (uploadError) {
          console.error("[ProfileModal] Pet upload failed:", uploadError);
          const msg = uploadError.message || "Upload failed";
          const lower = msg.toLowerCase();
          const needsBucketSetup =
            lower.includes("bucket") || lower.includes("policy") || lower.includes("row-level") || lower.includes("not found");
          setError(
            needsBucketSetup
              ? "Could not upload pet photo. Make sure the public 'avatars' storage bucket and its policies are created in Supabase."
              : `Could not upload pet photo: ${msg}`
          );
          setSaving(false);
          return;
        }
        const { data: publicData } = sb.storage.from("avatars").getPublicUrl(path);
        if (!publicData?.publicUrl) {
          setError("Upload succeeded but no public URL was returned for the pet photo.");
          setSaving(false);
          return;
        }
        nextPetImageUrl = `${publicData.publicUrl}?v=${Date.now()}`;
        nextPetDisplayMode = "photo";
      } catch (err) {
        console.error("[ProfileModal] Pet upload failed:", err);
        setError(err instanceof Error ? err.message : "Could not upload pet photo.");
        setSaving(false);
        return;
      }
    }

    if (!nextPetImageUrl) nextPetDisplayMode = "animated";

    const nextPetType = isMyDogPet(petType)
      ? state.canUseExclusiveDog
        ? MY_DOG_PET_ID
        : "puppy"
      : isBundoqPixelPet(petType)
      ? state.canUseBundoqPixel
        ? BUNDOQ_PIXEL_PET_ID
        : "puppy"
      : petType;

    const saveError = await saveProfile({
      name: trimmedName,
      currencyEmoji: emoji,
      avatarUrl: nextAvatarUrl,
      coverUrl: nextCoverUrl,
      petType: nextPetType,
      petName,
      petImageUrl: nextPetImageUrl,
      petDisplayMode: nextPetDisplayMode,
      companionVisible,
    });
    if (saveError) {
      setError(`Profile saved locally, but syncing failed: ${saveError}`);
      setSaving(false);
      return;
    }

    setSaving(false);
    scheduleSocialSync({ profile: true, stats: true });
    closeProfileModal();
  }

  async function handleConfirmReset() {
    if (resetting || saving) return;
    setResetting(true);
    setResetError(null);
    suppressNextStatsAutoSync();
    const resetErr = await resetPoints();
    setResetting(false);
    if (resetErr) {
      setResetError(resetErr);
      return;
    }
    setConfirmReset(false);
    closeProfileModal();
    notifySocialUpdated();
    showNoticeToast("Points and daily streak reset to 0", "Full reset complete");
  }

  function newPassError(pass: string, confirm: string): string | null {
    const validation = validatePassphrase(pass);
    if (validation) return validation;
    if (pass !== confirm) return "Passphrases do not match.";
    return null;
  }

  async function handleEnablePrivacy() {
    if (privacyBusy) return;
    const validation = newPassError(privacyPass, privacyConfirm);
    if (validation) {
      setPrivacyError(validation);
      return;
    }
    setPrivacyBusy(true);
    setPrivacyError(null);
    setPrivacyNotice(null);
    const err = await enableE2EE(privacyPass, { remember: privacyRemember });
    setPrivacyBusy(false);
    if (err) {
      setPrivacyError(err);
      return;
    }
    setPrivacyPass("");
    setPrivacyConfirm("");
    setPrivacyNotice(
      privacyRemember
        ? "Privacy Lock is on. Your key is saved on this device until you lock or sign out."
        : "Privacy Lock is on. Your key will not be saved after this visit."
    );
    showNoticeToast("Privacy Lock enabled", "E2EE");
  }

  async function handleUnlockPrivacy() {
    if (privacyBusy) return;
    if (!privacyPass) {
      setPrivacyError("Enter your passphrase.");
      return;
    }
    setPrivacyBusy(true);
    setPrivacyError(null);
    setPrivacyNotice(null);
    const err = await unlockE2EE(privacyPass, { remember: privacyRemember });
    setPrivacyBusy(false);
    if (err) {
      setPrivacyError(err);
      return;
    }
    setPrivacyPass("");
    setPrivacyNotice(
      privacyRemember
        ? "Privacy Lock unlocked. This device will remember your key until you lock or sign out."
        : "Privacy Lock unlocked for this visit. This device will not remember your key."
    );
    showNoticeToast("Privacy Lock unlocked", "E2EE");
  }

  async function handleEncryptExisting() {
    if (privacyBusy || encryptExistingBusy) return;
    setPrivacyBusy(true);
    setEncryptExistingBusy(true);
    setPrivacyError(null);
    setPrivacyNotice(null);
    const result = await encryptExistingData();
    setEncryptExistingBusy(false);
    setPrivacyBusy(false);
    if (result.error) {
      setPrivacyError(result.error);
      return;
    }
    const message =
      result.updated > 0
        ? `Encrypted ${result.updated} existing ${
            result.updated === 1 ? "record" : "records"
          } (all ${result.scanned} scanned).`
        : result.scanned > 0
        ? `All ${result.scanned} existing records are already encrypted.`
        : "No existing tasks, subtasks, or habits found.";
    setPrivacyNotice(message);
    showNoticeToast(
      result.updated > 0
        ? `Encrypted ${result.updated} existing ${result.updated === 1 ? "record" : "records"}`
        : "Existing data already encrypted",
      "E2EE"
    );
  }

  async function handleLockPrivacy() {
    if (privacyBusy) return;
    setPrivacyBusy(true);
    setPrivacyError(null);
    setPrivacyNotice(null);
    setShowChangePass(false);
    setShowDisable(false);
    setPrivacyCurrent("");
    setPrivacyNew("");
    setPrivacyNewConfirm("");
    setDisablePass("");
    try {
      await lockE2EE();
      setPrivacyNotice("Privacy Lock locked. Your saved key was removed from this device.");
      showNoticeToast("Locked on this device", "E2EE");
    } catch (e) {
      setPrivacyError(e instanceof Error ? e.message : "Could not lock Privacy Lock.");
    } finally {
      setPrivacyBusy(false);
    }
  }

  async function handleChangePrivacy() {
    if (privacyBusy) return;
    if (!privacyCurrent) {
      setPrivacyError("Enter your current passphrase.");
      return;
    }
    const validation = newPassError(privacyNew, privacyNewConfirm);
    if (validation) {
      setPrivacyError(validation);
      return;
    }
    setPrivacyBusy(true);
    setPrivacyError(null);
    setPrivacyNotice(null);
    const err = await changePassphrase(privacyCurrent, privacyNew, {
      remember: privacyRemember,
    });
    setPrivacyBusy(false);
    if (err) {
      setPrivacyError(err);
      return;
    }
    setPrivacyCurrent("");
    setPrivacyNew("");
    setPrivacyNewConfirm("");
    setShowChangePass(false);
    setPrivacyNotice(
      privacyRemember
        ? "Passphrase updated. All encrypted items were re-encrypted and saved on this device."
        : "Passphrase updated. All encrypted items were re-encrypted."
    );
    showNoticeToast("Privacy passphrase updated", "E2EE");
  }

  async function handleDisablePrivacy() {
    if (privacyBusy) return;
    if (!disablePass) {
      setPrivacyError("Enter your current passphrase to turn off Privacy Lock.");
      return;
    }
    setPrivacyBusy(true);
    setPrivacyError(null);
    setPrivacyNotice(null);
    const err = await disableE2EE(disablePass);
    setPrivacyBusy(false);
    if (err) {
      setPrivacyError(err);
      return;
    }
    setDisablePass("");
    setShowDisable(false);
    setShowChangePass(false);
    setPrivacyNotice("Privacy Lock turned off. Encrypted items were decrypted back to plain text.");
    showNoticeToast("Privacy Lock disabled", "E2EE");
  }

  const currentAvatar = removeAvatar ? null : previewUrl ?? state.avatarUrl;
  const currentCover = removeCover ? null : coverPreviewUrl ?? state.coverUrl;
  const currentPetImage = removePetImage ? null : petPreviewUrl ?? state.petImageUrl;
  const hasCustomPetPhoto = Boolean(currentPetImage);
  const effectivePetMode: PetDisplayMode =
    hasCustomPetPhoto && petDisplayMode === "photo" ? "photo" : "animated";
  const dogPoseActive = effectivePetMode === "animated" && isMyDogPet(petType);
  const pixelDogActive = effectivePetMode === "animated" && isBundoqPixelPet(petType);
  const previewPetImage = effectivePetMode === "photo" ? currentPetImage : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving && !resetting && !privacyBusy && !confirmReset)
          closeProfileModal();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Edit profile"
    >
      <form
        onSubmit={handleSave}
        className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-white/10 bg-card p-5 shadow-cardHover"
      >
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <EditIcon className="h-4 w-4 text-accentLight" />
            <h2 className="text-base font-semibold text-white">Edit Profile</h2>
          </div>
          <button
            type="button"
            onClick={() => !saving && !resetting && !privacyBusy && closeProfileModal()}
            className="rounded-lg p-2 text-mute transition hover:bg-white/5 hover:text-white"
            aria-label="Close profile"
          >
            <XIcon className="h-4 w-4" />
          </button>
        </div>

        {/* Cover photo */}
        <div className="mb-5">
          <span className="mb-1.5 block text-xs font-medium text-mute">Cover photo</span>
          <div className="relative h-24 overflow-hidden rounded-xl border border-white/10 bg-card">
            {currentCover ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={currentCover}
                alt="Profile cover preview"
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="relative h-full w-full bg-gradient-to-br from-accent/35 via-purple-500/15 to-indigo-500/10">
                <div className="pointer-events-none absolute -left-6 -top-8 h-24 w-24 rounded-full bg-accent/25 blur-2xl" />
              </div>
            )}
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/40 to-transparent" />
            <div className="absolute bottom-2 right-2 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => coverInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-bg/70 px-2.5 py-1.5 text-[11px] font-medium text-slate-100 backdrop-blur transition hover:border-accent/50"
                disabled={saving}
              >
                <CameraIcon className="h-3.5 w-3.5" />
                {currentCover ? "Change Cover" : "Upload Cover"}
              </button>
              {currentCover && (
                <button
                  type="button"
                  onClick={clearCover}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-bg/70 px-2.5 py-1.5 text-[11px] font-medium text-bad backdrop-blur transition hover:border-bad/40"
                  disabled={saving}
                >
                  <TrashIcon className="h-3.5 w-3.5" />
                  Remove
                </button>
              )}
            </div>
            <input
              ref={coverInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => pickCoverFile(e.target.files?.[0] ?? null)}
            />
          </div>
          <p className="mt-1.5 text-[11px] leading-relaxed text-mute">
            Wide banner at the top of your profile. Stored separately from your avatar.
          </p>
        </div>

        {/* Avatar */}
        <div className="mb-5 flex items-center gap-4">
          <div className="relative">
            <Avatar src={currentAvatar} name={name || state.name} size={72} />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full bg-accent text-white shadow-glow transition hover:bg-accentHover active:scale-95"
              aria-label="Upload profile picture"
            >
              <CameraIcon className="h-3.5 w-3.5" />
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
            />
          </div>
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="btn-secondary !px-3 !py-2 text-xs"
                disabled={saving}
              >
                <CameraIcon className="h-3.5 w-3.5" />
                {currentAvatar ? "Change Photo" : "Upload Photo"}
              </button>
              {currentAvatar && (
                <button
                  type="button"
                  onClick={clearPhoto}
                  className="btn-ghost !px-2.5 !py-2 text-xs hover:!text-bad"
                  disabled={saving}
                >
                  <TrashIcon className="h-3.5 w-3.5" />
                  Remove
                </button>
              )}
            </div>
            <p className="text-[11px] leading-relaxed text-mute">
              PNG, JPG, WebP or GIF up to 5 MB. Synced to all your devices.
            </p>
          </div>
        </div>

        {/* Display name */}
        <label className="mb-4 block">
          <span className="mb-1.5 block text-xs font-medium text-mute">Display name</span>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={40}
            placeholder="Your name"
            className="input"
            disabled={saving}
          />
        </label>

        {/* Currency emoji */}
        <div className="mb-5">
          <span className="mb-1.5 block text-xs font-medium text-mute">Points currency emoji</span>
          <div className="flex flex-wrap items-center gap-2">
            {EMOJI_PRESETS.map((preset) => {
              const active = emoji === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setEmoji(preset)}
                  disabled={saving}
                  aria-label={`Use ${preset} as points currency`}
                  className={`flex h-10 w-10 items-center justify-center rounded-xl border text-lg transition active:scale-95 ${
                    active
                      ? "border-accent bg-accent/20 shadow-glow"
                      : "border-white/10 bg-surface hover:border-white/25 hover:bg-surfaceHover"
                  }`}
                >
                  {preset}
                </button>
              );
            })}
            <input
              type="text"
              value={emoji}
              onChange={(e) => setEmoji(Array.from(e.target.value).slice(0, 8).join(""))}
              disabled={saving}
              aria-label="Custom currency emoji"
              placeholder="Custom"
              className="input !w-24 !px-2.5 !py-2 text-center text-lg"
            />
          </div>
          <p className="mt-1.5 text-[11px] text-mute">
            Used next to your points everywhere, e.g. <span className="text-slate-200">+2 {emoji || "⭐"}</span>
          </p>
        </div>

        {/* Companion pet */}
        <div className="mb-5 rounded-xl border border-white/10 bg-surface/50 p-3.5">
          <div className="text-xs font-semibold text-slate-100">Companion Pet</div>
          <p className="mt-0.5 text-[11px] leading-relaxed text-mute">
            Pick a full-body animated pet that roams along the bottom of MinaFlow, or upload your own pet photo/GIF. Tap it anytime for a little boost.
          </p>

          <div className="mt-3 rounded-xl border border-white/10 bg-card/70 p-3">
            <div className="flex items-center gap-3">
              <PetAvatar
                type={petType}
                imageUrl={previewPetImage}
                size={48}
                rounded="full"
                alt={pixelDogActive ? "بندق 🥺" : petName || "Custom pet"}
              />
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-medium text-slate-200">
                  {effectivePetMode === "photo"
                    ? "Custom photo/GIF roaming active"
                    : dogPoseActive
                    ? "بندق roaming active"
                    : pixelDogActive
                    ? "بندق 🥺 roaming active"
                    : "Full-body animated pet active"}
                </div>
                <p className="mt-0.5 text-[10px] leading-relaxed text-mute">
                  {effectivePetMode === "photo"
                    ? "Your photo or GIF walks along the bottom edge of the screen and is shown on your profile."
                    : dogPoseActive
                    ? "Your dog switches between walking, idle, sleeping, and jumping poses while roaming."
                    : pixelDogActive
                    ? "Pixel Art Edition — walks, sits, sleeps, and jumps using crisp sprite frames while roaming."
                    : currentPetImage
                    ? "Your saved photo stays on your profile, while your animated pet roams the app."
                    : "Upload your own dog, cat, or animated GIF. PNG, JPG, WebP or GIF up to 5 MB."}
                </p>
              </div>
            </div>
            <div className="mt-2.5 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => petInputRef.current?.click()}
                disabled={saving}
                className="btn-secondary !px-3 !py-1.5 text-[11px]"
              >
                <CameraIcon className="h-3.5 w-3.5" />
                Upload Custom Pet Photo / GIF
              </button>
              {currentPetImage && (
                <button
                  type="button"
                  onClick={clearPetImage}
                  disabled={saving}
                  className="btn-ghost !px-2.5 !py-1.5 text-[11px] hover:!text-bad"
                >
                  <TrashIcon className="h-3.5 w-3.5" />
                  Remove Custom Photo
                </button>
              )}
            </div>
            <input
              ref={petInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              className="hidden"
              onChange={(e) => pickPetFile(e.target.files?.[0] ?? null)}
            />
          </div>

          <div className="mt-3">
            <div className="text-[11px] font-medium text-mute">Companion style</div>
            <div className="mt-1.5 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPetDisplayMode("animated")}
                disabled={saving}
                aria-pressed={effectivePetMode === "animated"}
                className={`rounded-xl border px-2.5 py-2 text-[11px] font-medium transition active:scale-[0.98] ${
                  effectivePetMode === "animated"
                    ? "border-accent bg-accent/20 text-white shadow-glow"
                    : "border-white/10 bg-card text-mute hover:border-white/25 hover:text-slate-200"
                }`}
              >
                Full-Body Animated Pet
              </button>
              <button
                type="button"
                onClick={() => setPetDisplayMode("photo")}
                disabled={saving || !hasCustomPetPhoto}
                aria-pressed={effectivePetMode === "photo"}
                className={`rounded-xl border px-2.5 py-2 text-[11px] font-medium transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 ${
                  effectivePetMode === "photo"
                    ? "border-accent bg-accent/20 text-white shadow-glow"
                    : "border-white/10 bg-card text-mute hover:border-white/25 hover:text-slate-200"
                }`}
              >
                Custom Photo/GIF
              </button>
            </div>
            {!hasCustomPetPhoto && (
              <p className="mt-1 text-[10px] text-mute">
                Upload a photo or GIF above to unlock the custom roaming style.
              </p>
            )}
          </div>

          {state.canUseExclusiveDog && (
            <div className="mt-3">
              <div className="text-[11px] font-medium text-mute">Animated pose pet</div>
              <button
                type="button"
                onClick={() => {
                  setPetType(MY_DOG_PET_ID);
                  setPetDisplayMode("animated");
                }}
                disabled={saving}
                aria-pressed={dogPoseActive}
                aria-label="Choose بندق companion"
                className={`mt-1.5 flex w-full items-center gap-3 rounded-xl border p-2.5 text-left transition active:scale-[0.99] ${
                  dogPoseActive
                    ? "border-accent bg-accent/20 text-white shadow-glow"
                    : "border-white/10 bg-card text-slate-200 hover:border-white/25 hover:bg-surfaceHover"
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/pet/idle.png"
                  alt=""
                  draggable={false}
                  className="h-11 w-11 shrink-0 object-contain drop-shadow-[0_4px_5px_rgba(0,0,0,0.45)]"
                />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold">بندق</span>
                  <span
                    className={`mt-0.5 block text-[10px] leading-relaxed ${
                      dogPoseActive ? "text-slate-200" : "text-mute"
                    }`}
                  >
                    Walks, idles, sleeps, and jumps with four custom transparent poses.
                  </span>
                </span>
              </button>
            </div>
          )}

          {state.canUseBundoqPixel && (
            <div className="mt-3">
              <div className="text-[11px] font-medium text-mute">Pixel art exclusive</div>
              <button
                type="button"
                onClick={() => {
                  setPetType(BUNDOQ_PIXEL_PET_ID);
                  setPetDisplayMode("animated");
                }}
                disabled={saving}
                aria-pressed={pixelDogActive}
                aria-label="Choose بندق 🥺 companion"
                className={`mt-1.5 flex w-full items-center gap-3 rounded-xl border p-2.5 text-left transition active:scale-[0.99] ${
                  pixelDogActive
                    ? "border-accent bg-accent/20 text-white shadow-glow"
                    : "border-white/10 bg-card text-slate-200 hover:border-white/25 hover:bg-surfaceHover"
                }`}
              >
                <PetAvatar type={BUNDOQ_PIXEL_PET_ID} size={44} alt="" />
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span className="block text-xs font-semibold">بندق 🥺</span>
                    <span
                      className={`rounded-full border px-1.5 py-0.5 text-[9px] font-semibold ${
                        pixelDogActive
                          ? "border-sky-300/40 bg-sky-300/15 text-sky-100"
                          : "border-sky-400/25 bg-sky-400/10 text-sky-300"
                      }`}
                    >
                      Pixel Art Edition
                    </span>
                  </span>
                  <span
                    className={`mt-0.5 block text-[10px] leading-relaxed ${
                      pixelDogActive ? "text-slate-200" : "text-mute"
                    }`}
                  >
                    A separate exclusive sprite companion that walks, sits, sleeps, and jumps.
                  </span>
                </span>
              </button>
            </div>
          )}

          <div className="mt-3 text-[11px] font-medium text-mute">Built-in pets</div>
          <div className="mt-1.5 grid grid-cols-3 gap-2 sm:grid-cols-6">
            {PET_OPTIONS.map((pet) => {
              const active = petType === pet.id && effectivePetMode === "animated";
              return (
                <button
                  key={pet.id}
                  type="button"
                  onClick={() => {
                    setPetType(pet.id);
                    setPetDisplayMode("animated");
                  }}
                  disabled={saving}
                  aria-label={`Choose ${pet.label} companion`}
                  aria-pressed={active}
                  className={`flex flex-col items-center gap-1 rounded-xl border px-1.5 py-2 text-[10px] font-medium transition active:scale-95 ${
                    active
                      ? "border-accent bg-accent/20 text-white shadow-glow"
                      : "border-white/10 bg-card text-mute hover:border-white/25 hover:text-slate-200"
                  }`}
                >
                  <PetAvatar type={pet.id} size={30} />
                  <span>{pet.label}</span>
                </button>
              );
            })}
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-mute">Pet name</span>
              <input
                type="text"
                value={petName}
                onChange={(e) => setPetName(Array.from(e.target.value).slice(0, 24).join(""))}
                maxLength={24}
                placeholder="Buddy"
                className="input !py-2 text-xs"
                disabled={saving}
              />
            </label>
            <label className="flex items-center gap-2 self-end rounded-xl border border-white/10 bg-card px-3 py-2.5 text-[11px] text-slate-200">
              <input
                type="checkbox"
                checked={companionVisible}
                onChange={(e) => setCompanionVisible(e.target.checked)}
                disabled={saving}
                className="h-3.5 w-3.5 rounded accent-accent"
              />
              <span>Show floating companion in app</span>
            </label>
          </div>

          <PetSoundSettings allowDefault={state.petSoundDefaultAllowed} />
        </div>

        {/* Theme switcher (allowlisted accounts only) */}
        <EngineeringThemeSwitcher />

        {/* Social notifications */}
        <SocialNotificationsSettings />

        {/* Friend nudges */}
        <NudgeSettings />

        {/* Private pair actions */}
        <PrivatePairSoundSettings />

        {/* Privacy Lock (client-side E2EE) */}
        <div id="privacy-lock-section" className="mb-5 rounded-xl border border-white/10 bg-surface/50 p-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2">
              <LockIcon
                className={`mt-0.5 h-4 w-4 shrink-0 ${
                  e2ee.enabled
                    ? e2ee.unlocked
                      ? "text-ok"
                      : "text-accentLight"
                    : "text-mute"
                }`}
              />
              <div>
                <div className="text-xs font-semibold text-slate-100">
                  Privacy Lock{" "}
                  <span className="font-normal text-mute">(E2EE)</span>
                </div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-mute">
                  Encrypt task titles, notes, and habit names in this browser. Your
                  passphrase is never sent to Supabase.
                </p>
              </div>
            </div>
            {e2ee.enabled && (
              <span
                className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                  e2ee.unlocked
                    ? "border-ok/25 bg-ok/10 text-ok"
                    : "border-accent/30 bg-accent/10 text-accentLight"
                }`}
              >
                {e2ee.unlocked ? "Unlocked" : "Locked"}
              </span>
            )}
          </div>

          {!e2ee.loaded ? (
            <p className="mt-3 text-[11px] text-mute">Loading privacy settings…</p>
          ) : !e2ee.enabled ? (
            <div className="mt-3 space-y-2.5">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input
                  type="password"
                  value={privacyPass}
                  onChange={(e) => {
                    setPrivacyPass(e.target.value);
                    setPrivacyError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleEnablePrivacy();
                    }
                  }}
                  placeholder="Passphrase (min 8 chars)"
                  autoComplete="new-password"
                  disabled={privacyBusy}
                  aria-label="New privacy passphrase"
                  className="input !py-2 text-xs"
                />
                <input
                  type="password"
                  value={privacyConfirm}
                  onChange={(e) => {
                    setPrivacyConfirm(e.target.value);
                    setPrivacyError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleEnablePrivacy();
                    }
                  }}
                  placeholder="Confirm passphrase"
                  autoComplete="new-password"
                  disabled={privacyBusy}
                  aria-label="Confirm privacy passphrase"
                  className="input !py-2 text-xs"
                />
              </div>
              <label className="flex items-center gap-2 text-[11px] text-mute">
                <input
                  type="checkbox"
                  checked={privacyRemember}
                  onChange={(e) => setPrivacyRemember(e.target.checked)}
                  disabled={privacyBusy}
                  className="h-3.5 w-3.5 rounded accent-accent"
                />
                Remember on this device
              </label>
              <div className="flex items-center justify-between gap-2">
                <p className="text-[10px] leading-relaxed text-mute/80">
                  Stats and leaderboard numbers stay unencrypted. Existing items stay readable.
                </p>
                <button
                  type="button"
                  onClick={handleEnablePrivacy}
                  disabled={privacyBusy}
                  className="btn shrink-0 !px-3 !py-1.5 text-xs"
                >
                  {privacyBusy ? "Enabling…" : "Enable Lock"}
                </button>
              </div>
            </div>
          ) : !e2ee.unlocked ? (
            <div className="mt-3 space-y-2.5">
              <div className="flex gap-2">
                <input
                  type="password"
                  value={privacyPass}
                  onChange={(e) => {
                    setPrivacyPass(e.target.value);
                    setPrivacyError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleUnlockPrivacy();
                    }
                  }}
                  placeholder="Enter passphrase to unlock"
                  autoComplete="current-password"
                  disabled={privacyBusy}
                  aria-label="Privacy passphrase"
                  className="input !py-2 text-xs"
                />
                <button
                  type="button"
                  onClick={handleUnlockPrivacy}
                  disabled={privacyBusy}
                  className="btn shrink-0 !px-3 !py-1.5 text-xs"
                >
                  {privacyBusy ? "Unlocking…" : "Unlock"}
                </button>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-[11px] text-mute">
                  <input
                    type="checkbox"
                    checked={privacyRemember}
                    onChange={(e) => setPrivacyRemember(e.target.checked)}
                    disabled={privacyBusy}
                    className="h-3.5 w-3.5 rounded accent-accent"
                  />
                  Remember on this device
                </label>
                <button
                  type="button"
                  onClick={() => void handleLockPrivacy()}
                  disabled={privacyBusy}
                  className="btn-ghost !px-2 !py-1 text-[10px]"
                  title="Lock now and remove any saved unlock key from this device"
                >
                  Lock now / Forget on this device
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-3 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleEncryptExisting}
                  disabled={privacyBusy || encryptExistingBusy}
                  className="btn !px-3 !py-1.5 text-xs"
                >
                  <LockIcon className="h-3.5 w-3.5" />
                  {encryptExistingBusy ? "Encrypting…" : "Encrypt existing data"}
                </button>
                <button
                  type="button"
                  onClick={handleLockPrivacy}
                  disabled={privacyBusy || encryptExistingBusy}
                  className="btn-secondary !px-3 !py-1.5 text-xs"
                >
                  <LockIcon className="h-3.5 w-3.5" />
                  {privacyBusy ? "Locking…" : "Lock now / Forget on this device"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowChangePass((v) => !v);
                    setShowDisable(false);
                    setPrivacyError(null);
                  }}
                  disabled={privacyBusy}
                  className="btn-ghost !px-2.5 !py-1.5 text-xs"
                >
                  {showChangePass ? "Cancel Change" : "Change Passphrase"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowDisable((v) => !v);
                    setShowChangePass(false);
                    setPrivacyError(null);
                  }}
                  disabled={privacyBusy}
                  className="btn-ghost !px-2.5 !py-1.5 text-xs hover:!text-bad"
                >
                  {showDisable ? "Cancel" : "Turn Off"}
                </button>
              </div>

              {showChangePass && (
                <div className="space-y-2 rounded-lg border border-white/10 bg-card/70 p-2.5">
                  <input
                    type="password"
                    value={privacyCurrent}
                    onChange={(e) => {
                      setPrivacyCurrent(e.target.value);
                      setPrivacyError(null);
                    }}
                    placeholder="Current passphrase"
                    autoComplete="current-password"
                    disabled={privacyBusy}
                    aria-label="Current passphrase"
                    className="input !py-2 text-xs"
                  />
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <input
                      type="password"
                      value={privacyNew}
                      onChange={(e) => {
                        setPrivacyNew(e.target.value);
                        setPrivacyError(null);
                      }}
                      placeholder="New passphrase (min 8)"
                      autoComplete="new-password"
                      disabled={privacyBusy}
                      aria-label="New passphrase"
                      className="input !py-2 text-xs"
                    />
                    <input
                      type="password"
                      value={privacyNewConfirm}
                      onChange={(e) => {
                        setPrivacyNewConfirm(e.target.value);
                        setPrivacyError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void handleChangePrivacy();
                        }
                      }}
                      placeholder="Confirm new passphrase"
                      autoComplete="new-password"
                      disabled={privacyBusy}
                      aria-label="Confirm new passphrase"
                      className="input !py-2 text-xs"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-[11px] text-mute">
                    <input
                      type="checkbox"
                      checked={privacyRemember}
                      onChange={(e) => setPrivacyRemember(e.target.checked)}
                      disabled={privacyBusy}
                      className="h-3.5 w-3.5 rounded accent-accent"
                    />
                    Remember on this device
                  </label>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[10px] leading-relaxed text-mute/80">
                      Re-encrypts all stored task and habit text with the new passphrase.
                    </p>
                    <button
                      type="button"
                      onClick={handleChangePrivacy}
                      disabled={privacyBusy}
                      className="btn shrink-0 !px-3 !py-1.5 text-xs"
                    >
                      {privacyBusy ? "Re-encrypting…" : "Update Passphrase"}
                    </button>
                  </div>
                </div>
              )}

              {showDisable && (
                <div className="space-y-2 rounded-lg border border-bad/20 bg-bad/5 p-2.5">
                  <p className="text-[11px] leading-relaxed text-mute">
                    Turning off Privacy Lock decrypts all encrypted tasks and habit names back to
                    plain text in Supabase. Enter your passphrase to continue.
                  </p>
                  <div className="flex gap-2">
                    <input
                      type="password"
                      value={disablePass}
                      onChange={(e) => {
                        setDisablePass(e.target.value);
                        setPrivacyError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void handleDisablePrivacy();
                        }
                      }}
                      placeholder="Current passphrase"
                      autoComplete="current-password"
                      disabled={privacyBusy}
                      aria-label="Current passphrase to disable Privacy Lock"
                      className="input !py-2 text-xs"
                    />
                    <button
                      type="button"
                      onClick={handleDisablePrivacy}
                      disabled={privacyBusy}
                      className="btn-danger shrink-0 !px-3 !py-1.5 text-xs"
                    >
                      {privacyBusy ? "Decrypting…" : "Turn Off"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {privacyError && (
            <div className="mt-2.5 rounded-lg border border-bad/30 bg-bad/10 px-2.5 py-2 text-[11px] leading-relaxed text-bad">
              {privacyError}
            </div>
          )}
          {privacyNotice && (
            <div className="mt-2.5 rounded-lg border border-ok/25 bg-ok/10 px-2.5 py-2 text-[11px] leading-relaxed text-ok">
              {privacyNotice}
            </div>
          )}
        </div>

        {/* Reset points */}
        <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-bad/20 bg-bad/5 px-3 py-2.5">
          <div className="min-w-0">
            <div className="text-xs font-medium text-slate-200">Reset points</div>
            <div className="text-[11px] text-mute">Set your points and daily streak back to 0.</div>
          </div>
          <button
            type="button"
            onClick={() => {
              setResetError(null);
              setConfirmReset(true);
            }}
            disabled={saving || resetting}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-bad/30 bg-bad/10 px-3 py-1.5 text-xs font-medium text-bad transition hover:bg-bad/20 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <TrashIcon className="h-3.5 w-3.5" />
            Reset Points
          </button>
        </div>

        {error && (
          <div className="mb-4 rounded-xl border border-bad/30 bg-bad/10 px-3 py-2.5 text-xs leading-relaxed text-bad">
            {error}
          </div>
        )}

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => !saving && !resetting && !privacyBusy && closeProfileModal()}
            className="btn-secondary"
            disabled={saving || resetting || privacyBusy}
          >
            Cancel
          </button>
          <button type="submit" className="btn" disabled={saving || resetting || privacyBusy}>
            {saving ? (
              <>
                <GearLoader size={16} className="mf-gear-loader-sm" />
                <span>Saving…</span>
              </>
            ) : (
              "Save Profile"
            )}
          </button>
        </div>
      </form>

      {confirmReset && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !resetting) setConfirmReset(false);
          }}
          role="alertdialog"
          aria-modal="true"
          aria-label="Confirm reset points"
        >
          <div className="w-full max-w-sm rounded-2xl border border-bad/25 bg-card p-5 shadow-cardHover">
            <div className="mb-3 flex items-center gap-2">
              <TrashIcon className="h-4 w-4 text-bad" />
              <h3 className="text-sm font-semibold text-white">Reset Points &amp; Daily Streak?</h3>
            </div>
            <p className="text-sm leading-relaxed text-slate-200">
              Are you sure you want to reset your points and daily streak to 0? This cannot be undone.
            </p>
            <p className="mt-2 text-[11px] leading-relaxed text-mute">
              Both your points and daily streak will be set back to 0, and synced daily points totals will be cleared.
            </p>
            {resetError && (
              <div className="mt-3 rounded-xl border border-bad/30 bg-bad/10 px-3 py-2.5 text-xs leading-relaxed text-bad">
                {resetError}
              </div>
            )}
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => !resetting && setConfirmReset(false)}
                className="btn-secondary text-xs"
                disabled={resetting}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmReset}
                className="btn-danger text-xs"
                disabled={resetting}
              >
                {resetting ? "Resetting…" : "Reset Points"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
