import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';

const VOICE_BY_LANGUAGE: Record<string, string> = {
  English: 'en-US-AriaNeural',
  Español: 'es-ES-ElviraNeural',
  Français: 'fr-FR-DeniseNeural',
  Deutsch: 'de-DE-KatjaNeural',
  Italiano: 'it-IT-ElsaNeural',
  Português: 'pt-BR-FranciscaNeural',
  日本語: 'ja-JP-NanamiNeural',
  한국어: 'ko-KR-SunHiNeural',
  '简体中文': 'zh-CN-XiaoxiaoNeural',
  'हिन्दी': 'hi-IN-SwaraNeural',
};

export function pickEdgeVoice(language?: string): string {
  if (!language) return 'en-US-AriaNeural';
  return VOICE_BY_LANGUAGE[language] ?? 'en-US-AriaNeural';
}

export async function synthesizeEdgeTtsBuffer(text: string, language?: string): Promise<Buffer> {
  const cleanText = text.replace(/[*_`#]/g, '').trim().slice(0, 1400);
  if (!cleanText) {
    throw new Error('Empty narration text.');
  }

  const tts = new MsEdgeTTS({ connectionTimeoutMs: 6000, synthesisTimeoutMs: 12000 });
  const voice = pickEdgeVoice(language);
  await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);

  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    const { audioStream } = tts.toStream(cleanText);
    audioStream.on('data', (chunk: Buffer) => {
      chunks.push(Buffer.from(chunk));
    });
    audioStream.on('close', () => {
      tts.close();
      if (chunks.length === 0) {
        reject(new Error('No audio bytes received from Edge TTS.'));
      } else {
        resolve(Buffer.concat(chunks));
      }
    });
    audioStream.on('error', (err: Error) => {
      tts.close();
      reject(err);
    });
  });
}
