"use client";

import { FormEvent, useRef, useState, useTransition } from "react";
import {
  createAnnouncement,
  createTextAnnouncement,
  deleteAnnouncement,
  updateAnnouncementLocale,
} from "./actions";
import { createClient } from "@/lib/supabase/client";
import { uploadEventMedia } from "@/lib/supabase/storage";
import {
  AUDIENCE_OPTIONS,
  AnnouncementAudience,
  audienceLabel,
} from "@/lib/announcement-audience";
import { announcementAccent } from "@/lib/accent";

export interface AdminAnnouncement {
  id: string;
  headline: string | null;
  caption: string;
  headlineEs: string | null;
  captionEs: string | null;
  mediaUrl: string | null;
  mediaType: string;
  audience: string | null;
  createdAt: string;
  accentColor: string | null;
}

// The accents the template offers. Purple is MadGigz's own voice (#250). An
// older post saved in orange is drawn purple (src/lib/accent.ts).
const ACCENTS = [
  { label: "Purple", value: "#683dbe" },
  { label: "Teal", value: "#54c3bd" },
];

// Who the announcement shows to in the feed (addendum_055). The feed is browsed
// by fans and by organisers alike, so an announcement can be aimed at one side
// and hidden from the other. "Everyone" is the default.
function AudienceSelect({
  value,
  onChange,
}: {
  value: AnnouncementAudience;
  onChange: (value: AnnouncementAudience) => void;
}) {
  const hint = AUDIENCE_OPTIONS.find((o) => o.value === value)?.hint;
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs text-muted">Show to</span>
      <div className="flex flex-wrap gap-2">
        {AUDIENCE_OPTIONS.map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            className={`rounded-full px-3 py-1.5 text-xs font-heading ${
              value === option.value ? "bg-primary text-foreground" : "bg-background text-muted"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>
      {hint && <span className="text-[11px] text-muted/70">{hint}</span>}
    </div>
  );
}

export default function AnnouncementsClient({ items }: { items: AdminAnnouncement[] }) {
  const [mode, setMode] = useState<"template" | "upload">("template");

  return (
    <div className="flex flex-col gap-8">
      <div className="flex gap-2">
        {(
          [
            ["template", "Write a card"],
            ["upload", "Upload media"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            onClick={() => setMode(value)}
            className={`rounded-full px-4 py-1.5 text-sm font-heading ${
              mode === value ? "bg-primary text-foreground" : "bg-surface text-muted"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {mode === "template" ? <TemplateComposer /> : <UploadComposer />}

      <section className="flex flex-col gap-3">
        <h2 className="font-heading text-sm uppercase tracking-wide text-muted">
          Live on the feed ({items.length})
        </h2>
        {items.length === 0 ? (
          <p className="text-sm text-muted">Nothing posted yet.</p>
        ) : (
          items.map((item) => <Row key={item.id} item={item} />)
        )}
      </section>
    </div>
  );
}

function TemplateComposer() {
  const [headline, setHeadline] = useState("");
  const [body, setBody] = useState("");
  // Optional Spanish variants. Leave blank and the card is English-only for
  // everyone; fill them and Spanish readers get this text instead (addendum_043).
  const [headlineEs, setHeadlineEs] = useState("");
  const [bodyEs, setBodyEs] = useState("");
  const [accent, setAccent] = useState(ACCENTS[0].value);
  const [audience, setAudience] = useState<AnnouncementAudience>("all");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await createTextAnnouncement({
        headline,
        body,
        accent,
        headlineEs,
        bodyEs,
        audience,
      });
      if (result.error) {
        setError(result.error);
        return;
      }
      setHeadline("");
      setBody("");
      setHeadlineEs("");
      setBodyEs("");
      setAudience("all");
    });
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5 rounded-2xl bg-surface p-5 md:flex-row">
      <div className="flex flex-1 flex-col gap-4">
        <h2 className="font-heading text-sm uppercase tracking-wide text-muted">New card</h2>

        <input
          value={headline}
          onChange={(e) => setHeadline(e.target.value)}
          maxLength={120}
          placeholder="Headline — the big line"
          className="w-full rounded-xl border border-muted/20 bg-background px-4 py-3 text-foreground placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-primary-bright"
        />
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          rows={3}
          maxLength={500}
          placeholder="A line or two underneath (optional)"
          className="w-full rounded-xl border border-muted/20 bg-background px-4 py-3 text-sm text-foreground placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-primary-bright"
        />

        {/* Optional Spanish. Filled in, a Spanish-language fan sees these instead;
            left blank, everyone sees the English above. */}
        <div className="flex flex-col gap-3 rounded-xl border border-dashed border-muted/20 p-3">
          <span className="text-xs font-heading uppercase tracking-wide text-muted">
            Spanish (optional)
          </span>
          <input
            value={headlineEs}
            onChange={(e) => setHeadlineEs(e.target.value)}
            maxLength={120}
            placeholder="Titular — la línea grande"
            className="w-full rounded-xl border border-muted/20 bg-background px-4 py-3 text-foreground placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-primary-bright"
          />
          <textarea
            value={bodyEs}
            onChange={(e) => setBodyEs(e.target.value)}
            rows={3}
            maxLength={500}
            placeholder="Una línea o dos debajo (opcional)"
            className="w-full rounded-xl border border-muted/20 bg-background px-4 py-3 text-sm text-foreground placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-primary-bright"
          />
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs text-muted">Accent</span>
          {ACCENTS.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => setAccent(option.value)}
              aria-label={option.label}
              className={`h-7 w-7 rounded-full ring-2 ring-offset-2 ring-offset-surface ${
                accent === option.value ? "ring-foreground" : "ring-transparent"
              }`}
              style={{ backgroundColor: option.value }}
            />
          ))}
        </div>

        <AudienceSelect value={audience} onChange={setAudience} />

        {error && <p className="text-sm text-danger">{error}</p>}

        <button
          type="submit"
          disabled={isPending || !headline.trim()}
          className="w-fit rounded-lg bg-primary px-4 py-2 text-sm font-heading text-foreground hover:bg-primary-dark disabled:opacity-50"
        >
          {isPending ? "Posting..." : "Post to feed"}
        </button>
      </div>

      {/* Live preview of the exact template the feed renders, at feed
          proportions. What you see here is what a fan scrolls past. */}
      <div className="shrink-0">
        <p className="mb-2 text-xs text-muted">Preview</p>
        <div
          className="flex h-[380px] w-[214px] flex-col justify-center overflow-hidden rounded-2xl bg-background px-5"
          style={{
            backgroundImage: `radial-gradient(120% 80% at 15% 12%, ${accent}55, transparent 60%), radial-gradient(120% 80% at 90% 95%, #0d5c6d55, transparent 55%)`,
          }}
        >
          <span
            className="mb-3 w-fit rounded-full px-2 py-0.5 text-[10px] font-heading uppercase tracking-wide text-foreground"
            style={{ backgroundColor: accent }}
          >
            From MadGigz
          </span>
          <p className="font-display text-lg leading-tight text-foreground">
            {headline || "Your headline"}
          </p>
          {body && <p className="mt-2 text-xs text-muted">{body}</p>}
        </div>
      </div>
    </form>
  );
}

