// 브라우저 내장 음성인식(Web Speech API). 크롬·엣지·사파리에서 동작, 무료.

type Rec = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  onresult: ((e: any) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: any) => void) | null;
};

export function speechSupported(): boolean {
  return 'webkitSpeechRecognition' in window || 'SpeechRecognition' in window;
}

export class Listener {
  private rec: Rec | null = null;
  private wanted = false;
  private suspended = false;

  constructor(
    private onFinal: (text: string) => void,
    private onInterim: (text: string) => void,
    private onState: (listening: boolean, error?: string) => void,
  ) {}

  start(): void {
    const Ctor = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
    if (!Ctor) return this.onState(false, '이 브라우저는 음성인식을 지원하지 않습니다. 크롬 또는 사파리를 사용해 주세요.');
    this.wanted = true;
    const rec: Rec = new Ctor();
    rec.lang = 'ko-KR';
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) this.onFinal(r[0].transcript);
        else interim += r[0].transcript;
      }
      this.onInterim(interim);
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        this.wanted = false;
        this.onState(false, '마이크 권한이 필요합니다. 주소창의 마이크 아이콘에서 허용해 주세요.');
      }
    };
    // 일정 시간 조용하면 브라우저가 끊으므로 켜져 있는 동안 다시 시작
    rec.onend = () => {
      if (this.wanted && !this.suspended) {
        try { rec.start(); } catch { /* 이미 시작됨 */ }
      } else this.onState(false);
    };
    this.rec = rec;
    rec.start();
    this.onState(true);
  }

  /** 확인 음성을 읽는 동안 마이크가 그 소리를 다시 받아 적지 않도록 잠시 멈춤 */
  suspend(): void {
    if (!this.wanted || !this.rec) return;
    this.suspended = true;
    (this.rec as any).abort?.();
  }

  resume(): void {
    if (!this.suspended) return;
    this.suspended = false;
    if (this.wanted && this.rec) {
      try { this.rec.start(); } catch { /* 이미 시작됨 */ }
    }
  }

  stop(): void {
    this.suspended = false;
    this.wanted = false;
    this.rec?.stop();
  }

  get listening(): boolean {
    return this.wanted;
  }
}

export function speak(text: string, onDone?: () => void): void {
  if (!('speechSynthesis' in window)) return onDone?.();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'ko-KR';
  u.rate = 1.15;
  const done = () => setTimeout(() => onDone?.(), 250);
  u.onend = done;
  u.onerror = done;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
}
