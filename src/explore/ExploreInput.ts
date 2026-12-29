import type { ExploreInputState } from './types';

export type ExploreAction = 'exit' | 'toggleGuide' | 'toggleView' | 'toggleLight' | 'togglePure' | 'photo';

const STICK_RADIUS = 54;
const DEADZONE = 0.14;

const KEY_MAP = {
  left: ['ArrowLeft', 'KeyA'],
  right: ['ArrowRight', 'KeyD'],
  up: ['ArrowUp', 'KeyW'],
  down: ['ArrowDown', 'KeyS'],
  boost: ['ShiftLeft', 'ShiftRight'],
  brake: ['Space'],
} as const;

function makeEl<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent: HTMLElement): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  parent.append(e);
  return e;
}

/**
 * Unified exploration input handler:
 * - Keyboard: WASD / Arrows steer & altitude, Shift boost, Space hover-brake, V view, G surface guide, L light, H pure, P photo, Esc exit.
 * - Desktop mouse drag on canvas: gentle free-look around the craft (springs back on release).
 * - Touch: floating engraved left thumbstick (steer + climb) + right-side boost / slow-glide pads.
 * - Gamepad: standard left stick + triggers / face buttons when connected.
 */
export class ExploreInput {
  private readonly keys = new Set<string>();
  private readonly out: ExploreInputState = { turn: 0, climb: 0, boost: false, brake: false, lookYaw: 0, lookPitch: 0 };

  // Desktop subtle free-look drag.
  private lookPointer = -1;
  private lookLastX = 0;
  private lookLastY = 0;
  private lookYawTarget = 0;
  private lookPitchTarget = 0;

  // Touch floating thumbstick + hold buttons.
  readonly touchLayer: HTMLDivElement;
  private readonly stickBase: HTMLDivElement;
  private readonly stickKnob: HTMLDivElement;
  private readonly boostBtn: HTMLButtonElement;
  private readonly brakeBtn: HTMLButtonElement;
  private stickId = -1;
  private stickOriginX = 0;
  private stickOriginY = 0;
  private stickX = 0;
  private stickY = 0;
  private touchBoost = false;
  private touchBrake = false;
  private boostPointer = -1;
  private brakePointer = -1;

  // Gamepad edge detection for discrete actions.
  private gamepadDenied = false;
  private prevGpView = false;
  private prevGpBack = false;