function UploadComposer() {
  const formRef = useRef<HTMLFormElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [isVideo, setIsVideo] = useState(false);
  // Controlled only so the live preview can follow them; the submit still reads
  // the form.
  const [headline, setHeadline] = useState("");
  const [caption, setCaption] = useState("");
  const [audience, setAudience] = useState<AnnouncementAudience>("all");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const file = data.get("media");
    const caption = String(data.get("caption") ?? "");
    setError(null);
    if (!(file instanceof File) || file.size === 0) return setError("Choose an image or video");
    const headline = String(data.get("headline") ?? "");
    if (!headline.trim() && !caption.trim()) return setError("Write a headline or a caption");
    // The same ceiling the artist content upload uses.
    if (file.size > 50 * 1024 * 1024) return setError("That file is over 50MB");
    const mediaType = file.type.startsWith("video/") ? "video" : file.type.startsWith("image/") ? "image" : null;
    if (!mediaType) return setError("Only images and video, please");

    startTransition(async () => {
      // Uploaded from the browser, never through the server action: an action's
      // body is capped at 1MB, which every phone photo exceeds.
      // Supabase rather than Cloudflare Stream even for video: AnnouncementCard
      // plays a direct file URL and has no Stream/HLS player.
      let mediaUrl: string;
      try {
        mediaUrl = await uploadEventMedia(createClient(), file, "announcements");
      } catch (err) {
        console.error("announcement upload failed:", err);
        setError("Couldn't upload that file. Please try again.");
        return;
      }
      const result = await createAnnouncement({
        headline,
        headlineEs: String(data.get("headline_es") ?? ""),
        caption,
        captionEs: String(data.get("caption_es") ?? ""),
        audience: String(data.get("audience") ?? ""),
        mediaType,
        mediaUrl,
      });
      if (result.error) {
        setError(result.error);
        return;
      }
      formRef.current?.reset();
      setPreview(null);
      setHeadline("");
      setCaption("");
      setAudience("all");
    });
  }

  return (
    <form ref={formRef} onSubmit={handleSubmit} className="flex flex-col gap-5 rounded-2xl bg-surface p-5 md:flex-row">
      <div className="flex min-w-0 flex-1 gap-5">
      <label className="flex h-40 w-24 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-xl border border-dashed border-muted/30 bg-background text-center text-xs text-muted">
        {preview ? (
          isVideo ? (
            <video src={preview} className="h-full w-full object-cover" muted />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element -- local blob preview
            <img src={preview} alt="" className="h-full w-full object-cover" />
          )
        ) : (
          <span className="px-2">Tap to choose image or video</span>
        )}
        <input
          type="file"
          name="media"
          accept="image/*,video/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            setIsVideo(file.type.startsWith("video/"));
            setPreview(URL.createObjectURL(file));
          }}
        />
      </label>

      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <input
          name="headline"
          value={headline}
          onChange={(e) => setHeadline(e.target.value)}
          maxLength={120}
          placeholder="Headline — the big line (optional)"
          className="w-full rounded-xl border border-muted/20 bg-background px-4 py-3 text-foreground placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-primary-bright"
        />
        <textarea
          name="caption"
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          rows={3}
          maxLength={500}
          placeholder="A line or two underneath"
          className="w-full rounded-xl border border-muted/20 bg-background px-4 py-3 text-sm text-foreground placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-primary-bright"
        />
        {/* Optional Spanish — shown to Spanish readers when set. */}
        <input
          name="headline_es"
          maxLength={120}
          placeholder="Titular (opcional)"
          className="w-full rounded-xl border border-dashed border-muted/20 bg-background px-4 py-3 text-foreground placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-primary-bright"
        />
        <textarea
          name="caption_es"
          rows={3}
          maxLength={500}
          placeholder="Texto en español (opcional)"
          className="w-full rounded-xl border border-dashed border-muted/20 bg-background px-4 py-3 text-sm text-foreground placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-primary-bright"
        />
        <AudienceSelect value={audience} onChange={setAudience} />
        {/* Uncontrolled form → carry the audience in a hidden field. */}
        <input type="hidden" name="audience" value={audience} />
        <p className="text-xs text-muted">
          Your image or video becomes the card’s background, with the headline and text laid over it like a normal card.
        </p>
        {error && <p className="text-sm text-danger">{error}</p>}
        <button
          type="submit"
          disabled={isPending}
          className="w-fit rounded-lg bg-primary px-4 py-2 text-sm font-heading text-foreground hover:bg-primary-dark disabled:opacity-50"
        >
          {isPending ? "Posting..." : "Post to feed"}
        </button>
        </div>
      </div>

      {/* Live preview, at feed proportions: the media replaces the template's
          background under the same scrim AnnouncementCard draws. */}
      <div className="shrink-0">
        <p className="mb-2 text-xs text-muted">Preview</p>
        <div className="relative flex h-[380px] w-[214px] flex-col justify-center overflow-hidden rounded-2xl bg-background px-5">
          {preview &&
            (isVideo ? (
              <video src={preview} className="absolute inset-0 h-full w-full object-cover" muted autoPlay loop playsInline />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element -- local blob preview
              <img src={preview} alt="" className="absolute inset-0 h-full w-full object-cover" />
            ))}
          <div className="pointer-events-none absolute inset-0 bg-black/45 bg-gradient-to-b from-black/40 via-transparent to-black/50" />
          <div className="relative">
            <span className="mb-3 block w-fit rounded-full bg-primary px-2 py-0.5 text-[10px] font-heading uppercase tracking-wide text-foreground">
              From MadGigz
            </span>
            {(headline || !caption) && (
              <p className="font-display text-lg leading-tight text-foreground">{headline || "Your headline"}</p>
            )}
            {caption && <p className="mt-2 text-xs text-foreground/90">{caption}</p>}
          </div>
        </div>
      </div>
    </form>
  );
}

