"use client";

import { useEffect, useRef, useState } from "react";
import { cardFrame, takeCardPhoto } from "@/lib/card-photo";
import type { CardPhoto } from "@/lib/card-photo";

function cameraProblem(error: unknown): string {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError") return "Camera access is blocked. Allow it in the browser’s site settings, or upload a photo instead.";
  if (name === "NotFoundError") return "No camera was found. Upload a photo instead.";
  if (name === "NotReadableError") return "Another app may be using the camera. Close it and try again, or upload a photo instead.";
  return "The camera could not be started. Upload a photo instead.";
}

/** Photographs an ID card held inside a card-shaped frame. The camera is on only while this is mounted. */
export function CameraDialog({ onClose, onPhoto }: { onClose: () => void; onPhoto: (file: File) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [problem, setProblem] = useState("");
  const [taking, setTaking] = useState(false);
  const [photo, setPhoto] = useState<(CardPhoto & { url: string }) | null>(null);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  useEffect(() => {
    let closed = false;
    let stream: MediaStream | null = null;
    const stop = () => stream?.getTracks().forEach((track) => track.stop());
    async function start() {
      // Browsers hide the camera from pages that are not served over HTTPS or from localhost.
      if (!navigator.mediaDevices?.getUserMedia) {
        setProblem("The camera only works on a secure (HTTPS) page. Upload a photo instead.");
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: "environment" }, width: { ideal: 3840 }, height: { ideal: 2160 } },
        });
        if (closed) return stop();
        video.current!.srcObject = stream;
        await video.current!.play();
      } catch (error) {
        if (!closed) setProblem(cameraProblem(error));
      }
    }
    void start();
    return () => {
      closed = true;
      stop();
    };
  }, []);

  useEffect(() => {
    if (photo) return () => URL.revokeObjectURL(photo.url);
  }, [photo]);

  async function takePhoto() {
    setTaking(true);
    try {
      const taken = await takeCardPhoto(video.current!);
      setPhoto({ ...taken, url: URL.createObjectURL(taken.file) });
    } catch {
      setProblem("The photo could not be taken. Upload a photo instead.");
    } finally {
      setTaking(false);
    }
  }

  const frame = size && cardFrame(size.width, size.height);
  const primary = "h-11 rounded-full bg-teal-800 px-5 text-sm font-bold text-white transition hover:bg-teal-900 disabled:cursor-not-allowed disabled:opacity-60";
  const secondary = "h-11 rounded-full border border-slate-300 px-5 text-sm font-bold text-slate-700 transition hover:bg-slate-100";

  return (
    <dialog
      ref={dialog}
      aria-labelledby="camera-title"
      onClose={() => {
        // React runs effects twice in development, which closes and reopens the dialog.
        if (!dialog.current?.open) onClose();
      }}
      className="m-auto w-[calc(100%-1rem)] max-w-3xl rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-[0_18px_50px_rgba(24,33,31,0.18)] backdrop:bg-slate-900/60 sm:p-6"
    >
      <h2 id="camera-title" className="text-lg font-black text-slate-900">Scan IC with camera</h2>
      {problem ? (
        <p role="alert" className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{problem}</p>
      ) : (
        <>
          <p className="mt-1 text-sm text-slate-600">
            {photo ? "Check that the small print is easy to read." : "Fill the frame with the front of the MyKad (IC), hold it still and avoid glare."}
          </p>
          <div className="relative mx-auto mt-3 w-fit overflow-hidden rounded-xl bg-slate-900">
            <video
              ref={video}
              muted
              playsInline
              aria-label="Camera view"
              onLoadedMetadata={(event) => setSize({ width: event.currentTarget.videoWidth, height: event.currentTarget.videoHeight })}
              onResize={(event) => setSize({ width: event.currentTarget.videoWidth, height: event.currentTarget.videoHeight })}
              className={`block max-h-[60vh] max-w-full ${photo ? "invisible absolute" : ""}`}
            />
            {frame && !photo ? (
              <div
                aria-hidden="true"
                data-testid="card-frame"
                className="absolute rounded-xl border-4 border-white/90 shadow-[0_0_0_9999px_rgba(15,23,42,0.5)]"
                style={{
                  left: `${(frame.left / size.width) * 100}%`,
                  top: `${(frame.top / size.height) * 100}%`,
                  width: `${(frame.width / size.width) * 100}%`,
                  height: `${(frame.height / size.height) * 100}%`,
                }}
              />
            ) : null}
            {photo ? <img src={photo.url} alt="The photo you took" className="block max-h-[60vh] max-w-full" /> : null}
          </div>
          <p role="status" className={photo?.blurry ? "mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800" : "sr-only"}>
            {photo?.blurry ? "This photo looks blurry, so details may be read wrongly. Wait for the camera to focus and retake it." : ""}
          </p>
        </>
      )}
      <div className="mt-4 flex flex-wrap justify-end gap-3">
        <button type="button" onClick={onClose} className={secondary}>Cancel</button>
        {problem ? null : photo ? (
          <>
            <button type="button" onClick={() => setPhoto(null)} className={photo.blurry ? primary : secondary}>Retake</button>
            <button type="button" onClick={() => onPhoto(photo.file)} className={photo.blurry ? secondary : primary}>
              {photo.blurry ? "Use anyway" : "Use photo"}
            </button>
          </>
        ) : (
          <button type="button" onClick={() => void takePhoto()} disabled={!size || taking} className={primary}>
            {taking ? "Hold still…" : "Take photo"}
          </button>
        )}
      </div>
    </dialog>
  );
}
