"use client";

import { ChangeEvent, FormEvent, useEffect, useRef, useState } from "react";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import { createClient } from "@/lib/supabase/client";
import { uploadEventMedia } from "@/lib/supabase/storage";
import { AppUser } from "@/lib/types";
import { canActAsOrganiser, isArtistRole } from "@/lib/roles";
import { useT } from "@/lib/i18n/LocaleProvider";

// Same set the signup claim collects, so an artist can correct a typo or add
// a link they skipped without going through support. Labels are brand names
// (kept as-is); placeholders resolve through the catalog at render.
const SOCIAL_FIELDS = [
  { key: "instagram", column: "instagram", label: "Instagram", placeholderKey: "artistClaim.socialPlaceholder" },
  { key: "tiktok", column: "tiktok", label: "TikTok", placeholderKey: "artistClaim.socialPlaceholder" },
  { key: "twitter", column: "twitter", labelKey: "artistClaim.twitterLabel", placeholderKey: "artistClaim.socialPlaceholder" },
  { key: "spotify", column: "spotify", label: "Spotify", placeholderKey: "artistClaim.spotifyPlaceholder" },
  { key: "youtube", column: "youtube", label: "YouTube", placeholderKey: "artistClaim.youtubePlaceholder" },
] as const;

type SocialKey = (typeof SOCIAL_FIELDS)[number]["key"];

// The signup claim requires one of these three as a vetting signal, so editing
// can't be a way around it - an artist can add and swap links freely, just not
// end up with none. Spotify/YouTube stay optional, same as at signup.
const REQUIRED_SOCIALS: SocialKey[] = ["instagram", "tiktok", "twitter"];

// Same rule as signup and addendum_010's check constraint.
const USERNAME_PATTERN = /^[A-Za-z0-9._-]{3,30}$/;

// Which change_username() (addendum_030) codes map to catalog keys - the wording
// is resolved through the translator in the component so it follows the reader's
// language.
const RENAME_ERROR_KEYS: Record<string, string> = {
  invalid: "signup.errorUsernameFormat",
  taken: "signup.usernameTaken",
  not_signed_in: "completeProfile.errorNotSignedIn",
  no_profile: "editProfile.renameNoProfile",
};

