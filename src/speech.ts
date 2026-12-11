// 브라우저 내장 음성인식(Web Speech API). 크롬·엣지·사파리에서 동작, 무료.
//
// 휴대폰 브라우저는 연속 인식(continuous)이 불안정하고, 확인 음성(TTS)의 끝 신호(onend)가
// 오지 않는 경우가 있어서 아래처럼 처리합니다.
//  - 휴대폰: 한 번 말할 때마다 인식을 끝내고 새 인식 객체로 다시 시작
//  - 확인 음성은 끝 신호가 없어도 예상 시간이 지나면 마이크를 다시 켬
//  - 마이크가 꺼진 채로 남지 않도록 감시 타이머로 다시 시작

type Rec = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: any) => void) | null;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((e: any) => void) | null;
};

const isMobile = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

export function speechSupported(): boolean {
  return 'webkitSpeechRecognition' in window || 'SpeechRecognition' in window;
}

export class Listener {
  private rec: Rec | null = null;
  private wanted = false;
  private suspended = false;
  private active = false;
  private watchdog: ReturnType<typeof setInterval> | undefined;
  private restartTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private onFinal: (text: string) => void,
    private onInterim: (text: string) => void,
    private onState: (listening: boolean, error?: string) => void,
  ) {}

  start(): void {
    if (!this.ctor()) return this.onState(false, '이 브라우저는 음성인식을 지원하지 않습니다. 크롬 또는 사파리를 사용해 주세요.');
    this.wanted = true;
    this.suspended = false;
    this.spawn();
    clearInterval(this.watchdog);
    this.watchdog = setInterval(() => {
      if (this.wanted && !this.suspended && !this.active) this.spawn();
    }, 2500);
    this.onState(true);
  }

  private ctor(): (new () => Rec) | undefined {
    return (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
  }

  /** 매번 새 인식 객체를 만들어 시작 (휴대폰에서 재사용하면 멈추는 문제 방지) */
  private spawn(): void {
    const Ctor = this.ctor();
    if (!Ctor) return;
    this.kill();
    const rec = new Ctor();
    rec.lang = 'ko-KR';
    rec.continuous = !isMobile();
    rec.interimResults = true;
    rec.onstart = () => {
      if (this.rec === rec) this.active = true;
    };
    rec.onresult = (e) => {
      if (this.rec !== rec || this.suspended) return;
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) this.onFinal(r[0].transcript);
        else interim += r[0].transcript;
      }
      this.onInterim(interim);
    };
    rec.onerror = (e) => {
      if (this.rec !== rec) return;
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        this.stop();
        this.onState(false, '마이크 권한이 필요합니다. 주소창의 마이크 아이콘에서 허용해 주세요.');
      }
    };
    rec.onend = () => {
      if (this.rec !== rec) return;
      this.active = false;
      if (this.wanted && !this.suspended) {
        clearTimeout(this.restartTimer);
        this.restartTimer = setTimeout(() => {
          if (this.wanted && !this.suspended && !this.active) this.spawn();
        }, 150);
      }
    };
    this.rec = rec;
    this.active = true; // onstart 전까지 감시 타이머가 중복 시작하지 않도록
    try {
      rec.start();
    } catch {
      this.active = false;
    }
  }

  private kill(): void {
    const old = this.rec;
    this.rec = null;
    this.active = false;
    if (old) {
      old.onresult = old.onend = old.onerror = old.onstart = null;
      try { old.abort(); } catch { /* 이미 끝남 */ }
    }
  }

  /** 확인 음성을 읽는 동안 마이크가 그 소리를 다시 받아 적지 않도록 잠시 멈춤 */
  suspend(): void {
    if (!this.wanted) return;
    this.suspended = true;
    this.kill();
  }

  resume(): void {
    if (!this.suspended) return;
    this.suspended = false;
    if (this.wanted) this.spawn();
  }

  stop(): void {
    this.wanted = false;
    this.suspended = false;
    clearInterval(this.watchdog);
    clearTimeout(this.restartTimer);
    this.kill();
    this.onState(false);
  }

  get listening(): boolean {
    return this.wanted;
  }
}

export function speak(text: string, onDone?: () => void): void {
  let finished = false;
  const done = () => {
    if (finished) return;
    finished = true;
    setTimeout(() => onDone?.(), 250);
  };
  if (!('speechSynthesis' in window)) return done();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'ko-KR';
  u.rate = 1.15;
  u.onend = done;
  u.onerror = done;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
  // 휴대폰에서 onend 가 오지 않는 경우를 대비해 예상 시간 뒤 강제로 마이크 복귀
  setTimeout(done, 1000 + text.length * 150);
}
