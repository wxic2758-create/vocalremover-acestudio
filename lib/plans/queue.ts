import {catalog} from "./catalog.mjs";

export type QueueState="waiting"|"running"|"ready"|"failed"|"cancelled";

// No concurrent workers. An individual cancellation aborts just this song.
// A stopped queue leaves all unstarted songs untouched for Continue.
export class Queue {
  current?:{index:number;controller:AbortController};
  private skip = new Set<number>();
  private stopped=false;
  cancel(index:number) {
    this.skip.add(index);
    if(this.current?.index===index)this.current.controller.abort();
  }
  stop() {
    this.stopped=true;
    this.current?.controller.abort();
  }
  async run(indices:number[], work:(index:number,signal:AbortSignal)=>Promise<void>,
    change:(index:number,state:QueueState,error?:unknown)=>void) {
    if(this.current || indices.length>catalog.batch || new Set(indices).size!==indices.length)
      throw Error("Invalid queue");
    for(const index of indices) {
      if(this.stopped)break;
      if(this.skip.has(index))continue;
      const controller=new AbortController();
      this.current={index,controller};
      change(index,"running");
      try {
        await work(index,controller.signal);
        change(index,"ready");
      } catch(error) {
        change(index,controller.signal.aborted?"cancelled":"failed",error);
      } finally {
        this.current=undefined;
      }
    }
  }
}
