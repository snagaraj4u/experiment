// Speech service. Default is the browser's own voice (nothing to install).
// For better quality you can run two local servers, both with OpenAI-compatible endpoints:
//   Whisper = ears  (e.g. faster-whisper-server / speaches)   → POST /v1/audio/transcriptions
//   Kokoro  = voice (e.g. Kokoro-FastAPI)                      → POST /v1/audio/speech
export class Speech {
  constructor(cfg, { fetchImpl = fetch } = {}) { this.cfg = cfg; this.fetch = fetchImpl; }

  get mode() { return this.cfg.speech.mode; }

  async status() {
    if (this.mode !== 'local') return { mode: this.mode, ears: 'browser', voice: 'browser' };
    const ping = async (url) => {
      try { await this.fetch(new URL('/', url), { signal: AbortSignal.timeout(1500) }); return 'up'; }
      catch { return 'down'; }
    };
    const [ears, voice] = await Promise.all([ping(this.cfg.speech.whisperUrl), ping(this.cfg.speech.kokoroUrl)]);
    return { mode: 'local', ears, voice };
  }

  async transcribe(audio, mime = 'audio/webm') {
    const form = new FormData();
    const ext = mime.includes('wav') ? 'wav' : mime.includes('mp4') || mime.includes('m4a') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
    form.append('file', new Blob([audio], { type: mime }), `speech.${ext}`);
    form.append('model', 'whisper-1');
    const res = await this.fetch(this.cfg.speech.whisperUrl, { method: 'POST', body: form, signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw new Error(`Whisper server answered ${res.status}`);
    const j = await res.json();
    return String(j.text || '').trim();
  }

  async speak(text) {
    const res = await this.fetch(this.cfg.speech.kokoroUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'kokoro', input: text.slice(0, 4000), voice: this.cfg.speech.kokoroVoice, response_format: 'mp3' }),
      signal: AbortSignal.timeout(60000),
    });
    if (!res.ok) throw new Error(`Kokoro server answered ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }
}
