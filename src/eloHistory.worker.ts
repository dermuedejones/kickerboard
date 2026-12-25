import { eloHistory, type Timeline } from './eloHistory.ts'

// Isolate historical simulations from scoring, touch handling and the UI.
self.onmessage = ({data}:MessageEvent<Timeline>)=>self.postMessage(eloHistory(data))