  private active = false;
  private disposed = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    uiRoot: HTMLElement,
    private readonly onAction: (action: ExploreAction) => void,
    private readonly isModalOpen: () => boolean,
  ) {
    this.touchLayer = makeEl('div', 'explore-touch is-hidden', uiRoot);
    this.touchLayer.inert = true;
    this.stickBase = makeEl('div', 'explore-stick', this.touchLayer);
    this.stickKnob = makeEl('div', 'explore-stick-knob', this.stickBase);

    const pads = makeEl('div', 'explore-pads', this.touchLayer);
    this.brakeBtn = makeEl('button', 'explore-pad brake interactive', pads);
    this.brakeBtn.type = 'button';
    this.brakeBtn.textContent = '缓行';
    this.boostBtn = makeEl('button', 'explore-pad boost interactive', pads);
    this.boostBtn.type = 'button';
    this.boostBtn.textContent = '加速';

    this.bindTouchPad(this.boostBtn, () => this.boostPointer, (on, pid) => {
      this.touchBoost = on;
      this.boostPointer = on ? pid : -1;
      this.boostBtn.classList.toggle('is-down', on);
    });
    this.bindTouchPad(this.brakeBtn, () => this.brakePointer, (on, pid) => {
      this.touchBrake = on;
      this.brakePointer = on ? pid : -1;
      this.brakeBtn.classList.toggle('is-down', on);
    });

    this.touchLayer.addEventListener('pointerdown', this.onTouchDown);
    this.touchLayer.addEventListener('pointermove', this.onTouchMove);
    this.touchLayer.addEventListener('pointerup', this.onTouchUp);
    this.touchLayer.addEventListener('pointercancel', this.onTouchUp);
    this.touchLayer.addEventListener('lostpointercapture', this.onTouchUp);
    this.touchLayer.addEventListener('contextmenu', this.prevent);

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.reset);
    document.addEventListener('visibilitychange', this.onVisibility);
    canvas.addEventListener('pointerdown', this.onCanvasDown);
    window.addEventListener('pointermove', this.onCanvasMove);
    window.addEventListener('pointerup', this.onCanvasUp);
    window.addEventListener('pointercancel', this.onCanvasUp);
  }

  setActive(on: boolean): void {
    if (this.active === on) return;
    this.active = on;
    if (!on) this.reset();
    // Only pre-show touch controls on coarse-pointer (phone/tablet) devices; desktop touchscreens
    // stay uncluttered until an actual touch pointer arrives.
    const coarse = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
    this.touchLayer.classList.toggle('is-hidden', !on || !coarse);
    this.touchLayer.inert = !on || !coarse;
  }

  setPureView(pure: boolean): void {
    this.touchLayer.classList.toggle('is-pure', pure);
    this.brakeBtn.inert = this.boostBtn.inert = pure;
    if (pure) this.reset();
  }

  /** Read merged keyboard + touch + pointer look + gamepad state (zero allocations). */
  poll(dt: number): ExploreInputState {
    if (!this.active || this.isModalOpen()) {
      this.out.turn = 0;
      this.out.climb = 0;
      this.out.boost = false;
      this.out.brake = false;
      this.out.lookYaw = 0;
      this.out.lookPitch = 0;
      return this.out;
    }

    const down = (codes: readonly string[]) => codes.some((c) => this.keys.has(c));
    let turn = (down(KEY_MAP.right) ? 1 : 0) - (down(KEY_MAP.left) ? 1 : 0);
    let climb = (down(KEY_MAP.up) ? 1 : 0) - (down(KEY_MAP.down) ? 1 : 0);
    let boost = down(KEY_MAP.boost) || this.touchBoost;
    let brake = down(KEY_MAP.brake) || this.touchBrake;

    if (Math.abs(this.stickX) > 0.001) turn = Math.max(-1, Math.min(1, turn + this.stickX));
    if (Math.abs(this.stickY) > 0.001) climb = Math.max(-1, Math.min(1, climb + this.stickY));

    // Standard Gamepad API (optional, zero cost when absent).
    if (!this.gamepadDenied && typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function') {
      let pads: (Gamepad | null)[];
      try {
        pads = navigator.getGamepads();
      } catch {
        // Permissions Policy can expose the method but deny the call.
        this.gamepadDenied = true;
        pads = [];
      }
      for (let i = 0; i < pads.length; i++) {
        const gp = pads[i];
        if (!gp || !gp.connected) continue;
        const gx = gp.axes[0] ?? 0;
        const gy = -(gp.axes[1] ?? 0);
        if (Math.abs(gx) > DEADZONE) turn = Math.max(-1, Math.min(1, turn + gx));
        if (Math.abs(gy) > DEADZONE) climb = Math.max(-1, Math.min(1, climb + gy));
        if (gp.buttons[7]?.pressed || gp.buttons[0]?.pressed) boost = true;
        if (gp.buttons[6]?.pressed || gp.buttons[1]?.pressed) brake = true;
        const viewBtn = Boolean(gp.buttons[3]?.pressed);
        if (viewBtn && !this.prevGpView) this.onAction('toggleView');
        this.prevGpView = viewBtn;
        const backBtn = Boolean(gp.buttons[8]?.pressed || gp.buttons[9]?.pressed);
        if (backBtn && !this.prevGpBack) this.onAction('exit');
        this.prevGpBack = backBtn;
        break;
      }
    }

    // Spring desktop free-look back to center smoothly after releasing drag.
    if (this.lookPointer < 0) {
      const decay = Math.exp(-dt * 6.5);
      this.lookYawTarget *= decay;
      this.lookPitchTarget *= decay;
      if (Math.abs(this.lookYawTarget) < 1e-3) this.lookYawTarget = 0;
      if (Math.abs(this.lookPitchTarget) < 1e-3) this.lookPitchTarget = 0;
    }
    const follow = 1 - Math.exp(-dt * 12);
    this.out.lookYaw += (this.lookYawTarget - this.out.lookYaw) * follow;
    this.out.lookPitch += (this.lookPitchTarget - this.out.lookPitch) * follow;

    this.out.turn = turn;
    this.out.climb = climb;
    this.out.boost = boost;
    this.out.brake = brake;
    return this.out;
  }

  readonly reset = (): void => {
    this.keys.clear();
    if (this.stickId >= 0 && this.touchLayer.hasPointerCapture(this.stickId)) {
      this.touchLayer.releasePointerCapture(this.stickId);
    }
    if (this.boostPointer >= 0 && this.boostBtn.hasPointerCapture(this.boostPointer)) {
      this.boostBtn.releasePointerCapture(this.boostPointer);
    }
    if (this.brakePointer >= 0 && this.brakeBtn.hasPointerCapture(this.brakePointer)) {
      this.brakeBtn.releasePointerCapture(this.brakePointer);
    }
    this.stickId = -1;
    this.stickX = 0;
    this.stickY = 0;
    this.stickBase.classList.remove('active');
    this.stickKnob.style.transform = '';
    this.touchBoost = false;
    this.touchBrake = false;
    this.boostPointer = -1;
    this.brakePointer = -1;
    this.boostBtn.classList.remove('is-down');
    this.brakeBtn.classList.remove('is-down');
    this.lookPointer = -1;
    this.lookYawTarget = 0;
    this.lookPitchTarget = 0;
    this.out.lookYaw = 0;
    this.out.lookPitch = 0;
  };

  private bindTouchPad(
    btn: HTMLButtonElement,
    getActiveId: () => number,
    set: (down: boolean, pointerId: number) => void,
  ): void {
    btn.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      e.stopPropagation();
      try { btn.setPointerCapture(e.pointerId); } catch { /* synthetic or cancelled pointer */ }
      set(true, e.pointerId);
    });
    const up = (e: PointerEvent) => {
      if (e.pointerId !== getActiveId()) return;
      if (btn.hasPointerCapture(e.pointerId)) btn.releasePointerCapture(e.pointerId);
      set(false, -1);
    };
    btn.addEventListener('pointerup', up);
    btn.addEventListener('pointercancel', up);
    btn.addEventListener('lostpointercapture', up);
  }

  private readonly prevent = (e: Event): void => e.preventDefault();

  private readonly onVisibility = (): void => {
    if (document.hidden) this.reset();
  };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (!this.active || this.isModalOpen()) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || (e.target as HTMLElement)?.isContentEditable) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.code === 'Escape') {
      e.preventDefault();
      if (!e.repeat) this.onAction('exit');
      return;
    }
    if (!e.repeat) {
      if (e.code === 'KeyG') {
        e.preventDefault();
        this.onAction('toggleGuide');
        return;
      }
      if (e.code === 'KeyV') {
        e.preventDefault();
        this.onAction('toggleView');
        return;
      }
      if (e.code === 'KeyL') {
        e.preventDefault();
        this.onAction('toggleLight');
        return;
      }
      if (e.code === 'KeyH') {
        e.preventDefault();
        this.onAction('togglePure');
        return;
      }
      if (e.code === 'KeyP') {
        e.preventDefault();
        this.onAction('photo');
        return;
      }
    }
    if (
      e.code === 'ArrowLeft'
      || e.code === 'ArrowRight'
      || e.code === 'ArrowUp'
      || e.code === 'ArrowDown'
      || e.code === 'Space'
    ) {
      e.preventDefault();
    }
    this.keys.add(e.code);
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private readonly onTouchDown = (e: PointerEvent): void => {
    if (!this.active || e.pointerType === 'mouse') return;
    if (e.pointerId === this.boostPointer || e.pointerId === this.brakePointer) return;
    if ((e.target as Element | null)?.closest?.('button')) return;
    if (e.clientY < 80) return;
    // Show touch controls on first touch pointer even if device started in mouse mode.
    this.touchLayer.classList.remove('is-hidden');
    if (this.stickId >= 0) return;
    // Left 62% of screen controls the floating flight stick.
    if (e.clientX > window.innerWidth * 0.68) return;
    this.stickId = e.pointerId;
    this.stickOriginX = e.clientX;
    this.stickOriginY = e.clientY;
    this.stickX = 0;
    this.stickY = 0;
    this.stickBase.style.left = `${Math.max(58, Math.min(e.clientX, window.innerWidth * 0.5 - 38))}px`;
    this.stickBase.style.top = `${Math.min(e.clientY, window.innerHeight - 62)}px`;
    this.stickBase.classList.add('active');
    this.stickKnob.style.transform = 'translate(0px, 0px)';
    try { this.touchLayer.setPointerCapture(e.pointerId); } catch { /* synthetic or cancelled pointer */ }
  };

  private readonly onTouchMove = (e: PointerEvent): void => {
    if (e.pointerId !== this.stickId) return;
    const dx = e.clientX - this.stickOriginX;
    const dy = e.clientY - this.stickOriginY;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, STICK_RADIUS);
    const nx = dist > 1e-3 ? dx / dist : 0;
    const ny = dist > 1e-3 ? dy / dist : 0;
    this.stickKnob.style.transform = `translate(${(nx * clamped).toFixed(1)}px, ${(ny * clamped).toFixed(1)}px)`;
    const norm = clamped / STICK_RADIUS;
    if (norm < DEADZONE) {
      this.stickX = 0;
      this.stickY = 0;
    } else {
      const scaled = (norm - DEADZONE) / (1 - DEADZONE);
      this.stickX = nx * scaled;
      // Pushing stick UP climbs (+1), pulling DOWN descends (-1).
      this.stickY = -ny * scaled;
    }
  };

  private readonly onTouchUp = (e: PointerEvent): void => {
    if (e.pointerId !== this.stickId) return;
    this.stickId = -1;
    this.stickX = 0;
    this.stickY = 0;
    this.stickBase.classList.remove('active');
    this.stickKnob.style.transform = '';
    if (this.touchLayer.hasPointerCapture(e.pointerId)) this.touchLayer.releasePointerCapture(e.pointerId);
  };

  private readonly onCanvasDown = (e: PointerEvent): void => {
    if (!this.active || this.isModalOpen()) return;
    if (e.pointerType === 'touch') {
      this.touchLayer.inert = false;
      this.onTouchDown(e);
      return;
    }
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    this.lookPointer = e.pointerId;
    this.lookLastX = e.clientX;
    this.lookLastY = e.clientY;
  };

  private readonly onCanvasMove = (e: PointerEvent): void => {
    if (e.pointerId !== this.lookPointer || !this.active) return;
    const dx = e.clientX - this.lookLastX;
    const dy = e.clientY - this.lookLastY;
    this.lookLastX = e.clientX;
    this.lookLastY = e.clientY;
    this.lookYawTarget = Math.max(-1, Math.min(1, this.lookYawTarget + dx / 220));
    this.lookPitchTarget = Math.max(-1, Math.min(1, this.lookPitchTarget + dy / 220));
  };

  private readonly onCanvasUp = (e: PointerEvent): void => {
    if (e.pointerId !== this.lookPointer) return;
    this.lookPointer = -1;
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.reset();
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.reset);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.canvas.removeEventListener('pointerdown', this.onCanvasDown);
    window.removeEventListener('pointermove', this.onCanvasMove);
    window.removeEventListener('pointerup', this.onCanvasUp);
    window.removeEventListener('pointercancel', this.onCanvasUp);
    this.touchLayer.remove();
  }
}
