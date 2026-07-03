/**
 * Session activity recorder. When recording is on, meaningful API calls are
 * logged (see describeActivity in index.js). Stopping returns a summary.
 */
let state = { recording: false, startedAt: null, events: [] };

module.exports = {
  isRecording: () => state.recording,
  start() {
    state = { recording: true, startedAt: new Date().toISOString(), events: [] };
    return this.status();
  },
  stop() {
    state.recording = false;
    return {
      startedAt: state.startedAt,
      endedAt: new Date().toISOString(),
      total: state.events.length,
      writes: state.events.filter((e) => e.write).length,
      events: state.events,
    };
  },
  status() {
    return { recording: state.recording, startedAt: state.startedAt, count: state.events.length };
  },
  record(entry) {
    if (state.recording) state.events.push({ at: new Date().toISOString(), ...entry });
  },
};
