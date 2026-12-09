"use client";

import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n/LocaleProvider";
import {
  CLIP_VIDEO_BITS_PER_SECOND,
  MAX_CLIP_SECONDS,
  baseMimeType,
  clipFileName,
  formatClipTime,
  pickRecorderMimeType,
} from "@/lib/recorder";

type Facing = "environment" | "user";

interface InAppCameraProps {
  /** A finished clip, and how long it ran (the file itself may not say). */
  onClip: (file: File, seconds: number) => void;
  /** The camera can't be used here (refused, missing, or it failed) - the
   *  caller falls back to the phone's own camera. */
  onUnavailable: () => void;
  onUpload: () => void;
  onClose: () => void;
}

function stopTracks(stream: MediaStream | null) {
  stream?.getTracks().forEach((track) => track.stop());
}

/**
 * The Create step's live camera (#243): viewfinder, record/stop, flip - filming
 * inside the app instead of handing off to the phone's camera screen.
 *
 * Mounted only while the Create step is showing, so leaving the step (or the
 * flow) unmounts it and the camera light goes off; nothing here has to be reset
 * by hand. In the native shells Capacitor answers the WebView's own permission
 * question, so the only prompt a person sees is the OS one, once.
 */
export default function InAppCamera({ onClip, onUnavailable, onUpload, onClose }: InAppCameraProps) {
  const { t } = useT();
  const [facing, setFacing] = useState<Facing>("environment");
  // Bumped to reopen the camera after the OS took it away (a call, backgrounding).
  const [attempt, setAttempt] = useState(0);
  // Which (facing, attempt) the stream on screen belongs to. Comparing it with
  // the wanted one gives "is it live yet?" without resetting state in an effect.
  const [liveKey, setLiveKey] = useState<string | null>(null);
  const [mirrored, setMirrored] = useState(false);
  const [canFlip, setCanFlip] = useState(false);
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const discardRef = useRef(false);

  // The latest callbacks, without making the camera effect depend on them (the
  // parent passes fresh functions every render; reopening the camera each time
  // would flicker the viewfinder).
  const onClipRef = useRef(onClip);
  const onUnavailableRef = useRef(onUnavailable);
  useEffect(() => {
    onClipRef.current = onClip;
    onUnavailableRef.current = onUnavailable;
  });

  const wantedKey = `${facing}:${attempt}`;
  const live = liveKey === wantedKey;

  useEffect(() => {
    let cancelled = false;
    let stream: MediaStream | null = null;
    const key = `${facing}:${attempt}`;

    navigator.mediaDevices
      .getUserMedia({
        video: {
          facingMode: { ideal: facing },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: 30 },
        },
        audio: true,
      })
      .then((granted) => {
        if (cancelled) {
          stopTracks(granted);
          return;
        }
        stream = granted;
        streamRef.current = granted;
        const video = videoRef.current;
        if (video) {
          video.srcObject = granted;
          void video.play().catch(() => {});
        }
        const track = granted.getVideoTracks()[0];
        // Selfie view reads naturally mirrored. A laptop webcam reports no
        // facing mode at all, so only mirror when the camera says it faces us.
        setMirrored(track?.getSettings().facingMode === "user");
        // The OS ends the track when it takes the camera away; ask again.
        if (track) track.onended = () => setAttempt((n) => n + 1);
        setLiveKey(key);
        void navigator.mediaDevices
          .enumerateDevices()
          .then((devices) => {
            if (!cancelled) setCanFlip(devices.filter((d) => d.kind === "videoinput").length > 1);
          })
          .catch(() => {});
      })
      .catch(() => {
        if (!cancelled) onUnavailableRef.current();
      });

    return () => {
      cancelled = true;
      // Leaving mid-recording throws the take away rather than posting it.
      discardRef.current = true;
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // already stopping
        }
      }
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = null;
      if (stream) {
        const track = stream.getVideoTracks()[0];
        if (track) track.onended = null;
        stopTracks(stream);
      }
      if (streamRef.current === stream) streamRef.current = null;
    };
  }, [facing, attempt]);

  function stopRecording() {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
  }

  function startRecording() {
    const stream = streamRef.current;
    if (!stream || recorderRef.current) return;

    const mimeType = pickRecorderMimeType((type) => MediaRecorder.isTypeSupported(type));
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        videoBitsPerSecond: CLIP_VIDEO_BITS_PER_SECOND,
      });
    } catch {
      onUnavailableRef.current();
      return;
    }

    const chunks: Blob[] = [];
    const startedAt = performance.now();
    discardRef.current = false;

    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    };
    recorder.onerror = () => {
      discardRef.current = true;
      onUnavailableRef.current();
    };
    recorder.onstop = () => {
      const seconds = (performance.now() - startedAt) / 1000;
      recorderRef.current = null;
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = null;
      setRecording(false);
      setElapsed(0);
      if (discardRef.current) return;
      const type = baseMimeType(recorder.mimeType || mimeType);
      const blob = new Blob(chunks, { type });
      if (blob.size === 0) return;
      onClipRef.current(new File([blob], clipFileName(type), { type }), seconds);
    };

    recorderRef.current = recorder;
    // No timeslice: one blob at the end is the form every browser gets right.
    recorder.start();
    setElapsed(0);
    setRecording(true);
    timerRef.current = setInterval(() => {
      const seconds = (performance.now() - startedAt) / 1000;
      setElapsed(seconds);
      if (seconds >= MAX_CLIP_SECONDS) stopRecording();
    }, 250);
  }

  function flip() {
    if (recording) return;
    setFacing((current) => (current === "environment" ? "user" : "environment"));
  }

  return (
    <div className="relative flex-1 overflow-hidden bg-black">
      <video
        ref={videoRef}
        className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${
          live ? "opacity-100" : "opacity-0"
        } ${mirrored ? "-scale-x-100" : ""}`}
        playsInline
        muted
        autoPlay
      />

      <div className="absolute inset-x-0 top-0 z-30 flex items-center justify-between px-4 pb-3 pt-[calc(2.75rem+env(safe-area-inset-top))]">
        <button
          type="button"
          aria-label={t("common.close")}
          onClick={onClose}
          className="grid h-9 w-9 place-items-center rounded-full bg-black/40 text-lg text-foreground backdrop-blur active:scale-95"
        >
          ✕
        </button>
        {recording ? (
          <span
            role="timer"
            className="inline-flex items-center gap-2 rounded-full bg-danger px-3 py-1 text-sm font-semibold tabular-nums text-white"
          >
            <span className="h-2 w-2 animate-pulse rounded-full bg-white" />
            {formatClipTime(elapsed)}
          </span>
        ) : (
          <span className="text-sm font-semibold drop-shadow">{t("addContent.newPost")}</span>
        )}
        <span className="w-9" />
      </div>

      {!recording && (
        <div className="absolute inset-x-0 bottom-36 z-20 text-center">
          <p className="px-10 text-sm text-foreground/90 drop-shadow">
            {live ? t("addContent.recordHint") : t("addContent.cameraStarting")}
          </p>
        </div>
      )}

      <div className="absolute inset-x-0 bottom-0 z-20 flex items-center justify-between px-8 pb-[calc(2rem+env(safe-area-inset-bottom))]">
        {recording ? (
          <span className="w-16" />
        ) : (
          <button
            type="button"
            onClick={onUpload}
            className="flex w-16 flex-col items-center gap-1.5 text-[11px] text-foreground"
          >
            <span className="grid h-12 w-12 place-items-center rounded-2xl border border-white/15 bg-gradient-to-br from-primary-dark to-primary text-lg">
              ⬆
            </span>
            {t("addContent.uploadLibrary")}
          </button>
        )}

        <button
          type="button"
          aria-label={recording ? t("addContent.stopRecording") : t("addContent.record")}
          aria-pressed={recording}
          disabled={!live}
          onClick={recording ? stopRecording : startRecording}
          className="grid h-20 w-20 place-items-center rounded-full border-4 border-white/90 transition active:scale-95 disabled:opacity-40"
        >
          <span
            className={`transition-all duration-200 ${
              recording ? "h-7 w-7 rounded-md bg-danger" : "h-14 w-14 rounded-full bg-primary"
            }`}
          />
        </button>

        {canFlip && !recording ? (
          <button
            type="button"
            aria-label={t("addContent.flipCamera")}
            onClick={flip}
            className="grid h-12 w-16 place-items-center text-foreground active:scale-95"
          >
            <span className="grid h-12 w-12 place-items-center rounded-full bg-black/40 backdrop-blur">
              <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M20 7h-3.2l-1.3-2h-7L7.2 7H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1Z" />
                <path d="M9 13a3 3 0 0 1 5.1-2.1L15 12" />
                <path d="M15 13a3 3 0 0 1-5.1 2.1L9 14" />
              </svg>
            </span>
          </button>
        ) : (
          <span className="w-16" />
        )}
      </div>
    </div>
  );
}
