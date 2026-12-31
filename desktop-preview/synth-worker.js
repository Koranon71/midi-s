import { WorkerSynthesizerCore } from "https://esm.sh/spessasynth_lib@4.4.13?bundle";
let core;
self.onmessage=event=>{
  if(event.ports && event.ports[0]) {
    core=new WorkerSynthesizerCore(
      event.data,
      event.ports[0],
      self.postMessage.bind(self)
    );
    return;
  }
  if(core) void core.handleMessage(event.data);
};
