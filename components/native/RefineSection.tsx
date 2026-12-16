"use client";

import { useEffect, useRef, useState } from "react";
import { clock, featured, full, type Range, type Sources, type Stem } from "../../lib/practice";
import { MAX_SECTION, MIN_SECTION, makePatch, pair, sectionFor, type Patch, type Section } from "../../lib/refine";
import { ModelUnavailable, splitFrames, type SplitProgress } from "../../lib/split-song";
import { usePlayer } from "./usePlayer";
import { EditRange } from "./EditRange";
import { Timeline } from "./Timeline";
import { Icon } from "./Icons";
import { splitStatus } from "./SplitStatus";

export function RefineSection({ buffers, primary, initial, last, apply, close }: {
  buffers: Sources;
  primary: Stem;
  initial: Range;
  last?: Section;
  apply: (patch: Patch) => void;
  close: () => void;
}) {
  const { original } = buffers;
  const [range, setRange] = useState(initial);
  const [progress, setProgress] = useState<SplitProgress | null>(null);
  const [preview, setPreview] = useState<Patch | null>(null);
  const [stem, setStem] = useState(primary);
  const [after, setAfter] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const task = useRef<AbortController | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const player = usePlayer(preview && after ? featured.vocals : full);
  const seconds = range.end - range.start;
  let section: Section | undefined;
  try { section = sectionFor(original, range); } catch { /* Display the bounds next to the controls. */ }
  const repeat = section && last?.start === section.start && last?.end === section.end;
  useEffect(() => {
    title.current?.focus();
    return () => task.current?.abort();
  }, []);

  function cancel() {
    task.current?.abort();
    task.current = null;
    setProgress(null);
    setNotice("Cancelled. Both tracks are unchanged.");
  }
  function leave() {
    cancel();
    player.pause();
    close();
  }
  async function run() {
    if (task.current || !section || repeat) return;
    player.pause();
    const controller = task.current = new AbortController();
    const { signal } = controller;
    setNotice("");
    setError("");
    setProgress({ stage: "loading", progress: null });
    try {
      const waves = await splitFrames(original, section.first, section.last, "high", signal,
        update => { if (task.current === controller) setProgress(update); }, !!error);
      if (signal.aborted || task.current !== controller) return;
      setPreview(makePatch(buffers, section, waves));
      player.jump(0);
      setAfter(true);
    } catch (e) {
      if (!signal.aborted) setError(e instanceof ModelUnavailable
        ? "The model could not load. Your tracks are unchanged. Retry when the model is available."
        : "Could not finish this section. Your tracks are unchanged. Try a shorter selection or retry.");
    } finally {
      if (task.current === controller) {
        task.current = null;
        setProgress(null);
      }
    }
  }
  function audition(key: Stem, from: number) {
    if (preview) {
      const source = { original: preview.before[key], vocals: preview.after[key] };
      void player.play(source, { range: { start: 0, end: source.original.duration }, loop: true }, from);
    } else {
      void player.play({ original }, { range, loop: true }, from);
    }
  }
  function seek(value: number) {
    player.jump(value);
    if (player.playing) audition(stem, value);
  }
  const position = preview ? range.start + player.position : player.position;
  const playLabel = (player.playing ? "Pause" : "Play") + (preview ? " comparison" : " selection");
  return (
    <section className="mix-main edit-main refinement" aria-label="Refine section"
      onKeyDown={e => { if (e.key === "Escape" && progress) cancel(); }}>
      <div className="edit-title">
        <div>
          <p className="overline"><Icon name="wave" size={18}/>High quality · local</p>
          <h2 ref={title} tabIndex={-1}>{preview ? "Compare the section" : "Refine a section"}</h2>
        </div>
        <button type="button" className="flat" onClick={leave}>
          <Icon name="back" size={17}/>{preview ? "Discard" : "Back to mixer"}
        </button>
      </div>
      <div className="mix-transport">
        {!progress && <button type="button" className="round-play" aria-label={playLabel}
          onClick={() => player.playing ? player.pause() : audition(stem, player.position)}>
          <Icon name={player.playing ? "pause" : "play"}/>
        </button>}
        <output aria-live="off">{clock(position, true)} <span>/ {clock(original.duration, true)}</span></output>
        <strong>{seconds.toFixed(2)} s selected</strong>
      </div>
      {preview ? <>
        <Timeline buffer={after ? preview.after[stem] : preview.before[stem]} position={player.position}
          range={null} seek={seek} locked={false}/>
        <div className="actions compare-stems">
          <div className="controls" role="group" aria-label="Track to compare">
            {pair.map(key => <button type="button" className="flat" key={key} aria-pressed={key === stem}
              onClick={() => { setStem(key); if (player.playing) audition(key, player.position); }}>
              {key === "vocals" ? "Vocals" : "Instrumental"}
            </button>)}
          </div>
          <div className="controls" role="group" aria-label="Separation comparison">
            <button className="flat" type="button" aria-pressed={!after} onClick={() => setAfter(false)}>Before</button>
            <button className="flat" type="button" aria-pressed={after} onClick={() => setAfter(true)}>After</button>
          </div>
        </div>
        <div className="mix-options">
          <button type="button" className="cta" data-operation="apply-refinement" onClick={() => {
            player.pause();
            try { apply(preview); }
            catch { setError("Could not update both tracks. The original result is still available."); }
          }}><Icon name="check" size={18}/>Apply to both tracks</button>
          <small>Compare {clock(range.start, true)} – {clock(range.end, true)} on each track. Applying updates both full WAVs. You can undo the last change.</small>
        </div>
      </> : progress ? <>
        <Timeline buffer={original} range={range} position={position} seek={seek} locked/>
        <div className="preparing">
          <p role="status">{splitStatus("high", progress)}</p>
          {progress.retrying && <small>Retrying in high quality with less memory.</small>}
          <progress max={1} value={progress.progress ?? undefined} aria-label="Section progress"/>
          {progress.progress != null && <small>{Math.floor(progress.progress * 100)}%</small>}
          <button type="button" className="flat" onClick={cancel} aria-keyshortcuts="Escape">Cancel</button>
        </div>
      </> : <>
        <EditRange audio={original} range={range} position={player.position} seek={seek}
          change={next => {
            player.pause();
            setRange(next);
            setError(""); setNotice("");
            if (player.position < next.start || player.position >= next.end) player.jump(next.start);
          }}/>
        <div className="mix-options">
          <button type="button" className="cta" disabled={!section || repeat} data-operation="refine" onClick={run}>
            <Icon name="wave" size={18}/>{error ? "Retry section" : "Refine selection"}
          </button>
          <small>{repeat ? "This selection was just refined. Move a marker or undo the change in the mixer."
            : !section ? `Select ${MIN_SECTION} to ${MAX_SECTION} seconds, shorter than the recording.`
            : "Two local passes use the original mix and up to 2 s on each side. Only the selection changes after you apply it."}</small>
        </div>
      </>}
      {notice && <p role="status" className="mix-notice">{notice}</p>}
      {(error || player.error) && <p role="alert" className="feedback">{error || player.error}</p>}
    </section>
  );
}