function Row({ item }: { item: AdminAnnouncement }) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // Text/template announcements carry a headline; uploads (image/video) are
  // caption-only. Key off the headline's presence, not media_type — older posts
  // predate the media_type:"text" convention and would otherwise hide the
  // Spanish headline field.
  const isText = item.mediaType === "text" || Boolean(item.headline);

  // Local copies so the row reflects a save without a full page reload. Editing
  // toggles the inline Spanish fields.
  const [headlineEs, setHeadlineEs] = useState(item.headlineEs ?? "");
  const [captionEs, setCaptionEs] = useState(item.captionEs ?? "");
  const [editing, setEditing] = useState(false);
  const [draftHeadline, setDraftHeadline] = useState(headlineEs);
  const [draftCaption, setDraftCaption] = useState(captionEs);

  const hasEs = Boolean(headlineEs || captionEs);

  function openEditor() {
    setDraftHeadline(headlineEs);
    setDraftCaption(captionEs);
    setError(null);
    setEditing(true);
  }

  function saveEs() {
    setError(null);
    startTransition(async () => {
      const result = await updateAnnouncementLocale({
        id: item.id,
        headlineEs: isText ? draftHeadline : "",
        captionEs: draftCaption,
      });
      if (result.error) {
        setError(result.error);
        return;
      }
      setHeadlineEs(isText ? draftHeadline.trim() : "");
      setCaptionEs(draftCaption.trim());
      setEditing(false);
    });
  }

  return (
    <div className="flex items-start gap-4 rounded-2xl bg-surface p-4">
      {item.mediaType === "text" ? (
        <div
          className="flex h-24 w-16 shrink-0 items-center justify-center rounded-lg px-1 text-center"
          style={{
            backgroundImage: `radial-gradient(120% 80% at 15% 12%, ${announcementAccent(item.accentColor).glow}66, transparent 60%)`,
            backgroundColor: "#0a0807",
          }}
        >
          <span className="font-display text-[9px] leading-tight text-foreground">
            {(item.headline ?? "").slice(0, 30)}
          </span>
        </div>
      ) : item.mediaType === "video" ? (
        <video src={item.mediaUrl ?? ""} className="h-24 w-16 shrink-0 rounded-lg object-cover" muted />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- arbitrary Storage URL in an internal panel
        <img src={item.mediaUrl ?? ""} alt="" className="h-24 w-16 shrink-0 rounded-lg object-cover" />
      )}
      <div className="min-w-0 flex-1">
        {item.headline && <p className="text-sm font-heading text-foreground">{item.headline}</p>}
        <p className="text-sm text-muted">{item.caption}</p>

        {/* Only surfaced when it's actually targeted — an untargeted "Everyone"
            announcement needs no badge. */}
        {(item.audience === "fans" || item.audience === "organisers") && (
          <span className="mt-1 inline-block rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-heading text-primary-bright">
            {audienceLabel(item.audience)}
          </span>
        )}

        {!editing && hasEs && (
          <p className="mt-1 text-xs text-accent">
            ES: {headlineEs}
            {headlineEs && captionEs ? " — " : ""}
            {captionEs}
          </p>
        )}

        {editing ? (
          <div className="mt-2 flex flex-col gap-2 rounded-xl border border-dashed border-muted/20 p-3">
            <span className="text-xs font-heading uppercase tracking-wide text-muted">Spanish</span>
            {isText && (
              <input
                value={draftHeadline}
                onChange={(e) => setDraftHeadline(e.target.value)}
                maxLength={120}
                placeholder="Titular en español"
                className="w-full rounded-lg border border-muted/20 bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-primary-bright"
              />
            )}
            <textarea
              value={draftCaption}
              onChange={(e) => setDraftCaption(e.target.value)}
              rows={2}
              maxLength={500}
              placeholder={isText ? "Texto en español (opcional)" : "Texto en español"}
              className="w-full rounded-lg border border-muted/20 bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-primary-bright"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={saveEs}
                disabled={isPending}
                className="rounded-lg bg-primary px-3 py-1.5 text-xs font-heading text-foreground hover:bg-primary-dark disabled:opacity-50"
              >
                {isPending ? "Saving..." : "Save Spanish"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditing(false);
                  setError(null);
                }}
                disabled={isPending}
                className="rounded-lg px-3 py-1.5 text-xs font-heading text-muted hover:bg-muted/20 disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={openEditor}
            className="mt-1 text-xs font-heading text-accent hover:underline"
          >
            {hasEs ? "Edit Spanish" : "+ Add Spanish"}
          </button>
        )}

        <p className="mt-1 text-xs text-muted">
          {new Date(item.createdAt).toLocaleString("en-GB", {
            day: "numeric",
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
          })}
        </p>
        {error && <p className="mt-1 text-xs text-danger">{error}</p>}
      </div>
      <button
        onClick={() =>
          startTransition(async () => {
            const result = await deleteAnnouncement(item.id);
            if (result.error) setError(result.error);
          })
        }
        disabled={isPending}
        className="shrink-0 rounded-lg bg-surface-raised px-3 py-1.5 text-xs font-heading text-muted hover:bg-muted/20 disabled:opacity-50"
      >
        {isPending ? "..." : "Remove"}
      </button>
    </div>
  );
}
