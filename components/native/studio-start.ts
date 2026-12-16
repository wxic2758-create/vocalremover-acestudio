// The exported page can be interactive long before the React bundle arrives.
// Only remember the last request. File selection and audio activation both
// need to happen inside the original user gesture, especially on Safari.
export type StudioStart = {
  button?: HTMLButtonElement;
  context?: AudioContext;
  detach: () => void;
};

export const studioStart = String.raw`(() => {
  const state = window.trackVocalStart = { detach };
  const status = text => {
    const el = document.getElementById("studio-start-status");
    if (el) el.textContent = text || " ";
  };
  function click(event) {
    const button = event.target.closest?.("#tool button[data-start]");
    if (!button) return;
    event.stopPropagation();
    const kind = button.dataset.start;
    const cancel = state.button === button;
    state.button = null;
    status("");
    if (kind === "file" || kind === "mixer" || cancel) {
      state.context?.close().catch(() => {});
      state.context = null;
    }
    if (cancel) return;
    const input = document.getElementById("song-input");
    if (kind === "file") {
      input.click();
      return;
    }
    input.value = "";
    state.button = button;
    if (kind === "play") {
      try {
        state.context ||= new AudioContext();
        state.context.resume().catch(() => {});
      } catch {}
    }
    status("Opening demo…");
  }
  function change(event) {
    if (event.target.id === "song-input" && event.target.files.length) {
      event.stopPropagation();
      status("Opening audio…");
    }
  }
  function detach() {
    document.removeEventListener("click", click, true);
    document.removeEventListener("change", change, true);
    status("");
  }
  document.addEventListener("click", click, true);
  document.addEventListener("change", change, true);
})();`;
