import type { Beat } from "./well";

const MASTER_GAIN = 0.7; // change overall loudness here
const DRONE_GAIN = 0.16;
const HISS_GAIN = 0.035;
const TICK_GAIN = 0.05;
const UFO_GAIN = 0.012;
const RAY_GAIN = 0.01;
const CHIRP_GAIN = 0.22;
const ROOTS = [55, 61.74, 65.41, 73.42, 82.41]; // change the keys worlds hum in here
const DRAG = 0.68; // change how far the drone sinks while time drags here
const GLIDE_S = 1.2;
const TICK_S = 3;

// SOUND
// all made here, no files: a drone per world, hiss, the extras, and a chirp on arrival
export class Sound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private tone: OscillatorNode[] = [];
  private shine: OscillatorNode[] = [];
  private lp: BiquadFilterNode | null = null;
  private band: BiquadFilterNode | null = null;
  private hiss: GainNode | null = null;
  private ticks: GainNode | null = null;
  private ufo: GainNode | null = null;
  private rays: GainNode | null = null;
  private keep: AudioNode[] = [];
  private root = ROOTS[0];
  private last: Beat | null = null;
  private on = false;
  private shown = true;

  get playing() {
    return this.on;
  }

  // UNLOCK
  // call from a user gesture (autoplay policy)
  toggle() {
    this.on = !this.on;
    if (this.on && !this.ctx) {
      const AC = window.AudioContext;
      if (typeof AC !== "function") {
        this.on = false;
        return false;
      }
      this.ctx = new AC({ latencyHint: "playback" });
      this.build(this.ctx);
      if (this.last) this.dress(this.last, 0.01);
    }
    this.level();
    return this.on;
  }

  visible(on: boolean) {
    this.shown = on;
    this.level();
  }

  private level() {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const live = this.on && this.shown;
    if (live && ctx.state === "suspended") void ctx.resume();
    this.master.gain.setTargetAtTime(live ? MASTER_GAIN : 0, ctx.currentTime, 0.15);
    if (!live)
      setTimeout(
        () => !(this.on && this.shown) && ctx.state === "running" && void ctx.suspend(),
        600,
      );
  }

  private build(ctx: AudioContext) {
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -14;
    limit.ratio.value = 6;
    const master = ctx.createGain();
    master.gain.value = 0;
    limit.connect(master).connect(ctx.destination);
    this.master = master;

    // DRONE
    // a root and a slightly sour fifth through a soft lowpass
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 420;
    lp.Q.value = 0.7;
    const drone = ctx.createGain();
    drone.gain.value = DRONE_GAIN;
    lp.connect(drone).connect(limit);
    for (const [type, mul] of [
      ["sine", 1],
      ["triangle", 1.5],
      ["sine", 2.003],
    ] as const) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = this.root * mul;
      const g = ctx.createGain();
      g.gain.value = mul === 1 ? 1 : 0.35;
      o.connect(g).connect(lp);
      o.start();
      this.tone.push(o);
      this.keep.push(g);
    }
    this.lp = lp;

    // HISS
    // the noise of empty space, tuned up while falling
    const noise = ctx.createBufferSource();
    noise.buffer = this.noise(ctx, 2, 1);
    noise.loop = true;
    const band = ctx.createBiquadFilter();
    band.type = "bandpass";
    band.frequency.value = 700;
    band.Q.value = 0.8;
    const hiss = ctx.createGain();
    hiss.gain.value = HISS_GAIN;
    noise.connect(band).connect(hiss).connect(limit);
    noise.start();
    this.band = band;
    this.hiss = hiss;

    // BELT
    // a loop of sparse rock ticks, faded in only where a belt is
    const tick = ctx.createBufferSource();
    tick.buffer = this.noise(ctx, TICK_S, 0.0006);
    tick.loop = true;
    const tickHp = ctx.createBiquadFilter();
    tickHp.type = "highpass";
    tickHp.frequency.value = 1800;
    const ticks = ctx.createGain();
    ticks.gain.value = 0;
    tick.connect(tickHp).connect(ticks).connect(limit);
    tick.start();
    this.ticks = ticks;

    // SAUCER
    // a tiny theremin that wobbles and drifts
    const whine = ctx.createOscillator();
    whine.frequency.value = 1180;
    const wob = ctx.createOscillator();
    wob.frequency.value = 5.3;
    const wobAmt = ctx.createGain();
    wobAmt.gain.value = 22;
    wob.connect(wobAmt).connect(whine.frequency);
    const ufo = ctx.createGain();
    ufo.gain.value = 0;
    whine.connect(ufo).connect(limit);
    whine.start();
    wob.start();
    this.ufo = ufo;

    // RAYS
    // two high partials that shimmer against each other
    const rays = ctx.createGain();
    rays.gain.value = 0;
    rays.connect(limit);
    for (const mul of [6, 9.02]) {
      const o = ctx.createOscillator();
      o.frequency.value = this.root * mul;
      o.connect(rays);
      o.start();
      this.shine.push(o);
    }
    this.rays = rays;

    this.keep.push(
      limit,
      master,
      lp,
      drone,
      noise,
      band,
      hiss,
      tick,
      tickHp,
      ticks,
      whine,
      wob,
      wobAmt,
      ufo,
      rays,
    );
  }

  private noise(ctx: AudioContext, s: number, density: number) {
    const n = Math.floor(ctx.sampleRate * s);
    const buf = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = buf.getChannelData(0);
    if (density >= 1) {
      for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      return buf;
    }
    for (let i = 0; i < n; i++) {
      if (Math.random() > density) continue;
      const amp = 0.3 + Math.random() * 0.7;
      const len = 40 + Math.floor(Math.random() * 200);
      for (let j = 0; j < len && i + j < n; j++)
        d[i + j] += amp * (Math.random() * 2 - 1) * Math.exp(-j / (len * 0.25));
    }
    return buf;
  }

  // BEAT
  // the scene says what just happened; sound follows
  beat(b: Beat) {
    this.last = b;
    const ctx = this.ctx;
    if (!ctx) return;
    if (b.k === "fall") this.fall(ctx);
    else if (b.k === "cross") {
      // EARLY
      // the chirp swells slowly, so it starts in the dark
      this.hush(ctx);
      this.chirp(ctx);
    } else if (b.k === "open") this.dress(b, GLIDE_S * 0.4);
    else this.dress(b, GLIDE_S);
  }

  private dress(b: Beat, glide: number) {
    const ctx = this.ctx;
    if (!ctx || !this.lp || !this.ticks || !this.ufo || !this.rays) return;
    const t = ctx.currentTime;
    this.root = ROOTS[Math.floor(b.seed) % ROOTS.length];
    this.tune(this.root, t, glide);
    this.lp.frequency.setTargetAtTime(b.light ? 700 : 420, t, glide);
    this.ticks.gain.setTargetAtTime(b.belt ? TICK_GAIN : 0, t, glide);
    this.ufo.gain.setTargetAtTime(b.saucer ? UFO_GAIN : 0, t, glide);
    this.rays.gain.setTargetAtTime(b.rays ? RAY_GAIN : 0, t, glide);
  }

  private tune(root: number, t: number, glide: number) {
    const muls = [1, 1.5, 2.003];
    this.tone.forEach((o, i) => o.frequency.setTargetAtTime(root * muls[i], t, glide / 3));
    this.shine.forEach((o, i) => o.frequency.setTargetAtTime(root * (i ? 9.02 : 6), t, glide / 3));
  }

  // FALL
  // time drags near the hole, so every pitch sinks and the hiss rises
  private fall(ctx: AudioContext) {
    const t = ctx.currentTime;
    this.tune(this.root * DRAG, t, 3);
    this.lp?.frequency.setTargetAtTime(220, t, 0.6);
    this.band?.frequency.setTargetAtTime(2200, t, 0.5);
    this.hiss?.gain.setTargetAtTime(HISS_GAIN * 2.5, t, 0.4);
  }

  private hush(ctx: AudioContext) {
    const t = ctx.currentTime;
    this.hiss?.gain.setTargetAtTime(HISS_GAIN * 0.3, t, 0.05);
    this.band?.frequency.setTargetAtTime(700, t, 0.2);
  }

  // CHIRP
  // the sound of two holes merging: a sweep up that rings down, with a thump under it
  private chirp(ctx: AudioContext) {
    const t = ctx.currentTime + 0.02;
    const out = this.master;
    if (!out) return;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(45, t);
    o.frequency.exponentialRampToValueAtTime(380, t + 0.32);
    o.frequency.exponentialRampToValueAtTime(300, t + 1.1);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(CHIRP_GAIN, t + 0.3);
    g.gain.setTargetAtTime(0, t + 0.33, 0.18);
    const thump = ctx.createOscillator();
    thump.frequency.setValueAtTime(70, t);
    thump.frequency.exponentialRampToValueAtTime(32, t + 0.5);
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(0, t);
    tg.gain.linearRampToValueAtTime(CHIRP_GAIN * 1.4, t + 0.3);
    tg.gain.setTargetAtTime(0, t + 0.3, 0.12);
    o.connect(g).connect(out);
    thump.connect(tg).connect(out);
    o.start(t);
    thump.start(t);
    o.stop(t + 1.4);
    thump.stop(t + 1.2);
    o.onended = () => {
      o.disconnect();
      g.disconnect();
      thump.disconnect();
      tg.disconnect();
    };
    this.hiss?.gain.setTargetAtTime(HISS_GAIN, t + 0.3, 0.5);
    this.lp?.frequency.setTargetAtTime(this.last?.light ? 700 : 420, t + 0.3, 0.6);
  }

  dispose() {
    this.on = false;
    for (const n of this.keep) n.disconnect();
    for (const o of [...this.tone, ...this.shine]) o.disconnect();
    this.keep.length = 0;
    void this.ctx?.close();
    this.ctx = null;
  }
}
