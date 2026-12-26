export interface HudCallbacks {
  onStart(fromCheckpoint: boolean): void;
  onPause(): void;
  onResume(): void;
  onRestart(): void;
  onQualityChange(ultra: boolean): void;
  onReducedMotionChange(reduced: boolean): void;
  onMuteToggle(muted: boolean): void;
  onFreeGlide(): void;
}

export class HudController {
  private readonly titleOverlay = document.getElementById('title-overlay')!;
  private readonly btnStart = document.getElementById('btn-start')!;
  private readonly btnContinue = document.getElementById('btn-continue')!;
  private readonly hud = document.getElementById('hud')!;
  private readonly objectiveText = document.getElementById('objective-text')!;
  private readonly zoneTag = document.getElementById('zone-tag')!;
  private readonly chimeCount = document.getElementById('chime-count')!;
  private readonly btnMute = document.getElementById('btn-mute')!;
  private readonly btnPause = document.getElementById('btn-pause')!;
  private readonly staminaWrap = document.getElementById('stamina-wrap')!;
  private readonly staminaArc = document.getElementById('stamina-arc')!;
  private readonly interactPrompt = document.getElementById('interact-prompt')!;
  private readonly interactLabel = document.getElementById('interact-label')!;
  private readonly interactBarWrap = document.getElementById('interact-bar-wrap')!;
  private readonly interactBar = document.getElementById('interact-bar')!;
  private readonly storyToast = document.getElementById('story-toast')!;
  private readonly bottomHint = document.getElementById('bottom-hint')!;
  private readonly hintText = document.getElementById('hint-text')!;
  private readonly pauseOverlay = document.getElementById('pause-overlay')!;
  private readonly selectQuality = document.getElementById('select-quality') as HTMLSelectElement;
  private readonly toggleReducedMotion = document.getElementById('toggle-reduced-motion') as HTMLInputElement;
  private readonly toggleMute = document.getElementById('toggle-mute') as HTMLInputElement;
  private readonly btnResume = document.getElementById('btn-resume')!;
  private readonly btnRestart = document.getElementById('btn-restart')!;
  private readonly victoryOverlay = document.getElementById('victory-overlay')!;
  private readonly victoryStats = document.getElementById('victory-stats')!;
  private readonly btnFreeGlide = document.getElementById('btn-free-glide')!;
  private readonly btnReplay = document.getElementById('btn-replay')!;
  private readonly touchControls = document.getElementById('touch-controls');
  private readonly touchInteractBtn = document.getElementById('touch-interact');
  private readonly isCoarsePointer = window.matchMedia('(pointer: coarse)').matches;

  private toastTimer = 0;
  private inGameplay = false;
  private paused = false;
  private victoryVisible = false;

  constructor(cb: HudCallbacks, hasSavedCheckpoint: boolean, initialMuted: boolean) {
    if (hasSavedCheckpoint) {
      this.btnContinue.classList.remove('hidden');
    }

    this.toggleMute.checked = initialMuted;
    this.btnMute.textContent = initialMuted ? '静' : '音';

    this.btnStart.addEventListener('click', () => cb.onStart(false));
    this.btnContinue.addEventListener('click', () => cb.onStart(true));
    this.btnResume.addEventListener('click', () => cb.onResume());
    this.btnRestart.addEventListener('click', () => cb.onRestart());
    this.btnFreeGlide.addEventListener('click', () => cb.onFreeGlide());
    this.btnReplay.addEventListener('click', () => cb.onRestart());
    this.btnPause.addEventListener('click', () => {
      if (this.pauseOverlay.classList.contains('hidden')) {
        cb.onPause();
      } else {
        cb.onResume();
      }
    });

    const handleMute = (next: boolean) => {
      this.toggleMute.checked = next;
      this.btnMute.textContent = next ? '静' : '音';
      cb.onMuteToggle(next);
    };
    this.btnMute.addEventListener('click', () => handleMute(!this.toggleMute.checked));
    this.toggleMute.addEventListener('change', () => handleMute(this.toggleMute.checked));

    this.selectQuality.addEventListener('change', () => {
      cb.onQualityChange(this.selectQuality.value === 'ultra');
    });
    this.toggleReducedMotion.addEventListener('change', () => {
      cb.onReducedMotionChange(this.toggleReducedMotion.checked);
    });

    // Keep touch controls hidden on Title/Pause/Victory overlays; show only during active gameplay
    if (this.isCoarsePointer) {
      document.documentElement.classList.add('is-touch-device');
    }
    this.syncTouchControlsVisibility();
  }

