/** 스테레오 출력 레벨 미터 (피크 + 피크 홀드). 가는 두 줄, 넘치기 직전에는 붉은색 */
export class LevelMeter {
  private readonly ctx: CanvasRenderingContext2D;
  private analysers: [AnalyserNode, AnalyserNode] | null = null;
  private buf = new Float32Array(1024);
  private level = [0, 0];
  private hold = [0, 0];
  private holdAt = [0, 0];
  private dpr = 1;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    this.resize();
  }

  setAnalysers(a: [AnalyserNode, AnalyserNode] | null): void {
    this.analysers = a;
    if (a) this.buf = new Float32Array(a[0].fftSize);
  }

  resize(): void {
    const r = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(r.width * this.dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * this.dpr));
  }

  draw(now: number): void {
    const { ctx } = this;
    const w = this.canvas.width / this.dpr;
    const h = this.canvas.height / this.dpr;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const barH = 2;
    const gap = 4;
    const top = (h - barH * 2 - gap) / 2;
    for (let ch = 0; ch < 2; ch++) {
      let peak = 0;
      if (this.analysers) {
        this.analysers[ch].getFloatTimeDomainData(this.buf);
        for (let i = 0; i < this.buf.length; i++) peak = Math.max(peak, Math.abs(this.buf[i]));
      }
      const db = peak > 1e-5 ? 20 * Math.log10(peak) : -90;
      const norm = Math.min(1, Math.max(0, (db + 48) / 48));
      this.level[ch] = Math.max(norm, this.level[ch] * 0.9);
      if (norm >= this.hold[ch] || now - this.holdAt[ch] > 1.2) {
        if (norm >= this.hold[ch]) this.holdAt[ch] = now;
        this.hold[ch] = Math.max(norm, this.hold[ch] - 0.02);
      }
      const y = top + ch * (barH + gap);
      ctx.fillStyle = 'rgba(255,255,255,0.2)';
      ctx.fillRect(0, y, w, barH);
      const grad = ctx.createLinearGradient(0, 0, w, 0);
      grad.addColorStop(0, '#FFFFFF');
      grad.addColorStop(0.9, '#FFFFFF');
      grad.addColorStop(1, '#FF6A60');
      ctx.fillStyle = grad;
      ctx.fillRect(0, y, Math.max(0, w * this.level[ch]), barH);
      if (this.hold[ch] > 0.01) {
        ctx.fillStyle = this.hold[ch] > 0.97 ? '#FF6A60' : '#FFFFFF';
        ctx.fillRect(Math.min(w - 2, w * this.hold[ch]), y - 1, 2, barH + 2);
      }
    }
  }
}
