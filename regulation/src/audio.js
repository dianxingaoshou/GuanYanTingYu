import {guidance} from './guidance.js';
import {MEDIA} from './core.js';
import {dialogueLines,sampleLines} from './dialogue.js';

const PREVIEW_SECONDS = 5;

// Browser voices may be populated asynchronously, especially on first launch.
// Never use a remote browser voice for personal or demonstration text.
export function chineseVoices() {
  const voices=globalThis.speechSynthesis?.getVoices() ?? [];
  return voices.filter(v=>v.localService && /^(?:zh|cmn)(?:[-_]|$)/i.test(v.lang))
    .sort((a,b)=>Number(/HK|yue/i.test(a.lang))-Number(/HK|yue/i.test(b.lang)));
}

export function bundledSpeech(text) {
  const guide = guidance.find(step => step.text === text);
  if (guide) return 'guide-' + guide.clip;
  const sample = Object.keys(sampleLines).find(name=>sampleLines[name] === text);
  if (sample) return 'sample-' + sample;
  const key = Object.keys(dialogueLines).find(name=>dialogueLines[name] === text);
  return key ? 'dialogue-' + key : null;
}

export class AudioPlayer {
  constructor(status, speech = payload => window.desktop.speech(payload), speechActive = () => {},
              mediaUrl = file => new URL('./media/' + file, import.meta.url).href) {
    this.status = status;
    this.speech = speech;
    this.speechActive = speechActive;
    this.mediaUrl = mediaUrl;
    this.voice = null;
    this.generation = 0;
    this.volume = 0.15;
    this.ducked = false;
  }

  stop(message = '声音已停止') {
    this.generation++;
    clearInterval(this.fadeTimer);
    clearTimeout(this.pauseTimer);
    this.musicEnvelope = 1;
    if (this.systemSpeech) speechSynthesis.cancel();
    this.systemSpeech = false;
    this.speechActive(false);
    if (this.voice) {
      this.voice.pause();
      this.voice.removeAttribute('src');
      this.voice.load();
      this.voice = null;
    }
    this.status(message);
  }

  setVolume(volume) {
    this.volume = volume;
    if (this.voice) this.voice.volume = volume * (this.musicEnvelope ?? 1) * (this.ducked ? 0.25 : 1);
  }

  setDucked(ducked) {
    this.ducked = ducked;
    this.setVolume(this.volume);
  }

  async playMusic(track, preview) {
    const generation = this.generation;
    const music = new Audio(this.mediaUrl(track.file));
    this.voice = music;
    this.musicEnvelope = 0;
    music.volume = 0;
    music.loop = !preview;
    // 试听从旋律已经展开的位置开始，正式休息从曲首开始。
    if (preview) music.currentTime = 12;
    music.onerror = () => {
      if (generation === this.generation) this.stop('曲目读取失败，请换一首或选择安静休息。');
    };
    try {
      await music.play();
    } catch {
      if (generation === this.generation) this.stop('曲目无法播放，请换一首或选择安静休息。');
      return false;
    }
    if (generation !== this.generation) return false;
    const start = performance.now();
    this.fadeTimer = setInterval(() => {
      if (generation !== this.generation) return;
      const elapsed = (performance.now() - start) / 1000;
      if (preview && elapsed >= PREVIEW_SECONDS) {
        this.stop('试听结束，活动尚未开始');
        return;
      }
      this.musicEnvelope = Math.min(1, elapsed / 0.4, preview ? (PREVIEW_SECONDS - elapsed) / 0.4 : 1);
      this.setVolume(this.volume);
      if (!preview && this.musicEnvelope === 1) clearInterval(this.fadeTimer);
    }, 40);
    this.status(preview ? '正在试听（5 秒），活动尚未开始' : '正在播放纯音乐');
    return true;
  }

  async play(id, {preview = false} = {}) {
    this.stop();
    if (id === 'quiet') {
      this.status(preview ? '安静模式不会播放声音' : '安静休息中');
      return true;
    }
    const track = MEDIA.find(item => item.id === id);
    if (track?.file) return this.playMusic(track, preview);
    this.status('这段声音已下架，请选一首音乐或安静休息。');
    return false;
  }