  public isTouchMode(): boolean {
    return this.isCoarsePointer;
  }

  private syncTouchControlsVisibility(): void {
    if (!this.touchControls) return;
    const shouldShow = this.isCoarsePointer && this.inGameplay && !this.paused && !this.victoryVisible;
    this.touchControls.classList.toggle('hidden', !shouldShow);
  }

  public showTitle(visible: boolean): void {
    this.inGameplay = !visible;
    this.titleOverlay.classList.toggle('hidden', !visible);
    this.hud.classList.toggle('hidden', visible);
    this.bottomHint.classList.toggle('hidden', visible || this.isCoarsePointer);
    this.syncTouchControlsVisibility();
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    this.pauseOverlay.classList.toggle('hidden', !paused);
    this.syncTouchControlsVisibility();
  }

  public isPauseVisible(): boolean {
    return !this.pauseOverlay.classList.contains('hidden');
  }

  public showVictory(elapsedSec: number, chimes: number, totalChimes: number): void {
    this.victoryVisible = true;
    this.victoryStats.textContent = `用时 ${Math.round(elapsedSec)} 秒 · 收集风鸣片 ${chimes} / ${totalChimes}`;
    this.victoryOverlay.classList.remove('hidden');
    this.syncTouchControlsVisibility();
  }

  public hideVictory(): void {
    this.victoryVisible = false;
    this.victoryOverlay.classList.add('hidden');
    this.syncTouchControlsVisibility();
  }

  public setObjective(text: string, zone: string): void {
    this.objectiveText.textContent = text;
    this.zoneTag.textContent = zone;
  }

  public setChimes(count: number, total: number): void {
    this.chimeCount.textContent = `${count} / ${total}`;
  }

  public setBottomHint(text: string | null): void {
    if (!text || this.isCoarsePointer) {
      this.bottomHint.classList.add('hidden');
    } else {
      this.hintText.textContent = text;
      this.bottomHint.classList.remove('hidden');
    }
  }

  public setStamina(value: number, visible: boolean): void {
    this.staminaWrap.classList.toggle('hidden', !visible);
    if (!visible) return;
    const circumference = 150.8;
    const offset = circumference * (1 - Math.max(0, Math.min(1, value)));
    this.staminaArc.style.strokeDashoffset = `${offset}`;
    this.staminaArc.style.stroke = value < 0.25 ? '#d8432e' : '#24d6c0';
  }

  public setInteractPrompt(label: string | null, progress = 0, touchActionLabel = '风阀'): void {
    const touchBtn = this.touchInteractBtn;
    if (!label) {
      this.interactPrompt.classList.add('hidden');
      touchBtn?.classList.add('hidden');
      return;
    }
    this.interactPrompt.classList.remove('hidden');
    if (touchBtn) {
      touchBtn.textContent = touchActionLabel;
      touchBtn.classList.remove('hidden');
    }
    this.interactLabel.textContent = label;
    if (progress > 0) {
      this.interactBarWrap.classList.remove('hidden');
      this.interactBar.style.width = `${Math.round(progress * 100)}%`;
    } else {
      this.interactBarWrap.classList.add('hidden');
    }
  }

  public showToast(message: string, duration = 3.2): void {
    this.storyToast.textContent = message;
    this.storyToast.classList.remove('hidden');
    this.toastTimer = duration;
  }

  public update(dt: number): void {
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) {
        this.storyToast.classList.add('hidden');
      }
    }
  }
}
