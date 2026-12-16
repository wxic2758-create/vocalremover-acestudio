import type { Quality, SplitProgress } from "../../lib/split-song";

export function splitStatus(quality: Quality, state: SplitProgress) {
  if (state.stage === "loading") return "Loading the separation model";
  if (state.stage === "initializing") return "Preparing local separation";
  if (state.refining) return "High quality · matching both tracks to your mix";
  const mode = quality === "high" ? "High quality · pass " + state.pass + " of 2" : "Standard";
  const lanes = state.lanes === 1 ? " · one worker to save memory" : "";
  return mode + (state.compact ? " · processing in sections" : lanes) + ". Keep the tab open.";
}