  async speak(text, {mode = 'system', rate = 1, fallback = '', voiceName = '', finished = () => {}, started = () => {}} = {}) {
    this.stop();
    const generation = this.generation;
    const ended = () => {
      if (generation !== this.generation) return;
      this.systemSpeech = false;
      this.speechActive(false);
      this.status(fallback + '已播完，等待你决定下一步');
      finished('');
    };
    const failed = message => {
      if (generation !== this.generation) return;
      this.systemSpeech = false;
      this.speechActive(false);
      this.status(message);
      finished(message);
    };
    const clip = mode==='serena' ? null : bundledSpeech(text);
    const dynamic = !clip && mode !== 'system';
    const label = mode === 'local' || mode === 'serena' ? '本机 Serena' : '共享网关音色';
    if (dynamic) {
      this.status(label + '正在合成…');
      try {
        const {mime, audio} = await this.speech({text},mode);
        if (generation !== this.generation) return false;
        const voice = new Audio(`data:${mime};base64,${audio}`);
        this.voice = voice;
        voice.volume = this.volume;
        voice.playbackRate = rate;
        voice.onended = ended;
        voice.onerror = () => failed('语音播放中断，文字仍可使用');
        this.speechActive(true);
        await voice.play();
        if (generation !== this.generation) return false;
        started();
        this.status('正在播放' + label);
        return mode;
      } catch {
        if (generation !== this.generation) return false;
        return this.speak(text,{rate,voiceName,finished,started,mode:'system',fallback:label + '暂不可用，'});
      }
    }
    if (clip) {
      const recording = new Audio(this.mediaUrl(clip+'.ogg'));
      this.voice = recording;
      recording.volume = this.volume;
      recording.playbackRate = rate;
      recording.onended = ended;
      recording.onerror = () => failed('引导音频无法播放，当前步骤仍可阅读。');
      this.speechActive(true);
      try { await recording.play(); }
      catch { failed('引导音频无法播放，当前步骤仍可阅读。'); return false; }
      if (generation !== this.generation) return false;
      started();
      this.status(clip.startsWith('guide-') ? '正在播放中文引导配音' : '正在播放对话配音');
      return 'recording';
    }
    let voices = chineseVoices();
    if (!voices.length && globalThis.speechSynthesis) {
      this.status(fallback + '正在准备系统语音…');
      for (let i=0; i<12 && !voices.length; i++) {
        await new Promise(resolve=>setTimeout(resolve,80));
        if (generation !== this.generation) return false;
        voices=chineseVoices();
      }
    }
    const mandarin = voices.filter(v => !/HK|yue/i.test(v.lang));
    const voice = voices.find(v=>v.name===voiceName) ||
      mandarin.find(v => /natural|neural|premium|自然/i.test(v.name)) || mandarin[0] || voices[0];
    if (!voice) {
      failed(fallback + '未找到本机中文语音，当前文字仍可阅读。');
      return false;
    }
    const sentences = text.match(/[^。！？!?；;\n]+[。！？!?；;]*|[。！？!?；;]+/gu) || [text];
    const readSentence = index => {
      if (generation !== this.generation) return;
      const phrase = sentences[index];
      const utterance = new SpeechSynthesisUtterance(phrase);
      utterance.lang = voice.lang;
      utterance.voice = voice;
      const question = /[?？]/u.test(phrase);
      utterance.rate = rate * (question ? 0.94 : 0.97);
      utterance.pitch = question ? 1.06 : 1;
      utterance.volume = this.volume;
      utterance.onstart = () => {
        if (generation === this.generation) {started();this.status(fallback + '正在播放系统语音');}
      };
      utterance.onend = () => {
        if (generation !== this.generation) return;
        if (index + 1 === sentences.length) ended();
        else this.pauseTimer = setTimeout(() => readSentence(index + 1), question ? 700 : 400);
      };
      utterance.onerror = () => failed('语音播放中断，文字仍可使用');
      try { speechSynthesis.speak(utterance); }
      catch { failed('系统朗读未能启动，仍可阅读文字。'); }
    };
    this.status(fallback + '正在准备系统语音…');
    this.systemSpeech = true;
    this.speechActive(true);
    readSentence(0);
    return 'system';
  }
}
