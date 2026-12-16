// The prelaunch preview included full-song HQ. Selling HQ minutes must
// not also switch on the free daily cap. Standard and section edits stay free.
export function planRequired(policy:{checkout:boolean; enforce:boolean; offline?:boolean}) {
  return policy.checkout || policy.enforce || policy.offline === true;
}