// The public half of an account: picture, username and, for anyone who runs
// shows, bio and links. Two homes - the phone's Edit Profile screen and the
// Profile section of the desktop Settings page (#259) - so what happens after a
// save is the caller's business (onSaved).
export default function EditProfileForm({ user, onSaved }: { user: AppUser; onSaved: () => void }) {
  const { t } = useT();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [username, setUsername] = useState(user.username);
  const [usernameError, setUsernameError] = useState<string | undefined>();
  // Availability answer stored against the name it was for, so a slow reply
  // about a previous value can't be mistaken for the current one - same shape
  // as the signup form.
  const [checkedName, setCheckedName] = useState<{ name: string; available: boolean } | null>(null);
  const [bio, setBio] = useState(user.artistBio ?? "");
  const [socials, setSocials] = useState<Record<SocialKey, string>>({
    instagram: user.instagram ?? "",
    tiktok: user.tiktok ?? "",
    twitter: user.twitter ?? "",
    spotify: user.spotify ?? "",
    youtube: user.youtube ?? "",
  });
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(user.artistPhotoUrl);
  const [error, setError] = useState<string | undefined>();
  const [socialError, setSocialError] = useState<string | undefined>();
  const [submitting, setSubmitting] = useState(false);
  const [saved, setSaved] = useState(false);

  function handlePhotoChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file) {
      setPhotoFile(file);
      setPhotoPreview(URL.createObjectURL(file));
    }
  }

  // Debounced availability check, only once the name has actually changed and
  // is well-formed - no point asking the server about the handle they already
  // have, or about "ab". The RPC applies the 10-day release cooldown too.
  useEffect(() => {
    const trimmed = username.trim();
    if (trimmed.toLowerCase() === user.username.toLowerCase()) return;
    if (!USERNAME_PATTERN.test(trimmed)) return;

    let cancelled = false;
    const timer = setTimeout(async () => {
      const { data, error } = await createClient().rpc("username_available", { candidate: trimmed });
      if (cancelled || error) return;
      setCheckedName({ name: trimmed, available: data as boolean });
    }, 400);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [username, user]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSaved(false);

    // Artists only. A fan has no social fields on this form, so requiring one
    // would make saving a profile picture impossible.
    if (
      isArtistRole(user.role) &&
      !REQUIRED_SOCIALS.some((key) => socials[key].trim())
    ) {
      setSocialError(t("editProfile.keepOneSocial"));
      return;
    }

    setSubmitting(true);
    setError(undefined);
    setSocialError(undefined);
    setUsernameError(undefined);
    const supabase = createClient();

    // The username goes through its own door (change_username) - the client
    // can't UPDATE the column directly, and the rename has rules a plain update
    // can't enforce. Done first, so a rejected name stops the save before the
    // rest is written.
    const trimmedName = username.trim();
    if (trimmedName !== user.username) {
      const { data: renameResult, error: renameErr } = await supabase.rpc("change_username", {
        p_new: trimmedName,
      });
      if (renameErr || (renameResult !== "ok" && renameResult !== "unchanged")) {
        setSubmitting(false);
        if (renameResult === "taken") setCheckedName({ name: trimmedName, available: false });
        const key = RENAME_ERROR_KEYS[renameResult as string];
        setUsernameError(key ? t(key) : t("editProfile.renameGeneric"));
        return;
      }
    }

    // Only touch the photo column when a new file was actually picked -
    // otherwise saving the bio alone would overwrite a good photo with
    // whatever stale preview URL happened to be in state.
    const photoUrl = photoFile ? await uploadEventMedia(supabase, photoFile, "avatars") : undefined;

    const { error: updateError } = await supabase
      .from("profiles")
      .update({
        artist_bio: bio.trim() || null,
        // Cleared fields become null rather than "", so the public profile's
        // truthiness check drops the link instead of rendering a dead one.
        ...Object.fromEntries(
          SOCIAL_FIELDS.map(({ key, column }) => [column, socials[key].trim() || null])
        ),
        ...(photoUrl !== undefined ? { artist_photo_url: photoUrl } : {}),
      })
      .eq("id", user.id);

    setSubmitting(false);

    if (updateError) {
      setError(updateError.message);
      return;
    }

    // The file is uploaded: saving again from a page that stays open must not
    // send it a second time.
    setPhotoFile(null);
    setSaved(true);
    onSaved();
  }

  // Bio, photo and socials are one public identity whoever owns it, so a
  // promoter with a public page (#88) edits the same fields an act does.
  const isArtist = canActAsOrganiser(user) || isArtistRole(user.role);

  const trimmedUsername = username.trim();
  const usernameChanged = trimmedUsername.toLowerCase() !== user.username.toLowerCase();
  const usernameStatus: "idle" | "invalid" | "checking" | "available" | "taken" = !usernameChanged
    ? "idle"
    : !USERNAME_PATTERN.test(trimmedUsername)
      ? "invalid"
      : checkedName?.name !== trimmedUsername
        ? "checking"
        : checkedName.available
          ? "available"
          : "taken";

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-6" onChange={() => setSaved(false)}>
      <div className="flex flex-col items-center gap-3 lg:flex-row lg:gap-5">
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="relative flex h-24 w-24 items-center justify-center overflow-hidden rounded-full bg-surface"
        >
          {photoPreview ? (
            // eslint-disable-next-line @next/next/no-img-element -- local blob preview or remote Storage URL, both fine as a plain img
            <img src={photoPreview} alt={t("editProfile.photoAlt")} className="h-full w-full object-cover" />
          ) : (
            <span className="font-display text-3xl text-foreground">
              {(user.artistName ?? user.username).slice(0, 1).toUpperCase()}
            </span>
          )}
          <span className="absolute inset-0 flex items-end justify-center bg-black/40 pb-1.5 text-[10px] font-heading uppercase tracking-wide text-foreground opacity-0 transition-opacity hover:opacity-100">
            {t("editProfile.change")}
          </span>
        </button>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="text-sm font-heading text-accent"
        >
          {photoPreview ? t("editProfile.changePhoto") : t("editProfile.addPhoto")}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={handlePhotoChange}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <Input
          label={t("signup.usernameLabel")}
          value={username}
          onChange={(e) => {
            setUsername(e.target.value);
            setUsernameError(undefined);
          }}
          error={usernameError}
          autoComplete="username"
          placeholder={t("editProfile.usernamePlaceholder")}
        />
        {!usernameError &&
          (usernameStatus === "taken" ? (
            <p className="text-xs text-danger">{t("signup.usernameTaken")}</p>
          ) : usernameStatus === "available" ? (
            <p className="text-xs text-accent">{t("signup.usernameAvailable")}</p>
          ) : usernameStatus === "invalid" ? (
            <p className="text-xs text-muted">{t("editProfile.usernameInvalid")}</p>
          ) : usernameStatus === "checking" ? (
            <p className="text-xs text-muted">{t("editProfile.checking")}</p>
          ) : (
            <p className="text-xs text-muted">{t("editProfile.usernameHold")}</p>
          ))}
      </div>

      {isArtist && (
        <>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="bio" className="font-heading text-sm text-muted">
          {t("artistClaim.bioLabel")}
        </label>
        <textarea
          id="bio"
          value={bio}
          onChange={(e) => setBio(e.target.value)}
          rows={4}
          placeholder={t("artistClaim.bioPlaceholder")}
          className="w-full rounded-2xl border border-muted/20 bg-surface px-4 py-3.5 text-foreground placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-primary-bright"
        />
        <p className="text-xs text-muted">{t("editProfile.bioHint")}</p>
      </div>

      <div className="flex flex-col gap-3 lg:grid lg:grid-cols-2 lg:gap-4">
        <h2 className="font-heading text-sm text-muted lg:col-span-2">{t("artistClaim.socialHeading")}</h2>
        {SOCIAL_FIELDS.map((field) => (
          <Input
            key={field.key}
            label={"labelKey" in field ? t(field.labelKey) : field.label}
            placeholder={t(field.placeholderKey)}
            value={socials[field.key]}
            onChange={(e) => setSocials((prev) => ({ ...prev, [field.key]: e.target.value }))}
          />
        ))}
        {socialError && <p className="text-sm text-danger lg:col-span-2">{socialError}</p>}
        <p className="text-xs text-muted lg:col-span-2">{t("editProfile.socialFooter")}</p>
      </div>
        </>
      )}

      {error && <p className="text-sm text-danger">{error}</p>}

      <Button type="submit" disabled={submitting} className="lg:w-auto lg:min-w-48 lg:self-start">
        {submitting ? t("common.saving") : saved ? t("settings.saved") : t("common.save")}
      </Button>
    </form>
  );
}
