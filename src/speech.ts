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

export const isIOS = () =>
  /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1);
const isAndroid = () => /Android/i.test(navigator.userAgent);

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
  private startTimer: ReturnType<typeof setTimeout> | undefined;
  private everStarted = false;
  /** 브라우저가 화면 터치 없이 마이크를 다시 켜지 못하게 막은 상태 (아이폰 등) */
  needsTap = false;
  // 아이폰: 결과가 '확정(isFinal)'되지 않고 한 세션 동안 계속 누적되는 문제가 있어
  // 말이 1.2초 멈추면 그때까지 새로 들어온 부분을 한 문장으로 확정합니다.
  private committedWords = 0;
  private committedText = '';
  private pendingText = '';
  private silenceTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private onFinal: (text: string) => void,
    private onInterim: (text: string) => void,
    private onState: (listening: boolean, error?: string) => void,
  ) {}

  start(): void {
    if (!this.ctor()) return this.onState(false, '이 브라우저는 음성인식을 지원하지 않습니다. 크롬 또는 사파리를 사용해 주세요.');
    this.wanted = true;
    this.suspended = false;
    this.needsTap = false;
    this.spawn();
    clearInterval(this.watchdog);
    this.watchdog = setInterval(() => {
      if (this.wanted && !this.suspended && !this.active && !this.needsTap) this.spawn();
    }, 2500);
    this.onState(true);
  }

  /** 버튼을 눌러(사용자 터치로) 마이크를 다시 켬 */
  tapResume(): void {
    this.needsTap = false;
    this.suspended = false;
    this.spawn();
    this.onState(true);
  }

  private blocked(): void {
    if (!this.wanted || this.needsTap) return;
    this.kill();
    this.needsTap = true;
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
    // 안드로이드는 연속 인식이 불안정해 한 문장씩, 아이폰·PC는 연속으로 (아이폰은 터치 없이 재시작이 막힘)
    rec.continuous = !isAndroid();
    rec.interimResults = true;
    rec.onstart = () => {
      if (this.rec !== rec) return;
      this.active = true;
      this.everStarted = true;
      this.startedRecs.add(rec);
      clearTimeout(this.startTimer);
    };
    this.committedWords = 0;
    this.committedText = '';
    this.pendingText = '';
    rec.onresult = (e) => {
      if (this.rec !== rec) return;
      if (isIOS()) return this.onIOSResult(e);
      if (this.suspended) return;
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
        if (this.everStarted) return this.blocked(); // 처음엔 됐으니 권한 문제가 아니라 자동 재시작이 막힌 것
        this.stop();
        this.onState(false, '마이크 권한이 필요합니다. 주소창의 마이크 아이콘에서 허용해 주세요.');
      }
    };
    rec.onend = () => {
      if (this.rec !== rec) return;
      this.active = false;
      if (this.pendingText && !this.suspended) {
        clearTimeout(this.silenceTimer);
        const text = this.pendingText;
        this.pendingText = '';
        this.onInterim('');
        this.onFinal(text);
      }
      if (this.wanted && !this.suspended && !this.needsTap) {
        clearTimeout(this.restartTimer);
        this.restartTimer = setTimeout(() => {
          if (this.wanted && !this.suspended && !this.active) this.spawn();
        }, 150);
      }
    };
    this.rec = rec;
    this.active = true; // onstart 전까지 감시 타이머가 중복 시작하지 않도록
    clearTimeout(this.startTimer);
    // 시작 신호가 오지 않으면 브라우저가 막은 것으로 보고 "눌러서 계속" 상태로
    this.startTimer = setTimeout(() => {
      if (this.rec === rec && !this.everStartedFor(rec)) this.blocked();
    }, 2500);
    try {
      rec.start();
    } catch {
      this.active = false;
    }
  }

  private onIOSResult(e: any): void {
    const full: string[] = [];
    let allFinal = true;
    for (let i = 0; i < e.results.length; i++) {
      full.push(e.results[i][0].transcript);
      if (!e.results[i].isFinal) allFinal = false;
    }
    const words = full.join(' ').split(/\s+/).filter(Boolean);
    // 브라우저가 앞부분을 비우고 새 결과만 보내는 경우에는 처음부터 새 말로 봄
    if (words.slice(0, this.committedWords).join(' ') !== this.committedText) this.committedWords = 0;
    if (this.suspended) {
      // 확인 음성을 읽는 동안 들어온 말은 버림
      this.committedWords = words.length;
      this.committedText = words.join(' ');
      return;
    }
    const pending = words.slice(this.committedWords);
    this.pendingText = pending.join(' ');
    this.onInterim(this.pendingText);
    clearTimeout(this.silenceTimer);
    const commit = () => {
      if (!this.pendingText) return;
      const text = this.pendingText;
      this.committedWords = words.length;
      this.committedText = words.join(' ');
      this.pendingText = '';
      this.onInterim('');
      this.onFinal(text);
    };
    if (allFinal) commit();
    else this.silenceTimer = setTimeout(commit, 1200);
  }

  private startedRecs = new WeakSet<Rec>();
  private everStartedFor(rec: Rec): boolean {
    return this.startedRecs.has(rec);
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
    clearTimeout(this.silenceTimer);
    this.pendingText = '';
    if (!isIOS()) this.kill(); // 아이폰은 끄지 않고 그 사이 결과만 무시 (다시 켜려면 터치가 필요하므로)
  }

  resume(): void {
    if (!this.suspended) return;
    this.suspended = false;
    if (this.wanted && !this.active && !this.needsTap) this.spawn();
  }

  stop(): void {
    this.wanted = false;
    this.suspended = false;
    this.needsTap = false;
    clearTimeout(this.startTimer);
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
